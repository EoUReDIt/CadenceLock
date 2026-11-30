export type SynthesisArchitecture = 'golden_narrator_vc' | 'stateless_anchored_tts';
export type InferenceTier = 'webgpu_browser' | 'local_daemon' | 'wasm_simd' | 'cloud_byok';
export type ExportProfile =
  | 'desktop_m4b_256k'
  | 'mobile_m4a_128k'
  | 'standard_mp4_192k'
  | 'universal_mp3_192k'
  | 'lossless_wav_opfs';
export type MasteringTarget = 'audiobook_18lufs' | 'podcast_16lufs';
export type ReferenceCleaningMode = 'speaking_isolation' | 'preserve_expressive';

export interface PipelineConfig {
  architecture: SynthesisArchitecture;
  inferenceTier: InferenceTier;
  exportProfile: ExportProfile;
  masteringTarget: MasteringTarget;
  cleaningMode: ReferenceCleaningMode;
  targetLufs: number;
  truePeakLimitDbtp: number;
  f0LockMaxDriftHz: number;
  crossfadeMs: number;
  comfortNoiseDbfs: number;
  enableDeEsser: boolean;
  backpressureThreshold: number;
  localDaemonUrl: string;
}

export interface CanonicalAnchor {
  id: string;
  sourceName: string;
  sourceStyle: 'uploaded' | 'recorded' | 'clean' | 'noisy' | 'singing';
  originalDurationSec: number;
  anchorDurationSec: number;
  sliceStartSec: number;
  sampleRate: number;
  pcm: Float32Array;
  rawPreviewPcm: Float32Array;
  vadSpeechRatio: number;
  estimatedSnrDb: number;
  reverbReductionDb: number;
  medianF0Hz: number;
  f0IqrHz: number;
  timbreEmbedding: Float32Array;
  waveformPeaks: number[];
  extractedAt: string;
}

export interface ChunkSynthesisMetrics {
  measuredF0Hz: number;
  f0DriftHz: number;
  measuredLufs: number;
  truePeakDbtp: number;
  cosineSimilarity: number;
  estimatedWpm: number;
  durationSec: number;
  processingMs: number;
}

export interface NormalizedScriptChunk {
  id: string;
  index: number;
  chapterIndex: number;
  chapterTitle: string;
  rawText: string;
  normalizedText: string;
  pauseAfterMs: number;
  wordCount: number;
  status: 'pending' | 'synthesizing' | 'mastered' | 'error';
  pcm?: Float32Array;
  metrics?: ChunkSynthesisMetrics;
  errorMessage?: string;
}

export interface BufferPoolStats {
  maxCapacitySamples: number;
  workspaceBytes: number;
  activeBorrows: number;
  totalBorrows: number;
  audioDataOpened: number;
  audioDataClosed: number;
  leakedHandles: number;
  stallRecoveries: number;
}

export interface ExportChapterMarker {
  title: string;
  startSec: number;
  endSec: number;
}

export interface ExportResult {
  fileName: string;
  format: 'm4b' | 'm4a' | 'mp4' | 'mp3' | 'wav';
  codec: string;
  bitrateKbps: number;
  sampleRate: number;
  durationSec: number;
  bytesWritten: number;
  usedOpfs: boolean;
  opfsPath: string | null;
  peakEncodeQueueSize: number;
  backpressurePauses: number;
  fallbackTriggered: boolean;
  fallbackReason?: string;
  chapters: ExportChapterMarker[];
  /** True when the chapter list was written into the container (`.m4b` udta/chpl). */
  chaptersEmbedded?: boolean;
  /** Why chapters could not be embedded, when chaptersEmbedded is false for an `.m4b`. */
  chapterWarning?: string;
  downloadUrl: string;
  blob: Blob;
  exportedAt: string;
}

export interface DriftCheckSample {
  chunkNumber: number;
  sourceVariant: string;
  cosineSimilarity: number;
  f0MedianHz: number;
  f0DriftHz: number;
  wpm: number;
  lufs: number;
  passed: boolean;
}

export interface VoiceDriftVerificationReport {
  ranAt: string;
  passed: boolean;
  totalChunksTested: number;
  anchorF0Hz: number;
  chunk1Similarity: number;
  finalChunkSimilarity: number;
  identityDriftPct: number;
  maxF0DriftHz: number;
  maxLufsDeviation: number;
  maxWpmShiftPct: number;
  gates: {
    name: string;
    threshold: string;
    measured: string;
    passed: boolean;
  }[];
  samples: DriftCheckSample[];
}

export interface FallbackVerificationReport {
  ranAt: string;
  passed: boolean;
  cyclesTested: number;
  leakedHandles: number;
  stallTimeoutMs: number;
  stallRecoveredCleanly: boolean;
  fallbackCodecUsed: string;
  outputIntegrityValid: boolean;
  outputBytes: number;
  gates: {
    name: string;
    threshold: string;
    measured: string;
    passed: boolean;
  }[];
}

export type DecisionCardId =
  | 'synthesis_architecture'
  | 'inference_tier'
  | 'encoding_target'
  | 'mastering_profile'
  | 'reference_cleaning';

export interface DecisionOption {
  value: string;
  label: string;
  summary: string;
  specs: string;
  recommended?: boolean;
}

export interface DecisionCardDefinition {
  id: DecisionCardId;
  stepRef: string;
  title: string;
  rationale: string;
  options: DecisionOption[];
}

export interface ActionableStep {
  id: string;
  phase: 1 | 2 | 3;
  phaseLabel: string;
  title: string;
  penguinCutParallel: string;
  modulePath: string;
  deliverable: string;
  implemented: boolean;
  verified: boolean;
}

export type BugSeverity = 'Critical' | 'High' | 'Moderate';

export interface CriticalBugItem {
  id: string;
  title: string;
  severity: BugSeverity;
  stage: string;
  symptom: string;
  rootCause: string;
  fixSummary: string;
  moduleRef: string;
  codeSolution: string;
  guardActive: boolean;
}

export interface RuntimeDiagnosticEvent {
  id: string;
  timestamp: string;
  severity: BugSeverity;
  stage: string;
  message: string;
  suggestedFix: string;
}
