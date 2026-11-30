import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeReferenceFile, MAX_FULL_DECODE_BYTES, MAX_PROBE_BYTES } from '../src/engine/dsp.ts';

const MB = 1024 * 1024;

/** A fake decoder that, like decodeAudioData on MP4/MOV with a trailing moov, fails on truncated input. */
function decoderNeedingWholeFile(fileSize: number) {
  const calls: number[] = [];
  const decode = async (buf: ArrayBuffer) => {
    calls.push(buf.byteLength);
    if (buf.byteLength < fileSize) throw new Error('EncodingError: Unable to decode audio data');
    return { tag: 'decoded', bytes: buf.byteLength };
  };
  return { decode, calls };
}

function fileOf(size: number, name = 'clip.mov'): File {
  return new File([new Uint8Array(size)], name);
}

describe('decodeReferenceFile (BUG-10)', () => {
  test('decodes only the leading probe slice when that works', async () => {
    const file = fileOf(10 * MB, 'long.wav');
    const calls: number[] = [];
    const res = await decodeReferenceFile(file, async (buf) => {
      calls.push(buf.byteLength);
      return 'ok';
    });
    assert.deepEqual(calls, [MAX_PROBE_BYTES]);
    assert.equal(res.usedFullFile, false);
    assert.equal(res.probedBytes, MAX_PROBE_BYTES);
  });

  test('retries with the whole file when the slice cuts off a trailing moov', async () => {
    const file = fileOf(9 * MB);
    const { decode, calls } = decoderNeedingWholeFile(file.size);
    const res = await decodeReferenceFile(file, decode);
    assert.deepEqual(calls, [MAX_PROBE_BYTES, file.size]);
    assert.equal(res.usedFullFile, true);
    assert.equal(res.probedBytes, file.size);
    assert.deepEqual(res.decoded, { tag: 'decoded', bytes: file.size });
  });

  test('small files are decoded once, whole, and their errors pass through', async () => {
    const file = fileOf(MB);
    await assert.rejects(
      decodeReferenceFile(file, async () => {
        throw new Error('corrupt');
      }),
      /corrupt/
    );
  });

  test('files over the full-decode cap fail with an actionable message instead of loading', async () => {
    const file = fileOf(MAX_FULL_DECODE_BYTES + 1);
    const { decode, calls } = decoderNeedingWholeFile(file.size);
    await assert.rejects(decodeReferenceFile(file, decode), /trim|convert/i);
    assert.deepEqual(calls, [MAX_PROBE_BYTES], 'never reads the whole oversize file');
  });
});
