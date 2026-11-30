import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { stitchChunksWithCrossfadeAndRoomTone } from '../src/engine/dsp.ts';
import type { NormalizedScriptChunk } from '../src/engine/types.ts';

const SR = 48000;

function chunk(index: number, seconds: number, pauseAfterMs: number, chapterTitle = 'Ch 1'): NormalizedScriptChunk {
  const pcm = new Float32Array(Math.floor(seconds * SR)).fill(0.5);
  return {
    id: `c${index}`,
    index,
    chapterIndex: 0,
    chapterTitle,
    rawText: 'x',
    normalizedText: 'x',
    pauseAfterMs,
    wordCount: 1,
    status: 'mastered',
    pcm,
  };
}

describe('stitchChunksWithCrossfadeAndRoomTone', () => {
  test('output length equals chunks plus inter-chunk pauses (final chunk not truncated)', () => {
    const chunks = [chunk(0, 1, 300), chunk(1, 1, 300), chunk(2, 1, 620)];
    const { pcm } = stitchChunksWithCrossfadeAndRoomTone(chunks, SR, 30, -60);
    const expected = 3 * SR + 2 * Math.floor(0.3 * SR); // last pause is not appended
    assert.equal(pcm.length, expected);
  });

  test('final chunk fade-out is fully present and ends near silence', () => {
    const chunks = [chunk(0, 1, 300), chunk(1, 1, 300)];
    const { pcm } = stitchChunksWithCrossfadeAndRoomTone(chunks, SR, 30, -60);
    const fade = Math.floor(0.03 * SR);
    // Midway through the fade-out the gain is sin(pi/4) ≈ 0.707 → sample ≈ 0.35
    const mid = pcm[pcm.length - 1 - Math.floor(fade / 2)];
    assert.ok(Math.abs(mid - 0.5 * Math.SQRT1_2) < 0.02, `mid-fade sample ${mid}`);
    assert.ok(Math.abs(pcm[pcm.length - 1]) < 0.01, `last sample ${pcm[pcm.length - 1]}`);
  });

  test('chapter markers never extend past the end of the stitched audio', () => {
    const chunks = [chunk(0, 1, 300, 'A'), chunk(1, 0.5, 300, 'B')];
    const { pcm, chapters } = stitchChunksWithCrossfadeAndRoomTone(chunks, SR, 30, -60);
    const durationSec = pcm.length / SR;
    for (const ch of chapters) {
      assert.ok(ch.endSec <= durationSec + 1e-9, `${ch.title} endSec ${ch.endSec} > ${durationSec}`);
    }
    assert.deepEqual(chapters.map((c) => c.title), ['A', 'B']);
  });
});
