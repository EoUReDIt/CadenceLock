import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { SharedChunkBufferPool, StallTimeoutError, withStallWatchdog } from '../src/engine/bufferPool.ts';

describe('SharedChunkBufferPool.withWorkspace', () => {
  test('releases the borrow after a synchronous task, even when it throws', () => {
    const pool = new SharedChunkBufferPool(1, 1000);
    assert.equal(pool.withWorkspace(10, (b) => b.length), 10);
    assert.throws(() => pool.withWorkspace(10, () => { throw new Error('boom'); }), /boom/);
    assert.equal(pool.getStats().activeBorrows, 0);
    assert.equal(pool.getStats().leakedHandles, 0);
  });

  test('keeps an async borrow active until its promise settles', async () => {
    const pool = new SharedChunkBufferPool(1, 1000);
    let release!: () => void;
    const pending = pool.withWorkspace(10, (buf) =>
      new Promise<number>((r) => { release = () => r(buf.length); })
    );
    assert.equal(pool.getStats().activeBorrows, 1, 'workspace still in use while async task runs');
    release();
    assert.equal(await pending, 10);
    assert.equal(pool.getStats().activeBorrows, 0);
  });

  test('refuses an overlapping borrow that would overwrite a workspace in use', async () => {
    const pool = new SharedChunkBufferPool(1, 1000);
    let release!: () => void;
    const pending = pool.withWorkspace(10, () => new Promise<void>((r) => { release = r; }));
    assert.throws(() => pool.withWorkspace(10, () => 0), /already borrowed/);
    release();
    await pending;
    assert.equal(pool.withWorkspace(10, () => 1), 1);
  });

  test('rejects requests larger than capacity', () => {
    const pool = new SharedChunkBufferPool(1, 1000);
    assert.throws(() => pool.withWorkspace(1001, () => 0), RangeError);
  });
});

describe('withStallWatchdog', () => {
  test('resolves and clears its timer when the operation finishes in time', async () => {
    let disposed = false;
    const v = await withStallWatchdog('op', async () => 7, () => { disposed = true; }, 50);
    assert.equal(v, 7);
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(disposed, false);
  });

  test('rejects with StallTimeoutError even when onDispose itself throws', async () => {
    const uncaught: unknown[] = [];
    const onUncaught = (e: unknown) => uncaught.push(e);
    process.on('uncaughtException', onUncaught);
    try {
      await assert.rejects(
        withStallWatchdog('gpu', () => new Promise<never>(() => {}), () => { throw new Error('dispose failed'); }, 10),
        (err: unknown) => err instanceof StallTimeoutError && (err as Error & { cause?: unknown }).cause instanceof Error
      );
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(uncaught.length, 0, 'dispose error must not escape as an uncaught exception');
    } finally {
      process.off('uncaughtException', onUncaught);
    }
  });
});
