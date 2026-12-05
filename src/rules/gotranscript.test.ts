import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCleanVerbatimCleanup,
  applyColloquialPersianRegister,
  applyFormalPersianRegister,
  applyGoTranscriptOrthography,
  applyPersianNumbersAndUnits,
  applyRulesToSegments,
  buildWhisperPromptForTone,
  computeScrubbedTimestampSeconds,
  extractBasename,
  findSegmentForTime,
  formatTimestamp,
  isModelBinaryFilename,
  isSupportedMediaFilename,
  matchCatalogModel,
  splitLongParagraphs,
  validateDocumentCompliance,
} from './gotranscript';
import { PERSIAN_MODEL_CATALOG } from '../data/models';
import { sanitizePersistedSettings } from '../services/settingsStorage';
import type { TranscriptSegment, TranscriptionOptions } from '../types/transcription';

test('formatTimestamp formats HH:MM:SS reliably', () => {
  assert.equal(formatTimestamp(0), '00:00:00');
  assert.equal(formatTimestamp(65), '00:01:05');
  assert.equal(formatTimestamp(3661), '01:01:01');
});

test('computeScrubbedTimestampSeconds adjusts time smoothly with clamping and Shift fine mode', () => {
  assert.equal(computeScrubbedTimestampSeconds(10, 20), 15);
  assert.equal(computeScrubbedTimestampSeconds(10, -20), 5);
  assert.equal(computeScrubbedTimestampSeconds(3, -40), 0);
  assert.equal(computeScrubbedTimestampSeconds(10, 100, { maxDuration: 22 }), 22);
  assert.equal(computeScrubbedTimestampSeconds(10, 20, { shiftKey: true }), 11);
  assert.equal(computeScrubbedTimestampSeconds(10, -10, { shiftKey: true }), 9.5);
});

test('findSegmentForTime syncs audio timeline position cleanly across gaps and segments', () => {
  const segments: TranscriptSegment[] = [
    { id: '1', startSec: 2, endSec: 7, speaker: 'گوینده‌ی ۱', text: 'اول' },
    { id: '2', startSec: 12, endSec: 18, speaker: 'گوینده‌ی ۲', text: 'دوم' },
    { id: '3', startSec: 25, endSec: 32, speaker: 'گوینده‌ی ۱', text: 'سوم' },
  ];
  assert.equal(findSegmentForTime([], 5), null);
  assert.equal(findSegmentForTime(segments, 0)?.id, '1');
  assert.equal(findSegmentForTime(segments, 4.5)?.id, '1');
  assert.equal(findSegmentForTime(segments, 9)?.id, '1');
  assert.equal(findSegmentForTime(segments, 12)?.id, '2');
  assert.equal(findSegmentForTime(segments, 28)?.id, '3');
});

test('matchCatalogModel identifies imported models by SHA-256 or Windows/POSIX filename', () => {
  assert.equal(
    extractBasename('C:\\Users\\Farhad\\Downloads\\ggml-nezamisafa-whisper-persian-v4-q8_0.bin'),
    'ggml-nezamisafa-whisper-persian-v4-q8_0.bin',
  );
  const bySha = matchCatalogModel(
    PERSIAN_MODEL_CATALOG,
    'C:\\Downloads\\renamed-model.bin',
    '0c0f99688eccc689931f9088dd9095106225084cdc9dc32d05650e57c43eedcd',
  );
  assert.equal(bySha?.id, 'nezamisafa-whisper-persian-v4-q8');

  const byName = matchCatalogModel(
    PERSIAN_MODEL_CATALOG,
    'C:\\Users\\Farhad\\AppData\\Local\\NavaNevis\\models\\ggml-persian-v3-turbo.bin',
  );
  assert.equal(byName?.id, 'givia-whisper-v3-turbo-fa-f16');

  const custom = matchCatalogModel(PERSIAN_MODEL_CATALOG, 'C:\\models\\my-custom-whisper.bin', 'deadbeef');
  assert.equal(custom, null);
});

test('sanitizePersistedSettings preserves valid user choices including downloadConnections and falls back safely', () => {
  const valid = sanitizePersistedSettings(
    {
      isDark: true,
      selectedModelId: 'nezamisafa-whisper-persian-v4-q8',
      backend: 'vulkan',
      downloadConnections: 8,
      transcriptionLanguage: 'auto',
      autoApplyRulesAfterTranscribe: false,
      seekStepSeconds: 10,
      options: { verbatimMode: 'full', timestampCadence: 'every_30s', applyPersianNumbers: false },
    },
    'givia-whisper-v3-turbo-fa-f16',
  );
  assert.equal(valid.isDark, true);
  assert.equal(valid.selectedModelId, 'nezamisafa-whisper-persian-v4-q8');
  assert.equal(valid.backend, 'vulkan');
  assert.equal(valid.downloadConnections, 8);
  assert.equal(valid.transcriptionLanguage, 'auto');
  assert.equal(valid.autoApplyRulesAfterTranscribe, false);
  assert.equal(valid.seekStepSeconds, 10);
  assert.equal(valid.options.verbatimMode, 'full');
  assert.equal(valid.options.timestampCadence, 'every_30s');
  assert.equal(valid.options.applyPersianNumbers, false);
  assert.equal(valid.options.applyPersianOrthography, true);

  const corrupt = sanitizePersistedSettings(
    { backend: 'invalid-gpu', downloadConnections: 99, seekStepSeconds: 99 },
    'givia-whisper-v3-turbo-fa-f16',
  );
  assert.equal(corrupt.backend, 'auto');
  assert.equal(corrupt.downloadConnections, 6);
  assert.equal(corrupt.seekStepSeconds, 5);
  assert.equal(corrupt.selectedModelId, 'givia-whisper-v3-turbo-fa-f16');
});

