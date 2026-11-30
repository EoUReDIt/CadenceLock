import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { DE_ESSER_SPLIT_HZ, deEsserLowpassCoeff } from '../src/engine/dsp.ts';

describe('de-esser low-pass coefficient (IMP-06)', () => {
  test('is unchanged (0.62) at the 48 kHz working rate', () => {
    assert.ok(Math.abs(deEsserLowpassCoeff(48000) - 0.62) < 1e-12);
  });

  test('keeps the same split frequency at other sample rates', () => {
    for (const fs of [22050, 44100, 96000]) {
      const a = deEsserLowpassCoeff(fs);
      const fc = (-Math.log(1 - a) * fs) / (2 * Math.PI);
      assert.ok(Math.abs(fc - DE_ESSER_SPLIT_HZ) < 1e-6, `fs=${fs} fc=${fc}`);
    }
    assert.ok(deEsserLowpassCoeff(96000) < 0.62, 'higher rates need a smaller step');
    assert.ok(deEsserLowpassCoeff(22050) > 0.62, 'lower rates need a larger step');
  });
});
