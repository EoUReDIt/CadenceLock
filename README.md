# CadenceLock

**Zero-Drift Voice Cloning Narration Studio** modeled on the **PenguinCut GPU Hardware Acceleration architecture** and informed by **VoiceStudio**, **SoundTools.io**, and **VocalRemover** audio engineering patterns.

---

## End Goal

Traditional voice-cloning tools fail at long-form narration (multi-chapter audiobooks, documentaries, and podcasts) because they chain outputs autoregressively, retain noisy room acoustics in the voice prompt, leak native media buffers over hundreds of sentences, and encode audio slowly in heap RAM.

**CadenceLock's end goal** is to turn any short vocal sample—even a noisy phone memo or expressive singing clip—into **broadcast-grade, zero-drift long-form narration** running locally in the browser with:

- **Zero Timbre & Pitch Drift:** Every synthesized chunk conditions strictly on an immutable Canonical Anchor (the cleanest window of up to 12 s; shorter clips are used whole, from 4 s) and is stabilized back into the speaker's F0 pitch corridor (`<= ±8 Hz`).
- **Flat Memory Footprint:** A single pre-allocated `Float32Array` workspace and deterministic `AudioData.close()` lifecycle keep RAM and media surfaces constant from sentence 1 to sentence 1,200.
- **Hardware-First Streaming Export:** Native WebCodecs `AudioEncoder` + `mp4-muxer` streams directly to **OPFS** (Origin Private File System) with non-blocking backpressure and multi-format output (`.m4b`, `.m4a`, `.mp4`, `.mp3`, `.wav`).
- **Deterministic Quality Gates:** Automated CLI and in-app verification harnesses assert identity similarity, pitch/pace stability, loudness consistency, zero buffer leaks, and stall fallback recovery before shipping.

---

## Application Workspaces

CadenceLock unifies a live client-side audio studio with an interactive architecture workbench:

1. **Narration Studio**
   - **Stage 1 — Canonical Voice Anchor:** Upload audio/video (probed via `File.slice()`), record directly from the microphone, or test built-in acoustic stress inputs (*Studio Voice*, *Noisy Memo*, *Singing Clip*). Runs VAD/SNR windowing, 85 Hz rumble cut, envelope-guided de-reverb, YIN F0 estimation, and 16-band timbre centroid extraction.
   - **Stage 2 — Manuscript & CPU Script Normalization:** Parses `# Chapter` headers, splits at natural breath/clause boundaries, expands abbreviations (`Dr.`, `e.g.`), units (`48 kHz`), and years (`2026`), and assigns punctuation pause durations.
   - **Stage 3 — Stateless Chunk Synthesis Queue:** Synthesizes chunks sequentially (strict concurrency = 1) inside the pooled 48 kHz workspace with per-chunk cosine similarity, F0 drift, LUFS/dBTP telemetry, and instant playback.
   - **Stage 4 — Stitching & Multi-Format Export:** Places chunks with their punctuation pauses over a continuous `-60 dBFS` shaped pink comfort-noise bed, each chunk fading in and out over 20–40 ms on equal-power curves (chunks are separated by pauses, so they never overlap) and exports `.m4b`, `.mp4`, `.mp3`, `.m4a`, or `.wav`.
2. **Decisions & Approvals**
   - Interactive architecture decision cards covering Synthesis Architecture (Architecture A vs B), Inference Tier, Export Container & Queue Cap, Mastering Profile, and Reference Pre-Cleaning. Approving or updating any card immediately reconfigures the live studio and verification gates.
3. **Action Plan**
   - Deconstructed 10-step implementation roadmap across Weeks 1–3, traditional-vs-PenguinCut pipeline comparison matrix, and a live automated craft audit against active engine modules.
4. **Verification Suite**
   - Interactive runner for the two deterministic quality gates (`verify:voice-drift` and `verify:audio-pipeline-fallback`) with per-chunk telemetry tables.
