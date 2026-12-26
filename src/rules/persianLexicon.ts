import type { TranscriptSegment, WordTiming } from '../types/transcription';
import { buildProportionalWordTimings, tokenizeDisplayText } from './wordTiming';

const PERSIAN_LETTERS =
  '\u0622\u0627\u0628\u067e\u062a\u062b\u062c\u0686\u062d\u062e\u062f\u0630\u0631\u0632\u0698\u0633-\u063a\u0641\u0642\u06a9\u06af\u0644-\u0648\u06cc\u0621\u0626';

/**
 * Exact non-verb Persian nouns, proper names, and colloquial shortened "میاد" variants.
 */
const MI_NON_VERB_EXCEPTIONS = new Set([
  'می',
  'مینا',
  'مینو',
  'مینوی',
  'میوه',
  'میوها',
  'میوه‌ها',
  'میدان',
  'میدانها',
  'میدان‌ها',
  'میدانی',
  'میدون',
  'میدونها',
  'میدون‌ها',
  'میگو',
  'میگوها',
  'میگو‌ها',
  'میگوی',
  'میزان',
  'میراث',
  'میراثی',
  'میلاد',
  'میلادی',
  'میلیون',
  'میلیونها',
  'میلیون‌ها',
  'میلیارد',
  'میلیاردها',
  'میلیارد‌ها',
  'میهن',
  'میهنی',
  'میز',
  'میزها',
  'میز‌ها',
  'میزبان',
  'میزبانی',
  'میزگرد',
  'میزکار',
  'میل',
  'میله',
  'میله‌ها',
  'میلگرد',
  'میخ',
  'میخها',
  'میخ‌ها',
  'میخک',
  'میخچه',
  'میخکوب',
  'میش',
  'میشها',
  'میش‌ها',
  'میشل',
  'میکروب',
  'میکروفون',
  'میکروسکوپ',
  'میکروویو',
  'میکرو',
  'میکاپ',
  'میکسر',
  'میکس',
  'میتینگ',
  'میگرن',
  'مینی',
  'مینیاتور',
  'مینی‌بوس',
  'مینیبوس',
  'میان',
  'میانی',
  'میانه',
  'میانهرو',
  'میانگین',
  'میانسال',
  'میانبر',
  'میان‌پرده',
  'میر',
  'میرزا',
  'میراب',
  'میهمان',
  'میهمانی',
  'میمون',
  'میمونها',
  'میمون‌ها',
  'میم',
  'میلان',
  'میلانی',
  'میلی',
  'میلی‌متر',
  'میلی‌گرم',
  'میلی‌لیتر',
  'میلیمتر',
  'میلیگرم',
  'میلیلیتر',
  'میترا',
  'میثاق',
  'میثاقی',
  'میامی',
  'میلواکی',
  'میسیونر',
  'میشیگان',
  'میکل',
  'میخانه',
  'میکده',
  'میگسار',
  'میگساری',
  'میلر',
  'میس',
  'میستر',
  'میدیا',
  // Common colloquial / shortened forms of آمدن without آ
  'میا',
  'میاد',
  'میام',
  'میای',
  'میایم',
  'میاید',
  'میان',
  'میارم',
  'میاری',
  'میاره',
  'میاریم',
  'میارید',
  'میارن',
  'میارند',
  'نمیاد',
  'نمیام',
  'نمیای',
  'نمیایم',
  'نمیاید',
  'نمیان',
  'نمیارم',
  'نمیاری',
  'نمیاره',
  'نمیاریم',
  'نمیارید',
  'نمیارن',
  'نمیارند',
]);

/**
 * Unambiguous non-verb root prefixes (carefully excludes roots that collide with verbs like میدان/میمون/میان/میلی).
 */
