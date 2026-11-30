# Handoff: CadenceLock Automation Cycle

Use this to pick the work up in a fresh session if usage ran out.

## State
- **Branch:** `claude/gallant-franklin-88tioh`, pushed. There is one draft PR against `main` that holds all of this work. Each bug has its own commit.
- **Done:** BUG-01 to BUG-07, IMP-01 through IMP-06 (all improvements). See `docs/automation/PLAN.md`.
- **Open:** nothing from this cycle. The browser OPFS chapter-patch path still needs a manual check in desktop Chrome with an AAC encoder.

## How to verify
```bash
bun install
npm run verify   # tsc + 39 unit tests + both quality gates
npm run build
```
Tests use `node:test` through `tsx` (`npm test` → `tsx --test tests/*.test.ts`), with no extra dependencies. Write each new test in `tests/<module>.test.ts` and import from `../src/...ts`.

## Conventions used
- For each bug: write a failing test, fix it, run `npm run verify`, then make one commit `fix(<area>): …` whose body explains the BUG-ID and root cause.
- Engine code (`src/engine/*`) stays free of the DOM where it can be, so it can be tested in Node. Browser-only paths (WebCodecs, OPFS, MediaRecorder) are tested through small pure helpers, such as `createSerialPositionalWriter`.
- Browser smoke test: run `npx vite --port 3123`, then use Playwright to click Normalize → Synthesize Narration → Export and check for console errors. Headless Chromium has no AAC, so the export comes out as `.wav`. That is expected.

## Next step
Start a new bug sweep. Good places to look: `stabilizePitchBaseline` leaves the tail shorter than one grain at zero, and `extractAnchorFromFile` can fail on MP4/MOV files whose `moov` lies beyond the 6 MB probe slice.

CI check policy: once CI is green, stop after two check-ins, and wait at most one hour between them.
