import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { computeWaveformPeaks } from '../src/engine/dsp.ts';

describe('computeWaveformPeaks (BUG-11)', () => {
  test('a peak in the very last sample lands in the last bin', () => {
    const pcm = new Float32Array(10);
    pcm[9] = 1;
    assert.deepEqual(computeWaveformPeaks(pcm, 3), [0, 0, 1]);
  });

  test('every sample is covered when the length is not a multiple of bins', () => {
    const pcm = new Float32Array(1003).fill(0.25);
    pcm[1002] = 0.9;
    const peaks = computeWaveformPeaks(pcm, 140);
    assert.equal(peaks.length, 140);
    assert.ok(peaks.every((p) => p >= 0.25), 'no empty bins');
    assert.ok(Math.abs(peaks[139] - 0.9) < 1e-6, `last bin ${peaks[139]}`);
  });

  test('shorter-than-bins input spreads samples instead of leaving trailing bins empty', () => {
    const pcm = new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5]);
    const peaks = computeWaveformPeaks(pcm, 10);
    assert.equal(peaks.length, 10);
    assert.ok(Math.abs(peaks[9] - 0.5) < 1e-6, `last bin ${peaks[9]}`);
    assert.ok(peaks.every((p) => p > 0), `peaks ${peaks}`);
  });

  test('empty input yields all-zero bins', () => {
    assert.deepEqual(computeWaveformPeaks(new Float32Array(0), 4), [0, 0, 0, 0]);
  });
});