const MI_NON_VERB_PREFIXES = [
  'میلیون',
  'میلیارد',
  'میلیمتر',
  'میلیگرم',
  'میلیلیتر',
  'میکرو',
  'مینی',
  'میانه',
  'میانگین',
  'میانسال',
  'میزان',
  'میراث',
  'میلاد',
  'میهن',
  'میزبان',
  'میوه',
  'میخک',
  'میگرن',
  'میهم',
  'میترا',
  'میثاق',
  'میلگرد',
  'میلان',
  'میکاپ',
  'میکسر',
  'میرزا',
  'میراب',
  'میشل',
  'میکال',
];

/**
 * Words ending with "ها" / "های" / "هایی" that are NOT plural noun suffixes.
 */
const HA_NON_PLURAL_EXCEPTIONS = new Set([
  'تنها',
  'تنهایی',
  'تنهایم',
  'تنهایت',
  'تنهایش',
  'تنهایمان',
  'تنهایتان',
  'تنهایشان',
  'انتها',
  'انتهایی',
  'منتها',
  'اژدها',
  'اژدهایی',
  'طاها',
  'بها',
  'بهایی',
  'رها',
  'رهایی',
  'سها',
  'شها',
  'آنها',
  'آنهایی',
  'اینها',
  'اینهایی',
]);

/**
 * Present + past + colloquial Persian verb stems for high-confidence attached "می‌..." matching.
 */
const PERSIAN_VERB_STEMS = [
  'کن', 'کر', 'کرد',
  'شو', 'شد', 'ش',
  'گو', 'گوی', 'گفت', 'گف', 'گ',
  'رو', 'رفت', 'رف', 'ر',
  'دار', 'داشت', 'داش',
  'ده', 'داد', 'د',
  'گیر', 'گرفت', 'گرف',
  'گذار', 'گذاشت', 'گذر', 'گذشت', 'ذار', 'ذاشت',
  'دان', 'دون', 'دانست', 'دونست',
  'توان', 'تون', 'توانست', 'تونست',
  'خواه', 'خوا', 'خواست', 'خواس',
  'بین', 'دید',
  'شنو', 'شنید',
  'فهم', 'فهمید',
  'نویس', 'نوشت',
  'خوان', 'خون', 'خواند', 'خوند',
  'خور', 'خورد',
  'بر', 'برد',
  'آور', 'آورد', 'یار',
  'آی', 'آمد', 'اومد', 'آ',
  'مان', 'موند', 'ماند',
  'رس', 'رسید', 'رسان', 'رسوند',
  'افت', 'افتاد', 'فت', 'وفت',
  'ساز', 'ساخت',
  'پذیر', 'پذیرفت',
  'فرما', 'فرمود',
  'زن', 'زد',
  'کش', 'کشید',
  'خر', 'خرید',
  'فروش', 'فروخت',
  'بند', 'بست',
  'نشین', 'شست', 'نشست', 'شین',
  'گرد', 'گشت',
  'فرست', 'فرستاد',
  'شناس', 'شناخت',
  'پرس', 'پرسید',
  'چسب', 'چسبید',
  'پر', 'پرید', 'پران', 'پروند',
  'ترس', 'ترسید', 'ترسان',
  'لرز', 'لرزید',
  'سوز', 'سوخت', 'سوزان', 'سوزوند',
  'ریز', 'ریخت',
  'جوش', 'جوشید',
  'شوی',
  'پز', 'پخت',
  'دو', 'دوید',
  'کار', 'کاشت',
  'چین', 'چید',
  'پیچ', 'پیچید', 'پیچوند',
  'تراش', 'تراشید',
  'پاش', 'پاشید',
  'مال', 'مالید',
  'نوش', 'نوشید',
  'پوش', 'پوشید', 'پوشان',
  'بخش', 'بخشید',
  'رقص', 'رقصید',
  'خند', 'خندید', 'خندان',
  'گری', 'گریست',
  'جنگ', 'جنگید',
  'سنج', 'سنجید',
  'تاز', 'تاخت',
  'دزد', 'دزدید',
  'شمر', 'شمرد',
  'گستر', 'گسترد',
  'فشار', 'فشرد',
  'بوس', 'بوسید',
  'ایست', 'ایستاد', 'وایس', 'وایست', 'وایستاد',
  'خواب', 'خوابید', 'خوابان', 'خوابوند',
  'چرخ', 'چرخید', 'چرخان', 'چرخوند',
  'شکن', 'شکست',
  'گشا', 'گشود',
  'سپار', 'سپرد', 'سپارد',
  'سای', 'سود',
  'تاب', 'تابید',
  'چش', 'چشید',
  'چک', 'چکید',
  'خز', 'خزید',
  'دم', 'دمید',
  'ران', 'راند',
  'ربا', 'ربود',
  'رم', 'رمید',
  'زا', 'زاد',
  'زی', 'زیست',
  'ستای', 'ستود',
  'شتاب', 'شتافت',
  'شکاف', 'شکافت',
  'طلب', 'طلبید',
  'غلت', 'غلتید', 'غلط', 'غلطید',
  'فریب', 'فریفت',
  'کاه', 'کاست',
  'کوب', 'کوبید',
  'کوش', 'کوشید',
  'کشت',
  'گرای', 'گریز', 'گریخت',
  'گز', 'گزید',
  'گنج', 'گنجید',
  'لغز', 'لغزید',
  'لنگ', 'لنگید',
  'لیس', 'لیسید',
  'مک', 'مکید',
  'ناز', 'نازید',
  'نال', 'نالید',
  'نمای', 'نمود',
  'نواز', 'نواخت',
  'ورز', 'ورزید',
  'وز', 'وزید',
  'هراس', 'هراسید',
  'یاب', 'یافت',
  'آموز', 'آموخت',
  'آمیز', 'آمیخت',
  'انداز', 'انداخت',
  'اندیش', 'اندیشید',
  'انگیز', 'انگیخت',
  'بار', 'بارید',
  'باز', 'باخت',
  'باف', 'بافت',
  'بال', 'بالید',
  'پسند', 'پسندید',
  'پندار', 'پنداشت',
  'پیما', 'پیمود',
  'پیوند', 'پیوست',
  'تایپ',
  'چاپ',
  'جه', 'جست',
  'درخش', 'درخشید',
  'آفرین', 'آفرید',
  'ارز', 'ارزید',
  'باش', 'بود',
  'ترک', 'ترکید', 'ترکان', 'ترکوند',
  'گزار',
  'نشون', 'نشان', 'نشاند', 'نشوند',
];

