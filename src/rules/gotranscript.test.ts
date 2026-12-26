import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyColloquialPersianRegister,
  applyFormalPersianRegister,
  applyGoTranscriptOrthography,
  applyPersianNumbersAndUnits,
  applyRulesToSegments,
  applyTransformToTextSelection,
  computeScrubbedTimestampSeconds,
  countWords,
  extractBasename,
  findSegmentForTime,
  formatTimestamp,
  isModelBinaryFilename,
  isSupportedMediaFilename,
  matchCatalogModel,
  renameSpeakerInSegments,
  splitSegmentAtCursor,
  validateDocumentCompliance,
} from './gotranscript';
import { PERSIAN_MODEL_CATALOG } from '../data/models';
import { exportTranscriptToDocxBlob } from '../services/docxExport';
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
    'C:\\Users\\Farhad\\AppData\\Local\\Transync\\models\\ggml-persian-v3-turbo.bin',
  );
  assert.equal(byName?.id, 'givia-whisper-v3-turbo-fa-f16');

  const custom = matchCatalogModel(PERSIAN_MODEL_CATALOG, 'C:\\models\\my-custom-whisper.bin', 'deadbeef');
  assert.equal(custom, null);
});

test('sanitizePersistedSettings preserves valid user choices including timestampPlacement and downloadConnections', () => {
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
  assert.equal(valid.options.applyPersianOrthography, true);

  const corrupt = sanitizePersistedSettings(
    { backend: 'invalid-gpu', downloadConnections: 99, seekStepSeconds: 99 },
    'givia-whisper-v3-turbo-fa-f16',
  );
  assert.equal(corrupt.backend, 'auto');
  assert.equal(corrupt.downloadConnections, 6);
  assert.equal(corrupt.seekStepSeconds, 5);
  assert.equal(corrupt.options.timestampPlacement, 'none');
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
    speaker: 'گوینده‌ی ۱',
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

  // Empty edge split returns null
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

  // Formal conversion on selection
  const spoken = 'اونا میگن اومدن ولی اونا همونجا موندن.';
  const fStart = 0;
  const fEnd = 'اونا میگن'.length;
  const fRes = applyTransformToTextSelection(spoken, fStart, fEnd, 'formal');
  assert.equal(fRes.changed, true);
  assert.match(fRes.nextText, /^آن‌ها می‌گویند اومدن/);

  // Empty selection makes zero changes
  const noSel = applyTransformToTextSelection(text, 4, 4, 'colloquial');
  assert.equal(noSel.changed, false);
  assert.equal(noSel.nextText, text);

  // Sanity check direct helpers preserve protected tokens
  assert.match(applyColloquialPersianRegister('یک برند معروف'), /یک برند معروف/);
  assert.equal(applyFormalPersianRegister('اونا میان.'), 'آن‌ها می‌آیند.');
  assert.equal(isSupportedMediaFilename('C:\\Audio\\podcast.MP3'), true);
  assert.equal(isSupportedMediaFilename('ggml-persian.bin'), false);
  assert.equal(isModelBinaryFilename('ggml-persian-v3-turbo.BIN'), true);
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
});

test('Orthography: fixes اینها/آنها and spaced ZWNJ without falsely splitting مینا or تنها', () => {
  const input = 'خانهٔ من خوب است! اینها و آنها به خانه مینا تنها می روند و درخت ها را دیدند و بهتر است "بیاید"';
  const result = applyGoTranscriptOrthography(input);
  assert.equal(result.includes('!'), false);
  assert.match(result, /خانه‌ی من/);
  assert.match(result, /این‌ها و آن‌ها/);
  assert.match(result, /مینا/);
  assert.match(result, /تنها/);
  assert.match(result, /می‌روند/);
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

test('applyRulesToSegments preserves long paragraphs without auto-slicing and respects TimestampPlacement modes', () => {
  const longText = Array.from({ length: 45 }, (_, i) => `جمله شماره ${i + 1} برای تست پاراگراف طولانی است.`).join(' ');
  const segments: TranscriptSegment[] = [
    { id: '1', startSec: 0, endSec: 4, speaker: 'گوینده‌ی ۱', text: longText },
    { id: '2', startSec: 18, endSec: 22, speaker: 'گوینده‌ی ۲', text: 'باشه 12 تا میارم.' },
  ];

  // Auto-split is disabled: output stays 2 segments and compliance highlights >500 chars
  const baseOptions: TranscriptionOptions = {
    timestampPlacement: 'start_and_end',
    timestampCadence: 'speaker_change',
    applyPersianNumbers: true,
    applyPersianOrthography: true,
    removeExclamationMarks: true,
    insertSilenceMarkers: true,
  };
  const out = applyRulesToSegments(segments, baseOptions);
  assert.equal(out.length, 2);
  assert.equal(out[0].hasTimestamp, true);
  assert.equal(out[1].hasTimestamp, true);
  assert.equal(out[0].pauseAfterSec, 14);
  assert.ok(countWords(out[0].text) > 100);

  const issues = validateDocumentCompliance(out);
  assert.ok(issues.some((i) => i.ruleCode === 'RULE_2_PARAGRAPH_LENGTH'));

  const noTsOut = applyRulesToSegments(segments, { ...baseOptions, timestampPlacement: 'none' });
  assert.equal(noTsOut[0].hasTimestamp, false);
  assert.equal(noTsOut[1].hasTimestamp, false);
});

test('exportTranscriptToDocxBlob creates valid DOCX output across timestamp placement modes', async () => {
  const segs: TranscriptSegment[] = [
    { id: 's1', startSec: 0, endSec: 8, speaker: 'گوینده‌ی ۱', text: 'سلام [inaudible 00:00:04] خوبی.', hasTimestamp: true, pauseAfterSec: 12 },
  ];
  const blobNone = await exportTranscriptToDocxBlob(segs, 'none');
  const blobBoth = await exportTranscriptToDocxBlob(segs, 'start_and_end');
  assert.ok(blobNone.size > 1000);
  assert.ok(blobBoth.size >= blobNone.size);
});