5. **Bug Triage & Fixes**
   - Highlights the four most critical browser audio pipeline failure modes alongside root causes, active guard indicators, copyable modular TypeScript fixes, and a live runtime diagnostics log.

---

## Architecture

### 1. Byte-Sliced Reference Extraction & Canonical Anchor (`src/engine/dsp.ts`)
- Reads only the leading 6 MB window via `File.slice()` so large uploaded media files are never decoded whole into RAM.
- Scans sliding windows with RMS energy + Zero-Crossing Rate **VAD** and SNR scoring to isolate the cleanest speech segment of up to **12 seconds** (clips shorter than 4 s are used whole).
- Runs pre-clone cleaning (85 Hz high-pass rumble filter + envelope-guided spectral noise gate / reverb-tail suppression) so room acoustics do not leak into the speaker embedding.
- Computes an immutable **16-band Log-Mel Timbre Centroid** (unit-normalized Goertzel band vector) and **YIN F0** median/IQR baseline.

### 2. Zero-Drift Narration Engine (`src/engine/dsp.ts`, `src/engine/scriptNormalizer.ts`)
- **Architecture A (Recommended): Golden Narrator + Voice Conversion** — Locks consistent audiobook pacing (`~156 WPM`) before transferring target speaker timbre from the immutable Canonical Anchor.
- **Architecture B: Stateless Reference-Anchored TTS** — Conditions every chunk independently on the Canonical Anchor (strictly prohibiting Chunk `N-1` output chaining).
- **YIN Pitch-Contour Stabilization** — Measures voiced F0 per chunk and applies overlap-add granular correction whenever pitch drifts away from the anchor baseline.
- **Deterministic Mastering Bus** — Applies a 5–8 kHz soft de-esser, ITU-R BS.1770 / EBU R128 integrated loudness normalization (`-18 LUFS` audiobook or `-16 LUFS` podcast), soft-knee true-peak limiting (`-1.5 dBTP`), equal-power boundary crossfades, and a `-60 dBFS` comfort room-tone floor.

### 3. Pooled Memory Discipline & Stall Recovery (`src/engine/bufferPool.ts`)
- `SharedChunkBufferPool` pre-allocates a single reused `Float32Array` workspace (`30 s @ 48 kHz ≈ 5.49 MB`) borrowed and released via `try / finally`.
- Every native WebCodecs `AudioData` handle is wrapped in `trackAudioDataLifecycle()` to guarantee immediate `.close()` after submission and track a live leak counter.
- `withStallWatchdog()` enforces a **6,000 ms** idle timeout, cleanly disposing a hung session and raising a typed `StallTimeoutError`. Today it is exercised by the `verify:audio-pipeline-fallback` gate.
- **Planned: inference fallback ladder.** No neural inference backend is wired in yet: synthesis currently runs a deterministic DSP voice simulator conditioned on the Canonical Anchor, and the *Inference Tier* decision is recorded but not yet acted on. The planned ladder, with the watchdog stepping down on a stall, is:
  1. **Tier 1 (planned):** Browser WebGPU (`onnxruntime-web` / `Transformers.js`)
  2. **Tier 2 (planned):** Local Native Daemon (`127.0.0.1` CUDA / Apple Silicon MPS companion)
  3. **Tier 3 (planned):** Browser CPU (Quantized WASM SIMD)
  4. **Tier 4 (planned):** Optional Cloud BYOK endpoint

