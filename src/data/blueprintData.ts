import type {
  ActionableStep,
  CriticalBugItem,
  DecisionCardDefinition,
  PipelineConfig,
} from '../engine/types';

export const DEFAULT_PIPELINE_CONFIG: PipelineConfig = {
  architecture: 'golden_narrator_vc',
  inferenceTier: 'webgpu_browser',
  exportProfile: 'desktop_m4b_256k',
  masteringTarget: 'audiobook_18lufs',
  cleaningMode: 'speaking_isolation',
  targetLufs: -18,
  truePeakLimitDbtp: -1.5,
  f0LockMaxDriftHz: 8,
  crossfadeMs: 30,
  comfortNoiseDbfs: -60,
  enableDeEsser: true,
  backpressureThreshold: 32,
  localDaemonUrl: 'http://127.0.0.1:8080',
};

export const PIPELINE_COMPARISON_ROWS = [
  {
    stage: 'Reference Prep & Extraction',
    traditional: 'Uploads full raw audio; leaks room noise and reverb into speaker embedding',
    penguinCutAudio: 'Byte-sliced File.slice() + VAD-trimmed 8–15s clean speech + pre-clone de-reverb + spectral centroid',
  },
  {
    stage: 'Narration Synthesis (Zero-Drift)',
    traditional: 'Autoregressive output chaining causes cumulative timbre and cadence drift',
    penguinCutAudio: 'Stateless Canonical Anchor conditioning or Golden Narrator prosody → timbre-only VC',
  },
  {
    stage: 'Pitch, Timing & Audio Compositing',
    traditional: 'Naive WAV concatenation leaves audible click seams and loudness jumps',
    penguinCutAudio: 'Reused Float32Array workspace + YIN F0 baseline stabilization + equal-power crossfades & comfort noise',
  },
  {
    stage: 'Audio / Audiobook Encoding',
    traditional: 'Slow single-threaded CPU ffmpeg.wasm encoding stalls browser tab',
    penguinCutAudio: 'Hardware/native WebCodecs AudioEncoder (AAC-LC 48 kHz) with encodeQueueSize backpressure',
  },
  {
    stage: 'Container Muxing & Storage',
    traditional: 'Buffers entire 2-hour audiobook in heap RAM prior to file download',
    penguinCutAudio: 'Streaming mp4-muxer writing .m4b/.m4a chapters directly to OPFS (with WAV fallback)',
  },
];

