import type { ExportChapterMarker } from './types';

/**
 * Nero-style chapter list (`moov/udta/chpl`) for MP4 / M4B audiobooks.
 *
 * mp4-muxer writes no chapter metadata, so after the container is finalized (with the
 * `moov` box last, i.e. `fastStart: false`) we rewrite only that trailing `moov`, adding
 * a `udta/chpl` child. Because `moov` stays after `mdat`, no sample offsets (`stco`) move.
 * `chpl` is read by Apple Books/iTunes-era players, VLC, ffmpeg/ffprobe and most
 * audiobook apps.
 */

const MAX_CHAPTERS = 255;
const MAX_TITLE_BYTES = 255;
const CHPL_TICKS_PER_SECOND = 10_000_000; // chpl timestamps are in 100 ns units

export interface Mp4BoxInfo {
  type: string;
  offset: number;
  size: number;
}

/** Reads `length` bytes at `offset` from the container being inspected. */
export type ByteReader = (offset: number, length: number) => Promise<Uint8Array>;

function readType(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
}

function writeU32(bytes: Uint8Array, at: number, value: number): void {
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(at, value);
}

function readU32(bytes: Uint8Array, at: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at);
}

/** Walks the top-level boxes of an MP4 file of `fileSize` bytes. */
export async function listTopLevelBoxes(read: ByteReader, fileSize: number): Promise<Mp4BoxInfo[]> {
  const boxes: Mp4BoxInfo[] = [];
  let offset = 0;
  while (offset + 8 <= fileSize) {
    const header = await read(offset, Math.min(16, fileSize - offset));
    let size = readU32(header, 0);
    const type = readType(header, 4);
    if (size === 1) {
      if (header.length < 16) throw new Error(`Truncated 64-bit size for ${type} box at ${offset}`);
      const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
      size = Number(view.getBigUint64(8));
    } else if (size === 0) {
      size = fileSize - offset; // box extends to end of file
    }
    if (size < 8 || offset + size > fileSize) {
      throw new Error(`Malformed MP4: ${type} box at ${offset} has size ${size}`);
    }
    boxes.push({ type, offset, size });
    offset += size;
  }
  return boxes;
}

/** Truncates a UTF-8 encoding to at most `max` bytes without splitting a code point. */
function utf8Truncate(text: string, max: number): Uint8Array {
  const encoded = new TextEncoder().encode(text);
  if (encoded.length <= max) return encoded;
  let end = max;
  while (end > 0 && (encoded[end] & 0xc0) === 0x80) end -= 1; // back off continuation bytes
  return encoded.slice(0, end);
}

/** Builds a version-1 `chpl` full box from chapter markers (sorted, capped at 255). */
export function buildChplBox(chapters: ExportChapterMarker[]): Uint8Array {
  const sorted = [...chapters].sort((a, b) => a.startSec - b.startSec).slice(0, MAX_CHAPTERS);
  const titles = sorted.map((c) => utf8Truncate(c.title || 'Chapter', MAX_TITLE_BYTES));
  // header(8) + version/flags(4) + reserved(4) + count(1) + per chapter: start(8) + len(1) + title
  const size = 8 + 4 + 4 + 1 + titles.reduce((acc, t) => acc + 9 + t.length, 0);
  const box = new Uint8Array(size);
  const view = new DataView(box.buffer);
  view.setUint32(0, size);
  box.set([0x63, 0x68, 0x70, 0x6c], 4); // 'chpl'
  view.setUint8(8, 1); // version 1, flags 0
  view.setUint32(12, 0); // reserved
  view.setUint8(16, sorted.length);
  let at = 17;
  sorted.forEach((chapter, i) => {
    const ticks = BigInt(Math.max(0, Math.round(chapter.startSec * CHPL_TICKS_PER_SECOND)));
    view.setBigUint64(at, ticks);
    view.setUint8(at + 8, titles[i].length);
    box.set(titles[i], at + 9);
    at += 9 + titles[i].length;
  });
  return box;
}