test('Clean Verbatim strips vocal fillers and stutters while Full Verbatim preserves them', () => {
  const sample = 'اوم، من من م-م-می‌خواهم درباره امم این موضوع صحبت کنم [خنده].';
  const cleaned = applyCleanVerbatimCleanup(sample);
  assert.equal(cleaned, 'من می‌خواهم درباره این موضوع صحبت کنم [خنده].');

  const baseSegs: TranscriptSegment[] = [
    { id: '1', startSec: 0, endSec: 5, speaker: 'گوینده‌ی ۱', text: sample },
  ];
  const commonOpts: TranscriptionOptions = {
    verbatimMode: 'clean',
    toneMode: 'natural',
    timestampCadence: 'speaker_change',
    applyPersianNumbers: true,
    applyPersianOrthography: true,
    enforceMaxParagraphLength: true,
    removeExclamationMarks: true,
    insertSilenceMarkers: true,
  };
  const cleanOut = applyRulesToSegments(baseSegs, { ...commonOpts, verbatimMode: 'clean' });
  const fullOut = applyRulesToSegments(baseSegs, { ...commonOpts, verbatimMode: 'full' });
  assert.equal(cleanOut[0].text.includes('اوم'), false);
  assert.equal(fullOut[0].text.includes('اوم'), true);
});

test('Colloquial & Formal tone register rules convert accurately without corrupting loanwords or roots', () => {
  const userExample = 'مدام باید از این اداره به آن اداره برند';
  assert.equal(
    applyColloquialPersianRegister(userExample),
    'مدام باید از این اداره به اون اداره برن',
  );

  // Must preserve noun "برند" (brand) and roots like "ایران" / "مانند"
  const protectedSample = 'یک برند معروف تجاری در ایران مانند گذشته فعالیت می‌کنند.';
  const coll = applyColloquialPersianRegister(protectedSample);
  assert.match(coll, /یک برند معروف تجاری/);
  assert.match(coll, /در ایران مانند گذشته/);
  assert.match(coll, /می‌کنن/);

  // Symmetric colloquial -> formal conversion
  const spoken = 'اونا می‌خوان برن اونجا و می‌گن که اگه بشه بعداً میان.';
  assert.equal(
    applyFormalPersianRegister(spoken),
    'آن‌ها می‌خواهند بروند آنجا و می‌گویند که اگر بشود بعداً می‌آیند.',
  );

  // applyRulesToSegments must NOT perform speculative tone rewriting automatically
  const ruleSegs: TranscriptSegment[] = [
    { id: 'r1', startSec: 0, endSec: 5, speaker: 'گوینده‌ی ۱', text: userExample },
  ];
  const afterRules = applyRulesToSegments(ruleSegs, {
    verbatimMode: 'clean',
    toneMode: 'colloquial',
    timestampCadence: 'speaker_change',
    applyPersianNumbers: true,
    applyPersianOrthography: true,
    enforceMaxParagraphLength: true,
    removeExclamationMarks: true,
    insertSilenceMarkers: true,
  });
  assert.equal(afterRules[0].text, userExample);

  // Tone prompts & drag-drop filename classification
  assert.equal(buildWhisperPromptForTone('natural'), undefined);
  assert.match(buildWhisperPromptForTone('colloquial') ?? '', /می‌خوایم/);
  assert.match(buildWhisperPromptForTone('formal') ?? '', /می‌خواهیم/);

  assert.equal(isSupportedMediaFilename('C:\\Audio\\podcast.MP3'), true);
  assert.equal(isSupportedMediaFilename('/tmp/interview.mkv'), true);
  assert.equal(isSupportedMediaFilename('ggml-persian.bin'), false);
  assert.equal(isModelBinaryFilename('ggml-persian-v3-turbo.BIN'), true);
  assert.equal(isModelBinaryFilename('audio.wav'), false);
});

