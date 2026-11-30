import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileAudio,
  Mic,
  Pause,
  Play,
  Sliders,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';
import type {
  BufferPoolStats,
  CanonicalAnchor,
  ExportProfile,
  ExportResult,
  NormalizedScriptChunk,
  PipelineConfig,
  RuntimeDiagnosticEvent,
} from '../engine/types';
import {
  buildCanonicalAnchorFromPcm,
  computeWaveformPeaks,
  encodePcmToWavBlob,
  extractAnchorFromFile,
  generateDemoReferenceVoice,
  stitchChunksWithCrossfadeAndRoomTone,
  synthesizeZeroDriftChunk,
  TARGET_SAMPLE_RATE,
} from '../engine/dsp';
import {
  DEFAULT_SAMPLE_MANUSCRIPT,
  invalidateSynthesizedChunks,
  parseManuscriptToChunks,
} from '../engine/scriptNormalizer';
import { sharedAudioPool } from '../engine/bufferPool';
import {
  exportAudiobookStream,
  probeBrowserAudioCapabilities,
  type EncoderCapabilityProbe,
} from '../engine/audioExporter';
import { WaveformCanvas } from './WaveformCanvas';

interface NarrationStudioViewProps {
  config: PipelineConfig;
  anchor: CanonicalAnchor | null;
  onAnchorChange: (anchor: CanonicalAnchor) => void;
  onSelectExportProfile: (profile: ExportProfile) => void;
  onDiagnosticEvent: (event: RuntimeDiagnosticEvent) => void;
  onOpenDecisions: () => void;
}

const EXPORT_FORMAT_OPTIONS: { profile: ExportProfile; label: string; buttonLabel: string }[] = [
  { profile: 'desktop_m4b_256k', label: '.m4b', buttonLabel: '.m4b Audiobook' },
  { profile: 'standard_mp4_192k', label: '.mp4', buttonLabel: '.mp4 Audio' },
  { profile: 'universal_mp3_192k', label: '.mp3', buttonLabel: '.mp3 Audio' },
  { profile: 'mobile_m4a_128k', label: '.m4a', buttonLabel: '.m4a Draft' },
  { profile: 'lossless_wav_opfs', label: '.wav', buttonLabel: '.wav Master' },
];

