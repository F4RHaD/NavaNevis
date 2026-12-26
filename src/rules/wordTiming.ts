import type { TranscriptSegment, WordTiming } from '../types/transcription';

export const BRACKET_TAG_RE = /\[[^\]\n]+\]/g;

export interface DisplayToken {
  kind: 'tag' | 'word' | 'space';
  text: string;
  wordIndex?: number;
  startOffset: number;
  endOffset: number;
}

/**
 * Splits text into bracket tags (`[pause 00:00:02]`, `[inaudible ...]`),
 * individual clickable words, and whitespace tokens without altering spacing/newlines.
 */
export function tokenizeDisplayText(text: string): {
  tokens: DisplayToken[];
  spokenWords: string[];
} {
  const tokens: DisplayToken[] = [];
  const spokenWords: string[] = [];

  const partRe = /(\[[^\]\n]+\]|\s+|[^\s\[]+)/g;
  let match: RegExpExecArray | null;
  while ((match = partRe.exec(text)) !== null) {
    const chunk = match[0];
    const startOffset = match.index;
    const endOffset = startOffset + chunk.length;
    if (chunk.startsWith('[') && chunk.endsWith(']')) {
      tokens.push({ kind: 'tag', text: chunk, startOffset, endOffset });
    } else if (/^\s+$/.test(chunk)) {
      tokens.push({ kind: 'space', text: chunk, startOffset, endOffset });
    } else {
      const idx = spokenWords.length;
      spokenWords.push(chunk);
      tokens.push({ kind: 'word', text: chunk, wordIndex: idx, startOffset, endOffset });
    }
  }

  return { tokens, spokenWords };
}

