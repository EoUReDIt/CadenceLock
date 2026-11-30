import type { BufferPoolStats } from './types';

/**
 * PenguinCut §3 GPU/RAM Discipline:
 * Single pre-allocated chunk workspace (default 30s @ 48 kHz = 1,440,000 float32 samples)
 * reused across all narration chunks instead of allocating per-sentence buffers.
 */
function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

export class SharedChunkBufferPool {
  private readonly workspace: Float32Array;
  private activeBorrows = 0;
  private totalBorrows = 0;
  private audioDataOpened = 0;
  private audioDataClosed = 0;
  private stallRecoveries = 0;

  constructor(maxSeconds = 30, sampleRate = 48000) {
    this.workspace = new Float32Array(maxSeconds * sampleRate);
  }

  /**
   * Executes a synchronous or asynchronous DSP task against the reused Float32Array view.
   * The borrow stays active until the task returns or, for an async task, until its promise
   * settles, so the shared workspace is never handed out twice at once. An overlapping
   * borrow throws instead of silently overwriting samples another task is still using.
   */
  public withWorkspace<T>(sampleCount: number, fn: (buffer: Float32Array) => T): T {
    if (sampleCount > this.workspace.length) {
      throw new RangeError(
        `Requested ${sampleCount} samples exceeds pooled capacity (${this.workspace.length}). Split text chunk before synthesis.`
      );
    }
    if (this.activeBorrows > 0) {
      throw new Error(
        'Shared chunk workspace is already borrowed. Pooled synthesis must run with concurrency = 1.'
      );
    }
    this.activeBorrows += 1;
    this.totalBorrows += 1;
    let released = false;
    const release = () => {
      if (!released) {
        released = true;
        this.activeBorrows -= 1;
      }
    };
    const view = this.workspace.subarray(0, sampleCount);
    view.fill(0);
    try {
      const result = fn(view);
      if (isPromiseLike(result)) {
        return Promise.resolve(result).finally(release) as T;
      }
      release();
      return result;
    } catch (err) {
      release();
      throw err;
    }
  }

  /**
   * Tracks explicit AudioData lifecycle so surface leaks are caught deterministically.
   */
  public trackAudioDataLifecycle<T>(
    createHandle: () => { close: () => void },
    useHandle: (handle: { close: () => void }) => T
  ): T {
    const handle = createHandle();
    this.audioDataOpened += 1;
    try {
      return useHandle(handle);
    } finally {
      handle.close();
      this.audioDataClosed += 1;
    }
  }

  public recordStallRecovery(): void {
    this.stallRecoveries += 1;
  }

  public resetTelemetry(): void {
    this.totalBorrows = 0;
    this.audioDataOpened = 0;
    this.audioDataClosed = 0;
    this.stallRecoveries = 0;
  }

  public getStats(): BufferPoolStats {
    return {
      maxCapacitySamples: this.workspace.length,
      workspaceBytes: this.workspace.byteLength,
      activeBorrows: this.activeBorrows,
      totalBorrows: this.totalBorrows,
      audioDataOpened: this.audioDataOpened,
      audioDataClosed: this.audioDataClosed,
      leakedHandles: Math.max(0, this.audioDataOpened - this.audioDataClosed) + this.activeBorrows,
      stallRecoveries: this.stallRecoveries,
    };
  }
}

/**
 * PenguinCut §1 & §6 Hardware Stall Watchdog:
 * Guards inference or hardware decoding calls with a strict idle timeout (default 6,000 ms).
 * On stall, disposes the hung session cleanly and throws a typed StallTimeoutError so the
 * caller can immediately step down the fallback ladder.
 */
export class StallTimeoutError extends Error {
  public readonly timeoutMs: number;
  constructor(timeoutMs: number, stage: string) {
    super(`Hardware session stalled after ${timeoutMs} ms during ${stage}. Disposed cleanly and triggered fallback.`);
    this.name = 'StallTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

export async function withStallWatchdog<T>(
  stage: string,
  operation: () => Promise<T>,
  onDispose: () => void,
  timeoutMs = 6000
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const stallError = new StallTimeoutError(timeoutMs, stage);
      try {
        onDispose();
      } catch (disposeErr) {
        // A failing dispose must not escape the timer as an uncaught exception; keep the
        // stall as the primary error so callers still step down the fallback ladder.
        (stallError as Error & { cause?: unknown }).cause = disposeErr;
      }
      reject(stallError);
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation(), timeoutPromise]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

export const sharedAudioPool = new SharedChunkBufferPool(30, 48000);
