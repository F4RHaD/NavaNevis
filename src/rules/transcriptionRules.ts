import type {
  ComplianceIssue,
  TimestampCadence,
  TimestampPlacement,
  TranscriptSegment,
  TranscriptionOptions,
} from '../types/transcription';
import {
  coalesceWhisperSegmentsIntoParagraphs,
  normalizeAttachedMiAndHa,
  splitSegmentAtSentenceBoundaries,
} from './persianLexicon';
import {
  applyPersianTanween,
  findMissingTanweenWords,
  normalizeBilingualEnglishTerms,
} from './persianTanween';
import {
  findActiveWordIndex,
  findWordTimingAtCharOffset,
  resolveSegmentWordTimings,
  tokenizeDisplayText,
} from './wordTiming';

export {
  applyPersianTanween,
  coalesceWhisperSegmentsIntoParagraphs,
  findActiveWordIndex,
  findMissingTanweenWords,
  findWordTimingAtCharOffset,
  normalizeBilingualEnglishTerms,
  resolveSegmentWordTimings,
  tokenizeDisplayText,
};

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

const UNDER_TEN_WORDS: Record<number, string> = {
  0: 'صفر',
  1: 'یک',
  2: 'دو',
  3: 'سه',
  4: 'چهار',
  5: 'پنج',
  6: 'شش',
  7: 'هفت',
  8: 'هشت',
  9: 'نه',
};

const COMPARATIVE_EXCEPTIONS = new Set([
  'بهتر',
  'بهترین',
  'بیشتر',
  'بیشترین',
  'کمتر',
  'کمترین',
  'مهتر',
  'مهترین',
  'کهتر',
  'کهترین',
]);

const KNOWN_TAG_KEYWORDS = [
  'inaudible',
  'unintelligible',
  'pause',
  'خنده',
  'ریز می‌خندد',
  'می‌خندد',
  'نخودی می‌خندد',
  'ملچ‌ملوچ می‌کند',
  'کف‌زدن',
  'هلهله',
  'زنگ تلفن',
  'سرفه',
  'سروصدای محیط',
  'صحبت هم‌زمان',
  'سکوت',
  'قطع صدا',
  'زبان خارجی',
];

export function formatTimestamp(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return '00:00:00';
  }
  const safe = Math.floor(totalSeconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return [hours, minutes, seconds]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

export function computeScrubbedTimestampSeconds(
  initialSec: number,
  deltaX: number,
  options?: { shiftKey?: boolean; maxDuration?: number },
): number {
  const secondsPerPixel = options?.shiftKey ? 0.05 : 0.25;
  const raw = initialSec + deltaX * secondsPerPixel;
  const stepped = options?.shiftKey ? Math.round(raw * 10) / 10 : Math.round(raw);
  const maxVal =
    options?.maxDuration && options.maxDuration > 0 ? options.maxDuration : Number.POSITIVE_INFINITY;
  return Math.max(0, Math.min(maxVal, stepped));
}

/**
 * Maps a media playback timestamp to the matching segment in chronological order.
 */
export function findSegmentForTime(
  segments: TranscriptSegment[],
  currentTimeSec: number,
): TranscriptSegment | null {
  if (segments.length === 0) return null;
  const t = Math.max(0, currentTimeSec);

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (t >= seg.startSec && t < seg.endSec) {
      return seg;
    }
  }

  let best: TranscriptSegment | null = null;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.startSec <= t && (!best || seg.startSec >= best.startSec)) {
      best = seg;
    }
  }
  return best ?? segments[0];
}

