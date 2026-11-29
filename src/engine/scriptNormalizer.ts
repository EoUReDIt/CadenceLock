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
  if (!Number.isFinite(n) || n < 0) return String(n);
  if (n < 20) return ONES[n];
  if (n < 100) {
    const t = Math.floor(n / 10);
    const o = n % 10;
    return o === 0 ? TENS[t] : `${TENS[t]}-${ONES[o]}`;
  }
  if (n >= 1900 && n <= 2099) {
    const hi = Math.floor(n / 100);
    const lo = n % 100;
    if (lo === 0) return `${numberToWords(hi)} hundred`;
    if (lo < 10) return `${numberToWords(hi)} oh ${ONES[lo]}`;
    return `${numberToWords(hi)} ${numberToWords(lo)}`;
  }
  if (n < 1000) {
    const h = Math.floor(n / 100);
    const rem = n % 100;
    return rem === 0 ? `${ONES[h]} hundred` : `${ONES[h]} hundred ${numberToWords(rem)}`;
  }
  if (n < 1000000) {
    const th = Math.floor(n / 1000);
    const rem = n % 1000;
    return rem === 0
      ? `${numberToWords(th)} thousand`
      : `${numberToWords(th)} thousand ${numberToWords(rem)}`;
  }
  return String(n);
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
  // Expand standalone integers up to 6 digits
  out = out.replace(/\b(\d{1,6})\b/g, (_, digits: string) => {
    const parsed = parseInt(digits, 10);
    return Number.isNaN(parsed) ? digits : numberToWords(parsed);
  });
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
      // Split sentences preserving punctuation
      const sentences = paragraph
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);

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
