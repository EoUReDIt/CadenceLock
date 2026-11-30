import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BufferPoolStats,
  CanonicalAnchor,
  ExportResult,
  NormalizedScriptChunk,
  PipelineConfig,
  RuntimeDiagnosticEvent,
} from '../engine/types';
import { sharedAudioPool } from '../engine/bufferPool';
import {
  DEFAULT_SAMPLE_MANUSCRIPT,
  invalidateSynthesizedChunks,
  parseManuscriptToChunks,
} from '../engine/scriptNormalizer';
import { runSynthesisQueue, synthesisConfigKey } from '../engine/synthesisQueue';

/**
 * Narration session state (manuscript, chunk queue, synthesis run and last export).
 * It lives in App rather than the studio view, so a synthesis run keeps going and its
 * results survive switching workspace tabs (the studio unmounts when hidden).
 *
 * Any change to the anchor or to a setting that alters rendered audio invalidates the
 * queue and cancels a run in flight, so audio from a previous voice or mastering setup
 * is never shown as mastered or exported.
 */
export function useSynthesisSession(
  config: PipelineConfig,
  anchor: CanonicalAnchor | null,
  onDiagnosticEvent: (event: RuntimeDiagnosticEvent) => void
) {
  const [manuscript, setManuscript] = useState(DEFAULT_SAMPLE_MANUSCRIPT);
  const [chunks, setChunks] = useState<NormalizedScriptChunk[]>(() =>
    parseManuscriptToChunks(DEFAULT_SAMPLE_MANUSCRIPT)
  );
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [synthProgress, setSynthProgress] = useState(0);
  const [masteredWaveform, setMasteredWaveform] = useState<number[]>([]);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [poolStats, setPoolStats] = useState<BufferPoolStats>(() => sharedAudioPool.getStats());
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Incremented on every invalidation; a run only publishes while its generation is current.
  const generationRef = useRef(0);
  const runningRef = useRef(false);

  // Invalidate when the voice or an audio-affecting setting changes.
  const audioKey = `${anchor?.id ?? ''}|${synthesisConfigKey(config)}`;
  const audioKeyRef = useRef(audioKey);
  const hadAnchorRef = useRef(anchor !== null);
  useEffect(() => {
    if (audioKeyRef.current === audioKey) return;
    audioKeyRef.current = audioKey;
    const hadAnchor = hadAnchorRef.current;
    hadAnchorRef.current = anchor !== null;
    if (!hadAnchor) return; // first default anchor: nothing synthesized yet
    generationRef.current += 1;
    if (runningRef.current) {
      runningRef.current = false;
      setIsSynthesizing(false);
      setStatusMessage('Synthesis stopped: the voice or mastering settings changed. Synthesize again to use them.');
    }
    setChunks((prev) => invalidateSynthesizedChunks(prev));
    setExportResult(null);
    setMasteredWaveform([]);
    setSynthProgress(0);
  }, [audioKey, anchor]);

  // Each export holds a Blob URL to the full audiobook; release it when replaced.
  useEffect(() => {
    const url = exportResult?.downloadUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [exportResult]);

  const normalizeManuscript = useCallback(() => {
    if (isSynthesizing) return;
    const parsed = parseManuscriptToChunks(manuscript);
    setChunks(parsed);
    setExportResult(null);
    setMasteredWaveform([]);
    setStatusMessage(
      `Parsed manuscript into ${parsed.length} deterministic chunks with abbreviation & number expansions.`
    );
  }, [isSynthesizing, manuscript]);

  const synthesizeAll = useCallback(async () => {
    if (!anchor || chunks.length === 0 || isSynthesizing) return;
    const generation = ++generationRef.current;
    const isCurrent = () => generationRef.current === generation;
    runningRef.current = true;
    setIsSynthesizing(true);
    setSynthProgress(0);
    setExportResult(null);
    setStatusMessage(null);

    const result = await runSynthesisQueue(chunks, anchor, config, sharedAudioPool, {
      isCancelled: () => !isCurrent(),
      onUpdate: (next, pct) => {
        if (!isCurrent()) return;
        setChunks(next);
        setSynthProgress(pct);
        setPoolStats(sharedAudioPool.getStats());
      },
      onChunkError: (i, msg) => {
        onDiagnosticEvent({
          id: `diag-${Date.now()}-${i}`,
          timestamp: new Date().toLocaleTimeString(),
          severity: 'Critical',
          stage: 'Stage 2 · Stateless Synthesis',
          message: `Chunk #${i + 1} synthesis failed: ${msg}`,
          suggestedFix: 'Verify chunk word count stays within 30-second pooled buffer capacity.',
        });
      },
    });

    if (!result || !isCurrent()) return; // cancelled: an invalidation already reset the state
    setMasteredWaveform(result.waveform);
    runningRef.current = false;
    setIsSynthesizing(false);
    setStatusMessage(
      `Synthesized & mastered ${result.chunks.filter((c) => c.status === 'mastered').length} chunks strictly against Canonical Anchor (${anchor.medianF0Hz} Hz).`
    );
  }, [anchor, chunks, config, isSynthesizing, onDiagnosticEvent]);

  return {
    manuscript,
    setManuscript,
    chunks,
    isSynthesizing,
    synthProgress,
    masteredWaveform,
    exportResult,
    setExportResult,
    poolStats,
    setPoolStats,
    statusMessage,
    setStatusMessage,
    normalizeManuscript,
    synthesizeAll,
  };
}

export type SynthesisSession = ReturnType<typeof useSynthesisSession>;
