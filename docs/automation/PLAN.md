# Automation Cycle — Bug & Improvement Plan

Branch: `claude/gallant-franklin-88tioh` · Started 2026-11-30

Baseline before this cycle: `tsc` clean, both `verify:*` gates green, build OK, **no unit
tests, no CI**. Every bug below was found in code review and confirmed with a failing
test (or a probe run) first. Then it was fixed and the test turned green.

> **CI gate:** after every push, wait for CI and confirm it is green before starting the next item. Check 1 is 25 minutes after the push, and check 2 is no later than 1 hour after it. The full rules are in `HANDOFF.md`, under *Automation cycle*.

## Bug Cycle

| ID | Severity | Area | Status | Commit |
|----|----------|------|--------|--------|
| BUG-01 | High | `scriptNormalizer.ts`: sentence split on abbreviations | Fixed | `fix(normalizer)` |
| BUG-02 | High | `scriptNormalizer.ts`: number expansion | Fixed | `fix(normalizer)` |
| BUG-03 | High | `dsp.ts`: stitcher truncates final fade-out | Fixed | `fix(dsp)` |
| BUG-04 | Medium | `audioExporter.ts`: OPFS writes unawaited, errors lost, full-file heap copy | Fixed | `fix(export)` |
| BUG-05 | Medium | `NarrationStudioView.tsx`: Blob URL and mic stream leaks | Fixed | `fix(studio)` |
| BUG-06 | Low | `bufferPool.ts`: async borrow released early | Fixed | `fix(pool)` |
| BUG-07 | Low | `bufferPool.ts`: watchdog dispose error escapes as uncaught | Fixed | `fix(pool)` |

### BUG-01: Orphan chunks from abbreviation splits
- **Symptom:** The sample manuscript produced a chunk that was only `"Doctor"`, with a 350 ms pause after it. `e.g.` also cut a sentence in two.
- **Root cause:** The split on `(?<=[.!?])\s+` ran on raw text, before abbreviations were expanded.
- **Plan:** Add `splitSentences()`. It splits as before, then re-joins any fragment that ends in a title (`Dr|Mr|Mrs|Ms|Prof|St|Jr|Sr`), `vs.`, `e.g.`, `i.e.` or a single-letter capital initial.
- **Tests:** `tests/scriptNormalizer.test.ts`, under `splitSentences` and `parseManuscriptToChunks`.
- **Known trade-off:** If `Main St.` ends a sentence, that sentence is merged with the next one. The only effect is a shorter pause.

### BUG-02: Wrong number pronunciation
- **Symptom:** `2000` was read "twenty hundred", `2005` "twenty oh five", `3.5` "three.five", and `1,200` "one,two hundred".
- **Plan:** Strip commas from grouped thousands. Read decimals as "X point d d", but skip dotted versions such as `1.2.3`. Read 2000–2009 as "two thousand …". Only 4-digit tokens from 1900 to 2099 are read as years. Integers now go up to 999,999,999.
- **Tests:** `tests/scriptNormalizer.test.ts`, under `normalizeNarrationText numbers`.

### BUG-03: Abrupt ending on every export
- **Root cause:** `totalSamples` subtracted one crossfade length for the last chunk, but chunks are never overlapped. So the final 20–40 ms, which is exactly the fade-out, was dropped by the `cursor + i < out.length` guard. The last chapter's `endSec` also pointed past the end of the file.
- **Plan:** Compute the length exactly as the cursor advances.
- **Tests:** `tests/stitch.test.ts`

### BUG-04: OPFS export integrity
- **Root cause:** `void opfsWritable.write(...)` was called inside `StreamTarget.onData`, so write failures became unhandled rejections and the export still reported success. The finished file was read back with `arrayBuffer()`, which loaded the whole audiobook into heap. A failed encode left a partial file behind in OPFS.
- **Plan:** Add `createSerialPositionalWriter()`, which writes in order, records the first error, and has a `drain()` that rethrows it. The export awaits `drain()` before close, so a failure goes to the existing WAV fallback. The fallback now calls `abort()` and `removeEntry()` on the partial file. The final Blob is `File.slice(…, 'audio/mp4')`, which stays on disk.
- **Tests:** `tests/audioExporter.test.ts` checks ordering, one write in flight at a time, copy-on-enqueue and error surfacing.
- **Not covered:** The full WebCodecs and mp4-muxer path needs a real browser with AAC. Headless Chromium has no AAC, so it takes the WAV fallback, which the smoke run confirmed.

