import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyColloquialPersianRegister,
  applyFormalPersianRegister,
  applyPersianOrthography,
  applyPersianNumbersAndUnits,
  applyPersianTanween,
  applyRulesToSegments,
  applyTransformToTextSelection,
  coalesceWhisperSegmentsIntoParagraphs,
  computeScrubbedTimestampSeconds,
  countWords,
  extractBasename,
  findActiveWordIndex,
  findMissingTanweenWords,
  findSegmentForTime,
  findWordTimingAtCharOffset,
  formatTimestamp,
  isModelBinaryFilename,
  isSupportedMediaFilename,
  matchCatalogModel,
  mergeSegmentWithNext,
  normalizeBilingualEnglishTerms,
  renameSpeakerInSegments,
  resolveSegmentWordTimings,
  splitSegmentAtCursor,
  tokenizeDisplayText,
  validateDocumentCompliance,
} from './transcriptionRules';
import { PERSIAN_MODEL_CATALOG } from '../data/models';
import { exportTranscriptToDocxBlob } from '../services/docxExport';
import { extractBridgeErrorMessage } from '../services/desktopBridge';
import { sanitizePersistedSettings } from '../services/settingsStorage';
import type { TranscriptSegment, TranscriptionOptions } from '../types/transcription';

import {
  normalizeAttachedMiAndHa,
  splitSegmentAtSentenceBoundaries,
} from './persianLexicon';
import { inflateRawSync } from 'node:zlib';

function extractZipEntryText(zipBytes: Uint8Array, entryName: string): string {
  const buf = Buffer.from(zipBytes);
  let offset = 0;
  while (offset + 30 < buf.length) {
    const sig = buf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const compMethod = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = buf.toString('utf8', nameStart, nameStart + nameLen);
    const slice = buf.subarray(dataStart, dataStart + compSize);
    if (name === entryName) {
      return compMethod === 8 ? inflateRawSync(slice).toString('utf8') : slice.toString('utf8');
    }
    offset = dataStart + compSize;
  }
  return '';
}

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
    { id: '1', startSec: 2, endSec: 7, speaker: 'گوینده', text: 'اول' },
    { id: '2', startSec: 12, endSec: 18, speaker: 'گوینده ۲', text: 'دوم' },
    { id: '3', startSec: 25, endSec: 32, speaker: 'گوینده', text: 'سوم' },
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
    extractBasename('C:\\Users\\User\\Downloads\\ggml-nezamisafa-whisper-persian-v4-q8_0.bin'),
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
    'C:\\Users\\User\\AppData\\Local\\Transync\\models\\ggml-persian-v3-turbo.bin',
  );
  assert.equal(byName?.id, 'givia-whisper-v3-turbo-fa-f16');

  const custom = matchCatalogModel(PERSIAN_MODEL_CATALOG, 'C:\\models\\my-custom-whisper.bin', 'deadbeef');
  assert.equal(custom, null);
});

