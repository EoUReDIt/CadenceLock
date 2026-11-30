import type { NormalizedScriptChunk } from './types';

const ABBREVIATIONS: [RegExp, string][] = [
  [/\bDr\./g, 'Doctor'],
  [/\bMr\./g, 'Mister'],
  [/\bMrs\./g, 'Missus'],
  [/\bMs\./g, 'Miz'],
  [/\bProf\./g, 'Professor'],
  [/\bSt\./g, 'Saint'],
  [/\bvs\./gi, 'versus'],
  [/\be\.g\./gi, 'for example'],
  [/\bi\.e\./gi, 'that is'],
  [/\b(\d+)\s*kHz\b/gi, '$1 kilohertz'],
  [/\b(\d+)\s*Hz\b/gi, '$1 hertz'],
  [/\b(\d+)\s*ms\b/gi, '$1 milliseconds'],
  [/\b(\d+)\s*dB\b/gi, '$1 decibels'],
  [/\b(\d+)\s*%/g, '$1 percent'],
];

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen',
];

const TENS = [
  '', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety',
];

function numberToWords(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) return String(n);
  if (n < 20) return ONES[n];
  if (n < 100) {
    const t = Math.floor(n / 10);
    const o = n % 10;
    return o === 0 ? TENS[t] : `${TENS[t]}-${ONES[o]}`;
  }
  if (n < 1000) {
    const h = Math.floor(n / 100);
    const rem = n % 100;
    return rem === 0 ? `${ONES[h]} hundred` : `${ONES[h]} hundred ${numberToWords(rem)}`;
  }
  if (n < 1_000_000) {
    const th = Math.floor(n / 1000);
    const rem = n % 1000;
    return rem === 0
      ? `${numberToWords(th)} thousand`
      : `${numberToWords(th)} thousand ${numberToWords(rem)}`;
  }
  if (n < 1_000_000_000) {
    const mi = Math.floor(n / 1_000_000);
    const rem = n % 1_000_000;
    return rem === 0
      ? `${numberToWords(mi)} million`
      : `${numberToWords(mi)} million ${numberToWords(rem)}`;
  }
  return String(n);
}

/**
 * Reads a standalone 4-digit integer the way narrators read calendar years
 * ("nineteen eighty-four", "two thousand five", "twenty twenty-six").
 * Returns null when the value is not in the 1100–2099 year-style range.
 */
function yearToWords(n: number): string | null {
  if (n < 1100 || n > 2099) return null;
  // 2000–2009 are read "two thousand", "two thousand five", never "twenty oh five".
  if (n >= 2000 && n <= 2009) return numberToWords(n);
  const hi = Math.floor(n / 100);
  const lo = n % 100;
  if (lo === 0) return `${numberToWords(hi)} hundred`;
  if (lo < 10) return `${numberToWords(hi)} oh ${ONES[lo]}`;
  return `${numberToWords(hi)} ${numberToWords(lo)}`;
}

/** Expands a bare integer string, treating plausible 4-digit years as years. */
function integerToWords(digits: string): string {
  const parsed = Number(digits);
  if (!Number.isSafeInteger(parsed)) return digits;
  // Only year-style read plain 4-digit tokens without a leading zero (not "1,984").
  if (digits.length === 4 && digits[0] !== '0' && parsed >= 1900) {
    return yearToWords(parsed) ?? numberToWords(parsed);
  }
  return numberToWords(parsed);
}

/**
 * Words that end in a period but do not end a sentence. Splitting after these produced
 * orphan chunks such as "Doctor" synthesized alone with a sentence pause after it.
 */
const NON_TERMINAL_ABBREVIATION = /(?:\b(?:Dr|Mr|Mrs|Ms|Prof|St|Jr|Sr|[Vv]s)\.|\b[Ee]\.[Gg]\.|\b[Ii]\.[Ee]\.|(?:^|\s)[A-Z]\.)$/;

/**
 * Splits a paragraph into sentences at terminal punctuation followed by whitespace,
 * re-joining fragments that end in a known abbreviation or single-letter initial.
 */
export function splitSentences(paragraph: string): string[] {
  const pieces = paragraph
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const sentences: string[] = [];
  let acc = '';
  for (const piece of pieces) {
    acc = acc ? `${acc} ${piece}` : piece;
    if (!NON_TERMINAL_ABBREVIATION.test(acc)) {
      sentences.push(acc);
      acc = '';
    }
  }
  if (acc) sentences.push(acc);
  return sentences;
}

/**
 * PenguinCut §5 CPU Text Normalization:
 * Expands abbreviations, units, and integers so neural TTS models never guess pronunciation.
 */
export function normalizeNarrationText(input: string): string {
  let out = input.replace(/\s+/g, ' ').trim();
  for (const [pattern, replacement] of ABBREVIATIONS) {
    out = out.replace(pattern, replacement);
  }
  // Comma-grouped thousands ("1,200" / "1,250,000") → plain integers before expansion
  out = out.replace(/\b\d{1,3}(?:,\d{3})+\b/g, (grouped) => {
    const digits = grouped.replace(/,/g, '');
    return numberToWords(Number(digits));
  });
  // Decimals ("3.5", "44.1", "0.05") → "three point five"; skips dotted versions like 1.2.3
  out = out.replace(/(?<![\d.])(\d+)\.(\d+)(?!\.?\d)/g, (_, whole: string, frac: string) => {
    const fracWords = frac.split('').map((d) => ONES[Number(d)]).join(' ');
    return `${integerToWords(whole)} point ${fracWords}`;
  });
  // Standalone integers up to 9 digits (4-digit values in 1900–2099 read as years)
  out = out.replace(/\b(\d{1,9})\b/g, (_, digits: string) => integerToWords(digits));
  return out;
}