### 4. Multi-Format Streaming Export (`src/engine/audioExporter.ts`)
| Format | Encoder / Muxer | Target Profile | Storage Path |
| :--- | :--- | :--- | :--- |
| **`.m4b`** | WebCodecs `AudioEncoder` (`mp4a.40.2`) + `mp4-muxer` | Desktop Studio · 48 kHz · 256 kbps · Queue cap 32 | OPFS `StreamTarget` (chapter markers) |
| **`.mp4`** | WebCodecs `AudioEncoder` (`mp4a.40.2`) + `mp4-muxer` | Standard MPEG-4 · 48 kHz · 192 kbps · Queue cap 32 | OPFS `StreamTarget` |
| **`.m4a`** | WebCodecs `AudioEncoder` (`mp4a.40.2`) + `mp4-muxer` | Mobile Draft · 48 kHz · 128 kbps · Queue cap 12 | OPFS `StreamTarget` |
| **`.mp3`** | `@breezystack/lamejs` (1152-sample granules) | Universal Audio · 48 kHz · 192 kbps | OPFS Writable / Blob |
| **`.wav`** | Direct 16-bit Linear PCM RIFF/WAVE writer | Lossless Master · 48 kHz · 768 kbps | OPFS Writable / Automatic Fallback |

WebCodecs exports enforce non-blocking backpressure using `audioEncoder.encodeQueueSize` + the `dequeue` event—never calling `audioEncoder.flush()` mid-stream—and fall back automatically to lossless OPFS `.wav` if hardware AAC-LC encoding is unavailable.

---

## Project Structure

```text
├── src/
│   ├── engine/
│   │   ├── types.ts              # Pipeline config, anchor, chunk, export & verification types
│   │   ├── bufferPool.ts         # SharedChunkBufferPool, AudioData tracking, 6000 ms stall watchdog
│   │   ├── dsp.ts                # Byte-sliced VAD/SNR anchor, YIN F0, timbre centroid, LUFS & stitching
│   │   ├── scriptNormalizer.ts   # CPU chapter splitter, abbreviation/number expansion, pause cues
│   │   ├── audioExporter.ts      # WebCodecs + mp4-muxer OPFS, LAME MP3, and PCM WAV exporters
│   │   ├── mp4Chapters.ts        # Nero chpl chapter list injected into finalized .m4b moov/udta
│   │   └── verification.ts       # Deterministic voice-drift and pipeline-fallback harnesses
│   ├── data/
│   │   └── blueprintData.ts      # Decision cards, 10-step roadmap, pipeline matrix & critical bug fixes
│   ├── components/
│   │   ├── NarrationStudioView.tsx
│   │   ├── DecisionCardsView.tsx
│   │   ├── ActionPlanView.tsx
│   │   ├── VerificationSuiteView.tsx
│   │   ├── BugTriageView.tsx
│   │   ├── WaveformCanvas.tsx
│   │   └── waveformLayout.ts     # Fits waveform bars to the canvas width
│   ├── App.tsx                   # Sidebar workspace shell & synced pipeline state
│   └── index.css                 # Tailwind v4 & typography tokens
├── scripts/
│   ├── verify-voice-drift.ts             # CLI gate: 100-chunk identity, F0, WPM & LUFS checks
│   └── verify-audio-pipeline-fallback.ts # CLI gate: 1,000-cycle leak audit & stall fallback check
├── tests/                                # node:test unit tests (run through tsx, no extra deps)
├── docs/automation/                      # Bug/improvement plans (PLAN.md) and session handoff
└── .github/workflows/ci.yml              # CI: typecheck, tests, both quality gates, build
```

---

## Commands & Verification

```bash
# Start local development server on port 3000
npm run dev

# Type-check and build production bundle
npm run lint
npm run build

# Run deterministic zero-drift stress test (100 chunks)
# Asserts: cosine similarity >= 0.85, drift <= 3%, F0 <= ±8 Hz, WPM <= ±10%, LUFS ±0.5
npm run verify:voice-drift

# Run zero-leak buffer & stall recovery gate (1,000 AudioData cycles)
# Asserts: 0 leaked handles, clean watchdog disposal, valid RIFF/WAVE fallback output
npm run verify:audio-pipeline-fallback
```

---

## Development

```bash
bun install
npm run dev        # http://localhost:3000
npm run verify     # typecheck + unit tests + both deterministic quality gates
npm run build
```

CI runs the same checks on every push and pull request. Unit tests live in `tests/` and use
Node's built-in `node:test` through `tsx`; the `.m4b` chapter test also reads the result back
with `ffprobe` when it is installed.
