import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { SharedChunkBufferPool } from '../src/engine/bufferPool.ts';
import {
  buildCanonicalAnchorFromPcm,
  generateDemoReferenceVoice,
  synthesizeZeroDriftChunk,
  TARGET_SAMPLE_RATE,
} from '../src/engine/dsp.ts';
import type { NormalizedScriptChunk, PipelineConfig } from '../src/engine/types.ts';

const config = {
  architecture: 'golden_narrator_vc',
  cleaningMode: 'speaking_isolation',
  f0LockMaxDriftHz: 8,
  targetLufs: -18,
  truePeakLimitDbtp: -1.5,
  enableDeEsser: true,
} as unknown as PipelineConfig;

const demo = generateDemoReferenceVoice('clean');
const anchor = buildCanonicalAnchorFromPcm(demo.pcm, TARGET_SAMPLE_RATE, demo.fileName, 'clean', config.cleaningMode);

function chunkOf(wordCount: number): NormalizedScriptChunk {
  const text = Array.from({ length: wordCount }, () => 'word').join(' ');
  return { id: 'c', index: 0, chapterIndex: 0, chapterTitle: 'c', rawText: text, normalizedText: text, pauseAfterMs: 300, wordCount, status: 'pending' };
}

describe('synthesizeZeroDriftChunk estimatedWpm (IMP-04)', () => {
  test('matches the rendered duration for a normal chunk', () => {
    const { metrics } = synthesizeZeroDriftChunk(chunkOf(12), anchor, config, new SharedChunkBufferPool(30));
    assert.ok(Math.abs(metrics.estimatedWpm - (12 / metrics.durationSec) * 60) < 1);
    assert.ok(Math.abs(metrics.estimatedWpm - 156) < 4);
  });

  test('reports the real (faster) pace when the 18 s duration clamp kicks in', () => {
    const { metrics } = synthesizeZeroDriftChunk(chunkOf(80), anchor, config, new SharedChunkBufferPool(30));
    assert.equal(metrics.durationSec, 18);
    assert.ok(metrics.estimatedWpm > 250, `wpm ${metrics.estimatedWpm}`);
  });
});
