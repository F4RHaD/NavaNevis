const PERSIAN_LETTERS_FOR_LOOKUP =
  '\u0622\u0627\u0628\u067e\u062a\u062b\u062c\u0686\u062d\u062e\u062f\u0630\u0631\u0632\u0698\u0633-\u063a\u0641\u0642\u06a9\u06af\u0644-\u0648\u06cc\u0621\u0626\u064b';

const PERSIAN_WORD_RE = new RegExp(`[${PERSIAN_LETTERS_FOR_LOOKUP}]+`, 'gu');

/**
 * Curated high-precision dictionary of unambiguous Persian adverbial words ending in tanween (ـً).
 * Carefully excludes ambiguous homographs and native Persian words ending in ا
 * (e.g. فردا، جدا، دانا، زیبا، مینا، تنها، ابتدا، انتها، معنا، علما، ادبا، حکما، سرا، صفا، آشکارا، استثنا).
 */
export const PERSIAN_TANWEEN_MAP: Readonly<Record<string, string>> = {
  مثلا: 'مثلاً',
  حتما: 'حتماً',
  دقیقا: 'دقیقاً',
  کاملا: 'کاملاً',
  اصلا: 'اصلاً',
  قبلا: 'قبلاً',
  بعدا: 'بعداً',
  تقریبا: 'تقریباً',
  واقعا: 'واقعاً',
  معمولا: 'معمولاً',
  نسبتا: 'نسبتاً',
  شخصا: 'شخصاً',
  عملا: 'عملاً',
  مستقیما: 'مستقیماً',
  شدیدا: 'شدیداً',
  سریعا: 'سریعاً',
  فورا: 'فوراً',
  دائما: 'دائماً',
  غالبا: 'غالباً',
  اساسا: 'اساساً',
  اصولا: 'اصولاً',
  ظاهرا: 'ظاهراً',
  باطنا: 'باطناً',
  اتفاقا: 'اتفاقاً',
  احتمالا: 'احتمالاً',
  اجبارا: 'اجباراً',
  اکثرا: 'اکثراً',
  اولا: 'اولاً',
  ثانیا: 'ثانیاً',
  ثالثا: 'ثالثاً',
  رابعا: 'رابعاً',
  خامسا: 'خامساً',
  سادسا: 'سادساً',
  جمعا: 'جمعاً',
  کلا: 'کلاً',
  جزئا: 'جزئاً',
  لطفا: 'لطفاً',
  خواهشا: 'خواهشاً',
  طبعا: 'طبعاً',
  طبیعتا: 'طبیعتاً',
  قطعا: 'قطعاً',
  مطمئنا: 'مطمئناً',
  یقینا: 'یقیناً',
  مسلما: 'مسلماً',
  عمدا: 'عمداً',
  سهوا: 'سهواً',
  فعلا: 'فعلاً',
  اخیرا: 'اخیراً',
  جدیدا: 'جدیداً',
  قویا: 'قویاً',
  ضعیفا: 'ضعیفاً',
  ندرتا: 'ندرتاً',
  خصوصا: 'خصوصاً',
  مخصوصا: 'مخصوصاً',
  عموما: 'عموماً',
  علنا: 'علناً',
  رسما: 'رسماً',
  قانونا: 'قانوناً',
  شرعا: 'شرعاً',
  عرفا: 'عرفاً',
  اخلاقا: 'اخلاقاً',
  عقلا: 'عقلاً',
  منطقا: 'منطقاً',
  ذاتا: 'ذاتاً',
  فطرتا: 'فطرتاً',
  نهایتا: 'نهایتاً',
  تدریجا: 'تدریجاً',
  متقابلا: 'متقابلاً',
  متعاقبا: 'متعاقباً',
  مجددا: 'مجدداً',
  مکررا: 'مکرراً',
  ضمنا: 'ضمناً',
  سابقا: 'سابقاً',
  لاحقا: 'لاحقاً',
  تعمدا: 'تعمداً',
  تصادفا: 'تصادفاً',
  احتیاطا: 'احتیاطاً',
  موقتا: 'موقتاً',
  اجمالا: 'اجمالاً',
  تفصیلا: 'تفصیلاً',
  مختصرا: 'مختصراً',
  مجازا: 'مجازاً',
  حقیقتا: 'حقیقتاً',
  انصافا: 'انصافاً',
  وجدانا: 'وجداناً',
  حقا: 'حقاً',
  عادتا: 'عادتاً',
  فرضا: 'فرضاً',
  قاعدتا: 'قاعدتاً',
  بعضا: 'بعضاً',
  گاها: 'گاهاً',
  احیانا: 'احیاناً',
  اکیدا: 'اکیداً',
  صریحا: 'صریحاً',
  صراحتا: 'صراحتاً',
  ضرورتا: 'ضرورتاً',
  مصلحتا: 'مصلحتاً',
  مطلقا: 'مطلقاً',
  موکدا: 'موکداً',
  صرفا: 'صرفاً',
  نوعا: 'نوعاً',
  قلبا: 'قلباً',
  روحا: 'روحاً',
  جسما: 'جسماً',
  ذهنا: 'ذهناً',
  زبانا: 'زباناً',
  کتبا: 'کتباً',
  شفاها: 'شفاهاً',
  حضورا: 'حضوراً',
  غیابا: 'غیاباً',
  نقدا: 'نقداً',
  مستقلا: 'مستقلاً',
  مستمرا: 'مستمراً',
  منظما: 'منظماً',
  مرتبا: 'مرتباً',
  متحدا: 'متحداً',
  متفقا: 'متفقاً',
  متوالیا: 'متوالیاً',
  متناوبا: 'متناوباً',
  متناسبا: 'متناسباً',
  خالصا: 'خالصاً',
  مجبورا: 'مجبوراً',
  مضاعفا: 'مضاعفاً',
  مشروطا: 'مشروطاً',
  منحصرا: 'منحصراً',
  عمدتا: 'عمدتاً',
  قدیما: 'قدیماً',
  لزوما: 'لزوماً',
  اسما: 'اسماً',
  لفظا: 'لفظاً',
  عینا: 'عیناً',
  کلیا: 'کلیاً',
  اختصاصا: 'اختصاصاً',
  انحصارا: 'انحصاراً',
  اضطرارا: 'اضطراراً',
  استقلالا: 'استقلالاً',
  استمرارا: 'استمراراً',
  افتخارا: 'افتخاراً',
  اقتصادا: 'اقتصاداً',
  جالبا: 'جالباً',
  مجانا: 'مجاناً',
  غصبا: 'غصباً',
  عاجلا: 'عاجلاً',
  سلفا: 'سلفاً',
  اصالتا: 'اصالتاً',
  نیابتا: 'نیابتاً',
  وکالتا: 'وکالتاً',
  احتراما: 'احتراماً',
  راسا: 'رأساً',
  متاسفا: 'متأسفاً',
  ناچارا: 'ناچاراً',
  اجابتا: 'اجابتاً',
  کنایتا: 'کنایتاً',
  اشارتا: 'اشارتاً',
  روایتا: 'روایتاً',
  دلالتا: 'دلالتاً',
  اقساطا: 'اقساطاً',
  قهرا: 'قهراً',
  صلحا: 'صلحاً',
  منفردا: 'منفرداً',
  متمایزا: 'متمایزاً',
  عامدا: 'عامداً',
  عاقلا: 'عاقلاً',
  عالما: 'عالماً',
  صادقا: 'صادقاً',
  صدقا: 'صدقاً',
  عوضا: 'عوضاً',
  وضوحا: 'وضوحاً',
  دلیلا: 'دلیلاً',
  دواما: 'دواماً',
  سالما: 'سالماً',
  شرطا: 'شرطاً',
  شرفا: 'شرفاً',
  لسانا: 'لساناً',
  محضا: 'محضاً',
  معینا: 'معیناً',
  مفصلا: 'مفصلاً',
  منصفا: 'منصفاً',
  مقصرا: 'مقصراً',
  حسا: 'حساً',
  نفسا: 'نفساً',
  نقضا: 'نقضاً',
  نقیضا: 'نقیضاً',
  قیاسا: 'قیاساً',
  کثیرا: 'کثیراً',
  لازما: 'لازماً',
  مبالغتا: 'مبالغتاً',
  معذرتا: 'معذرتاً',
  تخفیفا: 'تخفیفاً',
  تکمیلا: 'تکمیلاً',
  تدقیقا: 'تدقیقاً',
  تناوبا: 'تناوباً',
  ترجیحا: 'ترجیحاً',
  تقریرا: 'تقریراً',
  تلفنا: 'تلفناً',
  موقعا: 'موقعاً',
  اصرارا: 'اصراراً',
  اخبارا: 'اخباراً',
  اعتراضا: 'اعتراضاً',
};

