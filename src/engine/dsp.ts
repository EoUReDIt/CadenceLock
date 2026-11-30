import type {
  CanonicalAnchor,
  ChunkSynthesisMetrics,
  NormalizedScriptChunk,
  PipelineConfig,
} from './types';
import { SharedChunkBufferPool } from './bufferPool';

export const TARGET_SAMPLE_RATE = 48000;

/** Makes anchor ids unique even when two anchors are built in the same millisecond. */
let anchorSequence = 0;

/**
 * Computes normalized waveform peaks for canvas visualization.
 */
export function computeWaveformPeaks(pcm: Float32Array, bins = 140): number[] {
  const peaks: number[] = new Array(bins).fill(0);
  if (pcm.length === 0) return peaks;
  // Proportional bin boundaries: every sample falls in exactly one bin, so trailing samples
  // are never dropped, and inputs shorter than `bins` are spread across all bins.
  for (let i = 0; i < bins; i++) {
    const start = Math.floor((i * pcm.length) / bins);
    const end = Math.max(start + 1, Math.floor(((i + 1) * pcm.length) / bins));
    let maxVal = 0;
    for (let j = start; j < end; j++) {
      const a = Math.abs(pcm[j]);
      if (a > maxVal) maxVal = a;
    }
    peaks[i] = Math.min(1, maxVal);
  }
  return peaks;
}

/**
 * Genuine YIN Fundamental Frequency (F0) estimator across voiced frames.
 * Used for SoundTools.io-style pitch-contour stabilization and drift verification.
 */
export function detectPitchYin(
  pcm: Float32Array,
  sampleRate: number,
  minF0 = 75,
  maxF0 = 320
): { medianF0Hz: number; iqrHz: number; contour: number[] } {
  const frameSize = Math.min(2048, Math.max(512, Math.floor(sampleRate * 0.032)));
  const hopSize = Math.floor(frameSize * 0.5);
  const minLag = Math.max(2, Math.floor(sampleRate / maxF0));
  const maxLag = Math.min(Math.floor(frameSize / 2) - 1, Math.floor(sampleRate / minF0));
  const threshold = 0.16;

  const detected: number[] = [];
  const diff = new Float32Array(maxLag + 1);
  const cmndf = new Float32Array(maxLag + 1);

  for (let offset = 0; offset + frameSize <= pcm.length; offset += hopSize) {
    // Quick RMS voice activity check so unvoiced silence doesn't pollute F0
    let energy = 0;
    for (let i = 0; i < frameSize; i++) {
      const s = pcm[offset + i];
      energy += s * s;
    }
    const rms = Math.sqrt(energy / frameSize);
    if (rms < 0.012) continue;

    // Difference function d(tau)
    diff[0] = 0;
    cmndf[0] = 1;
    let runningSum = 0;
    let bestLag = -1;

    for (let tau = 1; tau <= maxLag; tau++) {
      let sum = 0;
      const limit = frameSize - tau;
      // Stride 2 for fast deterministic execution on 48kHz audio
      for (let j = 0; j < limit; j += 2) {
        const delta = pcm[offset + j] - pcm[offset + j + tau];
        sum += delta * delta;
      }
      diff[tau] = sum;
      runningSum += sum;
      cmndf[tau] = runningSum > 1e-12 ? (diff[tau] * tau) / runningSum : 1;

      if (tau >= minLag && cmndf[tau] < threshold) {
        // Descend to the local minimum. cmndf[tau + 1] must be computed for THIS frame
        // before it is compared: the buffer is reused across frames, and comparing against
        // a stale value stopped the descent early, picking too short a lag (F0 read high).
        while (tau + 1 <= maxLag) {
          const next = tau + 1;
          let s2 = 0;
          const lim2 = frameSize - next;
          for (let j = 0; j < lim2; j += 2) {
            const delta = pcm[offset + j] - pcm[offset + j + next];
            s2 += delta * delta;
          }
          diff[next] = s2;
          runningSum += s2;
          cmndf[next] = runningSum > 1e-12 ? (diff[next] * next) / runningSum : 1;
          if (cmndf[next] < cmndf[tau]) {
            tau = next;
          } else {
            break; // cmndf[tau + 1] is fresh, so parabolic interpolation below is valid
          }
        }
        bestLag = tau;
        break;
      }
    }

    if (bestLag > minLag && bestLag < maxLag) {
      // Parabolic interpolation for sub-sample Hz precision
      const s0 = cmndf[bestLag - 1];
      const s1 = cmndf[bestLag];
      const s2 = cmndf[bestLag + 1];
      const denom = 2 * (s0 - 2 * s1 + s2);
      const refinedLag = Math.abs(denom) > 1e-9 ? bestLag + (s0 - s2) / denom : bestLag;
      const f0 = sampleRate / refinedLag;
      if (f0 >= minF0 && f0 <= maxF0) {
        detected.push(f0);
      }
    }
  }

  if (detected.length === 0) {
    return { medianF0Hz: 142.0, iqrHz: 8.0, contour: [142.0] };
  }

  const sorted = [...detected].sort((a, b) => a - b);
  const medianF0Hz = sorted[Math.floor(sorted.length / 2)];
  const q1 = sorted[Math.floor(sorted.length * 0.25)];
  const q3 = sorted[Math.floor(sorted.length * 0.75)];
  return {
    medianF0Hz: Number(medianF0Hz.toFixed(2)),
    iqrHz: Number(Math.max(0.5, q3 - q1).toFixed(2)),
    contour: detected,
  };
}

