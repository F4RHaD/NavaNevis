import { Document, Packer, Paragraph, TextRun } from 'docx';
import { formatTimestamp } from '../rules/gotranscript';
import type { TimestampPlacement, TranscriptSegment } from '../types/transcription';

const BOLD_TIME_TAG_RE =
  /(\[(?:(?:inaudible|unintelligible|pause|مکث|ناگویا|نامفهوم)\s+)?[0-9۰-۹]{1,2}:[0-9۰-۹]{2}(?::[0-9۰-۹]{2})?\]|\[pause\])/gi;

function buildTextRunsWithBoldTags(lineText: string): TextRun[] {
  const runs: TextRun[] = [];
  const parts = lineText.split(BOLD_TIME_TAG_RE);

  for (const part of parts) {
    if (!part) continue;
    const isTimeTag = BOLD_TIME_TAG_RE.test(part);
    BOLD_TIME_TAG_RE.lastIndex = 0;

    runs.push(
      new TextRun({
        text: part,
        bold: isTimeTag,
        boldComplexScript: isTimeTag,
        font: 'Vazirmatn',
        size: 24,
        rightToLeft: !isTimeTag,
      }),
    );
  }

  return runs;
}

/**
 * Generates a GoTranscript-compliant .docx file:
 * - Supports text-only (`none`), start timestamp (`[00:00:00] Speaker: text`),
 *   or start & end timestamps (`[00:00:00] Speaker: text [00:00:15]`)
 * - All speaker labels, start/end timestamps, and time tags ([pause 00:00:00], [inaudible 00:00:00]) are Bold
 * - Standalone newline [pause HH:MM:SS] lines export as dedicated bold GoTranscript pause paragraphs
 * - Single space after speaker colon (no tabs)
 * - RTL Persian bidirectional paragraphs
 */
export async function exportTranscriptToDocxBlob(
  segments: TranscriptSegment[],
  timestampPlacement: TimestampPlacement = 'none',
): Promise<Blob> {
  const paragraphs: Paragraph[] = [];

  for (const seg of segments) {
    const rawLines = seg.text.split(/\r?\n/);
    const mainLines: string[] = [];
    const trailingPauseLines: string[] = [];

    for (let li = 0; li < rawLines.length; li++) {
      const lineTrim = rawLines[li].trim();
      if (
        li > 0 &&
        /^\[pause(?:\s+[0-9۰-۹]{1,2}:[0-9۰-۹]{2}(?::[0-9۰-۹]{2})?)?\]$/i.test(lineTrim)
      ) {
        trailingPauseLines.push(lineTrim);
      } else {
        mainLines.push(rawLines[li]);
      }
    }

    const bodyText = mainLines.join(' ').trim();
    const runs: TextRun[] = [];

    const showStartTs =
      timestampPlacement === 'start_and_end' ||
      (timestampPlacement === 'start_before_speaker' && Boolean(seg.hasTimestamp));

    if (showStartTs) {
      runs.push(
        new TextRun({
          text: `[${formatTimestamp(seg.startSec)}] `,
          bold: true,
          boldComplexScript: true,
          font: 'Vazirmatn',
          size: 24,
        }),
      );
    }

    // Bold speaker label + single space
    runs.push(
      new TextRun({
        text: `${seg.uncertainSpeaker ? '؟' : ''}${seg.speaker.trim()}: `,
        bold: true,
        boldComplexScript: true,
        font: 'Vazirmatn',
        size: 24,
        rightToLeft: true,
      }),
    );

    runs.push(...buildTextRunsWithBoldTags(bodyText));

    if (timestampPlacement === 'start_and_end') {
      runs.push(
        new TextRun({
          text: ` [${formatTimestamp(seg.endSec)}]`,
          bold: true,
          boldComplexScript: true,
          font: 'Vazirmatn',
          size: 24,
        }),
      );
    }

    paragraphs.push(
      new Paragraph({
        bidirectional: true,
        spacing: { after: 200, line: 340 },
        children: runs,
      }),
    );

    for (const pauseLine of trailingPauseLines) {
      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          spacing: { after: 200 },
          children: [
            new TextRun({
              text: pauseLine,
              bold: true,
              boldComplexScript: true,
              font: 'Vazirmatn',
              size: 24,
            }),
          ],
        }),
      );
    }

    if (
      seg.pauseAfterSec &&
      seg.pauseAfterSec > 10 &&
      trailingPauseLines.length === 0 &&
      !seg.text.toLowerCase().includes('[pause')
    ) {
      paragraphs.push(
        new Paragraph({
          bidirectional: true,
          spacing: { after: 200 },
          children: [
            new TextRun({
              text: `[pause ${formatTimestamp(seg.endSec)}]`,
              bold: true,
              boldComplexScript: true,
              font: 'Vazirmatn',
              size: 24,
            }),
          ],
        }),
      );
    }
  }

  const doc = new Document({
    sections: [
      {
        properties: {},
        children: paragraphs,
      },
    ],
  });

  return Packer.toBlob(doc);
}