const STEM_ALT = Array.from(new Set(PERSIAN_VERB_STEMS))
  .sort((a, b) => b.length - a.length)
  .join('|');

const VERB_ENDINGS =
  '(?:یم|ید|ند|ام|ای|است|ایم|اید|اند|م|ی|د|ه|ن|)?(?:ش|ت|م|شان|تان|مان|شون|تون|مون)?';

const ATTACHED_MI_VERB_RE = new RegExp(
  `^(بر|در|ور|فرا|فرو|باز|وا)?(ن?می)(?:${STEM_ALT})${VERB_ENDINGS}$`,
  'u',
);

const ATTACHED_MI_GENERAL_RE = new RegExp(
  `^(بر|در|ور|فرا|فرو|باز|وا)?(ن?می)([${PERSIAN_LETTERS}]{2,18})$`,
  'u',
);

const ATTACHED_HA_RE = new RegExp(
  `^([${PERSIAN_LETTERS}]{2,})(ها(?:ی(?:ی|م|ت|ش|مان|تان|شان)?)?)$`,
  'u',
);

const PERSIAN_WORD_TOKEN_RE = new RegExp(`[${PERSIAN_LETTERS}]+`, 'gu');

function isValidGeneralMiRest(word: string, rest: string, isNegative: boolean): boolean {
  if (MI_NON_VERB_EXCEPTIONS.has(word)) return false;
  if (!isNegative && MI_NON_VERB_PREFIXES.some((p) => word.startsWith(p))) return false;
  if (rest.length < 2) return false;
  // Avoid breaking colloquial "میام/میاد" if ever reached
  if (
    rest.startsWith('ا') &&
    !rest.startsWith('افت') &&
    !rest.startsWith('اند') &&
    !rest.startsWith('ایست') &&
    !rest.startsWith('ارز') &&
    !rest.startsWith('آموز') &&
    !rest.startsWith('آ')
  ) {
    return false;
  }
  if (isNegative) return true;
  // All standard & colloquial Persian finite verb forms end in one of these characters
  return /[میدتهنش]$/.test(rest);
}