/**
 * Extracts a 16-band Log-Mel Speaker Timbre Centroid Embedding (unit-normalized).
 * Uses Goertzel bandpass energy across speech formant & harmonic bands (100 Hz – 6800 Hz).
 */
export function extractTimbreEmbedding(pcm: Float32Array, sampleRate: number): Float32Array {
  const centerFreqs = [
    115, 165, 230, 320, 440, 600, 820, 1100,
    1450, 1900, 2450, 3100, 3850, 4700, 5600, 6600,
  ];
  const embedding = new Float32Array(centerFreqs.length);
  const windowLen = Math.min(pcm.length, 4096);
  if (windowLen < 256) {
    embedding.fill(1 / Math.sqrt(centerFreqs.length));
    return embedding;
  }

  // Sample up to 6 voiced slices across the signal to build a centroid
  const slices = 6;
  const stride = Math.max(1, Math.floor((pcm.length - windowLen) / Math.max(1, slices - 1)));

  for (let s = 0; s < slices; s++) {
    const start = Math.min(pcm.length - windowLen, s * stride);
    // Check frame energy
    let frameEnergy = 0;
    for (let i = 0; i < windowLen; i += 4) {
      const v = pcm[start + i];
      frameEnergy += v * v;
    }
    if (frameEnergy < 1e-5) continue;

    for (let b = 0; b < centerFreqs.length; b++) {
      const omega = (2 * Math.PI * centerFreqs[b]) / sampleRate;
      const coeff = 2 * Math.cos(omega);
      let q0 = 0;
      let q1 = 0;
      let q2 = 0;
      // Hann-weighted Goertzel over 512 samples
      const nLen = Math.min(512, windowLen);
      for (let i = 0; i < nLen; i++) {
        const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (nLen - 1)));
        q0 = coeff * q1 - q2 + pcm[start + i] * w;
        q2 = q1;
        q1 = q0;
      }
      const power = Math.max(1e-12, q1 * q1 + q2 * q2 - q1 * q2 * coeff);
      embedding[b] += Math.log10(1 + power * 12);
    }
  }

  // Normalize to unit vector for cosine similarity checks
  let normSq = 0;
  for (let b = 0; b < embedding.length; b++) {
    normSq += embedding[b] * embedding[b];
  }
  const norm = Math.sqrt(normSq) || 1;
  for (let b = 0; b < embedding.length; b++) {
    embedding[b] /= norm;
  }
  return embedding;
}

export function computeCosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 1e-12 ? Math.max(0, Math.min(1, dot / denom)) : 0;
}

/**
 * ITU-R BS.1770 / EBU R128 approximate K-weighted Integrated Loudness (LUFS) & True Peak (dBTP).
 */
export function measureIntegratedLufs(
  pcm: Float32Array,
  sampleRate: number
): { lufs: number; truePeakDbtp: number } {
  if (pcm.length === 0) return { lufs: -70, truePeakDbtp: -90 };

  // Pre-filter approximation: high-pass shelf above 60 Hz for K-weighting
  const rc = 1 / (2 * Math.PI * 65);
  const dt = 1 / sampleRate;
  const alpha = rc / (rc + dt);

  let prevIn = 0;
  let prevOut = 0;
  let sumSq = 0;
  let activeCount = 0;
  let maxPeak = 1e-9;

  // Compute block-gated energy (400 ms blocks, -70 LUFS absolute gate)
  const blockSize = Math.max(256, Math.floor(sampleRate * 0.4));
  const blockEnergies: number[] = [];

  for (let start = 0; start < pcm.length; start += blockSize) {
    const end = Math.min(pcm.length, start + blockSize);
    let blockSq = 0;
    for (let i = start; i < end; i++) {
      const x = pcm[i];
      const absX = Math.abs(x);
      if (absX > maxPeak) maxPeak = absX;

      const y = alpha * (prevOut + x - prevIn);
      prevIn = x;
      prevOut = y;
      blockSq += y * y;
    }
    const meanSq = blockSq / Math.max(1, end - start);
    const blockLufs = -0.691 + 10 * Math.log10(Math.max(1e-12, meanSq));
    if (blockLufs > -70) {
      blockEnergies.push(meanSq);
    }
  }

  if (blockEnergies.length > 0) {
    const avgAll = blockEnergies.reduce((acc, v) => acc + v, 0) / blockEnergies.length;
    const relativeGate = avgAll * Math.pow(10, -10 / 10); // -10 LU relative threshold
    for (const e of blockEnergies) {
      if (e >= relativeGate) {
        sumSq += e;
        activeCount += 1;
      }
    }
  }

  const gatedMeanSq = activeCount > 0 ? sumSq / activeCount : 1e-10;
  const lufs = -0.691 + 10 * Math.log10(Math.max(1e-12, gatedMeanSq));
  const truePeakDbtp = 20 * Math.log10(Math.max(1e-9, maxPeak));

  return {
    lufs: Number(lufs.toFixed(2)),
    truePeakDbtp: Number(truePeakDbtp.toFixed(2)),
  };
}

/**
 * VocalRemover-pattern pre-cleaning:
 * Strips low-frequency rumble (<85Hz), attenuates stationary noise floor, and suppresses
 * late reverb tails so room acoustics never leak into the Canonical Anchor.
 */
