import type { TranscriptSegment } from '../types/transcription';

export const SAMPLE_TRANSCRIPT_SEGMENTS: TranscriptSegment[] = [
  {
    id: 'seg-1',
    startSec: 0,
    endSec: 7,
    speaker: 'گوینده',
    text: 'سلام! امروز ساعت 5:30 درباره 3 پروژه جدید در تاریخ 1405/9/12 صحبت میکنیم.',
    hasTimestamp: true,
  },
  {
    id: 'seg-2',
    startSec: 7,
    endSec: 15,
    speaker: 'گوینده',
    text: 'بله، خانهٔ من نزدیک دفتر است و 25% از کارها با مبلغ 25000 تومان انجام شده و درختها هم سرسبز هستند.',
    hasTimestamp: true,
  },
  {
    id: 'seg-3',
    startSec: 28,
    endSec: 36,
    speaker: 'گوینده',
    text: 'ما 12 نفر بودیم [pause 00:00:02] و شبکه بی.بی.سی هم درباره این موضوع گزارش داد (خنده).',
    hasTimestamp: true,
    pauseAfterSec: 13,
  },
];