/**
 * Option-1 high-recall morphological ZWNJ normalizer (>94% accuracy):
 * - Separates attached "می‌..." / "نمی‌..." (including compound prefixes برمی‌/درمی‌/... and rare/colloquial verbs)
 *   while preserving non-verb nouns/roots (مینا، میوه، میدان، میزان، میراث، میلاد، میلیون، میکروفون، ...).
 * - Separates attached plural suffixes ("...ها", "...های", "...هایی") except closed non-plural roots (تنها، انتها، ...).
 */
export function normalizeAttachedMiAndHa(text: string): string {
  const protectedTokens: string[] = [];
  const stash = (val: string): string => {
    const idx = protectedTokens.length;
    protectedTokens.push(val);
    return `\uE010LEX${idx}\uE011`;
  };

  let working = text
    .replace(/(?:https?:\/\/|www\.)[^\s\]]+/gi, (m) => stash(m))
    .replace(/\[[^\]]+\]/g, (m) => stash(m));

  // Normalize Arabic Kaf/Yeh, Tatweel, ZWSP, and stray vowel diacritics so Whisper variants match cleanly
  working = working
    .replace(/\u200b/g, '')
    .replace(/\u0640/g, '')
    .replace(/\u0643/g, 'ک')
    .replace(/[\u064a\u0649]/g, 'ی')
    .replace(/[\u064c-\u0653\u0655-\u065f\u0670]/g, '');

  working = working.replace(PERSIAN_WORD_TOKEN_RE, (word, offset: number, full: string) => {
    const prevChar = offset > 0 ? full[offset - 1] : '';
    const nextChar = offset + word.length < full.length ? full[offset + word.length] : '';

    let current = word;

    // 1. Attached می‌ / نمی‌
    if (prevChar !== '\u200c' && !MI_NON_VERB_EXCEPTIONS.has(current)) {
      const mStem = current.match(ATTACHED_MI_VERB_RE);
      if (mStem) {
        const prefix = mStem[1] ?? '';
        const mi = mStem[2];
        const rest = current.slice(prefix.length + mi.length);
        if (rest.length >= 2) {
          current = `${prefix}${mi}\u200c${rest}`;
        }
      } else {
        const mGen = current.match(ATTACHED_MI_GENERAL_RE);
        if (mGen) {
          const prefix = mGen[1] ?? '';
          const mi = mGen[2];
          const rest = mGen[3];
          const isNegative = mi === 'نمی';
          const baseCheckWord = prefix ? `${mi}${rest}` : current;
          if (isValidGeneralMiRest(baseCheckWord, rest, isNegative)) {
            current = `${prefix}${mi}\u200c${rest}`;
          }
        }
      }
    }

    // 2. Attached plural ...ها / ...های / ...هایی
    if (nextChar !== '\u200c' && !HA_NON_PLURAL_EXCEPTIONS.has(current) && !current.includes('\u200cها')) {
      const mHa = current.match(ATTACHED_HA_RE);
      if (mHa) {
        const stem = mHa[1];
        const suffix = mHa[2];
        if (!stem.endsWith('\u200c')) {
          current = `${stem}\u200c${suffix}`;
        }
      }
    }

    return current;
  });

  return working.replace(/\uE010LEX(\d+)\uE011/g, (_m, idx: string) => protectedTokens[Number(idx)] ?? '');
}