export function NarrationStudioView({
  config,
  anchor,
  onAnchorChange,
  onSelectExportProfile,
  onDiagnosticEvent,
  onOpenDecisions,
}: NarrationStudioViewProps) {
  const [manuscript, setManuscript] = useState(DEFAULT_SAMPLE_MANUSCRIPT);
  const [chunks, setChunks] = useState<NormalizedScriptChunk[]>(() =>
    parseManuscriptToChunks(DEFAULT_SAMPLE_MANUSCRIPT)
  );
  const [isExtracting, setIsExtracting] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [synthProgress, setSynthProgress] = useState(0);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [liveQueueDepth, setLiveQueueDepth] = useState(0);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [masteredWaveform, setMasteredWaveform] = useState<number[]>([]);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [poolStats, setPoolStats] = useState<BufferPoolStats>(() => sharedAudioPool.getStats());
  const [caps, setCaps] = useState<EncoderCapabilityProbe | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  const playbackUrlRef = useRef<string | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    void probeBrowserAudioCapabilities().then(setCaps);
  }, []);

  // Audio synthesized against a previous anchor must not stay "mastered" or be exported
  // under a new voice: reset the queue whenever the Canonical Anchor is replaced.
  const anchorIdRef = useRef<string | undefined>(anchor?.id);
  useEffect(() => {
    if (anchorIdRef.current === anchor?.id) return;
    const hadAnchor = anchorIdRef.current !== undefined;
    anchorIdRef.current = anchor?.id;
    if (!hadAnchor) return;
    setChunks((prev) => invalidateSynthesizedChunks(prev));
    setExportResult(null);
    setMasteredWaveform([]);
    setSynthProgress(0);
  }, [anchor?.id]);

  // Each export holds a Blob URL to the full audiobook; release it when replaced or unmounted.
  useEffect(() => {
    const url = exportResult?.downloadUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [exportResult]);

  // Release playback blob URLs and any live microphone capture when leaving the studio.
  useEffect(() => {
    return () => {
      audioPlayerRef.current?.pause();
      if (playbackUrlRef.current) URL.revokeObjectURL(playbackUrlRef.current);
      playbackUrlRef.current = null;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      }
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    };
  }, []);

  // Initialize default clean studio canonical anchor on first mount if empty
  useEffect(() => {
    if (!anchor) {
      const demo = generateDemoReferenceVoice('clean', TARGET_SAMPLE_RATE);
      const built = buildCanonicalAnchorFromPcm(
        demo.pcm,
        TARGET_SAMPLE_RATE,
        demo.fileName,
        'clean',
        config.cleaningMode
      );
      onAnchorChange(built);
    }
  }, [anchor, config.cleaningMode, onAnchorChange]);

  const releasePlaybackUrl = () => {
    if (playbackUrlRef.current) {
      URL.revokeObjectURL(playbackUrlRef.current);
      playbackUrlRef.current = null;
    }
  };

  const stopPlayback = () => {
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current.currentTime = 0;
    }
    releasePlaybackUrl();
    setPlayingId(null);
  };

  const playPcmBuffer = (id: string, pcm: Float32Array, sampleRate = TARGET_SAMPLE_RATE) => {
    if (playingId === id) {
      stopPlayback();
      return;
    }
    stopPlayback();
    const blob = encodePcmToWavBlob(pcm, sampleRate);
    const url = URL.createObjectURL(blob);
    playbackUrlRef.current = url;
    const audio = new Audio(url);
    audioPlayerRef.current = audio;
    setPlayingId(id);
    const finish = () => {
      // Ignore late events from a player that has since been replaced.
      if (audioPlayerRef.current !== audio) return;
      setPlayingId(null);
      releasePlaybackUrl();
    };
    audio.onended = finish;
    audio.onerror = finish;
    void audio.play();
  };

  const handleLoadDemoReference = (style: 'clean' | 'noisy' | 'singing') => {
    setIsExtracting(true);
    setStatusMessage(null);
    setTimeout(() => {
      try {
        const demo = generateDemoReferenceVoice(style, TARGET_SAMPLE_RATE);
        const built = buildCanonicalAnchorFromPcm(
          demo.pcm,
          TARGET_SAMPLE_RATE,
          demo.fileName,
          style,
          config.cleaningMode
        );
        onAnchorChange(built);
        setStatusMessage(
          `Extracted ${built.anchorDurationSec}s clean Canonical Anchor from ${demo.fileName} (VAD ${(built.vadSpeechRatio * 100).toFixed(0)}%, F0 ${built.medianF0Hz} Hz).`
        );
      } finally {
        setIsExtracting(false);
      }
    }, 20);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsExtracting(true);
    setStatusMessage(null);
    try {
      const built = await extractAnchorFromFile(file, config.cleaningMode);
      onAnchorChange(built);
      setStatusMessage(
        `${built.probedBytes < file.size ? 'Byte-sliced' : 'Decoded'} ${file.name} (${(built.probedBytes / (1024 * 1024)).toFixed(2)} MB ${built.probedBytes < file.size ? 'probe' : 'read'}) → ${built.anchorDurationSec}s Canonical Anchor.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to decode uploaded audio file.';
      setStatusMessage(msg);
      onDiagnosticEvent({
        id: `diag-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString(),
        severity: 'High',
        stage: 'Stage 1 · Reference Extraction',
        message: `File decode failed for ${file.name}: ${msg}`,
        suggestedFix:
          'Upload a standard WAV, MP3, M4A, or WebM speech recording, or use the built-in acoustic stress presets.',
      });
    } finally {
      setIsExtracting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleToggleMicRecord = async () => {
    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      recordedChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
        setIsExtracting(true);
        try {
          const blob = new Blob(recordedChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
          const file = new File([blob], `mic_reference_${Date.now()}.webm`, { type: blob.type });
          const built = await extractAnchorFromFile(file, config.cleaningMode);
          built.sourceStyle = 'recorded';
          onAnchorChange(built);
          setStatusMessage(
            `Recorded and isolated ${built.anchorDurationSec}s Canonical Anchor (F0 ${built.medianF0Hz} Hz, SNR ${built.estimatedSnrDb} dB).`
          );
        } catch (err) {
          onDiagnosticEvent({
            id: `diag-${Date.now()}`,
            timestamp: new Date().toLocaleTimeString(),
            severity: 'High',
            stage: 'Stage 1 · Microphone Extraction',
            message: err instanceof Error ? err.message : 'Failed to decode microphone clip.',
            suggestedFix: 'Record at least 3 seconds of clear speech before stopping.',
          });
        } finally {
          setIsExtracting(false);
        }
      };

      recorder.start();
      setIsRecording(true);
      setStatusMessage('Recording voice reference... speak naturally for 5–12 seconds, then click Stop.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Microphone access denied.';
      setStatusMessage(msg);
      onDiagnosticEvent({
        id: `diag-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString(),
        severity: 'Moderate',
        stage: 'Stage 1 · Microphone Capture',
        message: `Microphone capture unavailable: ${msg}`,
        suggestedFix: 'Grant browser microphone permission or upload an audio file instead.',
      });
    }
  };

  const handleNormalizeScript = () => {
    // The synthesis loop rewrites `chunks` after every chunk; re-parsing mid-run would be
    // silently overwritten by the old script, so wait for synthesis to finish.
    if (isSynthesizing) return;
    const parsed = parseManuscriptToChunks(manuscript);
    setChunks(parsed);
    setExportResult(null);
    setMasteredWaveform([]);
    setStatusMessage(
      `Parsed manuscript into ${parsed.length} deterministic chunks with abbreviation & number expansions.`
    );
  };

  const handleSynthesizeAll = async () => {
    // A recording or extraction in flight would swap the anchor mid-run; wait for it.
    if (!anchor || chunks.length === 0 || isRecording || isExtracting) return;
    setIsSynthesizing(true);
    setSynthProgress(0);
    setExportResult(null);
    setStatusMessage(null);

    const updated = chunks.map((c) => ({ ...c, status: 'pending' as NormalizedScriptChunk['status'] }));
    setChunks(updated);

    // Strict concurrency = 1 (PenguinCut §3 VRAM & Buffer Discipline)
    for (let i = 0; i < updated.length; i++) {
      updated[i] = { ...updated[i], status: 'synthesizing' };
      setChunks([...updated]);

      // Yield briefly to keep UI responsive between deterministic synthesis chunks
      await new Promise((r) => setTimeout(r, 25));

      try {
        const { pcm, metrics } = synthesizeZeroDriftChunk(
          updated[i],
          anchor,
          config,
          sharedAudioPool
        );
        updated[i] = {
          ...updated[i],
          status: 'mastered',
          pcm,
          metrics,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Synthesis chunk error';
        updated[i] = {
          ...updated[i],
          status: 'error',
          errorMessage: msg,
        };
        onDiagnosticEvent({
          id: `diag-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString(),
          severity: 'Critical',
          stage: 'Stage 2 · Stateless Synthesis',
          message: `Chunk #${i + 1} synthesis failed: ${msg}`,
          suggestedFix: 'Verify chunk word count stays within 30-second pooled buffer capacity.',
        });
      }

      setPoolStats(sharedAudioPool.getStats());
      setSynthProgress(Math.round(((i + 1) / updated.length) * 100));
      setChunks([...updated]);
    }

    // Build stitched preview waveform
    const stitched = stitchChunksWithCrossfadeAndRoomTone(
      updated,
      TARGET_SAMPLE_RATE,
      config.crossfadeMs,
      config.comfortNoiseDbfs
    );
    setMasteredWaveform(computeWaveformPeaks(stitched.pcm, 160));
    setIsSynthesizing(false);
    setStatusMessage(
      `Synthesized & mastered ${updated.filter((c) => c.status === 'mastered').length} chunks strictly against Canonical Anchor (${anchor.medianF0Hz} Hz).`
    );
  };

  const handleExportAudiobook = async () => {
    if (isSynthesizing) return;
    const masteredChunks = chunks.filter((c) => c.status === 'mastered' && c.pcm);
    if (masteredChunks.length === 0) return;

    setIsExporting(true);
    setExportProgress(5);
    setLiveQueueDepth(0);

    try {
      const { pcm, chapters } = stitchChunksWithCrossfadeAndRoomTone(
        masteredChunks,
        TARGET_SAMPLE_RATE,
        config.crossfadeMs,
        config.comfortNoiseDbfs
      );

      const res = await exportAudiobookStream(
        pcm,
        chapters,
        config,
        sharedAudioPool,
        (pct, qDepth) => {
          setExportProgress(pct);
          setLiveQueueDepth(qDepth);
        }
      );

      setExportResult(res);
      setPoolStats(sharedAudioPool.getStats());

      if (res.fallbackTriggered && res.fallbackReason) {
        onDiagnosticEvent({
          id: `diag-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString(),
          severity: 'High',
          stage: 'Stage 4 · WebCodecs AudioEncoder Fallback',
          message: res.fallbackReason,
          suggestedFix:
            'Automatic fallback to lossless OPFS PCM WAV completed cleanly with zero dropped audio.',
        });
      }
      if (res.chapterWarning) {
        onDiagnosticEvent({
          id: `diag-${Date.now()}-chapters`,
          timestamp: new Date().toLocaleTimeString(),
          severity: 'Moderate',
          stage: 'Stage 4 · Chapter Markers',
          message: res.chapterWarning,
          suggestedFix: 'The audio exported correctly; re-export, or add chapters with an external tagger.',
        });
      }
      setStatusMessage(
        `Exported ${res.fileName} (${(res.bytesWritten / 1024).toFixed(1)} KB, ${res.chapters.length} chapter markers${res.chaptersEmbedded ? ' embedded' : ''}${res.usedOpfs ? ', written to OPFS' : ''}).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export stream failed';
      setStatusMessage(msg);
      onDiagnosticEvent({
        id: `diag-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString(),
        severity: 'Critical',
        stage: 'Stage 4 · Audiobook Export',
        message: msg,
        suggestedFix: 'Select Lossless PCM .wav fallback profile in Decisions & Approvals.',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const masteredCount = chunks.filter((c) => c.status === 'mastered').length;
  const avgSimilarity =
    masteredCount > 0
      ? chunks.reduce((acc, c) => acc + (c.metrics?.cosineSimilarity ?? 0), 0) / masteredCount
      : null;
  const maxDriftHz =
    masteredCount > 0
      ? Math.max(...chunks.map((c) => Math.abs(c.metrics?.f0DriftHz ?? 0)))
      : null;

  return (
    <div className="space-y-8">
      {/* Studio Overview Strip */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between pb-6 border-b border-slate-200">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-xs font-medium text-slate-500">
            {config.architecture === 'golden_narrator_vc'
              ? 'Architecture A: Golden Narrator + Voice Conversion'
              : 'Architecture B: Stateless Reference-Anchored TTS'}{' '}
            · Target {config.targetLufs} LUFS · Queue Cap {config.backpressureThreshold}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Zero-Drift Voice Cloning Narration Studio
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Extract an immutable 8–15s Canonical Anchor, normalize chapters on CPU, synthesize stateless chunks inside a reused 48 kHz buffer pool, and stream-mux directly to OPFS.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenDecisions}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sliders className="w-4 h-4" />
            <span>Configure Decisions</span>
          </button>
          <button
            type="button"
            onClick={handleSynthesizeAll}
            disabled={isSynthesizing || isRecording || isExtracting || !anchor || chunks.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-4 h-4" />
            <span>{isSynthesizing ? `Synthesizing ${synthProgress}%` : 'Synthesize Narration'}</span>
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="px-4 py-3 bg-white border border-slate-200 rounded-lg flex items-center justify-between gap-4 text-sm text-slate-700">
          <span>{statusMessage}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-xs font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Stage 1 & Stage 2 Side-by-Side Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Stage 1: Byte-Sliced Reference Extraction & Canonical Anchor */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs text-slate-500">Stage 1 · File.slice() + VAD + De-Reverb</p>
                <h2 className="mt-0.5 text-lg font-semibold text-slate-900">
                  Canonical Voice Anchor
                </h2>
              </div>

              {anchor && (
                <button
                  type="button"
                  onClick={() => playPcmBuffer('anchor', anchor.pcm, anchor.sampleRate)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {playingId === 'anchor' ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      <span>Stop</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Audition Anchor</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Source Input Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,video/*"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isExtracting || isSynthesizing}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Audio / Video</span>
              </button>

              <button
                type="button"
                onClick={handleToggleMicRecord}
                disabled={isExtracting || isSynthesizing}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                  isRecording
                    ? 'bg-red-700 text-white border-red-700 hover:bg-red-800'
                    : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {isRecording ? (
                  <>
                    <Square className="w-3.5 h-3.5" />
                    <span>Stop Recording</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-3.5 h-3.5" />
                    <span>Record Mic</span>
                  </>
                )}
              </button>
            </div>

            {/* Acoustic Stress Presets */}
            <div className="pt-1">
              <p className="text-xs text-slate-500 mb-2">
                Or test VAD + pre-cleaning against built-in acoustic inputs:
              </p>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'clean', label: 'Studio Voice' },
                    { id: 'noisy', label: 'Noisy Memo' },
                    { id: 'singing', label: 'Singing Clip' },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={isExtracting || isSynthesizing}
                    onClick={() => handleLoadDemoReference(preset.id)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap truncate cursor-pointer ${
                      anchor?.sourceStyle === preset.id
                        ? 'border-blue-700 bg-blue-50 text-blue-800'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Canonical Anchor Waveform + Extracted Metrics */}
            {anchor && (
              <div className="space-y-4 pt-2 border-t border-slate-200">
                <WaveformCanvas
                  peaks={anchor.waveformPeaks}
                  height={76}
                  accentColor="#1D4ED8"
                  label={`${anchor.sourceName} · Clean Window ${anchor.sliceStartSec}s–${(anchor.sliceStartSec + anchor.anchorDurationSec).toFixed(1)}s`}
                />

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                  <div>
                    <p className="text-xs text-slate-500">Baseline F0</p>
                    <p className="text-sm font-mono font-semibold tabular-nums text-slate-900">
                      {anchor.medianF0Hz} Hz
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">VAD Speech</p>
                    <p className="text-sm font-mono font-semibold tabular-nums text-slate-900">
                      {(anchor.vadSpeechRatio * 100).toFixed(0)}%
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Post-Clean SNR</p>
                    <p className="text-sm font-mono font-semibold tabular-nums text-slate-900">
                      {anchor.estimatedSnrDb} dB
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Reverb Cut</p>
                    <p className="text-sm font-mono font-semibold tabular-nums text-slate-900">
                      -{anchor.reverbReductionDb} dB
                    </p>
                  </div>
                </div>

                {/* 16-band Timbre Centroid Spectrum Visualization */}
                <div className="pt-2 border-t border-slate-200">
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5">
                    <span>Immutable 16-Band Timbre Centroid</span>
                    <span className="font-mono tabular-nums">IQR ±{anchor.f0IqrHz} Hz</span>
                  </div>
                  <div className="h-10 flex items-end gap-1">
                    {Array.from(anchor.timbreEmbedding).map((val, idx) => (
                      <div
                        key={idx}
                        className="flex-1 bg-slate-800/80 rounded-t-xs"
                        style={{ height: `${Math.max(10, Math.min(100, val * 260))}%` }}
                        title={`Band ${idx + 1}: ${val.toFixed(3)}`}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Stage 2: CPU Script Normalization & Chapter Parser */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-4">
          <div className="space-y-3 flex-1 flex flex-col">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <p className="text-xs text-slate-500">
                  Stage 2 · CPU Breath Boundary Splitter & Number Expansion
                </p>
                <h2 className="mt-0.5 text-lg font-semibold text-slate-900">
                  Narration Manuscript & Chapters
                </h2>
              </div>

              <button
                type="button"
                onClick={handleNormalizeScript}
                disabled={isSynthesizing}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Normalize & Parse Chunks
              </button>
            </div>

            <textarea
              value={manuscript}
              onChange={(e) => setManuscript(e.target.value)}
              rows={9}
              aria-label="Audiobook narration manuscript"
              className="w-full flex-1 min-h-[200px] p-3.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600 leading-relaxed resize-y"
              placeholder="Paste chapters prefixed with # Chapter 1: Title..."
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-1">
              <span>
                {chunks.length} deterministic chunks ·{' '}
                {new Set(chunks.map((c) => c.chapterTitle)).size} chapters detected · Expands
                abbreviations (Dr., e.g.), units (kHz), and years automatically
              </span>
              <span className="font-mono tabular-nums text-slate-700">
                Pool: {(poolStats.workspaceBytes / (1024 * 1024)).toFixed(2)} MB fixed ·{' '}
                {poolStats.leakedHandles} leaks
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Stage 3: Zero-Drift Stateless Synthesis & Mastering Queue Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs text-slate-500">
              Stage 3 · Stateless Anchor Conditioning + YIN F0 Lock + EBU R128 Bus
            </p>
            <h2 className="mt-0.5 text-lg font-semibold text-slate-900">
              Deterministic Chunk Synthesis Queue
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono tabular-nums text-slate-600">
            <span>
              Mastered: <strong className="text-slate-900">{masteredCount}/{chunks.length}</strong>
            </span>
            {avgSimilarity !== null && (
              <span>
                Mean Sim:{' '}
                <strong className={avgSimilarity >= 0.85 ? 'text-emerald-700' : 'text-amber-700'}>
                  {avgSimilarity.toFixed(4)}
                </strong>
              </span>
            )}
            {maxDriftHz !== null && (
              <span>
                Max F0 Drift:{' '}
                <strong className={maxDriftHz <= 8 ? 'text-emerald-700' : 'text-red-700'}>
                  ±{maxDriftHz.toFixed(2)} Hz
                </strong>
              </span>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-5 w-14">#</th>
                <th className="py-3 px-4">Normalized Spoken Text & Pause Cue</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Sim</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">F0 / Drift</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">LUFS / Peak</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">State</th>
                <th className="py-3 px-5 text-right w-20">Audio</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {chunks.map((chunk) => (
                <tr key={chunk.id} className="hover:bg-slate-50/60 transition-colors">
                  <td className="py-3 px-5 font-mono text-xs text-slate-500 tabular-nums align-top">
                    {String(chunk.index + 1).padStart(2, '0')}
                  </td>
                  <td className="py-3 px-4 align-top max-w-xl">
                    <p className="text-slate-900 leading-snug">{chunk.normalizedText}</p>
                    <p className="text-xs text-slate-500 mt-1">
                      {chunk.chapterTitle} · Pause {chunk.pauseAfterMs} ms · {chunk.wordCount} words
                    </p>
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs tabular-nums align-top text-slate-800">
                    {chunk.metrics ? chunk.metrics.cosineSimilarity.toFixed(4) : '—'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs tabular-nums align-top text-slate-700 whitespace-nowrap">
                    {chunk.metrics
                      ? `${chunk.metrics.measuredF0Hz} Hz (${chunk.metrics.f0DriftHz >= 0 ? '+' : ''}${chunk.metrics.f0DriftHz})`
                      : '—'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs tabular-nums align-top text-slate-700 whitespace-nowrap">
                    {chunk.metrics
                      ? `${chunk.metrics.measuredLufs} / ${chunk.metrics.truePeakDbtp} dB`
                      : '—'}
                  </td>
                  <td className="py-3 px-4 text-right text-xs font-medium align-top whitespace-nowrap">
                    {chunk.status === 'mastered' ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Mastered</span>
                      </span>
                    ) : chunk.status === 'synthesizing' ? (
                      <span className="text-blue-700">Processing...</span>
                    ) : chunk.status === 'error' ? (
                      <span className="text-red-700">Error</span>
                    ) : (
                      <span className="text-slate-400">Queued</span>
                    )}
                  </td>
                  <td className="py-3 px-5 text-right align-top">
                    <button
                      type="button"
                      disabled={!chunk.pcm}
                      onClick={() => chunk.pcm && playPcmBuffer(chunk.id, chunk.pcm)}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition-colors cursor-pointer"
                      aria-label={`Play chunk ${chunk.index + 1}`}
                    >
                      {playingId === chunk.id ? (
                        <Pause className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Stage 4: Hardware AudioEncoder + Backpressure + OPFS mp4-muxer / MP3 / WAV Exporter */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <p className="text-xs text-slate-500">
              Stage 4 · WebCodecs AAC-LC (.m4b / .mp4 / .m4a), Client-Side LAME (.mp3), or Lossless PCM (.wav)
            </p>
            <h2 className="mt-0.5 text-lg font-semibold text-slate-900">
              Mastered Audiobook Stitching & Streaming Export
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div
              className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
              role="group"
              aria-label="Export file format"
            >
              {EXPORT_FORMAT_OPTIONS.map((opt) => (
                <button
                  key={opt.profile}
                  type="button"
                  onClick={() => onSelectExportProfile(opt.profile)}
                  className={`px-2.5 py-1.5 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    config.exportProfile === opt.profile
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleExportAudiobook}
              disabled={isExporting || isSynthesizing || masteredCount === 0}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
            >
              <FileAudio className="w-4 h-4" />
              <span>
                {isExporting
                  ? `Exporting ${exportProgress}%${liveQueueDepth > 0 ? ` (Queue ${liveQueueDepth})` : ''}`
                  : `Export ${EXPORT_FORMAT_OPTIONS.find((o) => o.profile === config.exportProfile)?.buttonLabel ?? '.m4b Audiobook'}`}
              </span>
            </button>
          </div>
        </div>

        {/* Probed Hardware Capabilities + Buffer Pool Readout */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 text-sm">
          <div>
            <p className="text-xs text-slate-500">WebCodecs AAC-LC Probe</p>
            <p className="mt-1 font-medium text-slate-900">
              {caps
                ? caps.aacSupported
                  ? 'Hardware / Native Supported'
                  : 'Unsupported → WAV Fallback'
                : 'Probing...'}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">OPFS Streaming Target</p>
            <p className="mt-1 font-medium text-slate-900">
              {caps
                ? caps.opfsAvailable
                  ? 'OPFS Writable Ready'
                  : 'In-Memory Blob Target'
                : 'Probing...'}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Stitching DSP Bus</p>
            <p className="mt-1 font-mono text-xs font-semibold tabular-nums text-slate-900">
              {config.crossfadeMs} ms equal-power · {config.comfortNoiseDbfs} dBFS bed
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">AudioData Surface Audit</p>
            <p className="mt-1 font-mono text-xs font-semibold tabular-nums text-emerald-700">
              {poolStats.audioDataClosed}/{poolStats.audioDataOpened} closed · {poolStats.leakedHandles} leaks
            </p>
          </div>
        </div>

        {masteredWaveform.length > 0 && (
          <WaveformCanvas
            peaks={masteredWaveform}
            height={72}
            accentColor="#0F172A"
            label={`Mastered Timeline Preview · ${config.targetLufs} LUFS · Equal-power crossfades + comfort room-tone`}
          />
        )}

        {exportResult && (
          <div className="pt-4 border-t border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900">{exportResult.fileName}</p>
              <p className="text-xs font-mono tabular-nums text-slate-600">
                {exportResult.codec} · {(exportResult.bytesWritten / 1024).toFixed(1)} KB ·{' '}
                {exportResult.durationSec}s · Peak Queue {exportResult.peakEncodeQueueSize}/
                {config.backpressureThreshold} · {exportResult.backpressurePauses} backpressure pauses
                {exportResult.opfsPath ? ` · ${exportResult.opfsPath}` : ''}
              </p>
              <p className="text-xs text-slate-500">
                Embedded Chapters:{' '}
                {exportResult.chapters
                  .map((ch) => `${ch.title} (${ch.startSec}s–${ch.endSec}s)`)
                  .join(' · ')}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <audio
                controls
                src={exportResult.downloadUrl}
                className="h-9 max-w-[260px]"
              />
              <a
                href={exportResult.downloadUrl}
                download={exportResult.fileName}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .{exportResult.format}</span>
              </a>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
