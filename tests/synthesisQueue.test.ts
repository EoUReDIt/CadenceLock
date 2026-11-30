import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { runSynthesisQueue, synthesisConfigKey } from '../src/engine/synthesisQueue.ts';
import { parseManuscriptToChunks } from '../src/engine/scriptNormalizer.ts';
import { SharedChunkBufferPool } from '../src/engine/bufferPool.ts';
import { buildCanonicalAnchorFromPcm, generateDemoReferenceVoice, TARGET_SAMPLE_RATE } from '../src/engine/dsp.ts';
import { DEFAULT_PIPELINE_CONFIG } from '../src/data/blueprintData.ts';

const demo = generateDemoReferenceVoice('clean');
const anchor = buildCanonicalAnchorFromPcm(demo.pcm, TARGET_SAMPLE_RATE, demo.fileName, 'clean', 'speaking_isolation');
const chunks = parseManuscriptToChunks('# Ch 1\nFirst sentence is here. Second sentence is here. Third one too.');

describe('runSynthesisQueue', () => {
  test('masters every chunk in order and reports progress after each', async () => {
    const progress: number[] = [];
    const result = await runSynthesisQueue(chunks, anchor, DEFAULT_PIPELINE_CONFIG, new SharedChunkBufferPool(30), {
      yieldMs: 0,
      onUpdate: (_c, pct) => progress.push(pct),
      isCancelled: () => false,
    });
    assert.ok(result);
    assert.deepEqual(result.chunks.map((c) => c.status), ['mastered', 'mastered', 'mastered']);
    assert.ok(result.chunks.every((c) => c.pcm && c.metrics));
    assert.ok(progress.every((p, i) => i === 0 || p >= progress[i - 1]), `non-decreasing: ${progress}`);
    assert.equal(progress[progress.length - 1], 100);
    assert.deepEqual([...new Set(progress)], [0, 33, 67, 100]);
    assert.ok(result.waveform.length === 160);
  });

  test('stops without publishing results once cancelled mid-run', async () => {
    let updates = 0;
    let cancelled = false;
    const result = await runSynthesisQueue(chunks, anchor, DEFAULT_PIPELINE_CONFIG, new SharedChunkBufferPool(30), {
      yieldMs: 0,
      onUpdate: () => {
        updates += 1;
        if (updates === 3) cancelled = true; // e.g. the anchor changed on another tab
      },
      isCancelled: () => cancelled,
    });
    assert.equal(result, null);
    const updatesAtCancel = updates;
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(updates, updatesAtCancel, 'no updates after cancellation');
  });

  test('records a failing chunk as an error and continues with the rest', async () => {
    const huge = { ...chunks[0], id: 'huge', wordCount: 10_000 };
    const errors: string[] = [];
    const result = await runSynthesisQueue([huge, chunks[1]], anchor, DEFAULT_PIPELINE_CONFIG, new SharedChunkBufferPool(2), {
      yieldMs: 0,
      onUpdate: () => {},
      isCancelled: () => false,
      onChunkError: (i, msg) => errors.push(`${i}:${msg}`),
    });
    assert.ok(result);
    assert.deepEqual(result.chunks.map((c) => c.status), ['error', 'mastered']);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /^0:.*exceeds pooled capacity/);
  });
});

describe('synthesisConfigKey', () => {
  test('changes only for settings that alter synthesized audio', () => {
    const base = synthesisConfigKey(DEFAULT_PIPELINE_CONFIG);
    assert.notEqual(synthesisConfigKey({ ...DEFAULT_PIPELINE_CONFIG, targetLufs: -16 }), base);
    assert.notEqual(synthesisConfigKey({ ...DEFAULT_PIPELINE_CONFIG, architecture: 'stateless_anchored_tts' }), base);
    assert.notEqual(synthesisConfigKey({ ...DEFAULT_PIPELINE_CONFIG, enableDeEsser: false }), base);
    assert.equal(synthesisConfigKey({ ...DEFAULT_PIPELINE_CONFIG, exportProfile: 'lossless_wav_opfs' }), base);
    assert.equal(synthesisConfigKey({ ...DEFAULT_PIPELINE_CONFIG, inferenceTier: 'wasm_simd' }), base);
  });
});
