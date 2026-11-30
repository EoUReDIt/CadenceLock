import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { invalidateSynthesizedChunks, parseManuscriptToChunks } from '../src/engine/scriptNormalizer.ts';
import {
  buildCanonicalAnchorFromPcm,
  generateDemoReferenceVoice,
  rebuildAnchorWithCleaning,
  TARGET_SAMPLE_RATE,
} from '../src/engine/dsp.ts';

describe('invalidateSynthesizedChunks (BUG-14)', () => {
  test('resets synthesized chunks to pending and drops their audio and metrics', () => {
    const chunks = parseManuscriptToChunks('One two three. Four five six.').map((c, i) =>
      i === 0
        ? { ...c, status: 'mastered' as const, pcm: new Float32Array(4), metrics: { measuredF0Hz: 1 } as never }
        : { ...c, status: 'error' as const, errorMessage: 'x' }
    );
    const out = invalidateSynthesizedChunks(chunks);
    for (const c of out) {
      assert.equal(c.status, 'pending');
      assert.equal(c.pcm, undefined);
      assert.equal(c.metrics, undefined);
      assert.equal(c.errorMessage, undefined);
    }
    assert.deepEqual(out.map((c) => c.normalizedText), chunks.map((c) => c.normalizedText));
  });

  test('returns the same array when nothing was synthesized (no needless re-render)', () => {
    const chunks = parseManuscriptToChunks('One two three.');
    assert.equal(invalidateSynthesizedChunks(chunks), chunks);
  });
});

describe('rebuildAnchorWithCleaning (BUG-15)', () => {
  const demo = generateDemoReferenceVoice('noisy');
  const original = buildCanonicalAnchorFromPcm(demo.pcm, TARGET_SAMPLE_RATE, demo.fileName, 'noisy', 'speaking_isolation');

  test('re-cleans the same source window with the new mode', () => {
    const rebuilt = rebuildAnchorWithCleaning(original, 'preserve_expressive');
    assert.notEqual(rebuilt.id, original.id);
    assert.equal(rebuilt.sourceName, original.sourceName);
    assert.equal(rebuilt.sourceStyle, original.sourceStyle);
    assert.equal(rebuilt.sliceStartSec, original.sliceStartSec);
    assert.equal(rebuilt.originalDurationSec, original.originalDurationSec);
    assert.equal(rebuilt.rawPreviewPcm, original.rawPreviewPcm);
    assert.notEqual(rebuilt.reverbReductionDb, original.reverbReductionDb, 'cleaning strength changed');
  });
});