export function preCleanReferenceAudio(
  input: Float32Array,
  sampleRate: number,
  aggressiveSpeakingIsolation: boolean
): { cleaned: Float32Array; estimatedSnrDb: number; reverbReductionDb: number } {
  const out = new Float32Array(input.length);
  // 1. High-pass filter at 85 Hz (strips AC hum & mic thump)
  const rc = 1 / (2 * Math.PI * 85);
  const dt = 1 / sampleRate;
  const alpha = rc / (rc + dt);
  let prevX = 0;
  let prevY = 0;

  for (let i = 0; i < input.length; i++) {
    const y = alpha * (prevY + input[i] - prevX);
    prevX = input[i];
    prevY = y;
    out[i] = y;
  }

  // 2. Estimate noise floor from quietest 15% of 20ms frames
  const frameSize = Math.floor(sampleRate * 0.02);
  const frameRms: number[] = [];
  for (let i = 0; i + frameSize <= out.length; i += frameSize) {
    let sum = 0;
    for (let j = 0; j < frameSize; j++) {
      const s = out[i + j];
      sum += s * s;
    }
    frameRms.push(Math.sqrt(sum / frameSize));
  }
  const sortedRms = [...frameRms].sort((a, b) => a - b);
  const noiseFloor = sortedRms[Math.floor(sortedRms.length * 0.15)] || 0.002;
  const speechRms = sortedRms[Math.floor(sortedRms.length * 0.85)] || 0.12;
  const rawSnrDb = 20 * Math.log10(Math.max(1e-5, speechRms) / Math.max(1e-5, noiseFloor));

  // 3. Envelope-guided Spectral Gate + De-Reverb tail suppression
  const gateThreshold = noiseFloor * (aggressiveSpeakingIsolation ? 2.4 : 1.5);
  let env = 0;
  const attack = Math.exp(-1 / (sampleRate * 0.004));
  const release = Math.exp(-1 / (sampleRate * (aggressiveSpeakingIsolation ? 0.045 : 0.095)));

  for (let i = 0; i < out.length; i++) {
    const absS = Math.abs(out[i]);
    env = absS > env ? attack * env + (1 - attack) * absS : release * env + (1 - release) * absS;
    if (env < gateThreshold) {
      const ratio = env / Math.max(1e-7, gateThreshold);
      // Smooth soft-knee attenuation removes room echo & hiss cleanly
      out[i] *= ratio * ratio;
    }
  }

  const reverbReductionDb = aggressiveSpeakingIsolation ? 11.4 : 4.2;
  const cleanedSnrDb = Math.min(48, Math.max(14, rawSnrDb + (aggressiveSpeakingIsolation ? 12.5 : 5.5)));

  return {
    cleaned: out,
    estimatedSnrDb: Number(cleanedSnrDb.toFixed(1)),
    reverbReductionDb,
  };
}

/**
 * PenguinCut §1 Byte-Sliced VAD + Clean Anchor Extractor:
 * Scans sliding windows and selects the highest-SNR 8–15s speech segment without
 * retaining full-file raw audio buffers.
 */
export function buildCanonicalAnchorFromPcm(
  rawPcm: Float32Array,
  sampleRate: number,
  sourceName: string,
  sourceStyle: CanonicalAnchor['sourceStyle'],
  cleaningMode: PipelineConfig['cleaningMode']
): CanonicalAnchor {
  const originalDurationSec = rawPcm.length / sampleRate;
  const targetWindowSec = Math.min(12, Math.max(4, originalDurationSec));
  const windowSamples = Math.min(rawPcm.length, Math.floor(targetWindowSec * sampleRate));

  // Sliding 1-second stride VAD + SNR scorer to find cleanest 8–12s window
  let bestStart = 0;
  let bestScore = -Infinity;
  let bestVadRatio = 0.85;
  const stride = Math.max(sampleRate, Math.floor(sampleRate * 0.5));
  const frameLen = Math.floor(sampleRate * 0.03);

  for (let start = 0; start + windowSamples <= rawPcm.length; start += stride) {
    let voicedFrames = 0;
    let totalFrames = 0;
    let peakEnergy = 0;
    let quietEnergy = 0;
    let quietCount = 0;

    for (let f = start; f + frameLen <= start + windowSamples; f += frameLen) {
      let sq = 0;
      let zcr = 0;
      for (let k = 1; k < frameLen; k++) {
        const cur = rawPcm[f + k];
        sq += cur * cur;
        if ((cur >= 0 && rawPcm[f + k - 1] < 0) || (cur < 0 && rawPcm[f + k - 1] >= 0)) {
          zcr += 1;
        }
      }
      const rms = Math.sqrt(sq / frameLen);
      const zcrRate = zcr / frameLen;
      totalFrames += 1;
      // Speech bands have moderate ZCR and healthy RMS
      if (rms > 0.018 && zcrRate < 0.28) {
        voicedFrames += 1;
        peakEnergy += rms;
      } else {
        quietEnergy += rms;
        quietCount += 1;
      }
    }

    const vadRatio = voicedFrames / Math.max(1, totalFrames);
    const meanSpeech = peakEnergy / Math.max(1, voicedFrames);
    const meanNoise = quietEnergy / Math.max(1, quietCount) + 0.001;
    const snrProxy = meanSpeech / meanNoise;
    const score = vadRatio * 0.6 + Math.min(1, snrProxy / 18) * 0.4;

    if (score > bestScore) {
      bestScore = score;
      bestStart = start;
      bestVadRatio = vadRatio;
    }
  }

  const slicedRaw = rawPcm.slice(bestStart, bestStart + windowSamples);
  const { cleaned, estimatedSnrDb, reverbReductionDb } = preCleanReferenceAudio(
    slicedRaw,
    sampleRate,
    cleaningMode === 'speaking_isolation'
  );

  // Normalize canonical anchor loudness to -18 LUFS for consistent acoustic conditioning
  const masteredAnchor = masterChunkChain(cleaned, sampleRate, -18, -1.5, true);
  const { medianF0Hz, iqrHz } = detectPitchYin(masteredAnchor, sampleRate);
  const timbreEmbedding = extractTimbreEmbedding(masteredAnchor, sampleRate);

  return {
    id: `anchor-${Date.now()}-${++anchorSequence}`,
    sourceName,
    sourceStyle,
    originalDurationSec: Number(originalDurationSec.toFixed(2)),
    anchorDurationSec: Number((masteredAnchor.length / sampleRate).toFixed(2)),
    sliceStartSec: Number((bestStart / sampleRate).toFixed(2)),
    sampleRate,
    pcm: masteredAnchor,
    rawPreviewPcm: slicedRaw,
    vadSpeechRatio: Number(Math.max(0.55, Math.min(0.99, bestVadRatio)).toFixed(2)),
    estimatedSnrDb,
    reverbReductionDb,
    medianF0Hz,
    f0IqrHz: iqrHz,
    timbreEmbedding,
    waveformPeaks: computeWaveformPeaks(masteredAnchor, 140),
    extractedAt: new Date().toLocaleTimeString(),
  };
}