function normalizeLookupKey(word: string): string {
  return word
    .replace(/\u0643/g, 'ک')
    .replace(/[\u064a\u0649]/g, 'ی')
    .replace(/[\u064c-\u0653\u0655-\u065f\u0670]/g, '')
    .trim();
}

/**
 * Adds standard Persian tanween (ـً) to unambiguous adverbial loanwords
 * (e.g. "مثلا" -> "مثلاً") while protecting bracketed tags, URLs, and already-tanweened words.
 */
export function applyPersianTanween(text: string): string {
  const protectedTokens: string[] = [];
  const stash = (value: string): string => {
    const idx = protectedTokens.length;
    protectedTokens.push(value);
    return `\uE020TNW${idx}\uE021`;
  };

  let working = text
    .replace(/(?:https?:\/\/|www\.)[^\s\]]+/gi, (m) => stash(m))
    .replace(/\[[^\]]+\]/g, (m) => stash(m));

  working = working.replace(PERSIAN_WORD_RE, (word, offset: number, full: string) => {
    const prevChar = offset > 0 ? full[offset - 1] : '';
    const nextChar = offset + word.length < full.length ? full[offset + word.length] : '';
    if (prevChar === '\u200c' || nextChar === '\u200c') return word;
    if (word.includes('\u064b')) return word;
    const key = normalizeLookupKey(word);
    return PERSIAN_TANWEEN_MAP[key] ?? word;
  });

  return working.replace(/\uE020TNW(\d+)\uE021/g, (_m, idx: string) => protectedTokens[Number(idx)] ?? '');
}

