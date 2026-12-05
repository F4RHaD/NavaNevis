import type {
  ComplianceIssue,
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