/**
 * Returns a copy of `moov` with a `udta/chpl` chapter list added. An existing `udta` is
 * extended (any existing `chpl` inside it is replaced); otherwise a new `udta` is appended.
 */
export function injectChaptersIntoMoov(moov: Uint8Array, chapters: ExportChapterMarker[]): Uint8Array {
  if (readType(moov, 4) !== 'moov' || readU32(moov, 0) !== moov.length) {
    throw new Error('injectChaptersIntoMoov expects exactly one complete 32-bit moov box');
  }
  const chpl = buildChplBox(chapters);

  // Find a direct udta child of moov.
  let udtaOffset = -1;
  for (let at = 8; at + 8 <= moov.length; ) {
    const size = readU32(moov, at);
    if (size < 8 || at + size > moov.length) throw new Error(`Malformed moov child at ${at}`);
    if (readType(moov, at + 4) === 'udta') {
      udtaOffset = at;
      break;
    }
    at += size;
  }

  if (udtaOffset === -1) {
    const out = new Uint8Array(moov.length + 8 + chpl.length);
    out.set(moov, 0);
    writeU32(out, moov.length, 8 + chpl.length);
    out.set([0x75, 0x64, 0x74, 0x61], moov.length + 4); // 'udta'
    out.set(chpl, moov.length + 8);
    writeU32(out, 0, out.length);
    return out;
  }

  // Rebuild udta: keep its non-chpl children, then append the new chpl.
  const udtaSize = readU32(moov, udtaOffset);
  const kept: Uint8Array[] = [];
  for (let at = udtaOffset + 8; at + 8 <= udtaOffset + udtaSize; ) {
    const size = readU32(moov, at);
    if (size < 8 || at + size > udtaOffset + udtaSize) throw new Error(`Malformed udta child at ${at}`);
    if (readType(moov, at + 4) !== 'chpl') kept.push(moov.subarray(at, at + size));
    at += size;
  }
  const newUdtaSize = 8 + kept.reduce((a, k) => a + k.length, 0) + chpl.length;
  const out = new Uint8Array(moov.length - udtaSize + newUdtaSize);
  out.set(moov.subarray(0, udtaOffset), 0);
  let at = udtaOffset;
  writeU32(out, at, newUdtaSize);
  out.set([0x75, 0x64, 0x74, 0x61], at + 4);
  at += 8;
  for (const k of kept) {
    out.set(k, at);
    at += k.length;
  }
  out.set(chpl, at);
  at += chpl.length;
  out.set(moov.subarray(udtaOffset + udtaSize), at);
  writeU32(out, 0, out.length);
  return out;
}

/**
 * Locates the trailing `moov` of a finalized MP4 and returns its offset plus the rewritten
 * box. The caller writes `moov` back at `offset` (the file grows by the chapter list).
 */
export async function buildChapteredMoov(
  read: ByteReader,
  fileSize: number,
  chapters: ExportChapterMarker[]
): Promise<{ offset: number; moov: Uint8Array }> {
  const boxes = await listTopLevelBoxes(read, fileSize);
  const last = boxes[boxes.length - 1];
  if (!last || last.type !== 'moov') {
    throw new Error('Chapter injection requires the moov box to be last (mux with fastStart: false)');
  }
  const moov = await read(last.offset, last.size);
  return { offset: last.offset, moov: injectChaptersIntoMoov(moov, chapters) };
}

/** In-memory convenience: returns a new MP4 buffer with chapters added. */
export async function addChaptersToMp4Buffer(
  buffer: ArrayBuffer,
  chapters: ExportChapterMarker[]
): Promise<Uint8Array> {
  const bytes = new Uint8Array(buffer);
  const { offset, moov } = await buildChapteredMoov(
    async (o, l) => bytes.subarray(o, o + l),
    bytes.length,
    chapters
  );
  const out = new Uint8Array(offset + moov.length);
  out.set(bytes.subarray(0, offset), 0);
  out.set(moov, offset);
  return out;
}
