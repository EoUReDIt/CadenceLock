# Handoff: CadenceLock Automation Cycle

Use this to pick the work up in a fresh session if usage ran out.

## State
- **Branch:** `claude/gallant-franklin-88tioh`, pushed. There is one draft PR against `main` that holds all of this work. Each bug has its own commit.
- **Done:** BUG-01 to BUG-07, IMP-01 through IMP-06 (all improvements). See `docs/automation/PLAN.md`.
- **Open:** nothing from this cycle. The browser OPFS chapter-patch path still needs a manual check in desktop Chrome with an AAC encoder.

## How to verify
```bash
bun install
npm run verify   # tsc + 77 unit tests + both quality gates
npm run build
```
Tests use `node:test` through `tsx` (`npm test` → `tsx --test tests/*.test.ts`), with no extra dependencies. Write each new test in `tests/<module>.test.ts` and import from `../src/...ts`.

## Automation cycle
1. Identify the bugs.
2. Write an implementation plan for each one in `PLAN.md`, and draft or update the PR.
3. Implement each one: write a failing test, fix it, run `npm run verify` locally, then commit.
4. Push.
5. **CI gate: always wait for CI, and confirm the result before going on.**
   - **Check 1:** 25 minutes after the push.
   - **Check 2:** no later than 1 hour after the push.
   - A CI completion event can confirm the result sooner. If one arrives, act on it.
   - **Green means** every check run on the PR's head SHA has concluded `success` and the PR is mergeable. Check with `gh api repos/EoUReDIt/CadenceLock/commits/<sha>/check-runs` and `pulls/1`.
   - **If CI is red:** stop. Fix the root cause, push, and restart the gate on the new head. Never skip or disable a test to get green.
   - **If CI is still running at check 2:** keep waiting, at most one hour between checks, until it finishes. Never proceed on a pending result.
   - **Once green is confirmed:** stop the check-ins for that push and go on to the next bug, or to the improvement cycle.
6. Pick the next bug and repeat from step 3.

The improvement cycle runs the same way: find areas to improve, plan them in `PLAN.md`, implement them, then pass the same CI gate.

## Conventions used
- For each bug: write a failing test, fix it, run `npm run verify`, then make one commit `fix(<area>): …` whose body explains the BUG-ID and root cause.
- Engine code (`src/engine/*`) stays free of the DOM where it can be, so it can be tested in Node. Browser-only paths (WebCodecs, OPFS, MediaRecorder) are tested through small pure helpers, such as `createSerialPositionalWriter`.
- Browser smoke test: run `npx vite --port 3123`, then use Playwright to click Normalize → Synthesize Narration → Export and check for console errors. Headless Chromium has no AAC, so the export comes out as `.wav`. That is expected.

## Next step
All planned work is done: BUG-01 to BUG-15, DOC-01 and DOC-02, and IMP-01 to IMP-07. The PR is marked ready for review once CI is green. The only remaining manual check is an `.m4b`/`.m4a` export in desktop Chrome, which has an AAC encoder; confirm that the chapters appear. The next major feature, when the owner wants it, is a real inference adapter behind the planned tier ladder.