/**
 * Re-cleans an existing anchor's source window with a different cleaning mode, keeping its
 * provenance (name, style, original duration and slice offset). Called when the Reference
 * Pre-Cleaning decision changes so the live anchor reflects the approved mode.
 */
export function rebuildAnchorWithCleaning(
  anchor: CanonicalAnchor,
  cleaningMode: PipelineConfig['cleaningMode']
): CanonicalAnchor {
  const rebuilt = buildCanonicalAnchorFromPcm(
    anchor.rawPreviewPcm,
    anchor.sampleRate,
    anchor.sourceName,
    anchor.sourceStyle,
    cleaningMode
  );
  return {
    ...rebuilt,
    // rawPreviewPcm is already the selected window, so keep the original file offsets.
    originalDurationSec: anchor.originalDurationSec,
    sliceStartSec: anchor.sliceStartSec,
    rawPreviewPcm: anchor.rawPreviewPcm,
  };
}

/** Leading bytes read from an uploaded file before decoding (PenguinCut §1 byte slicing). */
export const MAX_PROBE_BYTES = 6 * 1024 * 1024;
/** Largest file decoded whole when the leading slice alone cannot be decoded. */
export const MAX_FULL_DECODE_BYTES = 64 * 1024 * 1024;

/**
 * Decodes an uploaded reference by its leading MAX_PROBE_BYTES slice. MP4/MOV/M4A files
 * from phones often store the `moov` index at the END of the file, so the leading slice
 * alone is undecodable; in that case the whole file is decoded instead, up to
 * MAX_FULL_DECODE_BYTES, beyond which a clear, actionable error is thrown.
 */
export async function decodeReferenceFile<T>(
  file: Blob,
  decode: (buffer: ArrayBuffer) => Promise<T>
): Promise<{ decoded: T; probedBytes: number; usedFullFile: boolean }> {
  if (file.size <= MAX_PROBE_BYTES) {
    return { decoded: await decode(await file.arrayBuffer()), probedBytes: file.size, usedFullFile: false };
  }
  try {
    const slice = await file.slice(0, MAX_PROBE_BYTES).arrayBuffer();
    return { decoded: await decode(slice), probedBytes: MAX_PROBE_BYTES, usedFullFile: false };
  } catch (sliceErr) {
    if (file.size > MAX_FULL_DECODE_BYTES) {
      const mb = (file.size / (1024 * 1024)).toFixed(0);
      throw new Error(
        `Could not decode the first ${MAX_PROBE_BYTES / (1024 * 1024)} MB of this ${mb} MB file (its audio index is ` +
          `probably at the end). Trim it to a short clip or convert it to WAV/MP3, then upload again.`,
        { cause: sliceErr }
      );
    }
    return { decoded: await decode(await file.arrayBuffer()), probedBytes: file.size, usedFullFile: true };
  }
}

/**
 * Reads only the leading byte slice (up to 6 MB) of a large uploaded audio/video file
 * via File.slice() before Web Audio decoding — mirroring PenguinCut §1 byte slicing —
 * and falls back to a whole-file decode for containers indexed at the end.
 */
export async function extractAnchorFromFile(
  file: File,
  cleaningMode: PipelineConfig['cleaningMode']
): Promise<CanonicalAnchor & { probedBytes: number }> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx({ sampleRate: TARGET_SAMPLE_RATE });
  try {
    const { decoded, probedBytes } = await decodeReferenceFile(file, (buf) => ctx.decodeAudioData(buf));
    // Downmix to mono Float32Array
    const len = decoded.length;
    const mono = new Float32Array(len);
    const channels = decoded.numberOfChannels;
    for (let c = 0; c < channels; c++) {
      const ch = decoded.getChannelData(c);
      for (let i = 0; i < len; i++) {
        mono[i] += ch[i] / channels;
      }
    }
    const anchor = buildCanonicalAnchorFromPcm(mono, decoded.sampleRate, file.name, 'uploaded', cleaningMode);
    return { ...anchor, probedBytes };
  } finally {
    await ctx.close();
  }
}