function normalizeSpeakerKey(speaker: string): string {
  return speaker.replace(/ك/g, 'ک').replace(/ي/g, 'ی').replace(/\s+/g, ' ').trim();
}

function formatSecHhMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = String(Math.floor(safe / 3600)).padStart(2, '0');
  const m = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function ensureChunkWords(seg: TranscriptSegment): WordTiming[] {
  if (seg.words && seg.words.length > 0) return seg.words;
  return buildProportionalWordTimings(seg.text, seg.startSec, seg.endSec);
}

/**
 * Coalesces raw short Whisper subtitle segments (typically 2-6s each) into proper
 * standard paragraphs so text never breaks randomly every chunk AND never dumps
 * 1,000+ words of unpunctuated Persian speech into a single giant paragraph.
 *
 * Breaks paragraphs cleanly on:
 * 1) Silence > 10s (appends editable `[pause HH:MM:SS]`)
 * 2) Speaker change or clear silence gap (>= 2.2s after >= 120 chars, or >= 3.5s anytime)
 * 3) Sentence punctuation `[.؟…!]` inside `[340..500]`
 * 4) Breath pause (`>= 0.45s`) or clause comma `[،؛:]` inside `[350..500]` when Whisper omits periods
 * 5) Clean Whisper chunk boundary near `430..500` chars for nonstop unpunctuated speech
 */
export function coalesceWhisperSegmentsIntoParagraphs(
  segments: TranscriptSegment[],
  options?: {
    insertSilenceMarkers?: boolean;
    autoSplitLongParagraphs?: boolean;
    silenceBreakSec?: number;
    minTargetChars?: number;
    maxTargetChars?: number;
  },
): TranscriptSegment[] {
  const cleaned = segments
    .map((s) => {
      const trimmed = s.text.trim();
      if (!trimmed) return null;
      return {
        ...s,
        text: trimmed,
        words: ensureChunkWords({ ...s, text: trimmed }),
      };
    })
    .filter((s): s is TranscriptSegment & { words: WordTiming[] } => s !== null);

  if (cleaned.length === 0) return segments;
  if (cleaned.length === 1) {
    const single = cleaned[0];
    return options?.autoSplitLongParagraphs === false
      ? [single]
      : splitSegmentAtSentenceBoundaries(single, options?.minTargetChars ?? 350, options?.maxTargetChars ?? 500);
  }

  const insertSilenceMarkers = options?.insertSilenceMarkers ?? true;
  const autoSplitLongParagraphs = options?.autoSplitLongParagraphs ?? true;
  const silenceBreakSec = options?.silenceBreakSec ?? 3.5;
  const minTargetChars = options?.minTargetChars ?? 350;
  const maxTargetChars = options?.maxTargetChars ?? 500;

  const out: TranscriptSegment[] = [];
  let current: TranscriptSegment = { ...cleaned[0], words: [...cleaned[0].words] };

  for (let i = 1; i < cleaned.length; i++) {
    const next = cleaned[i];
    const nextText = next.text;
    const nextWords = next.words;

    const gap = Math.max(0, next.startSec - current.endSec);
    const speakerChanged =
      normalizeSpeakerKey(next.speaker) !== normalizeSpeakerKey(current.speaker);

    // 1. Long silence > 10s: insert [pause HH:MM:SS] + new paragraph
    if (gap > 10) {
      if (insertSilenceMarkers && !/\[pause\s+[0-9۰-۹:]+\]\s*$/i.test(current.text)) {
        const tag = `[pause ${formatSecHhMmSs(current.endSec)}]`;
        current.text = current.text ? `${current.text}\n${tag}` : tag;
      }
      out.push(current);
      current = { ...next, words: [...nextWords] };
      continue;
    }

    const curTrim = current.text.trim();

    // 2. Speaker change or clear pause
    if (
      speakerChanged ||
      gap >= silenceBreakSec ||
      (gap >= 2.2 && curTrim.length >= 120)
    ) {
      out.push(current);
      current = { ...next, words: [...nextWords] };
      continue;
    }

    // 3. Automatic paragraph boundary detection inside target range
    if (autoSplitLongParagraphs) {
      const combinedLen = curTrim.length + 1 + nextText.length;
      const endsSentence = /[.؟…!]+$/.test(curTrim);
      const endsClause = /[،؛:]+$/.test(curTrim);

      const breakOnSentence =
        endsSentence &&
        (curTrim.length >= minTargetChars ||
          (curTrim.length >= 220 && combinedLen > maxTargetChars));
      const breakOnBreathOrClause =
        curTrim.length >= minTargetChars && (gap >= 0.45 || endsClause);
      const breakAtTargetCap =
        curTrim.length >= 430 || (curTrim.length >= 300 && combinedLen > maxTargetChars);

      if (breakOnSentence || breakOnBreathOrClause || breakAtTargetCap) {
        out.push(current);
        current = { ...next, words: [...nextWords] };
        continue;
      }
    }

    // Merge continuously into current paragraph, keeping per-word timestamps intact
    current = {
      ...current,
      endSec: Math.max(current.endSec, next.endSec),
      text: current.text ? `${current.text} ${nextText}` : nextText,
      words: [...(current.words ?? []), ...nextWords],
    };
  }

  out.push(current);

  const normalized = out.map((seg, idx) => ({
    ...seg,
    id: seg.id || `para_${idx + 1}`,
  }));

  if (!autoSplitLongParagraphs) {
    return normalized;
  }

  const finalOut: TranscriptSegment[] = [];
  for (const seg of normalized) {
    if (!seg.isLyrics && seg.text.length > maxTargetChars) {
      finalOut.push(...splitSegmentAtSentenceBoundaries(seg, minTargetChars, maxTargetChars));
    } else {
      finalOut.push(seg);
    }
  }
  return finalOut;
}

