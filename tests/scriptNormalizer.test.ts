import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SAMPLE_MANUSCRIPT,
  normalizeNarrationText,
  parseManuscriptToChunks,
  splitSentences,
} from '../src/engine/scriptNormalizer.ts';

describe('splitSentences', () => {
  test('does not split after title abbreviations', () => {
    assert.deepEqual(splitSentences('Dr. Elena Vance arrived. Mr. Smith left.'), [
      'Dr. Elena Vance arrived.',
      'Mr. Smith left.',
    ]);
  });

  test('does not split after e.g. / i.e. / vs.', () => {
    assert.deepEqual(
      splitSentences('Rooms leak, e.g. a subtle echo. Codecs differ, i.e. AAC vs. MP3 here.'),
      ['Rooms leak, e.g. a subtle echo.', 'Codecs differ, i.e. AAC vs. MP3 here.']
    );
  });

  test('does not split after single-letter initials', () => {
    assert.deepEqual(splitSentences('J. R. Tolkien wrote it. Then he slept.'), [
      'J. R. Tolkien wrote it.',
      'Then he slept.',
    ]);
  });

  test('still splits on ordinary terminal punctuation', () => {
    assert.deepEqual(splitSentences('One. Two! Three? Four.'), ['One.', 'Two!', 'Three?', 'Four.']);
  });
});

describe('normalizeNarrationText numbers', () => {
  const cases: [string, string][] = [
    ['In 2000 it began', 'In two thousand it began'],
    ['In 2005 it grew', 'In two thousand five it grew'],
    ['In 2026 it shipped', 'In twenty twenty-six it shipped'],
    ['In 1900 and 1984', 'In nineteen hundred and nineteen eighty-four'],
    ['It costs 3.5 dollars', 'It costs three point five dollars'],
    ['over 1,200 sentences', 'over one thousand two hundred sentences'],
    ['a 1,250,000 budget', 'a one million two hundred fifty thousand budget'],
    ['sampled at 44.1 kHz', 'sampled at forty-four point one kilohertz'],
    ['pitch within 4 Hz', 'pitch within four hertz'],
    ['about 0.05 seconds', 'about zero point zero five seconds'],
  ];
  for (const [input, expected] of cases) {
    test(`${input} → ${expected}`, () => {
      assert.equal(normalizeNarrationText(input), expected);
    });
  }
});

describe('parseManuscriptToChunks', () => {
  test('sample manuscript never yields an orphan abbreviation chunk', () => {
    const chunks = parseManuscriptToChunks(DEFAULT_SAMPLE_MANUSCRIPT);
    for (const c of chunks) {
      assert.ok(c.wordCount >= 3, `chunk ${c.index} too short: ${JSON.stringify(c.normalizedText)}`);
    }
    assert.match(chunks[0].normalizedText, /^Doctor Elena Vance adjusted/);
  });

  test('paragraph-final chunk gets the long pause, mid-paragraph sentences the medium one', () => {
    const chunks = parseManuscriptToChunks('# Chapter 1\nFirst sentence here. Second sentence here.');
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].pauseAfterMs, 350);
    assert.equal(chunks[1].pauseAfterMs, 620);
    assert.equal(chunks[0].chapterTitle, 'Chapter 1');
  });
});

describe('long segment hard split (IMP-04)', () => {
  test('a comma-free sentence longer than the budget is split into word windows', () => {
    const words = Array.from({ length: 70 }, (_, i) => `w${i}`).join(' ') + '.';
    const chunks = parseManuscriptToChunks(words, 28);
    assert.deepEqual(chunks.map((c) => c.rawText.split(/\s+/).length), [28, 28, 14]);
    assert.deepEqual(chunks.map((c) => c.pauseAfterMs), [180, 180, 620]);
  });
});
