import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBarLayout } from '../src/components/waveformLayout.ts';

describe('computeBarLayout (BUG-12)', () => {
  for (const [width, count] of [[300, 140], [300, 160], [240, 160], [1200, 140], [96, 400]] as const) {
    test(`${count} bars fit inside ${width} px`, () => {
      const { barWidth, gap, slot } = computeBarLayout(width, count);
      const lastRight = (count - 1) * slot + barWidth;
      assert.ok(lastRight <= width + 1e-9, `last bar ends at ${lastRight} > ${width}`);
      assert.ok(barWidth > 0 && gap >= 0);
      assert.ok(Math.abs(slot * count - width) < 1e-9, 'bars span the full width');
    });
  }

  test('keeps the 2 px design gap when there is room', () => {
    assert.equal(computeBarLayout(1200, 140).gap, 2);
  });

  test('empty peaks produce no layout error', () => {
    assert.deepEqual(computeBarLayout(300, 0), { slot: 0, barWidth: 0, gap: 0 });
  });
});