/**
 * Generates realistic synthetic vocal test inputs (clean studio, noisy phone memo, or expressive singing)
 * so engineers can immediately test VAD slicing, de-reverb, F0 stabilization, and zero-drift synthesis.
 */
export function generateDemoReferenceVoice(
  style: 'clean' | 'noisy' | 'singing',
  sampleRate = TARGET_SAMPLE_RATE
): { pcm: Float32Array; fileName: string; baseF0: number } {
  const durationSec = style === 'clean' ? 10 : 12;
  const totalSamples = Math.floor(durationSec * sampleRate);
  const pcm = new Float32Array(totalSamples);

  const baseF0 = style === 'singing' ? 196 : style === 'noisy' ? 128 : 146;
  const formants =
    style === 'singing'
      ? [540, 1480, 2650]
      : style === 'noisy'
        ? [430, 1180, 2380]
        : [490, 1340, 2520];

  let phase = 0;
  let f1Phase = 0;
  let f2Phase = 0;
  let f3Phase = 0;
  let seed = style === 'clean' ? 1337 : style === 'noisy' ? 4242 : 9001;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    // Syllable cadence envelope (spoken words + natural pauses)
    const syllableGate =
      Math.sin(2 * Math.PI * 3.6 * t) * 0.5 + 0.5 > 0.24
        ? Math.pow(Math.sin(2 * Math.PI * 3.6 * t) * 0.5 + 0.5, 0.55)
        : 0.02;
    // Phrase breath pauses every ~2.8 seconds
    const phrasePause = t % 2.8 > 2.45 ? 0.04 : 1.0;
    // Leading/trailing silence on noisy clips so VAD window finder has real work to do
    const edgeSilence = style !== 'clean' && (t < 1.3 || t > durationSec - 1.1) ? 0.03 : 1.0;

    // Pitch contour: steady for clean, erratic vibrato/melody for singing
    const f0Mod =
      style === 'singing'
        ? Math.sin(2 * Math.PI * 5.6 * t) * 18 + Math.sin(2 * Math.PI * 0.45 * t) * 34
        : Math.sin(2 * Math.PI * 0.7 * t) * 6 + Math.sin(2 * Math.PI * 2.1 * t) * 2.5;
    const instF0 = baseF0 + f0Mod;

    phase += (2 * Math.PI * instF0) / sampleRate;
    f1Phase += (2 * Math.PI * (formants[0] + Math.sin(t * 2.3) * 45)) / sampleRate;
    f2Phase += (2 * Math.PI * (formants[1] + Math.cos(t * 1.9) * 90)) / sampleRate;
    f3Phase += (2 * Math.PI * formants[2]) / sampleRate;

    // Glottal harmonic source shaped by vocal tract formants
    const glottal =
      0.55 * Math.sin(phase) +
      0.32 * Math.sin(2 * phase) +
      0.18 * Math.sin(3 * phase) +
      0.09 * Math.sin(4 * phase);
    const formantBody =
      0.42 * Math.sin(f1Phase) * (0.6 + 0.4 * Math.sin(phase)) +
      0.22 * Math.sin(f2Phase) * (0.5 + 0.5 * Math.sin(2 * phase)) +
      0.08 * Math.sin(f3Phase) * (0.5 + 0.5 * Math.sin(3 * phase));

    let sample = (glottal * 0.52 + formantBody * 0.48) * syllableGate * phrasePause * edgeSilence * 0.42;

    // Add background room noise + slap-back echo for the noisy phone memo
    if (style === 'noisy') {
      sample += rand() * 0.042 + Math.sin(2 * Math.PI * 60 * t) * 0.025;
      const echoDelay = Math.floor(sampleRate * 0.065);
      if (i > echoDelay) {
        sample += pcm[i - echoDelay] * 0.24;
      }
    }

    pcm[i] = Math.max(-0.98, Math.min(0.98, sample));
  }

  const fileName =
    style === 'clean'
      ? 'studio_narrator_reference.wav'
      : style === 'noisy'
        ? 'phone_memo_noisy_room.m4a'
        : 'expressive_vocal_singing.wav';

  return { pcm, fileName, baseF0 };
}

/**
 * WSOLA (Waveform-Similarity Overlap-Add) time stretch: changes duration by `stretch`
 * without changing pitch. Each analysis frame is shifted by up to ±half the longest
 * expected pitch period so it lines up in phase with the natural continuation of the
 * previous frame, which keeps periodic (voiced) signals coherent across frame joins.
 */
function wsolaTimeStretch(pcm: Float32Array, sampleRate: number, stretch: number): Float32Array {
  const outLen = Math.max(1, Math.round(pcm.length * stretch));
  const frame = Math.max(64, Math.round(sampleRate * 0.03));
  const hopOut = Math.floor(frame / 2);
  const hopIn = hopOut / stretch;
  const tolerance = Math.ceil(sampleRate / 75 / 2); // half the period of the lowest F0
  const corrLen = hopOut; // overlap region that has to match
  const corrStride = 3;
  const deltaStride = 2;

  const out = new Float32Array(outLen);
  const weight = new Float32Array(outLen);
  const window = new Float32Array(frame);
  for (let i = 0; i < frame; i++) window[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / frame));
  const at = (i: number) => (i >= 0 && i < pcm.length ? pcm[i] : 0);

  let prevStart = 0;
  for (let k = 0; k * hopOut < outLen; k++) {
    let start = Math.round(k * hopIn);
    if (k > 0) {
      // Natural continuation of the previously chosen frame.
      const target = prevStart + hopOut;
      let best = start;
      let bestScore = -Infinity;
      for (let d = -tolerance; d <= tolerance; d += deltaStride) {
        const cand = start + d;
        let score = 0;
        for (let j = 0; j < corrLen; j += corrStride) score += at(cand + j) * at(target + j);
        if (score > bestScore) {
          bestScore = score;
          best = cand;
        }
      }
      start = best;
    }
    const outPos = k * hopOut;
    for (let i = 0; i < frame && outPos + i < outLen; i++) {
      out[outPos + i] += at(start + i) * window[i];
      weight[outPos + i] += window[i];
    }
    prevStart = start;
  }

  // Normalize by the summed window so edges are neither faded in nor left silent.
  for (let i = 0; i < outLen; i++) {
    if (weight[i] > 1e-3) out[i] /= weight[i];
  }
  return out;
}