### BUG-05: Blob URL and mic leaks in the studio
- **Plan:** An effect revokes `exportResult.downloadUrl` when the result is replaced or the view unmounts. The playback URL is tracked in a ref and revoked on stop or switch. Late `onended` events from replaced players are ignored. On unmount the view stops the recorder and the mic tracks.
- **Verification:** `tsc`, plus a Playwright smoke run (normalize → synthesize → export, with no console errors).

### BUG-06 and BUG-07: Buffer pool and watchdog
- **Plan:** A borrow stays active until the async task's promise settles. An overlapping borrow throws, which enforces concurrency = 1. If `onDispose` throws, the error is attached as `cause` on the `StallTimeoutError`.
- **Tests:** `tests/bufferPool.test.ts`

## Bug Cycle 2

| ID | Severity | Area | Status |
|----|----------|------|--------|
| BUG-08 | High | `dsp.ts` `stabilizePitchBaseline`: the "correction" moved pitch away from the target | Fixed |
| BUG-09 | High | `dsp.ts` `detectPitchYin`: a stale buffer read biased F0 upward by up to ~11% | Fixed |
| BUG-10 | Medium | `dsp.ts` `extractAnchorFromFile`: an MP4/MOV with `moov` after the 6 MB probe slice cannot be decoded | Fixed |
| BUG-11 | Low | `dsp.ts` `computeWaveformPeaks`: trailing samples are dropped when the length is not a multiple of `bins` | Fixed |

### BUG-08: Pitch stabilizer made drift worse
- **Symptom:** A 170 Hz chunk with a 140 Hz target came out at **89.6 Hz**. The first 6 ms was faded to 13% of the input level, and the last 6 ms was silent. Under Architecture B the voice-drift gate **failed** (±9.2 Hz against the ±8 Hz limit).
- **Root cause:** The granular resampler read each Hann grain at `pos + i·ratio`, but placed grains at a fixed hop with no phase alignment. The hop-rate amplitude modulation and phase breaks destroyed the periodicity, so YIN then read a sub-harmonic.
- **Fix:** Added `pitchShiftPreservingDuration()`. It time-stretches by the ratio with WSOLA, which aligns each grain to its neighbor by cross-correlation within ±half the longest pitch period. It then resamples back to the original length, and normalizes by the summed window weights so no edge is faded or left silent.
- **Tests:** `tests/pitchStabilizer.test.ts` checks shift accuracy at 0.86, 1.07 and 1.16, edge levels, correction direction, and that the Architecture B gate passes.

### BUG-09: YIN read pitch too high
- **Symptom:** 80 Hz read as 89.5 Hz, 100 Hz as 111 Hz and 130 Hz as 144 Hz. Every F0 metric was skewed, including the anchor baseline and the drift gate, which showed ±7.54 Hz where the truth is ±2.73 Hz.
- **Root cause:** The local-minimum descent compared `cmndf[tau + 1]` before computing it for the current frame. The buffer is reused across frames, so the comparison used a stale value, the descent stopped early, the chosen lag was too short, and F0 came out too high. Parabolic interpolation also used that stale neighbor.
- **Fix:** Compute `cmndf[tau + 1]` first, then compare.
- **Tests:** `tests/pitchDetection.test.ts` checks 80–300 Hz within 1% for sine and harmonic tones, and within the ±2 Hz vibrato depth.

### BUG-10: Fixed
The fix landed as planned in `decodeReferenceFile()`, with tests in `tests/anchorDecode.test.ts`. The studio status line now reports how many bytes were actually read.

`File.slice(0, 6 MB)` cuts off a trailing `moov`, which is common in phone MP4/MOV recordings, so `decodeAudioData` rejects the slice. If decoding the slice fails and the file is larger than the slice, retry with the whole file up to a 64 MB cap. Above the cap, throw a clear error that tells the user to trim or convert the file. Test with a mocked `AudioContext` whose decode rejects truncated buffers.