/**
 * Finds unique unambiguous Persian words missing tanween (ـً) for compliance diagnostics.
 */
export function findMissingTanweenWords(text: string): string[] {
  const stripped = text
    .replace(/(?:https?:\/\/|www\.)[^\s\]]+/gi, ' ')
    .replace(/\[[^\]]+\]/g, ' ');
  const found: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  PERSIAN_WORD_RE.lastIndex = 0;
  while ((match = PERSIAN_WORD_RE.exec(stripped)) !== null) {
    const word = match[0];
    const prevChar = match.index > 0 ? stripped[match.index - 1] : '';
    const nextChar =
      match.index + word.length < stripped.length ? stripped[match.index + word.length] : '';
    if (prevChar === '\u200c' || nextChar === '\u200c') continue;
    if (word.includes('\u064b')) continue;
    const key = normalizeLookupKey(word);
    if (Object.prototype.hasOwnProperty.call(PERSIAN_TANWEEN_MAP, key) && !seen.has(key)) {
      seen.add(key);
      found.push(word);
    }
  }
  return found;
}

const REG_START = '(?<![\\p{L}\\p{N}\\u200c])';
const REG_END = '(?![\\p{L}\\p{N}\\u200c])';

const BILINGUAL_ENTITY_PATTERNS: ReadonlyArray< readonly [RegExp, string] > = [
  // Multi-word platforms & tech names first
  [new RegExp(`${REG_START}گوگل[\\s\\u200c]+مپ(?:ز)?${REG_END}`, 'gu'), 'Google Maps'],
  [new RegExp(`${REG_START}گوگل[\\s\\u200c]+درایو${REG_END}`, 'gu'), 'Google Drive'],
  [new RegExp(`${REG_START}گوگل[\\s\\u200c]+پلی${REG_END}`, 'gu'), 'Google Play'],
  [new RegExp(`${REG_START}گوگل[\\s\\u200c]+کروم${REG_END}`, 'gu'), 'Google Chrome'],
  [new RegExp(`${REG_START}گوگل[\\s\\u200c]+داکس${REG_END}`, 'gu'), 'Google Docs'],
  [new RegExp(`${REG_START}اپ[\\s\\u200c]+استور${REG_END}`, 'gu'), 'App Store'],
  [new RegExp(`${REG_START}چت[\\s\\u200c]*جی[\\s\\u200c]*پی[\\s\\u200c]*تی${REG_END}`, 'gu'), 'ChatGPT'],
  [new RegExp(`${REG_START}اوپن[\\s\\u200c]*ای[\\s\\u200c]*آی${REG_END}`, 'gu'), 'OpenAI'],
  [new RegExp(`${REG_START}گو[\\s\\u200c]*ترنسکریپت${REG_END}`, 'gu'), 'GoTranscript'],
  [new RegExp(`${REG_START}مک[\\s\\u200c]*بوک${REG_END}`, 'gu'), 'MacBook'],
  [new RegExp(`${REG_START}فیس[\\s\\u200c]*بوک${REG_END}`, 'gu'), 'Facebook'],
  [new RegExp(`${REG_START}واتس[\\s\\u200c]*(?:اپ|آپ)${REG_END}`, 'gu'), 'WhatsApp'],
  [new RegExp(`${REG_START}تیک[\\s\\u200c]*تاک${REG_END}`, 'gu'), 'TikTok'],
  [new RegExp(`${REG_START}اسنپ[\\s\\u200c]*چت${REG_END}`, 'gu'), 'Snapchat'],
  [new RegExp(`${REG_START}گیت[\\s\\u200c]*هاب${REG_END}`, 'gu'), 'GitHub'],
  [new RegExp(`${REG_START}گیت[\\s\\u200c]*لب${REG_END}`, 'gu'), 'GitLab'],
  [new RegExp(`${REG_START}کلاب[\\s\\u200c]*هاوس${REG_END}`, 'gu'), 'Clubhouse'],
  [new RegExp(`${REG_START}ویکی[\\s\\u200c]*پدیا${REG_END}`, 'gu'), 'Wikipedia'],
  [new RegExp(`${REG_START}پی[\\s\\u200c]*پال${REG_END}`, 'gu'), 'PayPal'],
  [new RegExp(`${REG_START}ورد[\\s\\u200c]*پرس${REG_END}`, 'gu'), 'WordPress'],
  [new RegExp(`${REG_START}ساوند[\\s\\u200c]*کلود|ساند[\\s\\u200c]*کلود${REG_END}`, 'gu'), 'SoundCloud'],
  [new RegExp(`${REG_START}جی[\\s\\u200c]*میل${REG_END}`, 'gu'), 'Gmail'],
  [new RegExp(`${REG_START}آی[\\s\\u200c]*پد${REG_END}`, 'gu'), 'iPad'],
  [new RegExp(`${REG_START}آی[\\s\\u200c]*اُ[\\s\\u200c]*اس|آی[\\s\\u200c]*او[\\s\\u200c]*اس${REG_END}`, 'gu'), 'iOS'],
  [new RegExp(`${REG_START}استک[\\s\\u200c]*اورفلو${REG_END}`, 'gu'), 'Stack Overflow'],
  [new RegExp(`${REG_START}مایکروسافت[\\s\\u200c]+تیمز${REG_END}`, 'gu'), 'Microsoft Teams'],
  [new RegExp(`${REG_START}ویژوال[\\s\\u200c]+استودیو${REG_END}`, 'gu'), 'Visual Studio'],
  [new RegExp(`${REG_START}گوگل[\\s\\u200c]+میت${REG_END}`, 'gu'), 'Google Meet'],

  // Single-word social media, websites, platforms, and brands
  [new RegExp(`${REG_START}(?:یوتیوب|یوتوب)${REG_END}`, 'gu'), 'YouTube'],
  [new RegExp(`${REG_START}(?:اینستاگرام|انیستاگرام)${REG_END}`, 'gu'), 'Instagram'],
  [new RegExp(`${REG_START}تلگرام${REG_END}`, 'gu'), 'Telegram'],
  [new RegExp(`${REG_START}(?:لینکدین|لینکداین)${REG_END}`, 'gu'), 'LinkedIn'],
  [new RegExp(`${REG_START}(?:توییتر|تویتر)${REG_END}`, 'gu'), 'Twitter'],
  [new RegExp(`${REG_START}ردیت${REG_END}`, 'gu'), 'Reddit'],
  [new RegExp(`${REG_START}دیسکورد${REG_END}`, 'gu'), 'Discord'],
  [new RegExp(`${REG_START}پینترست${REG_END}`, 'gu'), 'Pinterest'],
  [new RegExp(`${REG_START}اسلک${REG_END}`, 'gu'), 'Slack'],
  [new RegExp(`${REG_START}اسکایپ${REG_END}`, 'gu'), 'Skype'],
  [new RegExp(`${REG_START}گوگل${REG_END}`, 'gu'), 'Google'],
  [new RegExp(`${REG_START}یاهو${REG_END}`, 'gu'), 'Yahoo'],
  [new RegExp(`${REG_START}مایکروسافت${REG_END}`, 'gu'), 'Microsoft'],
  [new RegExp(`${REG_START}ویندوز${REG_END}`, 'gu'), 'Windows'],
  [new RegExp(`${REG_START}آیفون${REG_END}`, 'gu'), 'iPhone'],
  [new RegExp(`${REG_START}اندروید${REG_END}`, 'gu'), 'Android'],
  [new RegExp(`${REG_START}آمازون${REG_END}`, 'gu'), 'Amazon'],
  [new RegExp(`${REG_START}نتفلیکس${REG_END}`, 'gu'), 'Netflix'],
  [new RegExp(`${REG_START}اسپاتیفای${REG_END}`, 'gu'), 'Spotify'],
  [new RegExp(`${REG_START}اوبر${REG_END}`, 'gu'), 'Uber'],
  [new RegExp(`${REG_START}شاپیفای${REG_END}`, 'gu'), 'Shopify'],
  [new RegExp(`${REG_START}فتوشاپ${REG_END}`, 'gu'), 'Photoshop'],
  [new RegExp(`${REG_START}فیگما${REG_END}`, 'gu'), 'Figma'],
  [new RegExp(`${REG_START}نوشن${REG_END}`, 'gu'), 'Notion'],
  [new RegExp(`${REG_START}ترلو${REG_END}`, 'gu'), 'Trello'],
  [new RegExp(`${REG_START}ویسپر${REG_END}`, 'gu'), 'Whisper'],
  [new RegExp(`${REG_START}اپل${REG_END}`, 'gu'), 'Apple'],
  [new RegExp(`${REG_START}تسلا${REG_END}`, 'gu'), 'Tesla'],
  [new RegExp(`${REG_START}انویدیا${REG_END}`, 'gu'), 'NVIDIA'],
  [new RegExp(`${REG_START}ادوبی${REG_END}`, 'gu'), 'Adobe'],
  [new RegExp(`${REG_START}آپارات${REG_END}`, 'gu'), 'Aparat'],
  // Avoid turning the verb "زوم کردن / زوم کنید" into "Zoom کردن"
  [new RegExp(`${REG_START}زوم(?!\\s*(?:کرد|می[\\u200c\\s]?کن|کنید|کنیم|کنه|کن|شد|می[\\u200c\\s]?ش|شو|بش|باش))${REG_END}`, 'gu'), 'Zoom'],
];

