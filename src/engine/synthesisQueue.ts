import type { CanonicalAnchor, NormalizedScriptChunk, PipelineConfig } from './types';
import type { SharedChunkBufferPool } from './bufferPool';
import {
  computeWaveformPeaks,
  stitchChunksWithCrossfadeAndRoomTone,
  synthesizeZeroDriftChunk,
  TARGET_SAMPLE_RATE,
} from './dsp';

export interface SynthesisQueueHooks {
  /** Called with a fresh copy of the queue and the percent complete after every change. */
  onUpdate: (chunks: NormalizedScriptChunk[], progressPct: number) => void;
  /** Checked after every yield; once true the run stops and publishes nothing further. */
  isCancelled: () => boolean;
  onChunkError?: (index: number, message: string) => void;
  /** Pause between chunks so the UI can paint (default 25 ms). */
  yieldMs?: number;
}

/**
 * Settings that change the rendered audio. Export profile, inference tier and similar
 * settings are deliberately excluded: they do not invalidate already-mastered chunks.
 */
export function synthesisConfigKey(config: PipelineConfig): string {
  return JSON.stringify([
    config.architecture,
    config.targetLufs,
    config.truePeakLimitDbtp,
    config.f0LockMaxDriftHz,
    config.enableDeEsser,
  ]);
}

/**
 * Synthesizes the queue strictly one chunk at a time (PenguinCut §3 concurrency = 1)
 * against the immutable anchor. Returns the mastered queue and its stitched preview
 * waveform, or null when cancelled (for example, the anchor or a mastering setting
 * changed while it ran), in which case nothing more is published.
 */
export async function runSynthesisQueue(
  chunks: NormalizedScriptChunk[],
  anchor: CanonicalAnchor,
  config: PipelineConfig,
  pool: SharedChunkBufferPool,
  hooks: SynthesisQueueHooks
): Promise<{ chunks: NormalizedScriptChunk[]; waveform: number[] } | null> {
  const yieldMs = hooks.yieldMs ?? 25;
  const updated: NormalizedScriptChunk[] = chunks.map((c) => ({
    ...c,
    status: 'pending',
    pcm: undefined,
    metrics: undefined,
    errorMessage: undefined,
  }));
  hooks.onUpdate([...updated], 0);

  for (let i = 0; i < updated.length; i++) {
    updated[i] = { ...updated[i], status: 'synthesizing' };
    hooks.onUpdate([...updated], Math.round((i / updated.length) * 100));

    // Yield so the UI stays responsive between deterministic synthesis chunks.
    await new Promise((r) => setTimeout(r, yieldMs));
    if (hooks.isCancelled()) return null;

    try {
      const { pcm, metrics } = synthesizeZeroDriftChunk(updated[i], anchor, config, pool);
      updated[i] = { ...updated[i], status: 'mastered', pcm, metrics };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Synthesis chunk error';
      updated[i] = { ...updated[i], status: 'error', errorMessage: msg };
      hooks.onChunkError?.(i, msg);
    }
    hooks.onUpdate([...updated], Math.round(((i + 1) / updated.length) * 100));
  }

  const stitched = stitchChunksWithCrossfadeAndRoomTone(
    updated,
    TARGET_SAMPLE_RATE,
    config.crossfadeMs,
    config.comfortNoiseDbfs
  );
  return { chunks: updated, waveform: computeWaveformPeaks(stitched.pcm, 160) };
}