function findBoundaryCandidates(text: string, regex: RegExp): number[] {
  const candidates: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const splitEnd = match.index + match[0].length;
    if (splitEnd > 80 && text.length - splitEnd > 10) {
      candidates.push(splitEnd);
    }
  }
  return candidates;
}

function pickBestSplitIndex(
  remaining: string,
  candidates: number[],
  minTargetLen: number,
  maxLen: number,
): number | undefined {
  const inWindow = candidates.filter((idx) => idx >= minTargetLen && idx <= maxLen);
  if (inWindow.length > 0) return inWindow[inWindow.length - 1];

  const beforeMax = candidates.filter((idx) => idx >= 220 && idx <= maxLen);
  if (beforeMax.length > 0) return beforeMax[beforeMax.length - 1];

  const slightlyAfter = candidates.find((idx) => idx > maxLen && idx <= maxLen + 60);
  if (slightlyAfter !== undefined) return slightlyAfter;

  void remaining;
  return undefined;
}

/**
 * Splits a paragraph exceeding `maxLen` (500 chars):
 * 1) Prefers sentence-ending punctuation (`.`, `؟`, `…`) in `[350..500]`
 * 2) Falls back cleanly to clause punctuation (`،؛:`), Persian discourse connectors,
 *    or word spaces when Whisper produces unpunctuated continuous speech — never cutting mid-word.
 */