const SPOKEN_TLD_PATTERNS: ReadonlyArray< readonly [RegExp, string] > = [
  [/([A-Za-z0-9-]+)\s+دات[\s\u200c]+کام(?![\p{L}\p{N}\u200c])/gu, '$1.com'],
  [/([A-Za-z0-9-]+)\s+دات[\s\u200c]+آی[\s\u200c]*آر(?![\p{L}\p{N}\u200c])/gu, '$1.ir'],
  [/([A-Za-z0-9-]+)\s+دات[\s\u200c]+اورگ(?![\p{L}\p{N}\u200c])/gu, '$1.org'],
  [/([A-Za-z0-9-]+)\s+دات[\s\u200c]+نت(?![\p{L}\p{N}\u200c])/gu, '$1.net'],
  [/([A-Za-z0-9-]+)\s+دات[\s\u200c]+آی[\s\u200c]*او(?![\p{L}\p{N}\u200c])/gu, '$1.io'],
  [/([A-Za-z0-9-]+)\s+دات[\s\u200c]+کو(?![\p{L}\p{N}\u200c])/gu, '$1.co'],
];

/**
 * Converts phonetically transliterated website names, social networks, tech brands,
 * and spoken domain extensions (e.g. "گوگل دات کام" -> "Google.com", "اینستاگرام" -> "Instagram")
 * into standard English Latin script when Bilingual FA/EN mode is enabled.
 */
export function normalizeBilingualEnglishTerms(text: string): string {
  const protectedTokens: string[] = [];
  const stash = (value: string): string => {
    const idx = protectedTokens.length;
    protectedTokens.push(value);
    return `\uE022BIL${idx}\uE023`;
  };

  let out = text
    .replace(/(?:https?:\/\/|www\.)[^\s\]]+/gi, (m) => stash(m))
    .replace(/\[[^\]]+\]/g, (m) => stash(m));

  // Normalize Arabic Kaf/Yeh so Whisper variants match cleanly
  out = out.replace(/\u0643/g, 'ک').replace(/[\u064a\u0649]/g, 'ی');

  for (const [pattern, replacement] of BILINGUAL_ENTITY_PATTERNS) {
    out = out.replace(pattern, replacement);
  }

  for (const [pattern, replacement] of SPOKEN_TLD_PATTERNS) {
    out = out.replace(pattern, replacement);
  }

  // Handle Persian "دات کام" after common platform names already converted to lowercase domain style when joined
  return out.replace(/\uE022BIL(\d+)\uE023/g, (_m, idx: string) => protectedTokens[Number(idx)] ?? '');
}