function stripZeroWidthForMatch(word: string): string {
  return word.replace(/[\u200c\u200b.,،؛:؟!«»"()]/g, '').trim();
}

function wordDurationWeight(word: string): number {
  const coreLen = Math.max(1, stripZeroWidthForMatch(word).length || word.length);
  const pauseBonus = /[.؟!]+$/.test(word) ? 2 : /[،؛:]+$/.test(word) ? 1 : 0;
  return coreLen + pauseBonus;
}

/**
 * Builds proportional character- and pause-weighted word timings across [startSec, endSec].
 */
export function buildProportionalWordTimings(
  text: string,
  startSec: number,
  endSec: number,
): WordTiming[] {
  const { spokenWords } = tokenizeDisplayText(text);
  if (spokenWords.length === 0) return [];

  const dur = Math.max(0.3, endSec - startSec);
  const weights = spokenWords.map(wordDurationWeight);
  const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;

  let cursor = startSec;
  return spokenWords.map((word, idx) => {
    const isLast = idx === spokenWords.length - 1;
    const span = dur * (weights[idx] / totalWeight);
    const nextEnd = isLast ? Math.max(cursor + 0.05, endSec) : Math.min(endSec, cursor + span);
    const item: WordTiming = {
      text: word,
      startSec: Number(cursor.toFixed(3)),
      endSec: Number(Math.max(cursor + 0.04, nextEnd).toFixed(3)),
    };
    cursor = nextEnd;
    return item;
  });
}

function areRawTimingsHealthy(
  rawWords: WordTiming[],
  segStart: number,
  segEnd: number,
): boolean {
  if (rawWords.length === 0) return false;
  const segSpan = Math.max(0.3, segEnd - segStart);
  for (let i = 0; i < rawWords.length; i++) {
    const w = rawWords[i];
    if (!Number.isFinite(w.startSec) || !Number.isFinite(w.endSec)) return false;
    if (i > 0 && w.startSec + 0.03 < rawWords[i - 1].startSec) return false;
  }
  const firstStart = Math.max(segStart, rawWords[0].startSec);
  const lastEnd = Math.min(Math.max(segEnd, rawWords[rawWords.length - 1].endSec), segEnd + 0.5);
  return (lastEnd - firstStart) / segSpan >= 0.7;
}

/**
 * Resolves per-word audio timings for a segment:
 * - Uses native Whisper word timings when count matches and timestamps are monotonic with full span coverage.
 * - Interpolates smoothly across the full monotonic anchor range when minor orthography/number edits change word count.
 * - Falls back to character- and punctuation-weighted timing across [seg.startSec, seg.endSec] if raw timings collapsed.
 */
export function resolveSegmentWordTimings(seg: TranscriptSegment): WordTiming[] {
  const { spokenWords } = tokenizeDisplayText(seg.text);
  if (spokenWords.length === 0) return [];

  const rawWords = seg.words;
  if (rawWords && rawWords.length > 0 && areRawTimingsHealthy(rawWords, seg.startSec, seg.endSec)) {
    const clampedStart = Math.min(seg.startSec, rawWords[0].startSec);
    const clampedEnd = Math.max(seg.endSec, rawWords[rawWords.length - 1].endSec);

    if (rawWords.length === spokenWords.length) {
      let prevStart = clampedStart;
      return spokenWords.map((w, i) => {
        const isLast = i === spokenWords.length - 1;
        const startSec = Math.max(prevStart, Math.min(clampedEnd, rawWords[i].startSec));
        const endSec = isLast
          ? Math.max(startSec + 0.05, clampedEnd)
          : Math.max(startSec + 0.04, Math.min(clampedEnd, rawWords[i].endSec));
        prevStart = startSec;
        return {
          text: w,
          startSec: Number(startSec.toFixed(3)),
          endSec: Number(endSec.toFixed(3)),
        };
      });
    }

    // Distribute spoken words smoothly across healthy anchor span weighted by length & punctuation
    if (spokenWords.length >= 2) {
      return buildProportionalWordTimings(seg.text, clampedStart, clampedEnd);
    }
  }

  return buildProportionalWordTimings(seg.text, seg.startSec, seg.endSec);
}

/**
 * Returns the index of the spoken word active at `currentTimeSec`, or -1 if outside range.
 */
export function findActiveWordIndex(timings: WordTiming[], currentTimeSec: number): number {
  if (timings.length === 0) return -1;
  const first = timings[0];
  const last = timings[timings.length - 1];
  if (currentTimeSec < first.startSec - 0.1 || currentTimeSec > last.endSec + 0.25) {
    return -1;
  }

  for (let i = 0; i < timings.length; i++) {
    const w = timings[i];
    if (currentTimeSec >= w.startSec && currentTimeSec < w.endSec) {
      return i;
    }
  }

  // Fallback to closest preceding word within segment span (handles tiny inter-word silences)
  let best = 0;
  for (let i = 0; i < timings.length; i++) {
    if (timings[i].startSec <= currentTimeSec) {
      best = i;
    } else {
      break;
    }
  }
  return best;
}

/**
 * Maps a textarea caret character offset directly to the word timing at (or adjacent to) that offset.
 * Enables single-click direct editing + instant word-level audio seek & highlight in one action.
 */
export function findWordTimingAtCharOffset(
  text: string,
  timings: WordTiming[],
  charOffset: number,
): { wordIndex: number; timing: WordTiming } | null {
  if (!text || timings.length === 0) return null;
  const safeOffset = Math.max(0, Math.min(text.length, charOffset));
  const { tokens } = tokenizeDisplayText(text);

  // Direct hit on a spoken word (inclusive of word boundaries)
  for (const tok of tokens) {
    if (tok.kind === 'word' && tok.wordIndex !== undefined) {
      if (safeOffset >= tok.startOffset && safeOffset <= tok.endOffset) {
        const timing = timings[tok.wordIndex];
        if (timing) {
          return { wordIndex: tok.wordIndex, timing };
        }
      }
    }
  }

  // Clicking on whitespace or a tag: resolve to the nearest spoken word token
  let bestToken: DisplayToken | null = null;
  let bestDistance = Infinity;
  for (const tok of tokens) {
    if (tok.kind !== 'word' || tok.wordIndex === undefined) continue;
    const dist =
      safeOffset < tok.startOffset
        ? tok.startOffset - safeOffset
        : safeOffset > tok.endOffset
          ? safeOffset - tok.endOffset
          : 0;
    if (dist < bestDistance) {
      bestDistance = dist;
      bestToken = tok;
    }
  }

  if (bestToken && bestToken.wordIndex !== undefined && timings[bestToken.wordIndex]) {
    return { wordIndex: bestToken.wordIndex, timing: timings[bestToken.wordIndex] };
  }

  return null;
}