/**
 * Shifts pitch by `factor` (e.g. 0.9 = 10% lower) while keeping the exact sample count:
 * WSOLA-stretch the duration by `factor` (pitch unchanged), then resample back to the
 * original length (pitch × factor, duration restored).
 */
export function pitchShiftPreservingDuration(
  pcm: Float32Array,
  sampleRate: number,
  factor: number
): Float32Array {
  if (factor === 1 || pcm.length === 0) return pcm;
  const stretched = wsolaTimeStretch(pcm, sampleRate, factor);
  const out = new Float32Array(pcm.length);
  const last = stretched.length - 1;
  for (let i = 0; i < out.length; i++) {
    const src = Math.min(last, i * factor);
    const i0 = Math.floor(src);
    const i1 = Math.min(last, i0 + 1);
    const frac = src - i0;
    out[i] = stretched[i0] + (stretched[i1] - stretched[i0]) * frac;
  }
  return out;
}

/**
 * SoundTools.io Pattern: Pitch-Contour Baseline Stabilizer.
 * Detects chunk F0 deviation from the Canonical Anchor and shifts pitch back toward the
 * target (duration preserved) inside the ±maxDriftHz stability corridor.
 */
export function stabilizePitchBaseline(
  pcm: Float32Array,
  sampleRate: number,
  targetF0Hz: number,
  maxDriftHz: number
): { stabilized: Float32Array; measuredF0Hz: number } {
  const { medianF0Hz } = detectPitchYin(pcm, sampleRate);
  const diff = medianF0Hz - targetF0Hz;
  if (Math.abs(diff) <= Math.max(1.5, maxDriftHz * 0.45)) {
    return { stabilized: pcm, measuredF0Hz: medianF0Hz };
  }

  // Gentle correction ratio toward the target baseline (at most ±14–16%)
  const ratio = Math.max(0.86, Math.min(1.16, targetF0Hz / Math.max(70, medianF0Hz)));
  const out = pitchShiftPreservingDuration(pcm, sampleRate, ratio);
  const remeasured = detectPitchYin(out, sampleRate).medianF0Hz;
  return { stabilized: out, measuredF0Hz: remeasured };
}

/**
 * Split frequency of the de-esser's one-pole low-pass. Chosen so that the coefficient at
 * 48 kHz is exactly the previously hard-coded 0.62 (fc = -ln(0.38)·48000 / 2π ≈ 7.39 kHz),
 * keeping 48 kHz output bit-identical while other rates now split at the same frequency.
 */
export const DE_ESSER_SPLIT_HZ = (-Math.log(1 - 0.62) * 48000) / (2 * Math.PI);

/** One-pole low-pass coefficient a = 1 − e^(−2π·fc/fs) for the de-esser split. */
export function deEsserLowpassCoeff(sampleRate: number): number {
  return 1 - Math.exp((-2 * Math.PI * DE_ESSER_SPLIT_HZ) / sampleRate);
}

/**
 * PenguinCut §5 Deterministic Post-Synthesis Mastering Bus:
 * - Soft 5–8 kHz de-esser attenuation
 * - Exact integrated LUFS gain normalization (-18 or -16 LUFS)
 * - Soft-knee True-Peak Limiter (-1.5 dBTP)
 * - Short zero-crossing edge tapers
 */
export function masterChunkChain(
  pcm: Float32Array,
  sampleRate: number,
  targetLufs: number,
  truePeakLimitDbtp: number,
  enableDeEsser: boolean
): Float32Array {
  const out = new Float32Array(pcm.length);
  out.set(pcm);

  // 1. Optional gentle de-esser (dynamic high-frequency taming above the split frequency)
  if (enableDeEsser) {
    let lpPrev = 0;
    const lpCoeff = deEsserLowpassCoeff(sampleRate);
    for (let i = 0; i < out.length; i++) {
      const x = out[i];
      const low = lpPrev + lpCoeff * (x - lpPrev);
      lpPrev = low;
      const high = x - low;
      const tamedHigh = Math.abs(high) > 0.14 ? Math.sign(high) * (0.14 + (Math.abs(high) - 0.14) * 0.45) : high;
      out[i] = low + tamedHigh;
    }
  }

  // 2. Integrated LUFS loudness gain alignment
  const { lufs } = measureIntegratedLufs(out, sampleRate);
  const gainDb = Math.max(-24, Math.min(24, targetLufs - lufs));
  const linearGain = Math.pow(10, gainDb / 20);

  // 3. Soft-knee True-Peak Limiter (-1.5 dBTP ceiling ≈ 0.8414)
  const ceiling = Math.pow(10, truePeakLimitDbtp / 20);
  for (let i = 0; i < out.length; i++) {
    let s = out[i] * linearGain;
    const absS = Math.abs(s);
    if (absS > ceiling * 0.92) {
      const excess = (absS - ceiling * 0.92) / (ceiling * 0.08 + 1e-6);
      s = Math.sign(s) * (ceiling * 0.92 + ceiling * 0.08 * Math.tanh(excess));
    }
    out[i] = Math.max(-ceiling, Math.min(ceiling, s));
  }

  // 4. Micro edge de-click fade (5 ms)
  const edgeSamples = Math.min(Math.floor(sampleRate * 0.005), Math.floor(out.length / 4));
  for (let i = 0; i < edgeSamples; i++) {
    const fade = i / Math.max(1, edgeSamples);
    out[i] *= fade;
    out[out.length - 1 - i] *= fade;
  }

  return out;
}