export function extractBasename(pathOrName: string): string {
  const normalized = pathOrName.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

const SUPPORTED_MEDIA_EXTENSIONS = new Set([
  'mp3',
  'wav',
  'm4a',
  'ogg',
  'flac',
  'aac',
  'wma',
  'opus',
  'mp4',
  'mkv',
  'webm',
  'mov',
  'avi',
]);

export function isSupportedMediaFilename(filename: string): boolean {
  const base = extractBasename(filename).trim().toLowerCase();
  const dot = base.lastIndexOf('.');
  if (dot < 0) return false;
  return SUPPORTED_MEDIA_EXTENSIONS.has(base.slice(dot + 1));
}

export function isModelBinaryFilename(filename: string): boolean {
  return extractBasename(filename).trim().toLowerCase().endsWith('.bin');
}

export function matchCatalogModel<
  T extends { id: string; filename: string; sha256: string },
>(catalog: T[], pathOrFilename: string, sha256?: string): T | null {
  const cleanSha = sha256?.trim().toLowerCase();
  if (
    cleanSha &&
    !cleanSha.startsWith('verify-') &&
    !cleanSha.startsWith('generated-')
  ) {
    const bySha = catalog.find((m) => m.sha256.trim().toLowerCase() === cleanSha);
    if (bySha) return bySha;
  }
  const base = extractBasename(pathOrFilename).trim().toLowerCase();
  return catalog.find((m) => m.filename.trim().toLowerCase() === base) ?? null;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function toAsciiDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
}

export function toPersianDigits(input: string): string {
  return input.replace(/[0-9]/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

function formatPersianThousands(asciiDigits: string, separator = '،'): string {
  const num = Number(asciiDigits);
  if (!Number.isFinite(num) || asciiDigits.length < 4 || !separator) {
    return toPersianDigits(asciiDigits);
  }
  const withCommas = asciiDigits.replace(/\B(?=(\d{3})+(?!\d))/g, separator);
  return toPersianDigits(withCommas);
}

/**
 * Rule 16 & 17 (Persian formatting style guide):
 * - Percentages -> digits + " درصد"
 * - Times, dates, addresses, decimals, hyphenated codes, years -> Persian digits
 * - Standalone numbers < 10 -> Persian words ("یک".."نه")
 * - Numbers >= 10 -> Persian digits with configurable thousands separator when >= 1000
 */
export function applyPersianNumbersAndUnits(
  text: string,
  thousandsSeparator = '،',
): string {
  const protectedTokens: string[] = [];
  const stash = (value: string): string => {
    const idx = protectedTokens.length;
    protectedTokens.push(value);
    return `\uE000TOK${idx}\uE001`;
  };

  let working = text;

  working = working.replace(
    /(?:https?:\/\/|www\.)[^\s\]]+/gi,
    (match) => stash(match),
  );

  working = working.replace(
    /\[(?:(?:inaudible|unintelligible|pause)\s+)?\d{2}:\d{2}:\d{2}\]/gi,
    (match) => stash(match),
  );

  working = working.replace(
    /([0-9۰-۹٠-٩]+(?:[.,٫][0-9۰-۹٠-٩]+)?)\s*(?:[%٪]|درصد(?![\p{L}\u200c]))/gu,
    (_m, numRaw: string) => {
      const ascii = toAsciiDigits(numRaw).replace(/[.,]/g, '٫');
      return stash(`${toPersianDigits(ascii)} درصد`);
    },
  );

  working = working.replace(
    /(?<![\p{L}\p{N}])([0-9۰-۹٠-٩]{1,4}[\/\-][0-9۰-۹٠-٩]{1,2}[\/\-][0-9۰-۹٠-٩]{1,4})(?![\p{L}\p{N}])/gu,
    (match) => stash(toPersianDigits(toAsciiDigits(match))),
  );

  working = working.replace(
    /(?<![\p{L}\p{N}])([0-9۰-۹٠-٩]{1,2}:[0-9۰-۹٠-٩]{2}(?::[0-9۰-۹٠-٩]{2})?)(?![\p{L}\p{N}])/gu,
    (match) => stash(toPersianDigits(toAsciiDigits(match))),
  );

  // Protect explicit calendar year expressions (e.g. "سال ۱۴۰۵", "متولد ۱۳۷۵") from thousands separators
  working = working.replace(
    /((?:سال(?:[\u200c\s]*(?:های|‌های|ی))?|متولد|تولد|دهه[\u200c\s]?ی?|اوایل|اواسط|اواخر)\s+)([12۱۲][0-9۰-۹٠-٩]{3})(?![0-9۰-۹٠-٩])/gu,
    (_m, label: string, year: string) => `${label}${stash(toPersianDigits(toAsciiDigits(year)))}`,
  );

  working = working.replace(
    /(ساعت(?:\s+(?:حدود|حوالی|نزدیک))?\s+)([0-9۰-۹٠-٩]+)(?![\p{L}\p{N}])/gu,
    (_m, prefix: string, num: string) => `${prefix}${stash(toPersianDigits(toAsciiDigits(num)))}`,
  );

  working = working.replace(
    /((?:پلاک|کوچه[\u200c\s]?ی?|خیابان|بن[\u200c\s]?بست|طبقه[\u200c\s]?ی?|واحد|شماره[\u200c\s]?ی?|بلوک|زنگ|کد(?:\s*پستی)?|ماده[\u200c\s]?ی?|بند|تبصره[\u200c\s]?ی?|صفحه[\u200c\s]?ی?|فصل|بخش|قسمت|جلد|نسخه[\u200c\s]?ی?|گوینده[\u200c\s]?ی?)\s+)([0-9۰-۹٠-٩]+(?:\s*[\/\-]\s*[0-9۰-۹٠-٩]+)*)(?![\p{L}\p{N}])/gu,
    (_m, label: string, num: string) => `${label}${stash(toPersianDigits(toAsciiDigits(num)))}`,
  );

  // Explicit thousands-grouped numbers (e.g. 25,000 / ۲۵،۰۰۰ / ۲۵٬۰۰۰ / 1,250,000) before decimals
  working = working.replace(
    /(?<![\p{L}\p{N}])([0-9۰-۹٠-٩]{1,3}(?:[،,٬][0-9۰-۹٠-٩]{3})+|[0-9۰-۹٠-٩]{2,3}(?:٫000|٫۰۰۰)+)(?![\p{L}\p{N}])/gu,
    (match) => {
      const asciiDigits = toAsciiDigits(match).replace(/[،,٬٫]/g, '');
      return stash(formatPersianThousands(asciiDigits, thousandsSeparator));
    },
  );

  working = working.replace(
    /(?<![\p{L}\p{N}])([0-9۰-۹٠-٩]+(?:[.٫][0-9۰-۹٠-٩]+)+|[0-9۰-۹٠-٩]+(?:-[0-9۰-۹٠-٩]+)+)(?![\p{L}\p{N}])/gu,
    (match) => stash(toPersianDigits(toAsciiDigits(match).replace(/\./g, '٫'))),
  );

  working = working.replace(
    /(^|[^\p{L}\p{N}_])([0-9۰-۹٠-٩]+)(?=[^\p{L}\p{N}_]|$)/gu,
    (match, prefix: string, numStr: string, offset: number, full: string) => {
      const ascii = toAsciiDigits(numStr);
      if (ascii.length > 1 && ascii.startsWith('0')) {
        return `${prefix}${toPersianDigits(ascii)}`;
      }
      const n = Number(ascii);
      if (!Number.isFinite(n)) return match;
      if (n >= 0 && n < 10) {
        return `${prefix}${UNDER_TEN_WORDS[n]}`;
      }
      // Bare 4-digit Persian/Gregorian calendar years stay ungrouped unless followed by a currency/quantity unit
      if (
        ascii.length === 4 &&
        ((n >= 1300 && n <= 1499) || (n >= 1900 && n <= 2099))
      ) {
        const trailing = full.slice(offset + match.length);
        const followedByUnit =
          /^\s*(?:تومان|تومن|ریال|دلار|یورو|درهم|پوند|نفر|کیلومتر|متر|گرم|کیلو|لیتر|صفحه|کلمه|واژه|مورد|عدد|تا|بار|دفعه)/u.test(
            trailing,
          );
        if (!followedByUnit) {
          return `${prefix}${toPersianDigits(ascii)}`;
        }
      }
      return `${prefix}${formatPersianThousands(ascii, thousandsSeparator)}`;
    },
  );

  return working.replace(/\uE000TOK(\d+)\uE001/g, (_m, idxStr: string) => {
    return protectedTokens[Number(idxStr)] ?? '';
  });
}

/**
 * Applies high-precision (>98%) deterministic Persian orthography & punctuation rules:
 * - No exclamation marks ("!")
 * - Never use () instead of [] for known sound/time tags
 * - Acronyms without dots using ZWNJ (بی.بی.سی -> بی‌بی‌سی), without touching Persian decimals (۳.۵)
 * - "هٔ" / "ۀ" -> "ه‌ی" (خانه‌ی من)
 * - ZWNJ after spaced "می"/"نمی", before spaced "ها"/"های", before "تر"/"ترین" (with exceptions)
 * - Unambiguous closed-set plural pronouns: "اینها"/"آنها" -> "این‌ها"/"آن‌ها"
 * - Straight quotes -> Persian guillemets «...»
 */
export function applyPersianOrthography(text: string): string {
  let out = text.replace(/\r\n/g, '\n');

  out = out
    .replace(/\u200b/g, '')
    .replace(/\u0640/g, '')
    .replace(/\u0643/g, 'ک')
    .replace(/[\u064a\u0649]/g, 'ی')
    .replace(/ۀ/g, 'ه‌ی')
    .replace(/ه[\u200c\s]*ٔ/g, 'ه‌ی')
    .replace(/[\u064c-\u0653\u0655-\u065f\u0670]/g, '');

  out = out.replace(/[!！]+/g, (match, offset: number, full: string) => {
    const prev = offset > 0 ? full[offset - 1] : '';
    if (prev === '؟' || prev === '.' || prev === '…') return '';
    return '.';
  });

  for (const kw of KNOWN_TAG_KEYWORDS) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\(\\s*(${escaped}(?:\\s+\\d{2}:\\d{2}:\\d{2})?)\\s*\\)`, 'gi');
    out = out.replace(re, '[$1]');
  }

  // Match Persian LETTERS only (never Arabic/Persian digits like ۳.۵)
  out = out.replace(
    /([\u0621-\u064A\u067E\u0686\u0698\u06A9\u06AF\u06CC]{1,3})\.(?=[\u0621-\u064A\u067E\u0686\u0698\u06A9\u06AF\u06CC]{1,3}(?:\.|$|\s))/g,
    '$1\u200c',
  );

  // Unambiguous closed-set demonstrative plurals: اینها -> این‌ها , آنها -> آن‌ها
  out = out.replace(
    /(?<![\p{L}\p{N}\u200c])(این|آن)(?:\s*)(ها(?:ی(?:ی|م|ت|ش|مان|تان|شان)?)?)(?![\p{L}\p{N}\u200c])/gu,
    '$1\u200c$2',
  );

  // Spaced "می" and "نمی" before Persian verb
  out = out.replace(/(^|\s)(ن?می)\s+(?=[\u0600-\u06FF]{2,})/gu, '$1$2\u200c');

  // Spaced plural "ها" / "های" / "هایی" / possessive suffixes
  out = out.replace(/([\u0600-\u06FF])\s+(ها(?:ی(?:ی|م|ت|ش|مان|تان|شان)?)?)(?=$|[\s،.؟؛:«»\]\)])/gu, '$1\u200c$2');

  // Spaced "تر" / "ترین" except official exceptions
  out = out.replace(/([\u0600-\u06FF]+)\s+(ترین|تر)(?=$|[\s،.؟؛:«»\]\)])/gu, (_full, stem: string, suffix: string) => {
    const joined = `${stem}${suffix}`;
    if (COMPARATIVE_EXCEPTIONS.has(joined)) {
      return joined;
    }
    return `${stem}\u200c${suffix}`;
  });

  // Apply Option-1 lightweight morphological ZWNJ lexicon for attached می‌/نمی‌ & ...ها
  out = normalizeAttachedMiAndHa(out);

  out = out.replace(/"([^"\n]+)"/g, '«$1»');
  out = out.replace(/[^\S\n]{2,}/g, ' ').trim();

  return out;
}

export function shouldInsertTimestamp(
  lastTimestampSec: number | null,
  currentSec: number,
  speakerChanged: boolean,
  cadence: TimestampCadence,
  placement: TimestampPlacement = 'start_before_speaker',
): boolean {
  if (placement === 'none') return false;
  if (placement === 'start_and_end') return true;
  if (cadence === 'speaker_change') return speakerChanged || lastTimestampSec === null;
  const interval =
    cadence === 'every_10s' ? 10 : cadence === 'every_30s' ? 30 : 120;
  if (lastTimestampSec === null) return true;
  return currentSec - lastTimestampSec >= interval;
}

/**
 * Splits a single segment into two chronologically synced paragraphs at a given character cursor offset.
 * Returns null if either resulting half would be empty.
 */
export function splitSegmentAtCursor(
  seg: TranscriptSegment,
  cursorOffset: number,
): [TranscriptSegment, TranscriptSegment] | null {
  const safeIdx = Math.max(0, Math.min(seg.text.length, cursorOffset));
  const firstText = seg.text.slice(0, safeIdx).trim();
  const secondText = seg.text.slice(safeIdx).trim();
  if (!firstText || !secondText) {
    return null;
  }

  const firstWordCount = tokenizeDisplayText(firstText).spokenWords.length;
  const secondWordCount = tokenizeDisplayText(secondText).spokenWords.length;
  const existingWords = seg.words ?? [];
  const canSliceWords = existingWords.length === firstWordCount + secondWordCount;

  const firstWords = canSliceWords ? existingWords.slice(0, firstWordCount) : undefined;
  const secondWords = canSliceWords ? existingWords.slice(firstWordCount) : undefined;

  const splitAtWord =
    secondWords && secondWords.length > 0
      ? secondWords[0].startSec
      : firstWords && firstWords.length > 0
        ? firstWords[firstWords.length - 1].endSec
        : null;

  const ratio = seg.text.length > 0 ? safeIdx / seg.text.length : 0.5;
  const totalDur = Math.max(1, seg.endSec - seg.startSec);
  const splitSec = Number(
    (
      splitAtWord ??
      Math.min(seg.endSec - 0.2, Math.max(seg.startSec + 0.2, seg.startSec + totalDur * ratio))
    ).toFixed(2),
  );

  const firstSeg: TranscriptSegment = {
    ...seg,
    id: `${seg.id}_a_${Date.now()}`,
    endSec: splitSec,
    text: firstText,
    pauseAfterSec: undefined,
    words: firstWords,
  };

  const secondSeg: TranscriptSegment = {
    ...seg,
    id: `${seg.id}_b_${Date.now() + 1}`,
    startSec: splitSec,
    endSec: Math.max(splitSec + 0.5, seg.endSec),
    text: secondText,
    pauseAfterSec: seg.pauseAfterSec,
    words: secondWords,
  };

  return [firstSeg, secondSeg];
}

/**
 * Merges the given segment with the immediately following segment into one paragraph.
 */
export function mergeSegmentWithNext(
  segments: TranscriptSegment[],
  segmentId: string,
): { nextSegments: TranscriptSegment[]; mergedId: string | null } {
  const idx = segments.findIndex((s) => s.id === segmentId);
  if (idx < 0 || idx >= segments.length - 1) {
    return { nextSegments: segments, mergedId: null };
  }

  const current = segments[idx];
  const next = segments[idx + 1];
  const left = current.text.trim();
  const right = next.text.trim();
  const endsWithPause = /\[pause\s+[0-9۰-۹:]+\]$/i.test(left);
  const joiner = left && right ? (endsWithPause ? '\n' : ' ') : '';

  const mergedWords =
    current.words || next.words
      ? [...resolveSegmentWordTimings(current), ...resolveSegmentWordTimings(next)]
      : undefined;

  const merged: TranscriptSegment = {
    ...current,
    startSec: Math.min(current.startSec, next.startSec),
    endSec: Math.max(current.endSec, next.endSec),
    text: `${left}${joiner}${right}`.trim(),
    uncertainSpeaker: Boolean(current.uncertainSpeaker || next.uncertainSpeaker),
    isLyrics: Boolean(current.isLyrics && next.isLyrics),
    pauseAfterSec: next.pauseAfterSec,
    words: mergedWords,
  };

  const nextSegments = [...segments];
  nextSegments.splice(idx, 2, merged);
  return { nextSegments, mergedId: merged.id };
}

export function normalizeSpeakerCompareKey(speaker: string): string {
  return speaker
    .replace(/ك/g, 'ک')
    .replace(/ي/g, 'ی')
    .replace(/ۀ/g, 'ه‌ی')
    .replace(/\s+/g, ' ')
    .trim();
}

export function renameSpeakerInSegments(
  segments: TranscriptSegment[],
  fromSpeaker: string,
  toSpeaker: string,
): { nextSegments: TranscriptSegment[]; updatedCount: number } {
  const targetKey = normalizeSpeakerCompareKey(fromSpeaker);
  const cleanNext = toSpeaker.trim().replace(/\t+/g, ' ');
  if (!targetKey || !cleanNext) {
    return { nextSegments: segments, updatedCount: 0 };
  }

  let updatedCount = 0;
  const nextSegments = segments.map((seg) => {
    if (normalizeSpeakerCompareKey(seg.speaker) === targetKey) {
      updatedCount++;
      return { ...seg, speaker: cleanNext };
    }
    return seg;
  });

  return { nextSegments, updatedCount };
}

const REG_START = '(?<![\\p{L}\\p{N}\\u200c])';
const REG_END = '(?![\\p{L}\\p{N}\\u200c])';

function replacePersianWordPairs(
  input: string,
  pairs: Array<[string, string | ((...args: string[]) => string)]>,
): string {
  let out = input;
  for (const [pattern, replacement] of pairs) {
    const re = new RegExp(`${REG_START}${pattern}${REG_END}`, 'gu');
    if (typeof replacement === 'function') {
      out = out.replace(re, replacement);
    } else {
      out = out.replace(re, replacement);
    }
  }
  return out;
}

/**
 * Experimental selection-only converter: Formal/Literary Persian -> Spoken Tehrani Colloquial.
 */
export function applyColloquialPersianRegister(text: string): string {
  const protectedTokens: string[] = [];
  const stash = (value: string): string => {
    const idx = protectedTokens.length;
    protectedTokens.push(value);
    return `\uE004REG${idx}\uE005`;
  };

  let out = text
    .replace(/(?:https?:\/\/|www\.)[^\s\]]+/gi, (m) => stash(m))
    .replace(/\[[^\]]+\]/g, (m) => stash(m));

  out = out.replace(/ك/g, 'ک').replace(/ي/g, 'ی');

  const MI = 'می[\\u200c\\s]?';

  out = replacePersianWordPairs(out, [
    ['آن[\\u200c\\s]?ها', 'اونا'],
    ['این[\\u200c\\s]?ها', 'اینا'],
    ['آن[\\u200c]?جا', 'اونجا'],
    ['آن[\\u200c]?قدر', 'اونقدر'],
    ['آن[\\u200c]?طور', 'اونطور'],
    ['آن[\\u200c]?وقت', 'اون وقت'],
    ['آن\\s+را', 'اونو'],
    ['این\\s+را', 'اینو'],
    ['او\\s+را', 'اونو'],
    ['من\\s+را', 'منو'],
    ['تو\\s+را', 'تورو'],
    ['ما\\s+را', 'مارو'],
    ['شما\\s+را', 'شمارو'],
    ['اگر', 'اگه'],
    ['اکنون', 'الان'],

    [`(ن?)${MI}خواهم`, '$1می‌خوام'],
    [`(ن?)${MI}خواهی`, '$1می‌خوای'],
    [`(ن?)${MI}خواهد`, '$1می‌خواد'],
    [`(ن?)${MI}خواهیم`, '$1می‌خوایم'],
    [`(ن?)${MI}خواهید`, '$1می‌خواید'],
    [`(ن?)${MI}خواهند`, '$1می‌خوان'],
    ['بخواهم', 'بخوام'],
    ['بخواهی', 'بخوای'],
    ['بخواهد', 'بخواد'],
    ['بخواهیم', 'بخوایم'],
    ['بخواهید', 'بخواید'],
    ['بخواهند', 'بخوان'],

    [`(ن?)${MI}توانم`, '$1می‌تونم'],
    [`(ن?)${MI}توانی`, '$1می‌تونی'],
    [`(ن?)${MI}تواند`, '$1می‌تونه'],
    [`(ن?)${MI}توانیم`, '$1می‌تونیم'],
    [`(ن?)${MI}توانید`, '$1می‌تونید'],
    [`(ن?)${MI}توانند`, '$1می‌تونن'],
    ['([بن])توانم', '$1تونم'],
    ['([بن])توانی', '$1تونی'],
    ['([بن])تواند', '$1تونه'],
    ['([بن])توانیم', '$1تونیم'],
    ['([بن])توانید', '$1تونید'],
    ['([بن])توانند', '$1تونن'],

    [`(ن?)${MI}دانم`, '$1می‌دونم'],
    [`(ن?)${MI}دانی`, '$1می‌دونی'],
    [`(ن?)${MI}داند`, '$1می‌دونه'],
    [`(ن?)${MI}دانیم`, '$1می‌دونیم'],
    [`(ن?)${MI}دانید`, '$1می‌دونید'],
    [`(ن?)${MI}دانند`, '$1می‌دونن'],

    [`(ن?)${MI}گویم`, '$1می‌گم'],
    [`(ن?)${MI}گویی`, '$1می‌گی'],
    [`(ن?)${MI}گوید`, '$1می‌گه'],
    [`(ن?)${MI}گوییم`, '$1می‌گیم'],
    [`(ن?)${MI}گویید`, '$1می‌گید'],
    [`(ن?)${MI}گویند`, '$1می‌گن'],
    ['([بن])گویم', '$1گم'],
    ['([بن])گویی', '$1گی'],
    ['([بن])گوید', '$1گه'],
    ['([بن])گوییم', '$1گیم'],
    ['([بن])گویید', '$1گید'],
    ['([بن])گویند', '$1گن'],

    [`(ن?)${MI}روم`, '$1می‌رم'],
    [`(ن?)${MI}روی`, '$1می‌ری'],
    [`(ن?)${MI}رود`, '$1می‌ره'],
    [`(ن?)${MI}رویم`, '$1می‌ریم'],
    [`(ن?)${MI}روید`, '$1می‌رید'],
    [`(ن?)${MI}روند`, '$1می‌رن'],
    ['([بن])روم', '$1رم'],
    ['([بن])روی', '$1ری'],
    ['([بن])رود', '$1ره'],
    ['([بن])رویم', '$1ریم'],
    ['([بن])روید', '$1رید'],
    ['([بن])روند', '$1رن'],

    [`${MI}آیم`, 'میام'],
    [`${MI}آیی`, 'میای'],
    [`${MI}آید`, 'میاد'],
    [`${MI}آییم`, 'میایم'],
    [`${MI}آیید`, 'میاید'],
    [`${MI}آیند`, 'میان'],
    ['نمی[\\u200c\\s]?آیم', 'نمیام'],
    ['نمی[\\u200c\\s]?آید', 'نمیاد'],
    ['نمی[\\u200c\\s]?آیند', 'نمیان'],
    ['بیایم', 'بیام'],
    ['بیایی', 'بیای'],
    ['بیاید', 'بیاد'],
    ['بیایند', 'بیان'],
    ['آمدم', 'اومدم'],
    ['آمدی', 'اومدی'],
    ['آمد', 'اومد'],
    ['آمدیم', 'اومدیم'],
    ['آمدید', 'اومدید'],
    ['آمدند', 'اومدن'],
    ['نیامد', 'نیومد'],
    ['نیامدند', 'نیومدن'],

    [`(ن?)${MI}شوم`, '$1می‌شم'],
    [`(ن?)${MI}شوی`, '$1می‌شی'],
    [`(ن?)${MI}شود`, '$1می‌شه'],
    [`(ن?)${MI}شویم`, '$1می‌شیم'],
    [`(ن?)${MI}شوید`, '$1می‌شید'],
    [`(ن?)${MI}شوند`, '$1می‌شن'],
    ['([بن])شوم', '$1شم'],
    ['([بن])شوی', '$1شی'],
    ['([بن])شود', '$1شه'],
    ['([بن])شویم', '$1شیم'],
    ['([بن])شوید', '$1شید'],
    ['([بن])شوند', '$1شن'],
    ['شده است', 'شده'],
    ['نشده است', 'نشده'],

    [`(ن?)${MI}دهم`, '$1می‌دم'],
    [`(ن?)${MI}دهی`, '$1می‌دی'],
    [`(ن?)${MI}دهد`, '$1می‌ده'],
    [`(ن?)${MI}دهیم`, '$1می‌دیم'],
    [`(ن?)${MI}دهید`, '$1می‌دید'],
    [`(ن?)${MI}دهند`, '$1می‌دن'],
    ['([بن])دهم', '$1دم'],
    ['([بن])دهی', '$1دی'],
    ['([بن])دهد', '$1ده'],
    ['([بن])دهند', '$1دن'],
    [`(ن?)${MI}کند`, '$1می‌کنه'],
    [`(ن?)${MI}کنند`, '$1می‌کنن'],
    ['([بن])کند', '$1کنه'],
    ['([بن])کنند', '$1کنن'],
    ['(ن?)دارند', '$1دارن'],
    ['هستند', 'هستن'],
    ['نیستند', 'نیستن'],
    ['(ن?)بودند', '$1بودن'],
    ['(ن?)شدند', '$1شدن'],
    ['(ن?)کردند', '$1کردن'],
    ['(ن?)گفتند', '$1گفتن'],
    ['(ن?)رفتند', '$1رفتن'],
    ['(ن?)دادند', '$1دادن'],
    ['(ن?)دیدند', '$1دیدن'],
    ['(ن?)گرفتند', '$1گرفتن'],
    ['(ن?)خواستند', '$1خواستن'],
    ['(ن?)توانستند', '$1تونستن'],
    ['(ن?)دانستند', '$1دونستن'],
    ['(ن?)داشتند', '$1داشتن'],
  ]);

  out = out.replace(
    /(?<![\p{L}\p{N}\u200c])آن(?![\p{L}\p{N}\u200c]|[\u200c\s]?(?:چنان|گاه|که|هم))/gu,
    'اون',
  );

  out = out.replace(
    /(?<![\p{L}\p{N}\u200c])(?<!(?:یک|این|اون|هر|بهترین|بزرگ‌ترین)\s)برند(?=$|[.،؟؛!\n])/gu,
    'برن',
  );

  return out.replace(/\uE004REG(\d+)\uE005/g, (_m, idx: string) => protectedTokens[Number(idx)] ?? '');
}

/**
 * Experimental selection-only converter: Spoken Colloquial Persian -> Formal Standard Persian.
 */
export function applyFormalPersianRegister(text: string): string {
  const protectedTokens: string[] = [];
  const stash = (value: string): string => {
    const idx = protectedTokens.length;
    protectedTokens.push(value);
    return `\uE004REG${idx}\uE005`;
  };

  let out = text
    .replace(/(?:https?:\/\/|www\.)[^\s\]]+/gi, (m) => stash(m))
    .replace(/\[[^\]]+\]/g, (m) => stash(m));

  out = out.replace(/ك/g, 'ک').replace(/ي/g, 'ی');

  const MI = 'می[\\u200c\\s]?';

  out = replacePersianWordPairs(out, [
    ['اون[\\u200c\\s]?ها|اونا', 'آن‌ها'],
    ['این[\\u200c\\s]?ها|اینا', 'این‌ها'],
    ['اونجا', 'آنجا'],
    ['اونقدر', 'آن‌قدر'],
    ['اونطور', 'آن‌طور'],
    ['اون\\s+وقت', 'آن وقت'],
    ['اونو', 'آن را'],
    ['اینو', 'این را'],
    ['منو', 'من را'],
    ['تورو', 'تو را'],
    ['مارو', 'ما را'],
    ['شمارو', 'شما را'],
    ['اون', 'آن'],
    ['اگه', 'اگر'],

    [`(ن?)${MI}خوام`, '$1می‌خواهم'],
    [`(ن?)${MI}خوای`, '$1می‌خواهی'],
    [`(ن?)${MI}خواد`, '$1می‌خواهد'],
    [`(ن?)${MI}خوایم`, '$1می‌خواهیم'],
    [`(ن?)${MI}خواید`, '$1می‌خواهید'],
    [`(ن?)${MI}خوان`, '$1می‌خواهند'],
    ['بخوام', 'بخواهم'],
    ['بخوای', 'بخواهی'],
    ['بخواد', 'بخواهد'],
    ['بخوایم', 'بخواهیم'],
    ['بخواید', 'بخواهید'],
    ['بخوان', 'بخواهند'],

    [`(ن?)${MI}تونم`, '$1می‌توانم'],
    [`(ن?)${MI}تونی`, '$1می‌توانی'],
    [`(ن?)${MI}تونه`, '$1می‌تواند'],
    [`(ن?)${MI}تونیم`, '$1می‌توانیم'],
    [`(ن?)${MI}تونید`, '$1می‌توانید'],
    [`(ن?)${MI}تونن`, '$1می‌توانند'],
    ['([بن])تونم', '$1توانم'],
    ['([بن])تونی', '$1توانی'],
    ['([بن])تونه', '$1تواند'],
    ['([بن])تونیم', '$1توانیم'],
    ['([بن])تونید', '$1توانید'],
    ['([بن])تونن', '$1توانند'],

    [`(ن?)${MI}دونم`, '$1می‌دانم'],
    [`(ن?)${MI}دونی`, '$1می‌دانی'],
    [`(ن?)${MI}دونه`, '$1می‌داند'],
    [`(ن?)${MI}دونیم`, '$1می‌دانیم'],
    [`(ن?)${MI}دونید`, '$1می‌دانید'],
    [`(ن?)${MI}دونن`, '$1می‌دانند'],

    [`(ن?)${MI}گم`, '$1می‌گویم'],
    [`(ن?)${MI}گی`, '$1می‌گویی'],
    [`(ن?)${MI}گه`, '$1می‌گوید'],
    [`(ن?)${MI}گیم`, '$1می‌گوییم'],
    [`(ن?)${MI}گید`, '$1می‌گویید'],
    [`(ن?)${MI}گن`, '$1می‌گویند'],
    ['([بن])گم', '$1گویم'],
    ['([بن])گی', '$1گویی'],
    ['([بن])گه', '$1گوید'],
    ['([بن])گیم', '$1گوییم'],
    ['([بن])گید', '$1گویید'],
    ['([بن])گن', '$1گویند'],

    [`(ن?)${MI}رم`, '$1می‌روم'],
    [`(ن?)${MI}ری`, '$1می‌روی'],
    [`(ن?)${MI}ره`, '$1می‌رود'],
    [`(ن?)${MI}ریم`, '$1می‌رویم'],
    [`(ن?)${MI}رید`, '$1می‌روید'],
    [`(ن?)${MI}رن`, '$1می‌روند'],
    ['([بن])رم', '$1روم'],
    ['([بن])ری', '$1روی'],
    ['([بن])ره', '$1رود'],
    ['([بن])ریم', '$1رویم'],
    ['([بن])رید', '$1روید'],
    ['([بن])رن', '$1روند'],

    ['میام', 'می‌آیم'],
    ['میای', 'می‌آیی'],
    ['میاد', 'می‌آید'],
    ['میان', 'می‌آیند'],
    ['بیام', 'بیایم'],
    ['بیای', 'بیایی'],
    ['بیاد', 'بیاید'],
    ['بیان', 'بیایند'],
    ['اومدم', 'آمدم'],
    ['اومدی', 'آمدی'],
    ['اومد', 'آمد'],
    ['اومدیم', 'آمدیم'],
    ['اومدید', 'آمدید'],
    ['اومدن', 'آمدند'],

    [`(ن?)${MI}شم`, '$1می‌شوم'],
    [`(ن?)${MI}شی`, '$1می‌شوی'],
    [`(ن?)${MI}شه`, '$1می‌شود'],
    [`(ن?)${MI}شیم`, '$1می‌شویم'],
    [`(ن?)${MI}شید`, '$1می‌شوید'],
    [`(ن?)${MI}شن`, '$1می‌شوند'],
    ['([بن])شم', '$1شوم'],
    ['([بن])شی', '$1شوی'],
    ['([بن])شه', '$1شود'],
    ['([بن])شن', '$1شوند'],

    [`(ن?)${MI}دم`, '$1می‌دهم'],
    [`(ن?)${MI}دی`, '$1می‌دهی'],
    [`(ن?)${MI}ده`, '$1می‌دهد'],
    [`(ن?)${MI}دن`, '$1می‌دهند'],
    ['([بن])دن', '$1دهند'],

    [`(ن?)${MI}کنه`, '$1می‌کند'],
    [`(ن?)${MI}کنن`, '$1می‌کنند'],
    ['([بن])کنه', '$1کند'],
    ['([بن])کنن', '$1کنند'],

    ['(ن?)دارن', '$1دارند'],
    ['هستن', 'هستند'],
    ['نیستن', 'نیستند'],
    ['(ن?)بودن', '$1بودند'],
    ['(ن?)شدن', '$1شدند'],
    ['(ن?)کردن', '$1کردند'],
    ['(ن?)گفتن', '$1گفتند'],
    ['(ن?)رفتن', '$1رفتند'],
    ['(ن?)دادن', '$1دادند'],
  ]);

  return out.replace(/\uE004REG(\d+)\uE005/g, (_m, idx: string) => protectedTokens[Number(idx)] ?? '');
}

/**
 * Applies colloquial/formal conversion ONLY to the selected text range [selStart, selEnd).
 */
export function applyTransformToTextSelection(
  fullText: string,
  selStart: number,
  selEnd: number,
  mode: 'colloquial' | 'formal',
): { nextText: string; nextSelStart: number; nextSelEnd: number; changed: boolean } {
  const start = Math.max(0, Math.min(fullText.length, selStart));
  const end = Math.max(start, Math.min(fullText.length, selEnd));
  if (start === end) {
    return { nextText: fullText, nextSelStart: start, nextSelEnd: end, changed: false };
  }

  const slice = fullText.slice(start, end);
  const transformed =
    mode === 'colloquial'
      ? applyColloquialPersianRegister(slice)
      : applyFormalPersianRegister(slice);

  if (transformed === slice) {
    return { nextText: fullText, nextSelStart: start, nextSelEnd: end, changed: false };
  }

  const nextText = `${fullText.slice(0, start)}${transformed}${fullText.slice(end)}`;
  return {
    nextText,
    nextSelStart: start,
    nextSelEnd: start + transformed.length,
    changed: true,
  };
}

/**
 * Applies deterministic formatting rules without automatic 500-char slicing
 * so no speech text is ever lost or cut mid-sentence.
 */
export function applyRulesToSegments(
  segments: TranscriptSegment[],
  options: TranscriptionOptions,
  context?: { bilingualEnglish?: boolean },
): TranscriptSegment[] {
  const result: TranscriptSegment[] = [];
  let lastSpeaker: string | null = null;
  let lastTsSec: number | null = null;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    let text = seg.text;

    if (options.applyPersianOrthography) {
      text = applyPersianOrthography(text);
    }
    if (options.applyPersianTanween ?? true) {
      text = applyPersianTanween(text);
    }
    if (context?.bilingualEnglish) {
      text = normalizeBilingualEnglishTerms(text);
    }
    if (options.applyPersianNumbers) {
      text = applyPersianNumbersAndUnits(text, options.thousandsSeparator);
    }
    if (options.removeExclamationMarks) {
      text = text.replace(/[!！]+/g, '.');
    }

    const speakerChanged = lastSpeaker !== null && lastSpeaker !== seg.speaker;
    const insertTs = shouldInsertTimestamp(
      lastTsSec,
      seg.startSec,
      speakerChanged || i === 0,
      options.timestampCadence,
      options.timestampPlacement,
    );

    if (insertTs) {
      lastTsSec = seg.startSec;
    }
    lastSpeaker = seg.speaker;

    if (options.insertSilenceMarkers && i < segments.length - 1) {
      const next = segments[i + 1];
      const gap = next.startSec - seg.endSec;
      if (gap > 10) {
        const pauseTag = `[pause ${formatTimestamp(seg.endSec)}]`;
        const normalizedEnd = pauseTag.toLowerCase();
        if (!text.toLowerCase().includes(normalizedEnd) && !/\[pause\s+[0-9۰-۹:]+\]\s*$/i.test(text.trim())) {
          text = text.trim() ? `${text.trim()}\n${pauseTag}` : pauseTag;
        }
      }
    }

    const updatedSeg: TranscriptSegment = {
      ...seg,
      text,
      hasTimestamp: insertTs,
      pauseAfterSec: undefined,
    };

    if (options.autoSplitLongParagraphs) {
      const splitParts = splitSegmentAtSentenceBoundaries(updatedSeg, 380, 500);
      for (let p = 0; p < splitParts.length; p++) {
        const part = splitParts[p];
        const partTs =
          options.timestampPlacement === 'start_and_end'
            ? true
            : p === 0
              ? insertTs
              : options.timestampPlacement === 'start_before_speaker' &&
                shouldInsertTimestamp(
                  lastTsSec,
                  part.startSec,
                  false,
                  options.timestampCadence,
                  options.timestampPlacement,
                );
        if (partTs) {
          lastTsSec = part.startSec;
        }
        result.push({
          ...part,
          hasTimestamp: partTs,
        });
      }
    } else {
      result.push(updatedSeg);
    }
  }

  return result;
}

export function validateDocumentCompliance(segments: TranscriptSegment[]): ComplianceIssue[] {
  const issues: ComplianceIssue[] = [];

  for (const seg of segments) {
    if (!seg.isLyrics && seg.text.length > 500) {
      issues.push({
        segmentId: seg.id,
        severity: 'warning',
        ruleCode: 'RULE_2_PARAGRAPH_LENGTH',
        message: `پاراگراف طولانی (${seg.text.length} نویسه / ${countWords(seg.text)} واژه — سقف شیوه‌نامه ۵۰۰ نویسه). برای تقسیم، مکان‌نما را وسط متن بگذارید و تقسیم کنید.`,
      });
    }

    if (/[!！]/.test(seg.text)) {
      issues.push({
        segmentId: seg.id,
        severity: 'error',
        ruleCode: 'RULE_8_EXCLAMATION',
        message: 'طبق بند ۸ شیوه‌نامه، استفاده از علامت تعجب (!) در متن مجاز نیست.',
      });
    }

    if (/[ۀ]|هٔ/.test(seg.text)) {
      issues.push({
        segmentId: seg.id,
        severity: 'warning',
        ruleCode: 'ORTHOGRAPHY_EZAFE_HE',
        message: 'به جای «هٔ» باید از املای «هی» (مثل خانه‌ی من) استفاده شود.',
      });
    }

    const missingTanween = findMissingTanweenWords(seg.text);
    if (missingTanween.length > 0) {
      issues.push({
        segmentId: seg.id,
        severity: 'warning',
        ruleCode: 'ORTHOGRAPHY_TANWEEN',
        message: `کلمات نیازمند تنوین نصب (ـً): ${missingTanween.slice(0, 5).join('، ')}${missingTanween.length > 5 ? ' و…' : ''}`,
      });
    }

    if (/\(\s*(?:inaudible|unintelligible|pause|سکوت|خنده|سروصدای محیط)/i.test(seg.text)) {
      issues.push({
        segmentId: seg.id,
        severity: 'error',
        ruleCode: 'RULE_6_PARENTHESES',
        message: 'طبق بند ۶، به جای پرانتز () حتماً از کروشه [] استفاده کنید.',
      });
    }

    if (/[0-9۰-۹]\s*[%٪]/.test(seg.text)) {
      issues.push({
        segmentId: seg.id,
        severity: 'warning',
        ruleCode: 'RULE_16_PERCENT',
        message: 'درصدها باید با رقم و واژه‌ی «درصد» نوشته شوند (مثلاً ۲۵ درصد).',
      });
    }

    if (/\t/.test(seg.speaker)) {
      issues.push({
        segmentId: seg.id,
        severity: 'error',
        ruleCode: 'RULE_9F_TAB',
        message: 'بعد از برچسب گوینده نباید از Tab استفاده شود؛ فقط یک Space بگذارید.',
      });
    }

    const trimmed = seg.text.trim();
    if (
      trimmed.length > 0 &&
      !/[.؟…\]]$/.test(trimmed) &&
      !trimmed.endsWith('-')
    ) {
      issues.push({
        segmentId: seg.id,
        severity: 'warning',
        ruleCode: 'RULE_7_PUNCTUATION',
        message: 'طبق بند ۷، جمله باید با نشانه سجاوندی (. یا ؟ یا ...) یا خط فاصله ختم شود.',
      });
    }
  }

  return issues;
}