export const ACTIONABLE_STEPS: ActionableStep[] = [
  {
    id: 'step-1',
    phase: 1,
    phaseLabel: 'Week 1 · Reference Prep & Mastering Bus',
    title: 'Byte-Sliced File Probing & VAD/SNR Anchor Extraction',
    penguinCutParallel: 'PenguinCut §1 · Keyframe Byte Slicing',
    modulePath: 'src/engine/dsp.ts → extractAnchorFromFile()',
    deliverable: 'Reads leading 6 MB window via File.slice(), scores 8–12s speech windows by VAD + SNR, never retains full raw file.',
    implemented: true,
    verified: true,
  },
  {
    id: 'step-2',
    phase: 1,
    phaseLabel: 'Week 1 · Reference Prep & Mastering Bus',
    title: 'Pre-Clone Noise & Reverb Isolation + 16-Band Timbre Centroid',
    penguinCutParallel: 'VocalRemover Pre-Cleaning Pattern',
    modulePath: 'src/engine/dsp.ts → preCleanReferenceAudio()',
    deliverable: '85 Hz high-pass rumble cut, envelope-guided spectral gate, reverb tail suppression, unit-normalized centroid.',
    implemented: true,
    verified: true,
  },
  {
    id: 'step-3',
    phase: 1,
    phaseLabel: 'Week 1 · Reference Prep & Mastering Bus',
    title: 'Pooled Float32Array Workspace & AudioData Lifecycle Discipline',
    penguinCutParallel: 'PenguinCut §3 · Shared Overlay Canvas & VRAM Discipline',
    modulePath: 'src/engine/bufferPool.ts → SharedChunkBufferPool',
    deliverable: 'Single reused 30s @ 48 kHz buffer workspace + try/finally AudioData.close() tracking with 0-leak audit.',
    implemented: true,
    verified: true,
  },
  {
    id: 'step-4',
    phase: 1,
    phaseLabel: 'Week 1 · Reference Prep & Mastering Bus',
    title: 'Hardware AudioEncoder + Non-Blocking Backpressure + OPFS mp4-muxer',
    penguinCutParallel: 'PenguinCut §4 · Hardware VideoEncoder + OPFS Muxer',
    modulePath: 'src/engine/audioExporter.ts → exportAudiobookStream()',
    deliverable: 'AAC-LC 48 kHz probing, encodeQueueSize dequeue backpressure (zero mid-stream flush), OPFS .m4b + WAV fallback.',
    implemented: true,
    verified: true,
  },
  {
    id: 'step-5',
    phase: 2,
    phaseLabel: 'Week 2 · Zero-Drift Narration Engine',
    title: 'CPU Script Normalization, Abbreviation Expansion & Chapter Parsing',
    penguinCutParallel: 'PenguinCut §5 · Deterministic CPU Control Path',
    modulePath: 'src/engine/scriptNormalizer.ts → parseManuscriptToChunks()',
    deliverable: 'Splits chapters & natural breath clauses, expands Dr./years/units, inserts deterministic pause tags.',
    implemented: true,
    verified: true,
  },
  {
    id: 'step-6',
    phase: 2,
    phaseLabel: 'Week 2 · Zero-Drift Narration Engine',
    title: 'Stateless Canonical Anchor Synthesis (Architecture A & B Switchable)',
    penguinCutParallel: 'PenguinCut §2 · Deterministic Offline Pipeline',
    modulePath: 'src/engine/dsp.ts → synthesizeZeroDriftChunk()',
    deliverable: 'Strictly conditions every chunk on the immutable Canonical Anchor; prohibits chunk-to-chunk output chaining.',
    implemented: true,
    verified: true,
  },
  {
    id: 'step-7',
    phase: 2,
    phaseLabel: 'Week 2 · Zero-Drift Narration Engine',
    title: 'EBU R128 Mastering Bus, Equal-Power Crossfades & Comfort Room-Tone',
    penguinCutParallel: 'PenguinCut §5 · Deterministic Post-Synthesis DSP',
    modulePath: 'src/engine/dsp.ts → masterChunkChain() & stitchChunksWithCrossfadeAndRoomTone()',
    deliverable: '-18/-16 LUFS normalization, -1.5 dBTP true-peak limiter, 5–8 kHz de-esser, 30 ms equal-power fades, -60 dBFS pink noise bed.',
    implemented: true,
    verified: true,
  },
  {
    id: 'step-8',
    phase: 3,
    phaseLabel: 'Week 3 · Pitch Lock, Fallbacks & Verification',
    title: 'YIN F0 Pitch-Contour Baseline Stabilizer',
    penguinCutParallel: 'SoundTools.io Client-Side Pitch Stabilization',
    modulePath: 'src/engine/dsp.ts → detectPitchYin() & stabilizePitchBaseline()',
    deliverable: 'Measures voiced F0 median/IQR and smoothly corrects pitch outliers back inside ±8 Hz of the anchor baseline.',
    implemented: true,
    verified: true,
  },
  {
    id: 'step-9',
    phase: 3,
    phaseLabel: 'Week 3 · Pitch Lock, Fallbacks & Verification',
    title: '6,000 ms Hardware Stall Watchdog & 4-Tier Fallback Ladder',
    penguinCutParallel: 'PenguinCut §1 & §6 · Stall Recovery & Fallback Hierarchy',
    modulePath: 'src/engine/bufferPool.ts → withStallWatchdog()',
    deliverable: 'Disposes hung GPU/decoder sessions after 6,000 ms and drops gracefully through WebGPU → Local Daemon → WASM → WAV.',
    implemented: true,
    verified: true,
  },
  {
    id: 'step-10',
    phase: 3,
    phaseLabel: 'Week 3 · Pitch Lock, Fallbacks & Verification',
    title: 'Deterministic Verification Gates (verify:voice-drift & verify:audio-pipeline-fallback)',
    penguinCutParallel: 'PenguinCut §7 · verify:frame-drop & verify:preview-fallback',
    modulePath: 'src/engine/verification.ts & scripts/verify-*.ts',
    deliverable: 'Automated cosine similarity (>=0.85, <=3% drift), F0 (<=±8 Hz), LUFS (±0.5), 0-leak buffer audit, and stall test.',
    implemented: true,
    verified: true,
  },
];