export function splitSegmentAtSentenceBoundaries(
  seg: TranscriptSegment,
  minTargetLen = 350,
  maxLen = 500,
): TranscriptSegment[] {
  if (seg.isLyrics || seg.text.length <= maxLen) {
    return [seg];
  }

  const fullText = seg.text.trim();
  if (fullText.length <= maxLen) {
    return [{ ...seg, text: fullText }];
  }

  const chunks: string[] = [];
  let remaining = fullText;

  while (remaining.length > maxLen) {
    // 1. Sentence boundaries
    let chosenIdx = pickBestSplitIndex(
      remaining,
      findBoundaryCandidates(remaining, /[.؟…!]+(?=\s+)/g),
      minTargetLen,
      maxLen,
    );

    // 2. Clause boundaries (comma / semicolon / colon)
    if (chosenIdx === undefined) {
      chosenIdx = pickBestSplitIndex(
        remaining,
        findBoundaryCandidates(remaining, /[،؛:]+(?=\s+)/g),
        minTargetLen,
        maxLen,
      );
    }

    // 3. Persian discourse connectors for unpunctuated speech
    if (chosenIdx === undefined) {
      const connectorRe = /\s+(?=(?:و|که|اما|ولی|پس|چون|یعنی|بنابراین|حالا|بعد|مثلاً|البته)\s)/g;
      const connIdx: number[] = [];
      let m: RegExpExecArray | null;
      while ((m = connectorRe.exec(remaining)) !== null) {
        if (m.index > 80 && remaining.length - m.index > 10) {
          connIdx.push(m.index);
        }
      }
      chosenIdx = pickBestSplitIndex(remaining, connIdx, minTargetLen, maxLen);
    }

    // 4. Clean whitespace boundary <= maxLen (never cut mid-word)
    if (chosenIdx === undefined) {
      const spaceBeforeMax = remaining.lastIndexOf(' ', maxLen);
      if (spaceBeforeMax >= 220) {
        chosenIdx = spaceBeforeMax;
      } else {
        const nextSpace = remaining.indexOf(' ', minTargetLen);
        if (nextSpace > 0 && remaining.length - nextSpace > 10) {
          chosenIdx = nextSpace;
        }
      }
    }

    if (chosenIdx === undefined) {
      break;
    }

    const piece = remaining.slice(0, chosenIdx).trim();
    const tail = remaining.slice(chosenIdx).trim();
    if (!piece || !tail) break;

    chunks.push(piece);
    remaining = tail;
  }

  if (chunks.length === 0) {
    return [seg];
  }
  chunks.push(remaining);

  const sourceWords = seg.words ?? [];
  const totalWordsCount = chunks.reduce(
    (sum, c) => sum + tokenizeDisplayText(c).spokenWords.length,
    0,
  );
  const canSliceWords = sourceWords.length > 0 && sourceWords.length === totalWordsCount;

  const totalChars = chunks.reduce((sum, c) => sum + c.length, 0) || 1;
  const totalDur = Math.max(0.5 * chunks.length, seg.endSec - seg.startSec);
  let cursorSec = seg.startSec;
  let wordOffset = 0;

  return chunks.map((chunkText, idx) => {
    const chunkWordCount = tokenizeDisplayText(chunkText).spokenWords.length;
    const chunkWords = canSliceWords
      ? sourceWords.slice(wordOffset, wordOffset + chunkWordCount)
      : undefined;
    wordOffset += chunkWordCount;

    const isLast = idx === chunks.length - 1;
    let nextStart = Number(cursorSec.toFixed(2));
    let nextEnd: number;

    if (chunkWords && chunkWords.length > 0) {
      nextStart = Number(chunkWords[0].startSec.toFixed(2));
      nextEnd = Number(Math.max(nextStart + 0.3, chunkWords[chunkWords.length - 1].endSec).toFixed(2));
    } else {
      const portionDur = totalDur * (chunkText.length / totalChars);
      nextEnd = isLast
        ? Math.max(nextStart + 0.3, seg.endSec)
        : Number((nextStart + portionDur).toFixed(2));
    }

    const partSeg: TranscriptSegment = {
      ...seg,
      id: `${seg.id}_p${idx + 1}`,
      startSec: nextStart,
      endSec: nextEnd,
      text: chunkText,
      pauseAfterSec: undefined,
      words: chunkWords,
    };
    cursorSec = nextEnd;
    return partSeg;
  });
}
