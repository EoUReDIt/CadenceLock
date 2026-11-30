import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createSerialPositionalWriter, type PositionalWritable } from '../src/engine/audioExporter.ts';

function deferredWritable(opts: { failAt?: number } = {}) {
  const calls: { position: number; bytes: number[] }[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const writable: PositionalWritable = {
    async write({ position, data }) {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight -= 1;
      if (opts.failAt !== undefined && calls.length === opts.failAt) {
        throw new Error('QuotaExceededError');
      }
      calls.push({ position, bytes: Array.from(data) });
    },
  };
  return { writable, calls, maxInFlight: () => maxInFlight };
}

describe('createSerialPositionalWriter', () => {
  test('writes in order, one at a time, and drain waits for all of them', async () => {
    const { writable, calls, maxInFlight } = deferredWritable();
    const writer = createSerialPositionalWriter(writable);
    writer.write(new Uint8Array([1, 2]), 0);
    writer.write(new Uint8Array([3]), 2);
    writer.write(new Uint8Array([4]), 3);
    assert.equal(calls.length, 0, 'writes are queued, not performed synchronously');
    await writer.drain();
    assert.deepEqual(calls.map((c) => c.position), [0, 2, 3]);
    assert.equal(maxInFlight(), 1);
  });

  test('copies data so later mutation of the muxer buffer does not corrupt queued writes', async () => {
    const { writable, calls } = deferredWritable();
    const writer = createSerialPositionalWriter(writable);
    const reused = new Uint8Array([9, 9]);
    writer.write(reused, 0);
    reused.fill(0);
    await writer.drain();
    assert.deepEqual(calls[0].bytes, [9, 9]);
  });

  test('surfaces the first write error from drain() and skips later writes', async () => {
    const { writable, calls } = deferredWritable({ failAt: 1 });
    const writer = createSerialPositionalWriter(writable);
    writer.write(new Uint8Array([1]), 0);
    writer.write(new Uint8Array([2]), 1);
    writer.write(new Uint8Array([3]), 2);
    await assert.rejects(writer.drain(), /QuotaExceededError/);
    assert.equal(calls.length, 1);
    assert.match(writer.error?.message ?? '', /QuotaExceededError/);
  });
});