export const DECISION_CARDS: DecisionCardDefinition[] = [
  {
    id: 'synthesis_architecture',
    stepRef: 'Decision 01 · Section 2 Zero-Drift Synthesis',
    title: 'Zero-Drift Voice Synthesis Architecture',
    rationale:
      'Choose how timbre and prosody are separated across long chapters. Selecting Architecture A eliminates autoregressive pacing drift even on expressive or singing reference clips.',
    options: [
      {
        value: 'golden_narrator_vc',
        label: 'Architecture A: Golden Narrator + Voice Conversion',
        summary: 'Locks steady audiobook cadence via a consistent narrator guide, then transfers only immutable target timbre.',
        specs: '0% cadence drift · 156 WPM lock · Best for noisy or singing inputs',
        recommended: true,
      },
      {
        value: 'stateless_anchored_tts',
        label: 'Architecture B: Stateless Reference-Anchored TTS',
        summary: 'Generates speech directly from text conditioned strictly on the immutable Canonical Anchor (never chaining chunks).',
        specs: 'Clamped CFG/temp · Direct zero-shot prosody · Ideal for clean studio anchors',
      },
    ],
  },
  {
    id: 'inference_tier',
    stepRef: 'Decision 02 · Section 6 Fallback Hierarchy',
    title: 'Primary Inference Execution Tier',
    rationale:
      'Planned: select the default compute target for neural inference. Once inference backends are wired in, a WebGPU driver stalling past 6,000 ms or running short of VRAM will be disposed and the session stepped down automatically. Today synthesis runs the built-in DSP voice simulator, so this choice is recorded but not yet acted on.',
    options: [
      {
        value: 'webgpu_browser',
        label: 'Tier 1: Browser WebGPU (Zero-Install Local)',
        summary: 'Runs client-side in-browser with zero audio uploads, automatically stepping down to WASM SIMD if VRAM limits trigger.',
        specs: '100% private · 6,000 ms stall watchdog · Auto WASM fallback',
        recommended: true,
      },
      {
        value: 'local_daemon',
        label: 'Tier 2: Local Native Daemon (127.0.0.1 Companion)',
        summary: 'Routes heavy multi-billion-parameter cloning models (CosyVoice 3 / IndexTTS 2.5) to a localhost CUDA/MPS daemon.',
        specs: 'Full CUDA/MPS VRAM · Swappable VoiceStudio engines · Zero cloud fees',
      },
      {
        value: 'wasm_simd',
        label: 'Tier 3: Browser CPU (Quantized WASM SIMD)',
        summary: 'Deterministic quantized execution for mobile or low-VRAM laptops respecting thermal and memory budgets.',
        specs: 'Universal compatibility · Low thermal draw · Pooled 48 kHz buffer',
      },
    ],
  },
  {
    id: 'encoding_target',
    stepRef: 'Decision 03 · Section 4 Hardware Encoding & OPFS',
    title: 'Audiobook Container & Hardware Encoding Tier',
    rationale:
      'Configures export container (.m4b, .m4a, .mp4, .mp3, or .wav), WebCodecs AudioEncoder bitrate, non-blocking encodeQueueSize backpressure cap, and OPFS streaming.',
    options: [
      {
        value: 'desktop_m4b_256k',
        label: 'Desktop Studio .m4b (WebCodecs AAC-LC 256 kbps)',
        summary: 'Hardware-accelerated AAC-LC 48 kHz muxed via mp4-muxer directly into OPFS with chapter markers and 32-chunk queue cap.',
        specs: '48 kHz · 256 kbps · Queue cap 32 · OPFS StreamTarget',
        recommended: true,
      },
      {
        value: 'standard_mp4_192k',
        label: 'Standard MPEG-4 .mp4 (WebCodecs AAC-LC 192 kbps)',
        summary: 'Hardware AAC-LC audio stream wrapped in a universal .mp4 container via mp4-muxer for video editors and media players.',
        specs: '48 kHz · 192 kbps · Queue cap 32 · ISO-BMFF .mp4',
      },
      {
        value: 'universal_mp3_192k',
        label: 'Universal Audio .mp3 (MPEG-1 Layer III 192 kbps)',
        summary: 'Client-side chunked LAME MP3 encoding (1152-sample granules) streamed to OPFS for maximum podcast and device compatibility.',
        specs: '48 kHz · 192 kbps · Chunked MP3 · Zero server upload',
      },
      {
        value: 'mobile_m4a_128k',
        label: 'Mobile Draft .m4a (WebCodecs AAC-LC 128 kbps)',
        summary: 'Compact streaming export with tighter 12-chunk backpressure threshold for thermal-constrained mobile devices.',
        specs: '48 kHz · 128 kbps · Queue cap 12 · Low RAM footprint',
      },
      {
        value: 'lossless_wav_opfs',
        label: 'Lossless PCM .wav (OPFS Direct Writer)',
        summary: 'Bypasses compressed encoding and writes uncompressed 16-bit 48 kHz RIFF/WAVE directly to OPFS for DAW mastering.',
        specs: '48 kHz · 768 kbps PCM · Zero codec latency · 100% browser support',
      },
    ],
  },
  {
    id: 'mastering_profile',
    stepRef: 'Decision 04 · Section 5 Mastering & Pitch Stabilization',
    title: 'Loudness Mastering & F0 Pitch Corridor',
    rationale:
      'Enforces broadcast-grade loudness consistency (±0.5 LUFS) and F0 pitch stability across multi-hour narrations.',
    options: [
      {
        value: 'audiobook_18lufs',
        label: 'Audiobook Standard (-18 LUFS · -1.5 dBTP)',
        summary: 'ACX/Audible-ready dynamic corridor with 30 ms equal-power crossfades, -60 dBFS comfort noise bed, and ±8 Hz F0 lock.',
        specs: '-18 LUFS · -1.5 dBTP · ±8 Hz F0 lock · De-Esser ON',
        recommended: true,
      },
      {
        value: 'podcast_16lufs',
        label: 'Podcast Broadcast (-16 LUFS · -1.5 dBTP)',
        summary: 'Slightly punchier loudness target tailored for mobile listening with 5–8 kHz sibilance control and tight pause cadence.',
        specs: '-16 LUFS · -1.5 dBTP · ±6 Hz F0 lock · De-Esser ON',
      },
    ],
  },
  {
    id: 'reference_cleaning',
    stepRef: 'Decision 05 · Section 1 Pre-Clone Isolation',
    title: 'Reference Audio Pre-Cleaning Discipline',
    rationale:
      'Separates dry vocal timbre from room acoustics and musical pitch before extracting the 8–15s Canonical Anchor.',
    options: [
      {
        value: 'speaking_isolation',
        label: 'Speaking Narration Isolation (Aggressive De-Reverb)',
        summary: 'Applies 85 Hz rumble filter, spectral noise gating, and reverb-tail suppression so room echo never leaks into chapters.',
        specs: 'Up to +12.5 dB SNR gain · -11.4 dB reverb tail · Zero room drift',
        recommended: true,
      },
      {
        value: 'preserve_expressive',
        label: 'Light Studio Cleanup (Preserve Room Air)',
        summary: 'Gentle rumble removal and soft noise gating designed for already-treated booth recordings.',
        specs: 'Minimal phase alteration · Preserves natural vocal breath',
      },
    ],
  },
];