test('Rule 16 & 17: converts numbers < 10 to words, >= 10 to Persian digits, percentages to درصد, and keeps time/date/address intact', () => {
  const input = 'من 3 کتاب و 25 دفتر خریدم و 80% تخفیف ساعت 5:30 در تاریخ 1390/8/2 و مبلغ 25000 تومان [00:01:12]';
  const result = applyPersianNumbersAndUnits(input);
  assert.match(result, /من سه کتاب/);
  assert.match(result, /۲۵ دفتر/);
  assert.match(result, /۸۰ درصد تخفیف/);
  assert.match(result, /ساعت ۵:۳۰/);
  assert.match(result, /تاریخ ۱۳۹۰\/۸\/۲/);
  assert.match(result, /۲۵،۰۰۰ تومان/);
  assert.match(result, /\[00:01:12\]/);

  // Re-running on already Persian-digit output must be idempotent and never corrupt time/date/addresses
  const persianInput = 'ساعت ۵:۳۰ و ساعت ۵ در تاریخ ۱۴۰۵/۹/۱۲ به آدرس خیابان شریعتی، کوچه ۲، پلاک ۵، طبقه ۳، واحد ۱ با امتیاز ۴٫۵ و کد 021-88776655 و 4 کتاب';
  const once = applyPersianNumbersAndUnits(persianInput);
  assert.match(once, /ساعت ۵:۳۰/);
  assert.match(once, /ساعت ۵ در/);
  assert.match(once, /تاریخ ۱۴۰۵\/۹\/۱۲/);
  assert.match(once, /کوچه ۲، پلاک ۵، طبقه ۳، واحد ۱/);
  assert.match(once, /۴٫۵/);
  assert.match(once, /۰۲۱-۸۸۷۷۶۶۵۵/);
  assert.match(once, /چهار کتاب/);
  assert.equal(applyPersianNumbersAndUnits(once), once);
});

test('Orthography: replaces هٔ with هی, removes !, enforces ZWNJ with exceptions, and normalizes quotes', () => {
  const input = 'خانهٔ من خیلی خوب است! او می شود و درخت ها را دید و بهتر است که "بیاید"';
  const result = applyGoTranscriptOrthography(input);
  assert.equal(result.includes('!'), false);
  assert.match(result, /خانه‌ی من/);
  assert.match(result, /می‌شود/);
  assert.match(result, /درخت‌ها/);
  assert.match(result, /بهتر است/);
  assert.match(result, /«بیاید»/);
});

test('Rule 6 & 12: converts parenthesis sound tags to brackets and removes dots in Persian acronyms', () => {
  const input = 'در شبکه بی.بی.سی گفتند (خنده) و (inaudible 00:02:10).';
  const result = applyGoTranscriptOrthography(input);
  assert.match(result, /بی‌بی‌سی/);
  assert.match(result, /\[خنده\]/);
  assert.match(result, /\[inaudible 00:02:10\]/);
});

test('Rule 2: splits paragraphs exceeding 500 characters unless lyrics', () => {
  const longText = Array.from({ length: 45 }, (_, i) => `جمله شماره ${i + 1} برای تست شکستن پاراگراف طولانی است.`).join(' ');
  const parts = splitLongParagraphs(longText, 500, false);
  assert.ok(parts.length > 1);
  for (const part of parts) {
    assert.ok(part.length <= 500, `Chunk length ${part.length} exceeded 500`);
  }

  const lyricParts = splitLongParagraphs(longText, 500, true);
  assert.equal(lyricParts.length, 1);
});

test('validateDocumentCompliance flags rule violations accurately', () => {
  const badSegments: TranscriptSegment[] = [
    {
      id: 's1',
      startSec: 0,
      endSec: 5,
      speaker: 'گوینده‌ی ۱',
      text: 'سلام! خانۀ من 10% است (خنده)',
    },
  ];
  const issues = validateDocumentCompliance(badSegments);
  const codes = new Set(issues.map((i) => i.ruleCode));
  assert.ok(codes.has('RULE_8_EXCLAMATION'));
  assert.ok(codes.has('ORTHOGRAPHY_EZAFE_HE'));
  assert.ok(codes.has('RULE_6_PARENTHESES'));
  assert.ok(codes.has('RULE_16_PERCENT'));
});

test('applyRulesToSegments inserts timestamps on cadence and marks long pauses', () => {
  const segments: TranscriptSegment[] = [
    { id: '1', startSec: 0, endSec: 4, speaker: 'گوینده‌ی ۱', text: 'من 2 تا کتاب می خواهم!' },
    { id: '2', startSec: 18, endSec: 22, speaker: 'گوینده‌ی ۲', text: 'باشه 12 تا میارم.' },
  ];
  const options: TranscriptionOptions = {
    verbatimMode: 'clean',
    toneMode: 'natural',
    timestampCadence: 'every_10s',
    applyPersianNumbers: true,
    applyPersianOrthography: true,
    enforceMaxParagraphLength: true,
    removeExclamationMarks: true,
    insertSilenceMarkers: true,
  };
  const out = applyRulesToSegments(segments, options);
  assert.equal(out[0].hasTimestamp, true);
  assert.equal(out[1].hasTimestamp, true);
  assert.equal(out[0].pauseAfterSec, 14);
  assert.match(out[0].text, /دو تا کتاب می‌خواهم/);
  assert.match(out[1].text, /۱۲ تا/);
});