### BUG-11: Fixed
The fix landed as planned, with tests in `tests/waveformPeaks.test.ts`.

Use bin boundaries `floor(i·len/bins)` so every sample falls in exactly one bin. Test with a peak in the last sample and with lengths below and above `bins`.

## Bug Cycle 3: UI sweep

| ID | Severity | Area | Status |
|----|----------|------|--------|
| BUG-12 | Medium | `WaveformCanvas.tsx`: bars overflowed narrow canvases and never redrew on resize | Fixed |
| BUG-13 | Medium | `NarrationStudioView.tsx`: actions left enabled during synthesis corrupted state | Fixed |

### BUG-12: Waveform cut off on phones
- **Symptom:** On an iPhone 13 the canvas is 300 px wide, but 140 bars at a fixed 2 px gap and a 2 px minimum width need 560 px. Only the first ~75 bars were drawn. The canvas was drawn once and never redrawn when it was resized.
- **Fix:** `computeBarLayout()` in `src/components/waveformLayout.ts` gives every bar an equal slot, shrinking the gap from 2 px to 1 px or 0 on narrow canvases. A `ResizeObserver` triggers a redraw.
- **Tests:** `tests/waveformLayout.test.ts`. A Playwright screenshot at iPhone 13 size shows the full waveform.

### BUG-13: Studio actions racing synthesis
- **Symptom:** Clicking Normalize during synthesis had its new parse overwritten when synthesis finished. In the Playwright run, a 1-sentence script came back as the old 7 rows. Loading a new reference mid-run left the remaining chunks synthesized against the old anchor, while the UI showed the new one. Export could start on a half-finished run.
- **Fix:** While synthesis runs, Normalize, the reference loaders (upload, mic and presets) and Export are disabled, with guards in the handlers too. Synthesize is disabled while a recording or extraction is in flight. Without that, a running recording could never be stopped, because the mic button is now disabled during synthesis.
- **Verification:** A Playwright run checked that all of these buttons are disabled mid-synthesis, and that a re-parse afterwards keeps the new script.

| ID | Severity | Area | Status |
|----|----------|------|--------|
| BUG-14 | High | `NarrationStudioView.tsx`: chunks stayed "mastered" in the old voice after the anchor changed | Fixed |
| BUG-15 | Medium | `App.tsx`: changing the Reference Pre-Cleaning decision never re-cleaned the live anchor | Fixed |

### BUG-14: Stale voice after a reference change
- **Symptom:** After a synthesis run, loading the Noisy Memo voice (~131 Hz) left row 1 showing "Mastered · 143.51 Hz", and Export stayed enabled. The export would have shipped audio in the previous voice.
- **Fix:** When `anchor.id` changes, `invalidateSynthesizedChunks()` resets every chunk to pending and drops its audio and metrics, and the previous export and the stitched waveform are cleared. Anchor ids now include a sequence number, so two anchors built in the same millisecond can no longer collide.
- **Tests:** `tests/anchorChange.test.ts`. A Playwright run showed the rows reading "Queued" and Export disabled after the voice change.

### BUG-15: Cleaning decision not applied to the live anchor
- **Symptom:** The README says a decision change "immediately reconfigures the live studio", but the anchor kept the cleaning mode it was extracted with. The studio and the verification gates kept using it.
- **Fix:** `rebuildAnchorWithCleaning()` re-cleans the anchor's stored source window and keeps its original file offsets. `App.tsx` applies it whenever `config.cleaningMode` changes.
- **Verification:** A unit test, plus a Playwright run in which the de-reverb readout went from −11.4 dB to −4.2 dB after switching to Light Studio Cleanup.

| DOC-01 | Low | `README.md`: anchor length ("8–15 s") and "crossfades" did not match the engine; structure listing was stale | Fixed |

### Owner decisions (2026-11-30), both implemented
| ID | Area | Status |
|----|------|--------|
| IMP-07 | Keep the synthesis run and its results across tab switches | Done |
| DOC-02 | Mark the inference fallback ladder and the Inference Tier setting as planned | Done |