/**
 * Splits a multi-chapter manuscript at chapter markers (`# Chapter ...`) and natural
 * sentence/clause breath boundaries, tagging deterministic punctuation pauses.
 */
export function parseManuscriptToChunks(
  manuscript: string,
  maxWordsPerChunk = 28
): NormalizedScriptChunk[] {
  const lines = manuscript.split(/\r?\n/);
  const chapters: { title: string; paragraphs: string[] }[] = [];
  let currentChapter = { title: 'Chapter 1: Opening', paragraphs: [] as string[] };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^#{1,3}\s+/.test(line) || /^Chapter\s+\d+/i.test(line)) {
      if (currentChapter.paragraphs.length > 0) {
        chapters.push(currentChapter);
      }
      currentChapter = {
        title: line.replace(/^#{1,3}\s+/, '').trim(),
        paragraphs: [],
      };
    } else {
      currentChapter.paragraphs.push(line);
    }
  }
  if (currentChapter.paragraphs.length > 0 || chapters.length === 0) {
    chapters.push(currentChapter);
  }

  const chunks: NormalizedScriptChunk[] = [];
  let globalIndex = 0;

  chapters.forEach((chapter, chapterIndex) => {
    chapter.paragraphs.forEach((paragraph) => {
      // Split sentences preserving punctuation (abbreviation-aware)
      const sentences = splitSentences(paragraph);

      sentences.forEach((sentence, sentenceIdx) => {
        const words = sentence.split(/\s+/);
        // Sub-split overly long sentences on clause commas/semicolons
        const segments: string[] = [];
        if (words.length <= maxWordsPerChunk) {
          segments.push(sentence);
        } else {
          const clauses = sentence.split(/(?<=[,;:])\s+/);
          let acc = '';
          for (const clause of clauses) {
            const candidate = acc ? `${acc} ${clause}` : clause;
            if (candidate.split(/\s+/).length > maxWordsPerChunk && acc) {
              segments.push(acc);
              acc = clause;
            } else {
              acc = candidate;
            }
          }
          if (acc) segments.push(acc);
        }

        // Hard-split any segment that still exceeds the budget (e.g. a long clause with no
        // commas) so every chunk fits the synthesis duration window and keeps its real pace.
        for (let k = 0; k < segments.length; k++) {
          const segWords = segments[k].split(/\s+/);
          if (segWords.length > maxWordsPerChunk) {
            const windows: string[] = [];
            for (let w = 0; w < segWords.length; w += maxWordsPerChunk) {
              windows.push(segWords.slice(w, w + maxWordsPerChunk).join(' '));
            }
            segments.splice(k, 1, ...windows);
            k += windows.length - 1;
          }
        }

        segments.forEach((seg, segIdx) => {
          const isEndOfParagraph =
            sentenceIdx === sentences.length - 1 && segIdx === segments.length - 1;
          const isEndOfSentence = segIdx === segments.length - 1;
          const pauseAfterMs = isEndOfParagraph ? 620 : isEndOfSentence ? 350 : 180;
          const normalized = normalizeNarrationText(seg);
          const wordCount = normalized.split(/\s+/).filter(Boolean).length;

          chunks.push({
            id: `chunk-${globalIndex + 1}`,
            index: globalIndex,
            chapterIndex,
            chapterTitle: chapter.title,
            rawText: seg,
            normalizedText: normalized,
            pauseAfterMs,
            wordCount,
            status: 'pending',
          });
          globalIndex += 1;
        });
      });
    });
  });

  return chunks;
}

export const DEFAULT_SAMPLE_MANUSCRIPT = `# Chapter 1: The Acoustic Horizon
Dr. Elena Vance adjusted the hydrophone gain at 48 kHz and listened to the stillness beneath the ice shelf. Every recording carried the ghost of its room, e.g. a subtle reflection that grew louder with every passing minute.

In 2026, her team replaced fragile autoregressive voice chains with stateless canonical anchors. Each spoken phrase returned to the same clean vocal fingerprint, holding pitch within 4 Hz across an entire chapter.

# Chapter 2: Hardware Discipline
When the long-form audiobook reached 1200 sentences, naive browser pipelines collapsed under unreleased frame buffers. By reusing a single pooled Float32Array workspace and streaming AAC frames straight to origin-private storage, memory remained flat from the first syllable to the last.

Nothing drifted, nothing clipped, and the narrator sounded identical at minute ninety as at second one.`;

/**
 * Marks every synthesized chunk as pending again, dropping its audio and metrics. Used when
 * the Canonical Anchor changes: audio rendered against the previous voice must not be
 * shown as mastered or exported under the new one.
 */
export function invalidateSynthesizedChunks(chunks: NormalizedScriptChunk[]): NormalizedScriptChunk[] {
  if (!chunks.some((c) => c.status !== 'pending' || c.pcm || c.metrics)) return chunks;
  return chunks.map((c) => ({
    ...c,
    status: 'pending',
    pcm: undefined,
    metrics: undefined,
    errorMessage: undefined,
  }));
}
