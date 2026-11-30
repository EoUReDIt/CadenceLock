# Handoff: CadenceLock Automation Cycle

Use this to pick the work up in a fresh session if usage ran out.

## State
- **Branch:** `claude/gallant-franklin-88tioh`, pushed. There is one draft PR against `main` that holds all of this work. Each bug has its own commit.
- **Done:** BUG-01 to BUG-07, IMP-01 (CI), IMP-02 (package identity) and IMP-04 (hard split plus honest WPM). See `docs/automation/PLAN.md`.
- **Open:** IMP-03, IMP-05 and IMP-06. Each has an implementation plan in `PLAN.md`, in the recommended order.

## How to verify
```bash
bun install
npm run verify   # tsc + 31 unit tests + both quality gates
npm run build
```
Tests use `node:test` through `tsx` (`npm test` → `tsx --test tests/*.test.ts`), with no extra dependencies. Write each new test in `tests/<module>.test.ts` and import from `../src/...ts`.

## Conventions used
- For each bug: write a failing test, fix it, run `npm run verify`, then make one commit `fix(<area>): …` whose body explains the BUG-ID and root cause.
- Engine code (`src/engine/*`) stays free of the DOM where it can be, so it can be tested in Node. Browser-only paths (WebCodecs, OPFS, MediaRecorder) are tested through small pure helpers, such as `createSerialPositionalWriter`.
- Browser smoke test: run `npx vite --port 3123`, then use Playwright to click Normalize → Synthesize Narration → Export and check for console errors. Headless Chromium has no AAC, so the export comes out as `.wav`. That is expected.

## Next step
Start IMP-06, the sample-rate-aware de-esser. It is small and self-contained. Then do IMP-05 (lazy loading), then IMP-03 (chapters), which needs a spike first.
