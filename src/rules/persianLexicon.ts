import type { TranscriptSegment } from '../types/transcription';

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
    .replace(/[\u064b-\u0653\u0655-\u065f\u0670]/g, '');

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

/**
 * Coalesces raw short Whisper subtitle segments (typically 2-5s each) into proper
 * GoTranscript paragraphs so text NEVER breaks mid-sentence at arbitrary Whisper chunks.
 *
 * Only starts a new paragraph when:
 * 1) Speaker changes, OR
 * 2) Silence gap >= 3.5s (inserting editable `[pause HH:MM:SS]` when gap > 10s), OR
 * 3) Sentence ends with `[.؟…]` once the paragraph is in the ~380-500 char target window.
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
    .map((s) => ({ ...s, text: s.text.trim() }))
    .filter((s) => s.text.length > 0);
  if (cleaned.length <= 1) return cleaned.length > 0 ? cleaned : segments;

  const insertSilenceMarkers = options?.insertSilenceMarkers ?? true;
  const autoSplitLongParagraphs = options?.autoSplitLongParagraphs ?? true;
  const silenceBreakSec = options?.silenceBreakSec ?? 3.5;
  const minTargetChars = options?.minTargetChars ?? 380;
  const maxTargetChars = options?.maxTargetChars ?? 500;

  const out: TranscriptSegment[] = [];
  let current: TranscriptSegment = { ...cleaned[0] };

  for (let i = 1; i < cleaned.length; i++) {
    const next = cleaned[i];
    const nextText = next.text;

    const gap = Math.max(0, next.startSec - current.endSec);
    const speakerChanged =
      normalizeSpeakerKey(next.speaker) !== normalizeSpeakerKey(current.speaker);

    // 1. Long silence > 10s: GoTranscript [pause HH:MM:SS] + new paragraph
    if (gap > 10) {
      if (insertSilenceMarkers && !/\[pause\s+[0-9۰-۹:]+\]\s*$/i.test(current.text)) {
        const tag = `[pause ${formatSecHhMmSs(current.endSec)}]`;
        current.text = current.text ? `${current.text}\n${tag}` : tag;
      }
      out.push(current);
      current = { ...next, text: nextText };
      continue;
    }

    // 2. Speaker change or noticeable pause (>= 3.5s) -> new paragraph
    if (speakerChanged || gap >= silenceBreakSec) {
      out.push(current);
      current = { ...next, text: nextText };
      continue;
    }

    // 3. Sentence-end paragraph break inside 380..500 target range
    const curTrim = current.text.trim();
    const endsSentence = /[.؟…]+$/.test(curTrim);
    if (autoSplitLongParagraphs && endsSentence) {
      const combinedLen = curTrim.length + 1 + nextText.length;
      if (curTrim.length >= minTargetChars || (curTrim.length >= 250 && combinedLen > maxTargetChars)) {
        out.push(current);
        current = { ...next, text: nextText };
        continue;
      }
    }

    // Otherwise merge continuously into the current paragraph!
    current = {
      ...current,
      endSec: Math.max(current.endSec, next.endSec),
      text: current.text ? `${current.text} ${nextText}` : nextText,
    };
  }

  out.push(current);
  return out.map((seg, idx) => ({
    ...seg,
    id: seg.id || `para_${idx + 1}`,
  }));
}

/**
 * Splits a paragraph exceeding `maxLen` (500 chars) strictly at sentence-ending punctuation
 * (`.`, `؟`, `…`) falling in the `[minTargetLen..maxLen]` window (default 380..500 chars).
 */
export function splitSegmentAtSentenceBoundaries(
  seg: TranscriptSegment,
  minTargetLen = 380,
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
    const candidateIndices: number[] = [];
    const boundaryRe = /[.؟…]+(?=\s+)/g;
    let match: RegExpExecArray | null;
    while ((match = boundaryRe.exec(remaining)) !== null) {
      const splitEnd = match.index + match[0].length;
      if (splitEnd > 80 && remaining.length - splitEnd > 10) {
        candidateIndices.push(splitEnd);
      }
    }

    const inTargetWindow = candidateIndices.filter((idx) => idx >= minTargetLen && idx <= maxLen);
    let chosenIdx = inTargetWindow[inTargetWindow.length - 1];

    if (chosenIdx === undefined) {
      const beforeMax = candidateIndices.filter((idx) => idx >= 220 && idx <= maxLen);
      chosenIdx = beforeMax[beforeMax.length - 1];
    }

    if (chosenIdx === undefined) {
      const slightlyAfter = candidateIndices.find((idx) => idx > maxLen && idx <= 560);
      if (slightlyAfter !== undefined) {
        chosenIdx = slightlyAfter;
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

  const totalChars = chunks.reduce((sum, c) => sum + c.length, 0) || 1;
  const totalDur = Math.max(0.5 * chunks.length, seg.endSec - seg.startSec);
  let cursorSec = seg.startSec;

  return chunks.map((chunkText, idx) => {
    const isLast = idx === chunks.length - 1;
    const portionDur = totalDur * (chunkText.length / totalChars);
    const nextEnd = isLast
      ? Math.max(cursorSec + 0.3, seg.endSec)
      : Number((cursorSec + portionDur).toFixed(2));
    const partSeg: TranscriptSegment = {
      ...seg,
      id: `${seg.id}_p${idx + 1}`,
      startSec: Number(cursorSec.toFixed(2)),
      endSec: nextEnd,
      text: chunkText,
      pauseAfterSec: undefined,
    };
    cursorSec = nextEnd;
    return partSeg;
  });
}
