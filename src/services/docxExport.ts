import { Document, Packer, Paragraph, TextRun } from 'docx';
import { formatTimestamp } from '../rules/gotranscript';
import type { TranscriptSegment } from '../types/transcription';

/**
 * Generates a GoTranscript-compliant .docx file:
 * - Bold speaker label + colon + single space (no tabs)
 * - Bold bracketed timestamps [00:00:00], [inaudible 00:00:00], [unintelligible 00:00:00], [pause 00:00:00]
 * - Italicized works wrapped in *title* if marked
 * - RTL Persian bidirectional paragraphs
 */
export async function exportTranscriptToDocxBlob(
  segments: TranscriptSegment[],
): Promise<Blob> {
  const paragraphs: Paragraph[] = [];

  for (const seg of segments) {
    const runs: TextRun[] = [];

    // Bold speaker label + single space
    runs.push(
      new TextRun({
        text: `${seg.uncertainSpeaker ? '؟' : ''}${seg.speaker.trim()}: `,
        bold: true,
        font: 'Vazirmatn',
        size: 24,
        rightToLeft: true,
      }),
    );

    if (seg.hasTimestamp) {
      runs.push(
        new TextRun({
          text: `[${formatTimestamp(seg.startSec)}] `,
          bold: true,
          font: 'Vazirmatn',
          size: 24,
        }),
      );
    }

    // Parse inline bold time-tagged tags like [inaudible 00:00:00] or [unintelligible 00:00:00]
    const tagRegex = /(\[(?:inaudible|unintelligible|pause)\s+\d{2}:\d{2}:\d{2}\]|\[\d{2}:\d{2}:\d{2}\])/gi;
    const parts = seg.text.split(tagRegex);

    for (const part of parts) {
      if (!part) continue;
      const isTimeTag = tagRegex.test(part);
      tagRegex.lastIndex = 0;

      runs.push(
        new TextRun({
          text: part,
          bold: isTimeTag,
          font: 'Vazirmatn',
          size: 24,
          rightToLeft: !isTimeTag,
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
