// Encoder libraries are loaded on demand so they stay out of the initial bundle.
import type { ExportChapterMarker, ExportResult, PipelineConfig } from './types';
import { SharedChunkBufferPool } from './bufferPool';
import { encodePcmToWavBlob, TARGET_SAMPLE_RATE } from './dsp';
import { addChaptersToMp4Buffer, buildChapteredMoov } from './mp4Chapters';

export interface EncoderCapabilityProbe {
  webCodecsAvailable: boolean;
  aacSupported: boolean;
  opfsAvailable: boolean;
  webGpuAvailable: boolean;
}

export async function probeBrowserAudioCapabilities(): Promise<EncoderCapabilityProbe> {
  const webCodecsAvailable = typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined';
  let aacSupported = false;

  if (webCodecsAvailable) {
    try {
      const support = await AudioEncoder.isConfigSupported({
        codec: 'mp4a.40.2',
        sampleRate: TARGET_SAMPLE_RATE,
        numberOfChannels: 1,
        bitrate: 192_000,
      });
      aacSupported = Boolean(support.supported);
    } catch {
      aacSupported = false;
    }
  }

  const opfsAvailable =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.storage) &&
    typeof navigator.storage.getDirectory === 'function';

  const webGpuAvailable = typeof navigator !== 'undefined' && 'gpu' in navigator;

  return {
    webCodecsAvailable,
    aacSupported,
    opfsAvailable,
    webGpuAvailable,
  };
}

/**
 * Writes a Blob/Uint8Array stream to Origin Private File System (OPFS) when available.
 */
async function tryWriteToOpfs(fileName: string, blob: Blob): Promise<string | null> {
  try {
    if (!navigator.storage?.getDirectory) return null;
    const root = await navigator.storage.getDirectory();
    const fileHandle = await root.getFileHandle(fileName, { create: true });
    if (typeof fileHandle.createWritable !== 'function') return null;
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(blob);
    } finally {
      await writable.close();
    }
    return `opfs://${fileName}`;
  } catch {
    return null;
  }
}

/** Minimal surface of FileSystemWritableFileStream used by the streaming muxer target. */
export interface PositionalWritable {
  write(params: { type: 'write'; position: number; data: Uint8Array<ArrayBuffer> }): Promise<void>;
}

/**
 * Serializes muxer → OPFS positional writes so they land in order, and records the first
 * failure instead of dropping it as an unhandled rejection. `drain()` resolves once every
 * queued write has settled and rethrows the first write error, so a failed disk write
 * (quota exceeded, handle revoked) surfaces as an export failure instead of a silently
 * truncated file.
 */
export function createSerialPositionalWriter(writable: PositionalWritable) {
  let chain: Promise<void> = Promise.resolve();
  let firstError: Error | null = null;
  return {
    write(data: Uint8Array, position: number): void {
      // Copy: mp4-muxer may reuse the backing buffer after onData returns.
      const copy = new Uint8Array(data.byteLength);
      copy.set(data);
      chain = chain.then(async () => {
        if (firstError) return;
        try {
          await writable.write({ type: 'write', position, data: copy });
        } catch (err) {
          firstError = err instanceof Error ? err : new Error(String(err));
        }
      });
    },
    get error(): Error | null {
      return firstError;
    },
    async drain(): Promise<void> {
      await chain;
      if (firstError) throw firstError;
    },
  };
}

/**
 * Chunked client-side MPEG-1 Layer III (MP3) encoder using @breezystack/lamejs.
 * Processes 1152-sample MPEG granules sequentially with zero giant intermediate buffers.
 */