test('sanitizePersistedSettings preserves valid user choices including thousandsSeparator and downloadConnections', () => {
  const valid = sanitizePersistedSettings(
    {
      isDark: true,
      selectedModelId: 'nezamisafa-whisper-persian-v4-q8',
      backend: 'vulkan',
      downloadConnections: 8,
      transcriptionLanguage: 'auto',
      autoApplyRulesAfterTranscribe: false,
      seekStepSeconds: 10,
      options: {
        timestampPlacement: 'start_and_end',
        timestampCadence: 'every_30s',
        applyPersianNumbers: false,
        thousandsSeparator: '٫',
        applyPersianTanween: false,
        autoSplitLongParagraphs: false,
      },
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
  assert.equal(valid.options.timestampPlacement, 'start_and_end');
  assert.equal(valid.options.timestampCadence, 'every_30s');
  assert.equal(valid.options.applyPersianNumbers, false);
  assert.equal(valid.options.thousandsSeparator, '٫');
  assert.equal(valid.options.applyPersianTanween, false);
  assert.equal(valid.options.autoSplitLongParagraphs, false);

  const corrupt = sanitizePersistedSettings(
    { backend: 'invalid-gpu', downloadConnections: 99, seekStepSeconds: 99 },
    'givia-whisper-v3-turbo-fa-f16',
  );
  assert.equal(corrupt.backend, 'auto');
  assert.equal(corrupt.downloadConnections, 6);
  assert.equal(corrupt.seekStepSeconds, 5);
  assert.equal(corrupt.options.timestampPlacement, 'none');
  assert.equal(corrupt.options.thousandsSeparator, '،');
  assert.equal(corrupt.options.applyPersianTanween, true);
  assert.equal(corrupt.options.autoSplitLongParagraphs, true);
  assert.equal(corrupt.selectedModelId, 'givia-whisper-v3-turbo-fa-f16');
});

test('renameSpeakerInSegments handles spaces and Arabic/Persian characters reliably', () => {
  const segs: TranscriptSegment[] = [
    { id: '1', startSec: 0, endSec: 5, speaker: 'گوينده‌ي 1', text: 'سلام.' },
    { id: '2', startSec: 5, endSec: 10, speaker: 'گوینده‌ی  ۱', text: 'خوبید.' },
    { id: '3', startSec: 10, endSec: 15, speaker: 'میزبان', text: 'ممنون.' },
  ];
  const { nextSegments, updatedCount } = renameSpeakerInSegments(segs, 'گوینده‌ی  ۱', 'مهمان');
  assert.equal(updatedCount, 1);
  assert.equal(nextSegments[1].speaker, 'مهمان');
  assert.equal(nextSegments[2].speaker, 'میزبان');

  const emptyTarget = renameSpeakerInSegments(segs, '', 'مهمان');
  assert.equal(emptyTarget.updatedCount, 0);
});

test('splitSegmentAtCursor splits paragraph proportionally at cursor offset without losing text', () => {
  const seg: TranscriptSegment = {
    id: 's1',
    startSec: 10,
    endSec: 30,
    speaker: 'گوینده',
    text: 'این جمله اول است. این جمله دوم بعد از تقسیم است.',
    pauseAfterSec: 12,
  };
  const cursor = seg.text.indexOf('این جمله دوم');
  const split = splitSegmentAtCursor(seg, cursor);
  assert.ok(split);
  const [first, second] = split;
  assert.equal(first.text, 'این جمله اول است.');
  assert.equal(second.text, 'این جمله دوم بعد از تقسیم است.');
  assert.equal(first.startSec, 10);
  assert.ok(first.endSec > 10 && first.endSec < 30);
  assert.equal(second.startSec, first.endSec);
  assert.equal(second.endSec, 30);
  assert.equal(first.pauseAfterSec, undefined);
  assert.equal(second.pauseAfterSec, 12);

  assert.equal(splitSegmentAtCursor(seg, 0), null);
  assert.equal(splitSegmentAtCursor(seg, seg.text.length), null);
});

test('Selection-only tone transformation changes only highlighted range and preserves rest', () => {
  const text = 'مدام باید از این اداره به آن اداره برند ولی آن اداره بسته است.';
  const selText = 'به آن اداره برند';
  const start = text.indexOf(selText);
  const end = start + selText.length;

  const res = applyTransformToTextSelection(text, start, end, 'colloquial');
  assert.equal(res.changed, true);
  assert.equal(
    res.nextText,
    'مدام باید از این اداره به اون اداره برن ولی آن اداره بسته است.',
  );

  const spoken = 'اونا میگن اومدن ولی اونا همونجا موندن.';
  const fRes = applyTransformToTextSelection(spoken, 0, 'اونا میگن'.length, 'formal');
  assert.equal(fRes.changed, true);
  assert.match(fRes.nextText, /^آن‌ها می‌گویند اومدن/);

  const noSel = applyTransformToTextSelection(text, 4, 4, 'colloquial');
  assert.equal(noSel.changed, false);
  assert.equal(noSel.nextText, text);

  assert.match(applyColloquialPersianRegister('یک برند معروف'), /یک برند معروف/);
  assert.equal(applyFormalPersianRegister('اونا میان.'), 'آن‌ها می‌آیند.');
  assert.equal(isSupportedMediaFilename('C:\\Audio\\podcast.MP3'), true);
  assert.equal(isSupportedMediaFilename('ggml-persian.bin'), false);
  assert.equal(isModelBinaryFilename('ggml-persian-v3-turbo.BIN'), true);
});

test('Rule 16 & 17: supports custom thousands separator (، / ٫ / , / custom / empty) and preserves decimals/time/date', () => {
  const input = 'من 3 کتاب و 25 دفتر خریدم و 80% تخفیف ساعت 5:30 در تاریخ 1390/8/2 و مبلغ 25000 تومان و 1,500,000 ریال با 3.14 عدد [00:01:12]';
  const def = applyPersianNumbersAndUnits(input);
  assert.match(def, /من سه کتاب/);
  assert.match(def, /۲۵ دفتر/);
  assert.match(def, /۸۰ درصد تخفیف/);
  assert.match(def, /ساعت ۵:۳۰/);
  assert.match(def, /تاریخ ۱۳۹۰\/۸\/۲/);
  assert.match(def, /۲۵،۰۰۰ تومان/);
  assert.match(def, /۱،۵۰۰،۰۰۰ ریال/);
  assert.match(def, /۳٫۱۴ عدد/);
  assert.match(def, /\[00:01:12\]/);

  const persianSep = applyPersianNumbersAndUnits('مبلغ 25000 تومان و 1,200,000 ریال', '٫');
  assert.match(persianSep, /۲۵٫۰۰۰ تومان/);
  assert.match(persianSep, /۱٫۲۰۰٫۰۰۰ ریال/);

  const asciiSep = applyPersianNumbersAndUnits('مبلغ 25000 تومان', ',');
  assert.match(asciiSep, /۲۵,۰۰۰ تومان/);

  const customSep = applyPersianNumbersAndUnits('مبلغ 25000 تومان', '.');
  assert.match(customSep, /۲۵\.۰۰۰ تومان/);

  const noSep = applyPersianNumbersAndUnits('مبلغ 25000 تومان', '');
  assert.match(noSep, /۲۵۰۰۰ تومان/);
});

test('Option-1 Lexicon: separates attached می‌/نمی‌/ها accurately while protecting مینا/میوه/میدان/تنها/انتها/میاد', () => {
  const input =
    'هر روز صبح میروم و میگفت و میکرد و میچرخه و میبخشید و برمیگشت و میدانم و میمونه و ميگفت و کارها را انجام میدهم ولی نمیدونم چرا مینا و میوه و میمونی در میدان شهر با میکروفون و میلیون و میگرن تنها میمانند و در انتها برمیدارم و کتابها و درختهای آنجا میاد.';
  const out = normalizeAttachedMiAndHa(input);
  assert.match(out, /می‌روم/);
  assert.match(out, /می‌گفت/);
  assert.match(out, /می‌کرد/);
  assert.match(out, /می‌چرخه/);
  assert.match(out, /می‌بخشید/);
  assert.match(out, /برمی‌گشت/);
  assert.match(out, /می‌دانم/);
  assert.match(out, /می‌مونه/);
  assert.match(out, /کار‌ها/);
  assert.match(out, /می‌دهم/);
  assert.match(out, /نمی‌دونم/);
  assert.match(out, /مینا/);
  assert.match(out, /میوه/);
  assert.match(out, /میدان/);
  assert.match(out, /میکروفون/);
  assert.match(out, /میلیون/);
  assert.match(out, /میگرن/);
  assert.match(out, /تنها/);
  assert.match(out, /می‌مانند/);
  assert.match(out, /انتها/);
  assert.match(out, /برمی‌دارم/);
  assert.match(out, /کتاب‌ها/);
  assert.match(out, /درخت‌های/);
  assert.match(out, /میاد/);

  const ortho = applyPersianOrthography('خانهٔ من! اینها و آنها می روند و میگفت و میکرد و درختها و مینا تنها میماند.');
  assert.equal(ortho.includes('!'), false);
  assert.match(ortho, /خانه‌ی من/);
  assert.match(ortho, /این‌ها و آن‌ها/);
  assert.match(ortho, /می‌روند/);
  assert.match(ortho, /می‌گفت/);
  assert.match(ortho, /می‌کرد/);
  assert.match(ortho, /درخت‌ها/);
  assert.match(ortho, /مینا/);
  assert.match(ortho, /تنها/);
  assert.match(ortho, /می‌ماند/);
});

test('Rule 6 & 12: converts parenthesis sound tags to brackets and removes dots in Persian acronyms', () => {
  const input = 'در شبکه بی.بی.سی گفتند (خنده) و (inaudible 00:02:10).';
  const result = applyPersianOrthography(input);
  assert.match(result, /بی‌بی‌سی/);
  assert.match(result, /\[خنده\]/);
  assert.match(result, /\[inaudible 00:02:10\]/);
});

test('Option-1 Paragraph Splitter splits >500-char punctuated AND 1200-word unpunctuated Persian speech cleanly without losing words', () => {
  const longText = Array.from({ length: 16 }, (_, i) => `این جمله شماره ${i + 1} برای بررسی تقسیم پاراگراف طولانی است.`).join(' ');
  const seg: TranscriptSegment = { id: '1', startSec: 0, endSec: 20, speaker: 'گوینده', text: longText };

  const splitParts = splitSegmentAtSentenceBoundaries(seg, 350, 500);
  assert.ok(splitParts.length >= 2);
  for (const part of splitParts) {
    assert.ok(part.text.length <= 500, `Expected <=500 chars, got ${part.text.length}`);
    assert.ok(part.text.endsWith('.'));
  }
  assert.equal(splitParts.map((p) => p.text).join(' '), longText);

  // 1200-word unpunctuated Persian continuous speech (like Whisper omitting periods) auto-splits cleanly at word spaces
  const unpunctuated1200Words = Array.from({ length: 1200 }, (_, i) => `گفتگو${i % 7}`).join(' ');
  const giantSeg: TranscriptSegment = {
    id: 'giant',
    startSec: 0,
    endSec: 400,
    speaker: 'گوینده',
    text: unpunctuated1200Words,
  };
  const autoSplitGiant = splitSegmentAtSentenceBoundaries(giantSeg, 350, 500);
  assert.ok(autoSplitGiant.length >= 10, `Expected >=10 paragraphs for 1200 words, got ${autoSplitGiant.length}`);
  for (const part of autoSplitGiant) {
    assert.ok(part.text.length <= 520, `Paragraph stayed compact: ${part.text.length}`);
  }
  assert.equal(autoSplitGiant.map((p) => p.text).join(' '), unpunctuated1200Words);

  // Disabling autoSplitLongParagraphs keeps continuous speech whole and triggers red compliance warning
  const baseOptions: TranscriptionOptions = {
    timestampPlacement: 'start_and_end',
    timestampCadence: 'speaker_change',
    applyPersianNumbers: true,
    thousandsSeparator: '،',
    applyPersianOrthography: true,
    applyPersianTanween: true,
    removeExclamationMarks: true,
    insertSilenceMarkers: true,
    autoSplitLongParagraphs: false,
  };
  const keptWhole = applyRulesToSegments([giantSeg], baseOptions);
  assert.equal(keptWhole.length, 1);
  const issues = validateDocumentCompliance(keptWhole);
  assert.ok(issues.some((i) => i.ruleCode === 'RULE_2_PARAGRAPH_LENGTH'));
});

test('applyRulesToSegments inserts >10s pause into editable text without phantom badge or duplicates', () => {
  const segs: TranscriptSegment[] = [
    { id: '1', startSec: 0, endSec: 10, speaker: 'گوینده', text: 'بخش اول صحبت.' },
    { id: '2', startSec: 25, endSec: 32, speaker: 'گوینده', text: 'بخش دوم بعد از سکوت.' },
  ];
  const opts: TranscriptionOptions = {
    timestampPlacement: 'none',
    timestampCadence: 'speaker_change',
    applyPersianNumbers: true,
    thousandsSeparator: '،',
    applyPersianOrthography: true,
    applyPersianTanween: true,
    removeExclamationMarks: true,
    insertSilenceMarkers: true,
    autoSplitLongParagraphs: true,
  };
  const firstRun = applyRulesToSegments(segs, opts);
  assert.equal(firstRun[0].pauseAfterSec, undefined);
  assert.equal(firstRun[0].text, 'بخش اول صحبت.\n[pause 00:00:10]');

  // Re-running rules must not duplicate [pause 00:00:10]
  const secondRun = applyRulesToSegments(firstRun, opts);
  assert.equal(secondRun[0].text, 'بخش اول صحبت.\n[pause 00:00:10]');
});

test('exportTranscriptToDocxBlob renders bold (<w:b/> and <w:bCs/>) for speaker, start/end timestamps, and inline/newline [pause]', async () => {
  const segs: TranscriptSegment[] = [
    {
      id: 's1',
      startSec: 0,
      endSec: 8,
      speaker: 'گوینده',
      text: 'سلام [pause 00:00:02] و [inaudible 00:00:04] خوبی.\n[pause 00:00:08]',
      hasTimestamp: true,
    },
  ];
  const blobNone = await exportTranscriptToDocxBlob(segs, 'none');
  const blobBoth = await exportTranscriptToDocxBlob(segs, 'start_and_end');
  assert.ok(blobNone.size > 1000);
  assert.ok(blobBoth.size >= blobNone.size);

  const xml = extractZipEntryText(new Uint8Array(await blobBoth.arrayBuffer()), 'word/document.xml');
  assert.ok(xml.includes('[pause 00:00:02]'));
  assert.ok(xml.includes('[pause 00:00:08]'));
  assert.ok(xml.includes('[00:00:00]'));
  assert.ok(xml.includes('[00:00:08]'));
  // Every bold run sets both <w:b/> and <w:bCs/>
  const pauseIdx = xml.indexOf('[pause 00:00:02]');
  const pauseRunSlice = xml.slice(Math.max(0, pauseIdx - 250), pauseIdx);
  assert.ok(pauseRunSlice.includes('<w:b/>') && pauseRunSlice.includes('<w:bCs/>'));

  const trailingPauseIdx = xml.indexOf('[pause 00:00:08]');
  const trailingPauseSlice = xml.slice(Math.max(0, trailingPauseIdx - 250), trailingPauseIdx);
  assert.ok(trailingPauseSlice.includes('<w:b/>') && trailingPauseSlice.includes('<w:bCs/>'));
});

test('coalesceWhisperSegmentsIntoParagraphs merges continuous chunks and only breaks on speaker/silence/sentence target', () => {
  const rawChunks: TranscriptSegment[] = [
    { id: 'c1', startSec: 0, endSec: 3, speaker: 'گوینده', text: 'سلام دوستان من امروز میخواهم' },
    { id: 'c2', startSec: 3.2, endSec: 6, speaker: 'گوینده', text: 'در مورد یک موضوع بسیار مهم.' },
    { id: 'c3', startSec: 6.5, endSec: 10, speaker: 'گوینده', text: 'صحبت کنم که خیلی کاربردی است' },
    { id: 'c4', startSec: 10.4, endSec: 14, speaker: 'گوینده', text: 'و همه باید بدانند.' },
    // >10s pause -> adds [pause HH:MM:SS] & new paragraph
    { id: 'c5', startSec: 27, endSec: 31, speaker: 'گوینده', text: 'ادامه صحبت بعد از مکث طولانی.' },
    // speaker change -> new paragraph
    { id: 'c6', startSec: 32, endSec: 36, speaker: 'گوینده ۲', text: 'بله کاملاً موافقم.' },
  ];

  const merged = coalesceWhisperSegmentsIntoParagraphs(rawChunks, {
    insertSilenceMarkers: true,
    autoSplitLongParagraphs: true,
  });
  assert.equal(merged.length, 3);
  assert.equal(merged[0].startSec, 0);
  assert.equal(merged[0].endSec, 14);
  assert.match(merged[0].text, /سلام دوستان.*در مورد یک موضوع بسیار مهم\..*کاربردی است و همه باید بدانند\.\n\[pause 00:00:14\]/);
  assert.equal(merged[1].startSec, 27);
  assert.equal(merged[1].text, 'ادامه صحبت بعد از مکث طولانی.');
  assert.equal(merged[2].speaker, 'گوینده ۲');
  assert.equal(merged[2].text, 'بله کاملاً موافقم.');

  // Sentence-end break in ~380..500 window
  const sentenceChunks: TranscriptSegment[] = Array.from({ length: 10 }, (_, idx) => ({
    id: `s_${idx}`,
    startSec: idx * 4,
    endSec: idx * 4 + 3.5,
    speaker: 'گوینده',
    text: `این جمله شماره ${idx + 1} است که به صورت پیوسته توسط ویسپر گفته شده است و حدود شصت و چند نویسه دارد.`,
  }));
  const brokenCleanly = coalesceWhisperSegmentsIntoParagraphs(sentenceChunks, {
    autoSplitLongParagraphs: true,
  });
  assert.ok(brokenCleanly.length >= 2);
  assert.ok(brokenCleanly[0].text.endsWith('.'));
  assert.ok(brokenCleanly[0].text.length >= 350 && brokenCleanly[0].text.length <= 500);
});

test('mergeSegmentWithNext joins two adjacent paragraphs cleanly', () => {
  const segs: TranscriptSegment[] = [
    { id: 'p1', startSec: 0, endSec: 5, speaker: 'گوینده', text: 'جمله اول', hasTimestamp: true },
    { id: 'p2', startSec: 5.5, endSec: 11, speaker: 'گوینده', text: 'جمله دوم است.' },
    { id: 'p3', startSec: 12, endSec: 16, speaker: 'گوینده ۲', text: 'پاسخ.' },
  ];
  const res = mergeSegmentWithNext(segs, 'p1');
  assert.equal(res.mergedId, 'p1');
  assert.equal(res.nextSegments.length, 2);
  assert.equal(res.nextSegments[0].startSec, 0);
  assert.equal(res.nextSegments[0].endSec, 11);
  assert.equal(res.nextSegments[0].text, 'جمله اول جمله دوم است.');
});

test('coalesceWhisperSegmentsIntoParagraphs breaks unpunctuated 1200-word Whisper chunks automatically and retains word timings', () => {
  const unpunctuatedChunks: TranscriptSegment[] = Array.from({ length: 120 }, (_, i) => ({
    id: `chunk_${i}`,
    startSec: i * 3,
    endSec: i * 3 + 2.8,
    speaker: 'گوینده',
    text: 'این یکی از جملات پیوسته گفتار فارسی است که ویسپر بدون نقطه برمیگرداند و ادامه دارد',
  }));
  const coalesced = coalesceWhisperSegmentsIntoParagraphs(unpunctuatedChunks, {
    autoSplitLongParagraphs: true,
  });
  assert.ok(coalesced.length >= 12, `Expected >=12 automatic paragraphs, got ${coalesced.length}`);
  for (const para of coalesced) {
    assert.ok(para.text.length <= 520, `Unexpected oversized paragraph: ${para.text.length}`);
    assert.ok(para.words && para.words.length > 0, 'Expected preserved per-word timings');
  }
});

test('wordTiming tokenizes bracket tags separately and tracks active word monotonically', () => {
  const seg: TranscriptSegment = {
    id: 'w1',
    startSec: 10,
    endSec: 20,
    speaker: 'گوینده',
    text: 'سلام دوستان [pause 00:00:02] امروز صحبت می‌کنیم',
  };
  const { tokens, spokenWords } = tokenizeDisplayText(seg.text);
  assert.equal(spokenWords.length, 5);
  assert.ok(tokens.some((t) => t.kind === 'tag' && t.text === '[pause 00:00:02]'));

  const timings = resolveSegmentWordTimings(seg);
  assert.equal(timings.length, 5);
  assert.equal(timings[0].text, 'سلام');
  assert.ok(timings[0].startSec >= 10 && timings[4].endSec <= 20);

  assert.equal(findActiveWordIndex(timings, 5), -1);
  assert.equal(findActiveWordIndex(timings, timings[0].startSec + 0.05), 0);
  assert.equal(findActiveWordIndex(timings, timings[3].startSec + 0.05), 3);
  assert.equal(findActiveWordIndex(timings, 25), -1);

  const hitFirst = findWordTimingAtCharOffset(seg.text, timings, 1);
  assert.equal(hitFirst?.wordIndex, 0);
  assert.equal(hitFirst?.timing.text, 'سلام');

  const hitTarget = findWordTimingAtCharOffset(seg.text, timings, seg.text.indexOf('امروز') + 2);
  assert.equal(hitTarget?.wordIndex, 2);
  assert.equal(hitTarget?.timing.text, 'امروز');

  const hitNearTag = findWordTimingAtCharOffset(seg.text, timings, seg.text.indexOf('00:00:02'));
  assert.ok(hitNearTag && hitNearTag.timing.startSec >= 10);

  assert.equal(formatTimestamp(Number.POSITIVE_INFINITY), '00:00:00');
  assert.equal(formatTimestamp(Number.NaN), '00:00:00');
  assert.equal(formatTimestamp(-4), '00:00:00');

  // Collapsed raw Whisper timings (all squeezed into first 2s of a 12s paragraph) must repair smoothly
  const collapsedSeg: TranscriptSegment = {
    id: 'c1',
    startSec: 10,
    endSec: 22,
    speaker: 'گوینده',
    text: 'این یک جمله آزمایشی برای بررسی همگام‌سازی انتهای پاراگراف است.',
    words: [
      { text: 'این', startSec: 10, endSec: 10.3 },
      { text: 'یک', startSec: 10.3, endSec: 10.6 },
      { text: 'جمله', startSec: 10.6, endSec: 11.2 },
    ],
  };
  const repaired = resolveSegmentWordTimings(collapsedSeg);
  assert.equal(repaired[0].startSec, 10);
  assert.ok(
    repaired[repaired.length - 1].endSec >= 21.9,
    `Expected repaired endSec to reach paragraph end ~22, got ${repaired[repaired.length - 1].endSec}`,
  );
  assert.equal(findActiveWordIndex(repaired, 21.8), repaired.length - 1);
});

test('Persian tanween rule adds ـً accurately, preserves existing tanween, and skips ambiguous words', () => {
  const input =
    'مثلا حتما دقیقا کاملا اصلا واقعا معمولا قبلا بعدا لطفا اتفاقا فورا نسبتا کلا، ولی فردا و جدا و مینا و تنها و معنا و ابتدا و علما و آشکارا و استثنا تغییر نکنند. همچنین مثلاً دوباره خراب نشود.';
  const out = applyPersianTanween(input);
  assert.match(out, /مثلاً حتماً دقیقاً کاملاً اصلاً واقعاً معمولاً قبلاً بعداً لطفاً اتفاقاً فوراً نسبتاً کلاً/);
  assert.match(out, /ولی فردا و جدا و مینا و تنها و معنا و ابتدا و علما و آشکارا و استثنا/);
  assert.equal(out.includes('مثلاًً'), false);
  assert.equal(out.includes('فرداً'), false);
  assert.equal(out.includes('جداً'), false);

  // Orthography must NOT strip tanween (U+064B)
  const orthoKeep = applyPersianOrthography('مثلاً من می‌گفتم و حتماً انجام می‌دهم.');
  assert.match(orthoKeep, /مثلاً/);
  assert.match(orthoKeep, /حتماً/);

  // Compliance warning fires on missing tanween and clears once normalized
  const missing = findMissingTanweenWords('مثلا و دقیقا آماده بودیم.');
  assert.deepEqual(missing, ['مثلا', 'دقیقا']);
  const warnIssues = validateDocumentCompliance([
    { id: 't1', startSec: 0, endSec: 4, speaker: 'گوینده', text: 'مثلا این مورد خوب است.' },
  ]);
  assert.ok(warnIssues.some((i) => i.ruleCode === 'ORTHOGRAPHY_TANWEEN'));

  const applied = applyRulesToSegments(
    [{ id: 't1', startSec: 0, endSec: 4, speaker: 'گوینده', text: 'مثلا در یوتیوب و اینستاگرام و گوگل دات کام دیدم.' }],
    {
      timestampPlacement: 'none',
      timestampCadence: 'speaker_change',
      applyPersianNumbers: true,
      thousandsSeparator: '،',
      applyPersianOrthography: true,
      applyPersianTanween: true,
      removeExclamationMarks: true,
      insertSilenceMarkers: true,
      autoSplitLongParagraphs: true,
    },
    { bilingualEnglish: true },
  );
  assert.match(applied[0].text, /مثلاً در YouTube و Instagram و Google\.com دیدم\./);
  const afterIssues = validateDocumentCompliance(applied);
  assert.equal(afterIssues.some((i) => i.ruleCode === 'ORTHOGRAPHY_TANWEEN'), false);
});

test('normalizeBilingualEnglishTerms converts websites, social media, and spoken domains without touching Persian verbs', () => {
  const input =
    'در یوتیوب، اینستاگرام، تلگرام، واتس‌اپ، فیس‌بوک، تیک‌تاک، لینکدین و چت جی پی تی فعال است. آدرس گوگل دات کام است و روی تصویر زوم کنید.';
  const out = normalizeBilingualEnglishTerms(input);
  assert.match(out, /YouTube/);
  assert.match(out, /Instagram/);
  assert.match(out, /Telegram/);
  assert.match(out, /WhatsApp/);
  assert.match(out, /Facebook/);
  assert.match(out, /TikTok/);
  assert.match(out, /LinkedIn/);
  assert.match(out, /ChatGPT/);
  assert.match(out, /Google\.com/);
  assert.match(out, /زوم کنید/);
});

test('extractBridgeErrorMessage preserves Tauri plain-string Rust errors and handles fallbacks', () => {
  assert.equal(
    extractBridgeErrorMessage('خطا در پنجره 2 از 5: OOM', 'خطای عمومی'),
    'خطا در پنجره 2 از 5: OOM',
  );
  assert.equal(
    extractBridgeErrorMessage(new Error('network timeout'), 'خطای عمومی'),
    'network timeout',
  );
  assert.equal(
    extractBridgeErrorMessage({ message: 'bad wav header' }, 'خطای عمومی'),
    'bad wav header',
  );
  assert.equal(extractBridgeErrorMessage('   ', 'خطای عمومی'), 'خطای عمومی');
  assert.equal(extractBridgeErrorMessage(null, 'خطای عمومی'), 'خطای عمومی');
});

test('v0.4.9 text rule regressions: Persian decimals, میدون/میگو nouns, calendar years, and word percentages', () => {
  const opts: TranscriptionOptions = {
    timestampPlacement: 'none',
    timestampCadence: 'speaker_change',
    applyPersianNumbers: true,
    thousandsSeparator: '،',
    applyPersianOrthography: true,
    applyPersianTanween: true,
    removeExclamationMarks: true,
    insertSilenceMarkers: true,
    autoSplitLongParagraphs: true,
  };
  const check = (input: string) =>
    applyRulesToSegments([{ id: 'r1', startSec: 0, endSec: 5, speaker: 'گوینده', text: input }], opts)[0].text;

  assert.equal(check('۳.۵ درصد'), '۳٫۵ درصد');
  assert.equal(check('3.5 درصد'), '۳٫۵ درصد');
  assert.equal(check('۵ درصد'), '۵ درصد');
  assert.equal(check('5 درصد'), '۵ درصد');
  assert.equal(check('۵٪'), '۵ درصد');
  assert.equal(check('میدون و میگو'), 'میدون و میگو');
  assert.equal(check('میدونی چی میگوید'), 'می‌دونی چی می‌گویید'.replace('می‌گویید', 'می‌گوید'));
  assert.equal(check('سال ۱۴۰۵'), 'سال ۱۴۰۵');
  assert.equal(check('در ۱۴۰۵ اتفاق افتاد.'), 'در ۱۴۰۵ اتفاق افتاد.');
  assert.equal(check('قیمت ۱۴۵۰ تومان و ۲۵۰۰۰ تومان است.'), 'قیمت ۱،۴۵۰ تومان و ۲۵،۰۰۰ تومان است.');
});

test('v0.4.9 model catalog entries all carry valid 64-character SHA-256 checksums', () => {
  for (const model of PERSIAN_MODEL_CATALOG) {
    assert.match(
      model.sha256,
      /^[0-9a-f]{64}$/,
      `Model ${model.id} must have a valid 64-char hex SHA-256`,
    );
  }
});