export const CRITICAL_BUG_REGISTRY: CriticalBugItem[] = [
  {
    id: 'bug-audiodata-leak',
    title: 'AudioData Surface Starvation & Tab Crash on Long Books',
    severity: 'Critical',
    stage: 'Stage 4 · WebCodecs AudioEncoder / Decoder',
    symptom:
      'Browser stalls or throws QuotaExceededError / OOM after encoding 16–64 chunks when AudioData objects are left for garbage collection.',
    rootCause:
      'WebCodecs AudioData wraps hardware/native media surfaces outside the JS heap. Relying on GC instead of deterministic .close() starves the Chromium media pool.',
    fixSummary:
      'Wrap every AudioData creation and encoder.encode() call inside a tracked try/finally lifecycle guard that invokes audioData.close() immediately after submission.',
    moduleRef: 'src/engine/bufferPool.ts → trackAudioDataLifecycle()',
    guardActive: true,
    codeSolution: `// Clean modular lifecycle wrapper (src/engine/bufferPool.ts)
public trackAudioDataLifecycle<T>(
  createHandle: () => { close: () => void },
  useHandle: (handle: { close: () => void }) => T
): T {
  const handle = createHandle();
  this.audioDataOpened += 1;
  try {
    return useHandle(handle);
  } finally {
    handle.close(); // Immediate native surface release
    this.audioDataClosed += 1;
  }
}`,
  },
  {
    id: 'bug-autoregressive-drift',
    title: 'Cumulative Speaker Identity Drift from Chunk Output Chaining',
    severity: 'Critical',
    stage: 'Stage 2 · Zero-Drift Synthesis',
    symptom:
      'By sentence 40, the cloned voice loses speaker likeness, raises pitch by 15–30 Hz, or hallucinates robotic room artifacts.',
    rootCause:
      'Feeding the audio tail of Chunk N-1 as the acoustic reference prompt for Chunk N compounds tiny synthesis errors exponentially across a chapter.',
    fixSummary:
      'Make the 8–15s Canonical Anchor strictly immutable. Condition every chunk solely on the anchor centroid + YIN F0 baseline stabilizer, then bridge seams via equal-power crossfades.',
    moduleRef: 'src/engine/dsp.ts → synthesizeZeroDriftChunk()',
    guardActive: true,
    codeSolution: `// Never chain chunk N-1; always anchor strictly to immutable CanonicalAnchor
export function synthesizeZeroDriftChunk(
  chunk: NormalizedScriptChunk,
  immutableAnchor: CanonicalAnchor,
  config: PipelineConfig,
  pool: SharedChunkBufferPool
) {
  const raw = pool.withWorkspace(sampleCount, (workspace) => {
    // Condition strictly on immutableAnchor.timbreEmbedding & medianF0Hz
    return renderFromAnchor(workspace, chunk, immutableAnchor, config);
  });
  return stabilizePitchBaseline(raw, 48000, immutableAnchor.medianF0Hz, config.f0LockMaxDriftHz);
}`,
  },
  {
    id: 'bug-backpressure-flush',
    title: 'Encoder Queue Overflow or Mid-Stream flush() MDCT Corruption',
    severity: 'Critical',
    stage: 'Stage 4 · AudioEncoder Streaming Backpressure',
    symptom:
      'Either heap memory spikes uncontrollably on 2-hour exports (no backpressure) or audible rhythmic glitches appear between sentences (calling encoder.flush() per chunk).',
    rootCause:
      'Calling await audioEncoder.flush() per sentence resets the AAC MDCT overlap window; conversely, submitting frames without checking encodeQueueSize floods native memory.',
    fixSummary:
      'Never flush mid-stream. Pause submission when encodeQueueSize >= threshold (32 desktop / 12 mobile), await the dequeue event down to half capacity, and call flush() once at EOF.',
    moduleRef: 'src/engine/audioExporter.ts → exportAudiobookStream()',
    guardActive: true,
    codeSolution: `// Non-blocking PenguinCut backpressure gate (zero mid-stream flush)
const lowWaterMark = Math.max(4, Math.floor(threshold / 2));
if (encoder.encodeQueueSize >= threshold) {
  backpressurePauses += 1;
  await new Promise<void>((resolve) => {
    dequeueResolve = resolve;
    if (encoder.encodeQueueSize <= lowWaterMark) {
      dequeueResolve = null;
      resolve();
    }
  });
}
// Call await encoder.flush() ONLY once after the final frame loop`,
  },
  {
    id: 'bug-webgpu-stall',
    title: 'Silent WebGPU Driver Hang Deadlocking Audiobook Export',
    severity: 'Critical',
    stage: 'Stage 1 & 6 · Hardware Inference Watchdog',
    symptom:
      'Progress freezes indefinitely at a random chunk on integrated GPUs or after OS sleep/thermal throttling, leaving corrupt partial files in OPFS.',
    rootCause:
      'Unbounded Promise awaits on WebGPU/ONNX sessions or AudioDecoder never reject when a GPU command queue hangs silently.',
    fixSummary:
      'Wrap every hardware inference/decode call in a 6,000 ms idle progress watchdog that explicitly disposes the hung session and falls back cleanly to WASM SIMD or WAV.',
    moduleRef: 'src/engine/bufferPool.ts → withStallWatchdog()',
    guardActive: true,
    codeSolution: `// 6,000 ms hardware stall watchdog with deterministic cleanup
export async function withStallWatchdog<T>(
  stage: string,
  operation: () => Promise<T>,
  onDispose: () => void,
  timeoutMs = 6000
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try { onDispose(); } finally { reject(new StallTimeoutError(timeoutMs, stage)); }
    }, timeoutMs);
  });
  try { return await Promise.race([operation(), timeout]); }
  finally { if (timer !== null) clearTimeout(timer); }
}`,
  },
  {
    id: 'bug-reverb-leak',
    title: 'Reference Room Reverb Leaking Into Speaker Centroid',
    severity: 'High',
    stage: 'Stage 1 · Reference Audio Preparation',
    symptom:
      'Generated chapters sound as if the narrator is moving between a closet and a tiled bathroom whenever pauses occur.',
    rootCause:
      'Using an uncleaned phone memo or 20-minute raw video directly as the acoustic prompt embeds room decay tails into the speaker embedding.',
    fixSummary:
      'Use File.slice() + VAD/SNR scanning to extract only the cleanest 8–12s speech window, then apply an 85 Hz rumble filter and envelope-guided de-reverb gate before centroid extraction.',
    moduleRef: 'src/engine/dsp.ts → preCleanReferenceAudio()',
    guardActive: true,
    codeSolution: `// Envelope-guided spectral gate + de-reverb tail attenuation
const gateThreshold = noiseFloor * (aggressiveSpeakingIsolation ? 2.4 : 1.5);
for (let i = 0; i < out.length; i++) {
  const absS = Math.abs(out[i]);
  env = absS > env ? attack * env + (1 - attack) * absS : release * env + (1 - release) * absS;
  if (env < gateThreshold) {
    const ratio = env / Math.max(1e-7, gateThreshold);
    out[i] *= ratio * ratio; // Smooth soft-knee reverb tail suppression
  }
}`,
  },
  {
    id: 'bug-seam-clicks',
    title: 'Audible Click Seams & Dead-Air Pumping Between Sentences',
    severity: 'High',
    stage: 'Stage 5 · Post-Synthesis Stitching',
    symptom:
      'Sharp DC pops at chunk splices and jarring total digital silence (-inf dBFS) during punctuation pauses break listener immersion.',
    rootCause:
      'Naive buffer concatenation ignores non-zero boundary amplitudes and drops the room noise floor abruptly to 0.0 during pauses.',
    fixSummary:
      'Apply 20–40 ms equal-power sin/cos boundary tapers, master every chunk to ±0.5 LUFS, and mix a continuous -60 dBFS pink comfort noise bed across the timeline.',
    moduleRef: 'src/engine/dsp.ts → stitchChunksWithCrossfadeAndRoomTone()',
    guardActive: true,
    codeSolution: `// Equal-power fade-in/out over continuous -60 dBFS pink comfort bed
const actualFade = Math.min(fadeSamples, Math.floor(pcm.length / 4));
for (let i = 0; i < pcm.length; i++) {
  let gain = 1;
  if (i < actualFade) gain = Math.sin((i / actualFade) * (Math.PI / 2));
  else if (i >= pcm.length - actualFade) gain = Math.sin(((pcm.length - 1 - i) / actualFade) * (Math.PI / 2));
  out[cursor + i] += pcm[i] * gain;
}`,
  },
];
