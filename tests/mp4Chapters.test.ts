import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import {
  addChaptersToMp4Buffer,
  buildChplBox,
  injectChaptersIntoMoov,
  listTopLevelBoxes,
} from '../src/engine/mp4Chapters.ts';

const CHAPTERS = [
  { title: 'Chapter 2: Hardware Discipline', startSec: 12.5, endSec: 30 },
  { title: 'Chapter 1: The Acoustic Horizon', startSec: 0, endSec: 12.5 },
];

function box(type: string, payload: Uint8Array = new Uint8Array(0)): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(payload, 8);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Muxes a short mono AAC-LC track with mp4-muxer exactly as the exporter does (moov last). */
function muxTinyM4b(): ArrayBuffer {
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    audio: { codec: 'aac', numberOfChannels: 1, sampleRate: 48000 },
    fastStart: false,
  });
  const frameUs = Math.round((1024 / 48000) * 1e6);
  // AudioSpecificConfig: AAC-LC, 48 kHz, mono
  const meta = { decoderConfig: { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 1, description: new Uint8Array([0x11, 0x88]) } };
  for (let i = 0; i < 2000; i++) {
    // Silent AAC-LC raw frame (mono, 48 kHz)
    muxer.addAudioChunkRaw(new Uint8Array([0x00, 0xc8, 0x00, 0x80, 0x23, 0x80]), 'key', i * frameUs, frameUs, i === 0 ? meta : undefined);
  }
  muxer.finalize();
  return target.buffer;
}

describe('buildChplBox', () => {
  test('encodes a version-1 chpl with sorted 100 ns timestamps and titles', () => {
    const chpl = buildChplBox(CHAPTERS);
    const view = new DataView(chpl.buffer);
    assert.equal(view.getUint32(0), chpl.length);
    assert.equal(new TextDecoder().decode(chpl.subarray(4, 8)), 'chpl');
    assert.equal(chpl[8], 1);
    assert.equal(chpl[16], 2);
    assert.equal(view.getBigUint64(17), 0n);
    const firstLen = chpl[25];
    assert.equal(new TextDecoder().decode(chpl.subarray(26, 26 + firstLen)), 'Chapter 1: The Acoustic Horizon');
    assert.equal(view.getBigUint64(26 + firstLen), 125_000_000n);
  });

  test('truncates long UTF-8 titles to 255 bytes without splitting a code point', () => {
    const chpl = buildChplBox([{ title: 'é'.repeat(200), startSec: 0, endSec: 1 }]);
    const len = chpl[25];
    assert.ok(len <= 255 && len % 2 === 0, `len ${len}`);
    assert.equal(new TextDecoder('utf-8', { fatal: true }).decode(chpl.subarray(26, 26 + len)), 'é'.repeat(len / 2));
  });
});

describe('injectChaptersIntoMoov', () => {
  test('appends udta/chpl when moov has no udta, fixing the moov size', () => {
    const moov = box('moov', box('mvhd', new Uint8Array(20)));
    const out = injectChaptersIntoMoov(moov, CHAPTERS);
    assert.equal(new DataView(out.buffer).getUint32(0), out.length);
    assert.equal(new TextDecoder().decode(out.subarray(moov.length + 4, moov.length + 8)), 'udta');
    assert.equal(new TextDecoder().decode(out.subarray(moov.length + 12, moov.length + 16)), 'chpl');
  });

  test('extends an existing udta, keeps its other children and replaces an old chpl', () => {
    const meta = box('meta', new Uint8Array(12));
    const oldChpl = buildChplBox([{ title: 'old', startSec: 0, endSec: 1 }]);
    const trak = box('trak', new Uint8Array(4));
    const moov = box('moov', concat(box('mvhd', new Uint8Array(20)), box('udta', concat(meta, oldChpl)), trak));
    const out = injectChaptersIntoMoov(moov, CHAPTERS);
    const text = new TextDecoder('latin1').decode(out);
    assert.equal(text.split('chpl').length - 1, 1, 'exactly one chpl');
    assert.ok(!text.includes('old'));
    assert.ok(text.includes('meta') && text.endsWith(new TextDecoder('latin1').decode(trak)));
    assert.equal(new DataView(out.buffer).getUint32(0), out.length);
  });
});

describe('addChaptersToMp4Buffer on a real mp4-muxer file', () => {
  test('keeps moov last and the structure walkable', async () => {
    const original = muxTinyM4b();
    const out = await addChaptersToMp4Buffer(original, CHAPTERS);
    const boxes = await listTopLevelBoxes(async (o, l) => out.subarray(o, o + l), out.length);
    assert.deepEqual(boxes.map((b) => b.type), ['ftyp', 'mdat', 'moov']);
    assert.equal(out.length, original.byteLength + 8 + buildChplBox(CHAPTERS).length);
  });

  let hasFfprobe = true;
  try {
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
  } catch {
    hasFfprobe = false;
  }

  test('ffprobe reads the chapter list', { skip: hasFfprobe ? false : 'ffprobe not installed' }, async () => {
    const out = await addChaptersToMp4Buffer(muxTinyM4b(), CHAPTERS);
    const dir = mkdtempSync(join(tmpdir(), 'cadencelock-chpl-'));
    try {
      const file = join(dir, 'book.m4b');
      writeFileSync(file, out);
      const json = JSON.parse(
        execFileSync('ffprobe', ['-v', 'error', '-show_chapters', '-of', 'json', file]).toString()
      ) as { chapters: { start_time: string; tags?: { title?: string } }[] };
      assert.deepEqual(
        json.chapters.map((c) => [Number(c.start_time), c.tags?.title]),
        [
          [0, 'Chapter 1: The Acoustic Horizon'],
          [12.5, 'Chapter 2: Hardware Discipline'],
        ]
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
