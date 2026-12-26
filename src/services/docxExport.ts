import { Document, Packer, Paragraph, TextRun } from 'docx';
import { formatTimestamp } from '../rules/gotranscript';
import type { TimestampPlacement, TranscriptSegment } from '../types/transcription';

/**
 * Generates a GoTranscript-compliant .docx file:
 * - Supports text-only (`none`), start timestamp (`[00:00:00] Speaker: text`),
 *   or start & end timestamps (`[00:00:00] Speaker: text [00:00:15]`)
 * - All speaker labels, start/end timestamps, and time tags ([pause 00:00:00], [inaudible 00:00:00]) are Bold
 * - Single space after speaker colon (no tabs)
 * - RTL Persian bidirectional paragraphs
 */
export async function exportTranscriptToDocxBlob(
  segments: TranscriptSegment[],
  timestampPlacement: TimestampPlacement = 'none',
): Promise<Blob> {
  const paragraphs: Paragraph[] = [];

  for (const seg of segments) {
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

    // Parse inline bold time-tagged tokens like [inaudible 00:00:00], [unintelligible 00:00:00], [pause 00:00:00], [00:00:00]
    const tagRegex =
      /(\[(?:(?:inaudible|unintelligible|pause|مکث|ناگویا|نامفهوم)\s+)?[0-9۰-۹]{1,2}:[0-9۰-۹]{2}(?::[0-9۰-۹]{2})?\]|\[pause\])/gi;
    const parts = seg.text.split(tagRegex);

    for (const part of parts) {
      if (!part) continue;
      const isTimeTag = tagRegex.test(part);
      tagRegex.lastIndex = 0;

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

    if (seg.pauseAfterSec && seg.pauseAfterSec > 10) {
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