async function encodePcmToMp3Blob(
  pcm: Float32Array,
  sampleRate: number,
  bitrateKbps: number,
  onProgress?: (pct: number) => void
): Promise<Blob> {
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const mp3Encoder = new Mp3Encoder(1, sampleRate, bitrateKbps);
  const blockSize = 1152;
  const int16Block = new Int16Array(blockSize);
  const mp3Parts: BlobPart[] = [];
  const totalBlocks = Math.ceil(pcm.length / blockSize);

  for (let b = 0; b < totalBlocks; b++) {
    const start = b * blockSize;
    const count = Math.min(blockSize, pcm.length - start);
    const slice = count === blockSize ? int16Block : new Int16Array(count);

    for (let i = 0; i < count; i++) {
      const clamped = Math.max(-1, Math.min(1, pcm[start + i]));
      slice[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    }

    const encoded = mp3Encoder.encodeBuffer(slice);
    if (encoded.length > 0) {
      const copy = new Uint8Array(encoded.length);
      copy.set(encoded);
      mp3Parts.push(copy);
    }

    if (b % 120 === 0 || b === totalBlocks - 1) {
      onProgress?.(Math.round(((b + 1) / totalBlocks) * 95));
      // Yield occasionally so UI stays smooth during long audiobook MP3 encoding
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const tail = mp3Encoder.flush();
  if (tail.length > 0) {
    const tailCopy = new Uint8Array(tail.length);
    tailCopy.set(tail);
    mp3Parts.push(tailCopy);
  }

  return new Blob(mp3Parts, { type: 'audio/mpeg' });
}

/**
 * PenguinCut §4 Hardware-Accelerated WebCodecs AudioEncoder + Non-Blocking Backpressure +
 * OPFS mp4-muxer Streaming Exporter (.m4b / .m4a / .mp4), Chunked MP3 (.mp3), and PCM WAV (.wav).
 */
export async function exportAudiobookStream(
  pcm: Float32Array,
  chapters: ExportChapterMarker[],
  config: PipelineConfig,
  pool: SharedChunkBufferPool,
  onProgress?: (pct: number, queueDepth: number) => void
): Promise<ExportResult> {
  const sampleRate = TARGET_SAMPLE_RATE;
  const durationSec = Number((pcm.length / sampleRate).toFixed(2));
  const bitrateKbps =
    config.exportProfile === 'desktop_m4b_256k'
      ? 256
      : config.exportProfile === 'standard_mp4_192k' || config.exportProfile === 'universal_mp3_192k'
        ? 192
        : config.exportProfile === 'mobile_m4a_128k'
          ? 128
          : 768;

  const caps = await probeBrowserAudioCapabilities();
  const wantsWav = config.exportProfile === 'lossless_wav_opfs';
  const wantsMp3 = config.exportProfile === 'universal_mp3_192k';

  // Client-side MP3 path (MPEG-1 Layer III 192 kbps + OPFS streaming)
  if (wantsMp3) {
    const fileName = `cadencelock_narration_${Date.now()}.mp3`;
    const mp3Blob = await encodePcmToMp3Blob(pcm, sampleRate, bitrateKbps, (pct) => {
      onProgress?.(pct, 0);
    });
    const opfsPath = await tryWriteToOpfs(fileName, mp3Blob);
    onProgress?.(100, 0);
    return {
      fileName,
      format: 'mp3',
      codec: `MPEG-1 Layer III (LAME MP3) · ${bitrateKbps} kbps`,
      bitrateKbps,
      sampleRate,
      durationSec,
      bytesWritten: mp3Blob.size,
      usedOpfs: opfsPath !== null,
      opfsPath,
      peakEncodeQueueSize: 0,
      backpressurePauses: 0,
      fallbackTriggered: false,
      chapters,
      downloadUrl: URL.createObjectURL(mp3Blob),
      blob: mp3Blob,
      exportedAt: new Date().toLocaleTimeString(),
    };
  }

  const canUseWebCodecsAac = !wantsWav && caps.webCodecsAvailable && caps.aacSupported;

  // Fallback or explicit WAV path: PCM WAV OPFS streaming writer
  if (!canUseWebCodecsAac) {
    const fileName = `cadencelock_narration_${Date.now()}.wav`;
    const wavBlob = encodePcmToWavBlob(pcm, sampleRate);
    const opfsPath = await tryWriteToOpfs(fileName, wavBlob);
    onProgress?.(100, 0);
    return {
      fileName,
      format: 'wav',
      codec: 'PCM 16-bit Linear (OPFS Writer)',
      bitrateKbps: 768,
      sampleRate,
      durationSec,
      bytesWritten: wavBlob.size,
      usedOpfs: opfsPath !== null,
      opfsPath,
      peakEncodeQueueSize: 0,
      backpressurePauses: 0,
      fallbackTriggered: !wantsWav,
      fallbackReason: wantsWav
        ? undefined
        : 'WebCodecs AAC-LC (mp4a.40.2) unsupported in current browser; routed automatically to lossless OPFS WAV writer.',
      chapters,
      downloadUrl: URL.createObjectURL(wavBlob),
      blob: wavBlob,
      exportedAt: new Date().toLocaleTimeString(),
    };
  }

  // Primary Path: WebCodecs AudioEncoder (AAC-LC 48 kHz) + mp4-muxer + OPFS StreamTarget
  const format: 'm4b' | 'm4a' | 'mp4' =
    config.exportProfile === 'desktop_m4b_256k'
      ? 'm4b'
      : config.exportProfile === 'standard_mp4_192k'
        ? 'mp4'
        : 'm4a';
  const fileName = `cadencelock_narration_${Date.now()}.${format}`;
  const wantsChapters = format === 'm4b' && chapters.length > 0;
  const threshold = config.backpressureThreshold;
  const lowWaterMark = Math.max(4, Math.floor(threshold / 2));

  let peakEncodeQueueSize = 0;
  let backpressurePauses = 0;

  // Attempt direct OPFS streaming target; fallback to ArrayBufferTarget if OPFS write stream unavailable
  let opfsWritable: FileSystemWritableFileStream | null = null;
  let opfsFileHandle: FileSystemFileHandle | null = null;
  let usedOpfs = false;
  let opfsPath: string | null = null;

  try {
    if (caps.opfsAvailable) {
      const root = await navigator.storage.getDirectory();
      opfsFileHandle = await root.getFileHandle(fileName, { create: true });
      if (typeof opfsFileHandle.createWritable === 'function') {
        opfsWritable = await opfsFileHandle.createWritable();
        usedOpfs = true;
        opfsPath = `opfs://${fileName}`;
      }
    }
  } catch {
    opfsWritable = null;
    usedOpfs = false;
  }

  const { ArrayBufferTarget, Muxer, StreamTarget } = await import('mp4-muxer');
  const arrayBufferTarget = new ArrayBufferTarget();
  const opfsWriter = opfsWritable !== null ? createSerialPositionalWriter(opfsWritable) : null;
  const target =
    opfsWriter !== null
      ? new StreamTarget({
          onData: (data, position) => opfsWriter.write(data, position),
          chunked: true,
        })
      : arrayBufferTarget;

  const muxer = new Muxer({
    target,
    audio: {
      codec: 'aac',
      numberOfChannels: 1,
      sampleRate,
    },
    // Chaptered .m4b needs moov last so the chapter list can be added without moving samples.
    fastStart: usedOpfs || wantsChapters ? false : 'in-memory',
  });

  let encodeError: Error | null = null;
  let dequeueResolve: (() => void) | null = null;

  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      muxer.addAudioChunk(chunk, meta);
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
      dequeueResolve?.();
    },
  });

  try {
    encoder.configure({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels: 1,
      bitrate: bitrateKbps * 1000,
    });

    // Feed 1024-sample AAC frames with strict non-blocking backpressure (ZERO mid-stream flush!)
    const frameSamples = 1024;
    const totalFrames = Math.ceil(pcm.length / frameSamples);

    encoder.addEventListener('dequeue', () => {
      if (dequeueResolve && encoder.encodeQueueSize <= lowWaterMark) {
        const res = dequeueResolve;
        dequeueResolve = null;
        res();
      }
    });

    for (let f = 0; f < totalFrames; f++) {
      if (encodeError) throw encodeError;
      if (opfsWriter?.error) throw opfsWriter.error;

      // PenguinCut §4 Backpressure Gate: pause submission above threshold and drain to half
      if (encoder.encodeQueueSize >= threshold) {
        backpressurePauses += 1;
        await new Promise<void>((resolve) => {
          dequeueResolve = resolve;
          // Guard in case queue already drained synchronously
          if (encoder.encodeQueueSize <= lowWaterMark) {
            dequeueResolve = null;
            resolve();
          }
        });
      }

      const start = f * frameSamples;
      const count = Math.min(frameSamples, pcm.length - start);
      const frameSlice = pcm.subarray(start, start + count);
      const frameCopy = new Float32Array(count);
      frameCopy.set(frameSlice);
      const timestampUs = Math.round((start / sampleRate) * 1_000_000);

      // Strict try/finally AudioData lifecycle tracked by SharedChunkBufferPool
      pool.trackAudioDataLifecycle(
        () =>
          new AudioData({
            format: 'f32-planar',
            sampleRate,
            numberOfFrames: count,
            numberOfChannels: 1,
            timestamp: timestampUs,
            data: frameCopy,
          }),
        (handle) => {
          encoder.encode(handle as AudioData);
        }
      );

      if (encoder.encodeQueueSize > peakEncodeQueueSize) {
        peakEncodeQueueSize = encoder.encodeQueueSize;
      }

      if (f % 48 === 0 || f === totalFrames - 1) {
        onProgress?.(Math.round(((f + 1) / totalFrames) * 95), encoder.encodeQueueSize);
      }
    }

    // Single terminal flush once all frames have been submitted
    await encoder.flush();
    muxer.finalize();
    // Every positional write must hit disk before the file is closed and read back.
    await opfsWriter?.drain();
  } catch (err) {
    // Clean teardown + automatic fallback to lossless WAV OPFS writer
    try {
      if (encoder.state !== 'closed') encoder.close();
    } catch {
      // ignore close errors
    }
    if (opfsWritable) {
      try {
        await opfsWriter?.drain().catch(() => undefined);
        await opfsWritable.abort();
      } catch {
        // ignore
      }
      // Remove the partially written container so OPFS does not accumulate orphans.
      try {
        const root = await navigator.storage.getDirectory();
        await root.removeEntry(fileName);
      } catch {
        // ignore
      }
    }
    const fallbackName = `cadencelock_fallback_${Date.now()}.wav`;
    const wavBlob = encodePcmToWavBlob(pcm, sampleRate);
    const fallbackOpfs = await tryWriteToOpfs(fallbackName, wavBlob);
    onProgress?.(100, 0);
    return {
      fileName: fallbackName,
      format: 'wav',
      codec: 'PCM 16-bit Linear (Runtime Encoder Fallback)',
      bitrateKbps: 768,
      sampleRate,
      durationSec,
      bytesWritten: wavBlob.size,
      usedOpfs: fallbackOpfs !== null,
      opfsPath: fallbackOpfs,
      peakEncodeQueueSize,
      backpressurePauses,
      fallbackTriggered: true,
      fallbackReason: err instanceof Error ? err.message : 'Hardware AudioEncoder error triggered WAV fallback.',
      chapters,
      downloadUrl: URL.createObjectURL(wavBlob),
      blob: wavBlob,
      exportedAt: new Date().toLocaleTimeString(),
    };
  } finally {
    if (encoder.state !== 'closed') {
      encoder.close();
    }
  }

  let finalBlob: Blob;
  let chaptersEmbedded = false;
  let chapterWarning: string | undefined;
  if (usedOpfs && opfsWritable && opfsFileHandle) {
    await opfsWritable.close();
    if (wantsChapters) {
      try {
        const written = await opfsFileHandle.getFile();
        const { offset, moov } = await buildChapteredMoov(
          async (o, l) => new Uint8Array(await written.slice(o, o + l).arrayBuffer()),
          written.size,
          chapters
        );
        // Rewrite only the trailing moov in place; mdat and sample offsets are untouched.
        const patch = await opfsFileHandle.createWritable({ keepExistingData: true });
        try {
          await patch.write({ type: 'write', position: offset, data: new Uint8Array(moov) });
          await patch.close();
          chaptersEmbedded = true;
        } catch (err) {
          await patch.abort().catch(() => undefined);
          throw err;
        }
      } catch (err) {
        chapterWarning = `Chapter markers not embedded: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    const opfsFile = await opfsFileHandle.getFile();
    // File is a disk-backed Blob: re-slice to set the MIME type without pulling the whole
    // audiobook into heap memory (the previous arrayBuffer() copy defeated OPFS streaming).
    finalBlob = opfsFile.slice(0, opfsFile.size, 'audio/mp4');
  } else {
    let bytes: ArrayBuffer | Uint8Array<ArrayBuffer> = arrayBufferTarget.buffer;
    if (wantsChapters) {
      try {
        bytes = (await addChaptersToMp4Buffer(arrayBufferTarget.buffer, chapters)) as Uint8Array<ArrayBuffer>;
        chaptersEmbedded = true;
      } catch (err) {
        chapterWarning = `Chapter markers not embedded: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    finalBlob = new Blob([bytes], { type: 'audio/mp4' });
  }

  onProgress?.(100, 0);

  return {
    fileName,
    format,
    codec: `WebCodecs AAC-LC (mp4a.40.2) · ${bitrateKbps} kbps`,
    bitrateKbps,
    sampleRate,
    durationSec,
    bytesWritten: finalBlob.size,
    usedOpfs,
    opfsPath,
    peakEncodeQueueSize,
    backpressurePauses,
    fallbackTriggered: false,
    chapters,
    chaptersEmbedded,
    chapterWarning,
    downloadUrl: URL.createObjectURL(finalBlob),
    blob: finalBlob,
    exportedAt: new Date().toLocaleTimeString(),
  };
}