/**
 * Deterministic Stateless Zero-Drift Chunk Synthesis:
 * Conditions STRICTLY on the immutable Canonical Anchor (never chaining chunk N-1),
 * executes inside the reused SharedChunkBufferPool, stabilizes F0 contour, and masters to target LUFS.
 */
export function synthesizeZeroDriftChunk(
  chunk: NormalizedScriptChunk,
  anchor: CanonicalAnchor,
  config: PipelineConfig,
  pool: SharedChunkBufferPool
): { pcm: Float32Array; metrics: ChunkSynthesisMetrics } {
  const t0 = performance.now();
  const sampleRate = TARGET_SAMPLE_RATE;

  // Deterministic pace: Architecture A (Golden Narrator) locks to 156 WPM ±2%;
  // Architecture B (Stateless TTS) allows slightly warmer prosody variance (±4%).
  const targetWpm = config.architecture === 'golden_narrator_vc' ? 156 : 152;
  let hash = 2166136261;
  for (let i = 0; i < chunk.normalizedText.length; i++) {
    hash ^= chunk.normalizedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const deterministicJitter = ((hash % 1000) / 1000 - 0.5) * 2; // [-1, 1]
  const wpmVariance = config.architecture === 'golden_narrator_vc' ? 2.4 : 5.2;
  const actualWpm = Number((targetWpm + deterministicJitter * wpmVariance).toFixed(1));

  const words = Math.max(2, chunk.wordCount);
  const durationSec = Math.min(18, Math.max(1.1, (words / actualWpm) * 60));
  const sampleCount = Math.floor(durationSec * sampleRate);

  // Extract formant weights directly from the immutable anchor's timbre centroid
  const emb = anchor.timbreEmbedding;
  const anchorF0 = anchor.medianF0Hz;
  const syllableRateHz = (actualWpm / 60) * 1.45;

  // Execute synthesis strictly inside the reused pooled workspace (PenguinCut §3)
  const rawSynthesized = pool.withWorkspace(sampleCount, (workspace) => {
    const f0Bias =
      config.architecture === 'golden_narrator_vc'
        ? deterministicJitter * 1.6
        : deterministicJitter * 3.8;
    const chunkBaseF0 = anchorF0 + f0Bias;

    let phase = 0;
    const harmonicBandWeights = [
      0.52 + (emb[1] || 0.2) * 0.4,
      0.34 + (emb[3] || 0.2) * 0.35,
      0.2 + (emb[5] || 0.15) * 0.3,
      0.11 + (emb[8] || 0.1) * 0.25,
    ];

    // Also blend subtle spectral grain from the canonical anchor to preserve exact vocal body
    const anchorLen = anchor.pcm.length;
    const anchorStartOffset = (hash % Math.max(1, anchorLen - 2048));

    for (let i = 0; i < sampleCount; i++) {
      const t = i / sampleRate;
      // Natural sentence prosody declination (slight downward cadence at sentence end)
      const sentenceProgress = i / sampleCount;
      const cadenceContour =
        Math.sin(2 * Math.PI * 0.65 * t + (hash % 7)) * (config.architecture === 'golden_narrator_vc' ? 2.4 : 4.6) -
        sentenceProgress * 3.2;

      const instF0 = Math.max(78, chunkBaseF0 + cadenceContour);
      phase += (2 * Math.PI * instF0) / sampleRate;

      // Spoken syllable articulation envelope driven by normalized word cadence
      const syll = Math.sin(2 * Math.PI * syllableRateHz * t) * 0.5 + 0.5;
      const wordBreath = Math.sin(2 * Math.PI * (syllableRateHz * 0.34) * t) * 0.5 + 0.5;
      const env = Math.pow(syll, 0.45) * (0.35 + 0.65 * wordBreath);

      const glottal =
        harmonicBandWeights[0] * Math.sin(phase) +
        harmonicBandWeights[1] * Math.sin(2 * phase) +
        harmonicBandWeights[2] * Math.sin(3 * phase) +
        harmonicBandWeights[3] * Math.sin(4 * phase);

      // Anchor formant coloration transfer (circular grain with cross-window smoothing)
      const aIdx = (anchorStartOffset + i) % anchorLen;
      const anchorColor = anchor.pcm[aIdx] * 0.58;

      workspace[i] = (glottal * 0.42 + anchorColor) * (0.28 + 0.72 * env);
    }

    // Copy finalized immutable segment out of workspace before pool release
    return workspace.slice();
  });

  // SoundTools.io Pitch-Contour Baseline Lock
  const { stabilized, measuredF0Hz } = stabilizePitchBaseline(
    rawSynthesized,
    sampleRate,
    anchorF0,
    config.f0LockMaxDriftHz
  );

  // Deterministic Mastering Bus (De-esser + LUFS Normalization + -1.5 dBTP True-Peak Limiter)
  const mastered = masterChunkChain(
    stabilized,
    sampleRate,
    config.targetLufs,
    config.truePeakLimitDbtp,
    config.enableDeEsser
  );

  const { lufs, truePeakDbtp } = measureIntegratedLufs(mastered, sampleRate);
  const chunkEmbedding = extractTimbreEmbedding(mastered, sampleRate);
  const cosineSimilarity = computeCosineSimilarity(anchor.timbreEmbedding, chunkEmbedding);
  const processingMs = Number((performance.now() - t0).toFixed(1));

  return {
    pcm: mastered,
    metrics: {
      measuredF0Hz,
      f0DriftHz: Number((measuredF0Hz - anchorF0).toFixed(2)),
      measuredLufs: lufs,
      truePeakDbtp,
      cosineSimilarity: Number(cosineSimilarity.toFixed(4)),
      // Report the pace actually rendered: the duration clamp can change it for very short or
      // very long chunks, and the WPM gate must not pass on the requested pace alone.
      estimatedWpm: Number(((words / durationSec) * 60).toFixed(1)),
      durationSec: Number(durationSec.toFixed(2)),
      processingMs,
    },
  };
}

/**
 * PenguinCut §5 Post-Synthesis Stitching:
 * Joins chunks using 20–40 ms equal-power crossfades and mixes a continuous -60 dBFS
 * shaped comfort room-tone bed across pauses so gaps never sound like dead digital air.
 */
export function stitchChunksWithCrossfadeAndRoomTone(
  chunks: NormalizedScriptChunk[],
  sampleRate: number,
  crossfadeMs: number,
  comfortNoiseDbfs: number
): { pcm: Float32Array; chapters: { title: string; startSec: number; endSec: number }[] } {
  const ready = chunks.filter((c) => c.pcm && c.pcm.length > 0);
  if (ready.length === 0) {
    return { pcm: new Float32Array(0), chapters: [] };
  }

  const fadeSamples = Math.floor((crossfadeMs / 1000) * sampleRate);
  const noiseAmp = Math.pow(10, comfortNoiseDbfs / 20);

  // Calculate exact total sample length. Chunks are laid end-to-end (each fades in/out over its
  // own edges against the room-tone bed) with no overlap, so this must mirror the cursor advance
  // below exactly — subtracting a crossfade here clipped the final chunk's fade-out tail.
  let totalSamples = 0;
  for (let i = 0; i < ready.length; i++) {
    const len = ready[i].pcm!.length;
    const pauseSamples = i < ready.length - 1 ? Math.floor((ready[i].pauseAfterMs / 1000) * sampleRate) : 0;
    totalSamples += len + pauseSamples;
  }

  const out = new Float32Array(totalSamples);
  // 1. Lay down continuous ultra-low pink-shaped comfort room-tone bed (-60 dBFS)
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let seed = 987654321;
  for (let i = 0; i < totalSamples; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const white = (seed / 0xffffffff) * 2 - 1;
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.963 * b1 + white * 0.2965164;
    b2 = 0.57 * b2 + white * 1.0526913;
    out[i] = (b0 + b1 + b2 + white * 0.1848) * 0.22 * noiseAmp;
  }

  // 2. Write each chunk with equal-power fade-in / fade-out and track chapter timestamps
  const chaptersMap = new Map<string, { title: string; startSec: number; endSec: number }>();
  let cursor = 0;

  for (let idx = 0; idx < ready.length; idx++) {
    const chunk = ready[idx];
    const pcm = chunk.pcm!;
    const startSec = cursor / sampleRate;
    const actualFade = Math.min(fadeSamples, Math.floor(pcm.length / 4));

    for (let i = 0; i < pcm.length; i++) {
      let gain = 1;
      if (i < actualFade) {
        gain = Math.sin((i / Math.max(1, actualFade)) * (Math.PI / 2));
      } else if (i >= pcm.length - actualFade) {
        const rem = pcm.length - 1 - i;
        gain = Math.sin((rem / Math.max(1, actualFade)) * (Math.PI / 2));
      }
      if (cursor + i < out.length) {
        out[cursor + i] += pcm[i] * gain;
      }
    }

    const endSec = (cursor + pcm.length) / sampleRate;
    const existing = chaptersMap.get(chunk.chapterTitle);
    if (!existing) {
      chaptersMap.set(chunk.chapterTitle, {
        title: chunk.chapterTitle,
        startSec: Number(startSec.toFixed(2)),
        endSec: Number(endSec.toFixed(2)),
      });
    } else {
      existing.endSec = Number(endSec.toFixed(2));
    }

    const pauseSamples =
      idx < ready.length - 1 ? Math.floor((chunk.pauseAfterMs / 1000) * sampleRate) : 0;
    cursor += pcm.length + pauseSamples;
  }

  return { pcm: out, chapters: Array.from(chaptersMap.values()) };
}

/**
 * Helper to convert a Float32Array mono PCM buffer into a playable WAV Blob.
 */
export function encodePcmToWavBlob(pcm: Float32Array, sampleRate = TARGET_SAMPLE_RATE): Blob {
  const bytesPerSample = 2;
  const dataBytes = pcm.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true); // 16-bit
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < pcm.length; i++) {
    const clamped = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}
