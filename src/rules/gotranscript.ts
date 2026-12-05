import type {
  ComplianceIssue,
  SpeechToneMode,
  TimestampCadence,
  TranscriptSegment,
  TranscriptionOptions,
} from '../types/transcription';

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
  const safe = Math.max(0, Math.floor(totalSeconds));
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
 * Checks explicit [startSec, endSec] containment first, then falls back to the latest
 * segment whose startSec <= currentTimeSec so timeline scrubbing always stays synced.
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

export function buildWhisperPromptForTone(tone: SpeechToneMode): string | undefined {
  if (tone === 'colloquial') {
    return 'سلام بچه‌ها، امروز می‌خوایم بریم اون اداره و ببینیم چیکار باید بکنن. آره دیگه، همه‌مون می‌دونیم که اونا میگن الان وقتش نیست و باید بمونیم تا بعداً بیان.';
  }
  if (tone === 'formal') {
    return 'سلام، امروز می‌خواهیم به آن اداره برویم و ببینیم چه کاری باید انجام دهند. همه ما می‌دانیم که آن‌ها می‌گویند اکنون زمان مناسبی نیست و باید منتظر بمانیم.';
  }
  return undefined;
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

export function toAsciiDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
}

export function toPersianDigits(input: string): string {
  return input.replace(/[0-9]/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

function formatPersianThousands(asciiDigits: string): string {
  const num = Number(asciiDigits);
  if (!Number.isFinite(num) || asciiDigits.length < 4) {
    return toPersianDigits(asciiDigits);
  }
  const withCommas = asciiDigits.replace(/\B(?=(\d{3})+(?!\d))/g, '،');
  return toPersianDigits(withCommas);
}

/**
 * Rule 16 & 17 (GoTranscript Persian PDF):
 * - Percentages -> always digits + " درصد" (e.g. "۲ درصد", "۲۵ درصد")
 * - Time (HH:MM, HH:MM:SS, or "ساعت ۵") & Date (YYYY/M/D or D/M/YYYY) -> Persian digits
 * - Addresses & structured labels (پلاک ۵، طبقه ۲، واحد ۳، خیابان ۴، ...) -> Persian digits
 * - Decimals (۲٫۵) & hyphenated codes/phones -> Persian digits
 * - Standalone numbers < 10 -> Persian words ("یک".."نه")
 * - Numbers >= 10 -> Persian digits with "،" thousands separator when >= 1000
 * - Preserves bracketed timestamps like [00:04:24], [inaudible 00:02:24], and URLs.
 */
export function applyPersianNumbersAndUnits(text: string): string {
  const protectedTokens: string[] = [];
  const stash = (value: string): string => {
    const idx = protectedTokens.length;
    protectedTokens.push(value);
    return `\uE000TOK${idx}\uE001`;
  };

  let working = text;

  // 1. Protect URLs / domains (Rule 14)
  working = working.replace(
    /(?:https?:\/\/|www\.)[^\s\]]+/gi,
    (match) => stash(match),
  );

  // 2. Protect GoTranscript bracketed tags with timestamps e.g. [00:04:24], [inaudible 00:02:24]
  working = working.replace(
    /\[(?:(?:inaudible|unintelligible|pause)\s+)?\d{2}:\d{2}:\d{2}\]/gi,
    (match) => stash(match),
  );

  // 3. Convert percentages before general numbers: "25%", "۲۵٪", "2 %" -> "۲۵ درصد"
  working = working.replace(
    /([0-9۰-۹٠-٩]+(?:[.,٫][0-9۰-۹٠-٩]+)?)\s*[%٪]/g,
    (_m, numRaw: string) => {
      const ascii = toAsciiDigits(numRaw).replace(/[.,]/g, '٫');
      return stash(`${toPersianDigits(ascii)} درصد`);
    },
  );

  // 4. Protect dates like 1390/8/2 or ۱۴۰۵/۹/۱۲ (Unicode-aware boundaries, works for Persian digits too)
  working = working.replace(
    /(?<![\p{L}\p{N}])([0-9۰-۹٠-٩]{1,4}[\/\-][0-9۰-۹٠-٩]{1,2}[\/\-][0-9۰-۹٠-٩]{1,4})(?![\p{L}\p{N}])/gu,
    (match) => stash(toPersianDigits(toAsciiDigits(match))),
  );

  // 5. Protect times like 5:30, ۵:۳۰, 20:15, ۲۰:۱۵:۱۰
  working = working.replace(
    /(?<![\p{L}\p{N}])([0-9۰-۹٠-٩]{1,2}:[0-9۰-۹٠-٩]{2}(?::[0-9۰-۹٠-٩]{2})?)(?![\p{L}\p{N}])/gu,
    (match) => stash(toPersianDigits(toAsciiDigits(match))),
  );

  // 6. Protect "ساعت 5" / "ساعت ۵" per Rule 17 (times must always be digits)
  working = working.replace(
    /(ساعت(?:\s+(?:حدود|حوالی|نزدیک))?\s+)([0-9۰-۹٠-٩]+)(?![\p{L}\p{N}])/gu,
    (_m, prefix: string, num: string) => `${prefix}${stash(toPersianDigits(toAsciiDigits(num)))}`,
  );

  // 7. Protect addresses & structured identifiers (پلاک ۵، کوچه ۲، طبقه ۳، واحد ۱، شماره ۴، کدپستی، ...)
  working = working.replace(
    /((?:پلاک|کوچه[\u200c\s]?ی?|خیابان|بن[\u200c\s]?بست|طبقه[\u200c\s]?ی?|واحد|شماره[\u200c\s]?ی?|بلوک|زنگ|کد(?:\s*پستی)?|ماده[\u200c\s]?ی?|بند|تبصره[\u200c\s]?ی?|صفحه[\u200c\s]?ی?|فصل|بخش|قسمت|جلد|نسخه[\u200c\s]?ی?|گوینده[\u200c\s]?ی?)\s+)([0-9۰-۹٠-٩]+(?:\s*[\/\-]\s*[0-9۰-۹٠-٩]+)*)(?![\p{L}\p{N}])/gu,
    (_m, label: string, num: string) => `${label}${stash(toPersianDigits(toAsciiDigits(num)))}`,
  );

  // 8. Protect decimal numbers (e.g., 2.5, ۲٫۵) and hyphenated phone/postal codes (021-88776655)
  working = working.replace(
    /(?<![\p{L}\p{N}])([0-9۰-۹٠-٩]+(?:[.,٫][0-9۰-۹٠-٩]+)+|[0-9۰-۹٠-٩]+(?:-[0-9۰-۹٠-٩]+)+)(?![\p{L}\p{N}])/gu,
    (match) => stash(toPersianDigits(toAsciiDigits(match).replace(/\./g, '٫'))),
  );

  // 9. Protect numbers already formatted with Persian thousands separator (۲۵،۰۰۰)
  working = working.replace(
    /(?<![\p{L}\p{N}])([0-9۰-۹٠-٩]{1,3}(?:،[0-9۰-۹٠-٩]{3})+)(?![\p{L}\p{N}])/gu,
    (match) => stash(toPersianDigits(toAsciiDigits(match))),
  );

  // 10. Standalone numbers (< 10 -> words, >= 10 -> Persian digits + thousands separator)
  working = working.replace(/(^|[^\p{L}\p{N}_])([0-9۰-۹٠-٩]+)(?=[^\p{L}\p{N}_]|$)/gu, (match, prefix: string, numStr: string) => {
    const ascii = toAsciiDigits(numStr);
    // Keep leading zero strings like "01" or phone numbers like "0912..." as digits
    if (ascii.length > 1 && ascii.startsWith('0')) {
      return `${prefix}${toPersianDigits(ascii)}`;
    }
    const n = Number(ascii);
    if (!Number.isFinite(n)) return match;
    if (n >= 0 && n < 10) {
      return `${prefix}${UNDER_TEN_WORDS[n]}`;
    }
    return `${prefix}${formatPersianThousands(ascii)}`;
  });

  // Restore protected tokens
  return working.replace(/\uE000TOK(\d+)\uE001/g, (_m, idxStr: string) => {
    return protectedTokens[Number(idxStr)] ?? '';
  });
}

/**
 * Applies deterministic GoTranscript Persian orthography & punctuation rules:
 * - Rule 8: No exclamation marks ("!")
 * - Rule 6: Never use () instead of [] for known GoTranscript sound/time tags
 * - Rule 12: Acronyms without dots using ZWNJ (e.g. بی.بی.سی -> بی‌بی‌سی)
 * - PDF p.12: "هٔ" / "ۀ" -> "ه‌ی" (خانه‌ی من)
 * - PDF p.11-12: ZWNJ after "می"/"نمی", before "ها"/"های", and before "تر"/"ترین" (respecting exceptions)
 * - Rule 19: Straight quotes -> Persian guillemets «...»
 */
export function applyGoTranscriptOrthography(text: string): string {
  let out = text.replace(/\r\n/g, '\n');

  // Normalize Arabic Kaf/Yeh to Persian (ک/ی) for consistent matching
  out = out.replace(/ك/g, 'ک').replace(/ي/g, 'ی');

  // Replace "ۀ" or "هٔ" with "ه‌ی" per PDF p.12 ("خانه‌ی من")
  out = out.replace(/ۀ/g, 'ه‌ی').replace(/ه[\u200c\s]*ٔ/g, 'ه‌ی');

  // Remove all exclamation marks (Rule 8)
  out = out.replace(/[!！]+/g, (match, offset: number, full: string) => {
    const prev = offset > 0 ? full[offset - 1] : '';
    if (prev === '؟' || prev === '.' || prev === '…') return '';
    return '.';
  });

  // Convert known bracketed tags written with parentheses into square brackets (Rule 6)
  for (const kw of KNOWN_TAG_KEYWORDS) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\(\\s*(${escaped}(?:\\s+\\d{2}:\\d{2}:\\d{2})?)\\s*\\)`, 'gi');
    out = out.replace(re, '[$1]');
  }

  // Rule 12: Remove dots inside spaced/dotted Persian acronyms like "بی.بی.سی" -> "بی‌بی‌سی"
  out = out.replace(/([\u0600-\u06FF]{1,3})\.(?=[\u0600-\u06FF]{1,3}(?:\.|$|\s))/g, '$1\u200c');

  // ZWNJ after "می" and "نمی" when separated by space before Persian verb
  out = out.replace(/(^|\s)(ن?می)\s+(?=[\u0600-\u06FF]{2,})/gu, '$1$2\u200c');

  // ZWNJ before plural "ها" / "های" / "هایی" / "هایم" / "هایت" / "هایش" / "هایمان" / "هایتان" / "هایشان"
  out = out.replace(/([\u0600-\u06FF])\s+(ها(?:ی(?:ی|م|ت|ش|مان|تان|شان)?)?)(?=$|[\s،.؟؛:«»\]\)])/gu, '$1\u200c$2');

  // ZWNJ before "تر" / "ترین" except official exceptions (بهتر، بهترین، بیشتر، بیشترین، کمتر، کمترین، مهتر، کهتر)
  out = out.replace(/([\u0600-\u06FF]+)\s+(ترین|تر)(?=$|[\s،.؟؛:«»\]\)])/gu, (full, stem: string, suffix: string) => {
    const joined = `${stem}${suffix}`;
    if (COMPARATIVE_EXCEPTIONS.has(joined)) {
      return joined;
    }
    return `${stem}\u200c${suffix}`;
  });

  // Normalize paired straight quotes to Persian «...»
  out = out.replace(/"([^"\n]+)"/g, '«$1»');

  // Collapse multiple spaces (preserve newlines)
  out = out.replace(/[^\S\n]{2,}/g, ' ').trim();

  return out;
}

/**
 * Rule 2: Paragraphs must not exceed 500 characters (except song lyrics).
 */
export function splitLongParagraphs(text: string, maxChars = 500, isLyrics = false): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (isLyrics || trimmed.length <= maxChars) {
    return [trimmed];
  }

  const chunks: string[] = [];
  let remaining = trimmed;

  while (remaining.length > maxChars) {
    const windowSlice = remaining.slice(0, maxChars);

    // Prefer splitting at sentence-ending punctuation inside the second half of the window
    let splitIdx = -1;
    for (let i = windowSlice.length - 1; i >= Math.floor(maxChars * 0.45); i--) {
      const ch = windowSlice[i];
      if ((ch === '.' || ch === '؟') && (i + 1 >= windowSlice.length || /\s/.test(windowSlice[i + 1]))) {
        splitIdx = i + 1;
        break;
      }
    }

    // Fallback to nearest whitespace outside square brackets
    if (splitIdx === -1) {
      let bracketDepth = 0;
      for (let i = 0; i < windowSlice.length; i++) {
        if (windowSlice[i] === '[') bracketDepth++;
        else if (windowSlice[i] === ']' && bracketDepth > 0) bracketDepth--;
        else if (/\s/.test(windowSlice[i]) && bracketDepth === 0 && i >= Math.floor(maxChars * 0.4)) {
          splitIdx = i;
        }
      }
    }

    if (splitIdx <= 0) {
      splitIdx = maxChars;
    }

    const head = remaining.slice(0, splitIdx).trim();
    if (head) chunks.push(head);
    remaining = remaining.slice(splitIdx).trim();
  }

  if (remaining) chunks.push(remaining);
  return chunks;
}

export function shouldInsertTimestamp(
  lastTimestampSec: number | null,
  currentSec: number,
  speakerChanged: boolean,
  cadence: TimestampCadence,
): boolean {
  if (cadence === 'none') return false;
  if (cadence === 'speaker_change') return speakerChanged || lastTimestampSec === null;
  const interval =
    cadence === 'every_10s' ? 10 : cadence === 'every_30s' ? 30 : 120;
  if (lastTimestampSec === null) return true;
  return currentSec - lastTimestampSec >= interval;
}

/**
 * Clean Verbatim (تروتمیز) deterministic post-processor:
 * - Removes pure non-lexical vocal hesitation fillers (اوم، امم، اُم، آآآ، اوهوم، هوم، عاا، اهه)
 * - Collapses hyphenated phonetic stutters (م-م-من -> من، ب-ببین -> ببین)
 * - Collapses accidental immediate word stutters on short function words (من من -> من، که که -> که)
 *   while leaving Full Verbatim (تمام‌وکمال) completely untouched.
 */
export function applyCleanVerbatimCleanup(text: string): string {
  const protectedTokens: string[] = [];
  const stash = (value: string): string => {
    const idx = protectedTokens.length;
    protectedTokens.push(value);
    return `\uE002CLN${idx}\uE003`;
  };

  let out = text.replace(/\[[^\]]+\]/g, (m) => stash(m));

  // Collapse hyphenated Persian stutters like "م-م-من" or "ب-ببین"
  out = out.replace(
    /(^|[\s«(])(?:[\u0600-\u06FF]{1,2}-)+([\u0600-\u06FF]{2,})/gu,
    '$1$2',
  );

  // Strip standalone vocal hesitation sounds (اوم، امم، اُم، آآ، اوهوم، هوم، عاا، اهه، اهم)
  out = out.replace(
    /(^|[\s،.؟؛:«(])(?:اوم+|اُم+|امم+|آآ+|اوهوم+|هوم+|عاا+|اهه+|اهم)(?=$|[\s،.؟؛:»)])/gu,
    '$1',
  );

  // Collapse accidental immediate duplicate short words / particles (excluding emphatic "به به" / "نه نه")
  out = out.replace(
    /(^|[\s«(])(من|تو|ما|شما|او|این|اون|یه|یک|که|و|از|در|با|تا|اگر|اگه|خب|یعنی)\s+\2(?=$|[\s،.؟؛:»)])/gu,
    '$1$2',
  );

  // Clean orphaned commas or extra whitespace caused by stripped fillers
  out = out
    .replace(/\s+([،.؟؛:])/g, '$1')
    .replace(/^[،\s]+/, '')
    .replace(/([،.])\s*،+/g, '$1')
    .replace(/[^\S\n]{2,}/g, ' ')
    .trim();

  return out.replace(/\uE002CLN(\d+)\uE003/g, (_m, idx: string) => protectedTokens[Number(idx)] ?? '');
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
 * Deterministic offline converter: Formal/Literary Persian -> Spoken Tehrani Colloquial.
 * Protects URLs and [bracketed tags] and uses strict word-boundary matching so valid roots
 * (e.g. "مانند", "برند معروف", "ایران") are never corrupted.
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

  // Normalize Arabic Kaf/Yeh first for matching consistency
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

    // خواستن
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

    // توانستن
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

    // دانستن
    [`(ن?)${MI}دانم`, '$1می‌دونم'],
    [`(ن?)${MI}دانی`, '$1می‌دونی'],
    [`(ن?)${MI}داند`, '$1می‌دونه'],
    [`(ن?)${MI}دانیم`, '$1می‌دونیم'],
    [`(ن?)${MI}دانید`, '$1می‌دونید'],
    [`(ن?)${MI}دانند`, '$1می‌دونن'],

    // گفتن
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

    // رفتن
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

    // آمدن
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

    // شدن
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

    // دادن / کردن / داشتن / بودن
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

  // Standalone "آن" -> "اون" (skipping formal compounds like "آن‌چنان" or "آن‌گاه")
  out = out.replace(
    /(?<![\p{L}\p{N}\u200c])آن(?![\p{L}\p{N}\u200c]|[\u200c\s]?(?:چنان|گاه|که|هم))/gu,
    'اون',
  );

  // Whisper often writes colloquial verb "برن" (بروند) as "برند"; replace only at clause/sentence end
  // when not preceded by noun determiners of English loanword "brand" ("یک برند", "این برند", "اون برند")
  out = out.replace(
    /(?<![\p{L}\p{N}\u200c])(?<!(?:یک|این|اون|هر|بهترین|بزرگ‌ترین)\s)برند(?=$|[.،؟؛!\n])/gu,
    'برن',
  );

  return out.replace(/\uE004REG(\d+)\uE005/g, (_m, idx: string) => protectedTokens[Number(idx)] ?? '');
}

/**
 * Deterministic offline converter: Spoken Colloquial Persian -> Formal Standard Persian.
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

export function applySpeechToneRegister(text: string, toneMode: SpeechToneMode): string {
  if (toneMode === 'colloquial') {
    return applyColloquialPersianRegister(text);
  }
  if (toneMode === 'formal') {
    return applyFormalPersianRegister(text);
  }
  return text;
}

export function applyRulesToSegments(
  segments: TranscriptSegment[],
  options: TranscriptionOptions,
): TranscriptSegment[] {
  const result: TranscriptSegment[] = [];
  let lastSpeaker: string | null = null;
  let lastTsSec: number | null = null;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    let text = seg.text;

    if (options.verbatimMode === 'clean') {
      text = applyCleanVerbatimCleanup(text);
    }
    if (options.toneMode && options.toneMode !== 'natural') {
      text = applySpeechToneRegister(text, options.toneMode);
    }
    if (options.applyPersianOrthography) {
      text = applyGoTranscriptOrthography(text);
    }
    if (options.applyPersianNumbers) {
      text = applyPersianNumbersAndUnits(text);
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
    );

    if (insertTs) {
      lastTsSec = seg.startSec;
    }
    lastSpeaker = seg.speaker;

    const parts = options.enforceMaxParagraphLength
      ? splitLongParagraphs(text, 500, Boolean(seg.isLyrics))
      : [text];

    parts.forEach((part, partIdx) => {
      result.push({
        ...seg,
        id: partIdx === 0 ? seg.id : `${seg.id}_p${partIdx + 1}`,
        text: part,
        hasTimestamp: partIdx === 0 ? insertTs : false,
      });
    });

    // Insert silence/pause annotation if gap to next segment meets PDF Rule 15e/15f
    if (options.insertSilenceMarkers && i < segments.length - 1) {
      const next = segments[i + 1];
      const gap = next.startSec - seg.endSec;
      if (gap > 10) {
        result[result.length - 1] = {
          ...result[result.length - 1],
          pauseAfterSec: Math.round(gap),
        };
      }
    }
  }

  return result;
}

export function formatSpeakerPrefix(speaker: string, uncertain?: boolean): string {
  const clean = speaker.trim().replace(/\t+/g, ' ');
  return `${uncertain ? '؟' : ''}${clean}: `;
}

export function renderTranscriptAsPlainText(segments: TranscriptSegment[]): string {
  const lines: string[] = [];

  for (const seg of segments) {
    const speakerLabel = `${seg.uncertainSpeaker ? '؟' : ''}${seg.speaker.trim()}:`;
    const tsPrefix = seg.hasTimestamp ? `[${formatTimestamp(seg.startSec)}] ` : '';
    lines.push(`${speakerLabel} ${tsPrefix}${seg.text}`);

    if (seg.pauseAfterSec && seg.pauseAfterSec > 10) {
      lines.push(`[pause ${formatTimestamp(seg.endSec)}]`);
    } else if (seg.pauseAfterSec && seg.pauseAfterSec >= 4) {
      lines.push('[سکوت]');
    }
  }

  return lines.join('\n\n');
}

export function renderTranscriptAsSrt(segments: TranscriptSegment[]): string {
  const toSrtTime = (sec: number): string => {
    const safe = Math.max(0, sec);
    const ms = Math.floor((safe % 1) * 1000);
    return `${formatTimestamp(safe)},${String(ms).padStart(3, '0')}`;
  };

  return segments
    .map((seg, idx) => {
      return `${idx + 1}\n${toSrtTime(seg.startSec)} --> ${toSrtTime(seg.endSec)}\n${seg.speaker}: ${seg.text}`;
    })
    .join('\n\n');
}

export function validateDocumentCompliance(segments: TranscriptSegment[]): ComplianceIssue[] {
  const issues: ComplianceIssue[] = [];

  for (const seg of segments) {
    if (!seg.isLyrics && seg.text.length > 500) {
      issues.push({
        segmentId: seg.id,
        severity: 'warning',
        ruleCode: 'RULE_2_PARAGRAPH_LENGTH',
        message: `طول پاراگراف ${seg.text.length} نویسه است (سقف مجاز شیوه‌نامه ۵۰۰ نویسه است).`,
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