**IMP-07:** The narration session (manuscript, chunk queue, run, last export and status) moved from `NarrationStudioView` into `useSynthesisSession`, which `App` owns, so it survives the studio unmounting. The loop itself is now a pure, cancellable engine function, `runSynthesisQueue()` in `src/engine/synthesisQueue.ts`.
- **New hazard and its guard:** Because the queue now outlives the studio, the voice or a mastering setting can change on the Decisions tab during a run. A run generation counter cancels the run whenever the anchor or an audio-affecting setting (`synthesisConfigKey`) changes, so no stale result is ever published. The user sees "Synthesis stopped …", and the queue resets. Export format and inference tier do not invalidate the queue.
- **Tests:** `tests/synthesisQueue.test.ts` covers ordering and progress, cancellation mid-run, a failing chunk, and the config key.
- **Playwright:**
  - Switching tabs mid-run still ends with 7 of 7 chunks mastered.
  - Switching to Podcast mid-run stops the run and resets the queue. Re-running then masters every chunk at −16 LUFS.
  - The BUG-13, BUG-14 and BUG-15 probes still pass.

**DOC-02:** The README now states that no neural inference backend is wired in yet: synthesis is a deterministic DSP voice simulator, and the four-tier ladder is labelled *planned*. The Inference Tier decision card's rationale and the Compute Tier readout also say "planned".

## Improvement Cycle

| ID | Area | Status |
|----|------|--------|
| IMP-01 | CI pipeline (`.github/workflows/ci.yml`): typecheck, tests, both quality gates, build | Done |
| IMP-02 | Package identity: `react-example@0.0.0` → `cadencelock@0.1.0` (SemVer); one-shot `npm run verify` | Done |
| IMP-03 | `.m4b` chapter markers: the README promises them, but `mp4-muxer` writes no chapter atoms. Either add a `chpl`/QuickTime chapter track after finalize, or correct the README. | Done |
| IMP-04 | Long clauses: chunks over `maxWordsPerChunk` without commas are not hard-split, and synthesis clamps duration to 18 s. As a result `estimatedWpm` overstates the real pace. Hard-split on word count, and derive WPM from the real duration. | Done |
| IMP-05 | Bundle is 528 kB: lazy-load the non-studio workspaces with `React.lazy`. | Done |
| IMP-06 | `masterChunkChain` de-esser uses a fixed `lpCoeff` (0.62), which is only valid at 48 kHz. Derive it from `sampleRate`. | Done |

### Results for the second cycle
1. **IMP-04:** Done. A word-window hard split in `parseManuscriptToChunks`. `estimatedWpm` is computed from the rendered duration.
2. **IMP-06:** Done. The de-esser now splits at a fixed frequency: `DE_ESSER_SPLIT_HZ` ≈ 7.39 kHz, which is exactly the old coefficient of 0.62 at 48 kHz. That keeps 48 kHz output identical, while `deEsserLowpassCoeff(sampleRate)` derives the coefficient for any other rate. Tests are in `tests/mastering.test.ts`.
3. **IMP-05:** Done. The four secondary views load with `React.lazy`, and `lamejs` and `mp4-muxer` are imported dynamically on their export paths. The entry chunk dropped from 528 kB to about 300 kB, and the size warning is gone. The browser smoke test passed: every tab renders and an MP3 export works.
4. **IMP-03:** Done. A new module, `src/engine/mp4Chapters.ts`, writes a Nero `chpl` list into `moov/udta`. Chaptered `.m4b` files are now muxed with `moov` last (`fastStart: false`), so only the trailing `moov` is rewritten and no `stco` offsets move. On OPFS, the file is patched in place with `createWritable({ keepExistingData: true })`. If injection fails, the export still succeeds, and `chapterWarning` reports why in a diagnostic event. Tests in `tests/mp4Chapters.test.ts` include **ffprobe reading back the chapter list** from a real mp4-muxer file. The test is skipped where ffprobe is not installed.
   - Not exercised here: the browser OPFS patch path. Headless Chromium has no AAC encoder, so verify a `.m4b` export in desktop Chrome by opening it in VLC or Apple Books, or by running `ffprobe -show_chapters`.

No improvement items are open. The next cycle starts with a fresh bug sweep.
