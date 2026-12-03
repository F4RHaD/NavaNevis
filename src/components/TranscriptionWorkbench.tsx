import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileAudio,
  FileText,
  Music,
  Play,
  Pause,
  Plus,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import {
  applyRulesToSegments,
  computeScrubbedTimestampSeconds,
  formatTimestamp,
  renderTranscriptAsPlainText,
  renderTranscriptAsSrt,
  validateDocumentCompliance,
} from '../rules/gotranscript';
import { exportTranscriptToDocxBlob } from '../services/docxExport';
import { isTauriDesktop, transcribeMediaFile } from '../services/desktopBridge';
import type {
  ComputeBackend,
  ModelSpec,
  TimestampCadence,
  TranscriptSegment,
  TranscriptionOptions,
  VerbatimMode,
} from '../types/transcription';

interface Props {
  segments: TranscriptSegment[];
  setSegments: React.Dispatch<React.SetStateAction<TranscriptSegment[]>>;
  options: TranscriptionOptions;
  setOptions: React.Dispatch<React.SetStateAction<TranscriptionOptions>>;
  selectedModel: ModelSpec;
  backend: ComputeBackend;
}

const QUICK_TAGS = [
  { label: 'ناگویا (Ctrl+K)', build: (t: number) => `[inaudible ${formatTimestamp(t)}]` },
  { label: 'نامفهوم (Ctrl+L)', build: (t: number) => `[unintelligible ${formatTimestamp(t)}]` },
  { label: 'مکث >۱۰ثانیه', build: (t: number) => `[pause ${formatTimestamp(t)}]` },
  { label: 'سکوت ۴–۱۰ثانیه', build: () => '[سکوت]' },
  { label: 'می‌خندد', build: () => '[می‌خندد]' },
  { label: 'خنده جمع', build: () => '[خنده]' },
  { label: 'سروصدای محیط', build: () => '[سروصدای محیط]' },
  { label: 'صحبت هم‌زمان', build: () => '[صحبت هم‌زمان]' },
  { label: 'قطع صدا', build: () => '[قطع صدا]' },
];

export const TranscriptionWorkbench: React.FC<Props> = ({
  segments,
  setSegments,
  options,
  setOptions,
  selectedModel,
  backend,
}) => {
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaName, setMediaName] = useState<string>('');
  const [isVideo, setIsVideo] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [activeSegId, setActiveSegId] = useState<string | null>(segments[0]?.id ?? null);
  const [renameFrom, setRenameFrom] = useState('');
  const [renameTo, setRenameTo] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [scrubbingSegId, setScrubbingSegId] = useState<string | null>(null);

  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const textareasRef = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const suppressTimestampClickRef = useRef<string | null>(null);

  const complianceIssues = useMemo(() => validateDocumentCompliance(segments), [segments]);
  const uniqueSpeakers = useMemo(
    () => Array.from(new Set(segments.map((s) => s.speaker.trim()).filter(Boolean))),
    [segments],
  );

  useEffect(() => {
    if (!renameFrom && uniqueSpeakers.length > 0) {
      setRenameFrom(uniqueSpeakers[0]);
    }
  }, [uniqueSpeakers, renameFrom]);

  useEffect(() => {
    return () => {
      if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    };
  }, [mediaUrl]);

  const insertTagIntoActiveSegment = (tagText: string) => {
    const targetId = activeSegId || segments[0]?.id;
    if (!targetId) return;
    const el = textareasRef.current[targetId];

    setSegments((prev) =>
      prev.map((seg) => {
        if (seg.id !== targetId) return seg;
        if (el && typeof el.selectionStart === 'number') {
          const start = el.selectionStart;
          const end = el.selectionEnd;
          const next = `${seg.text.slice(0, start)} ${tagText} ${seg.text.slice(end)}`.replace(/\s{2,}/g, ' ').trim();
          return { ...seg, text: next };
        }
        return { ...seg, text: `${seg.text} ${tagText}`.trim() };
      }),
    );
  };

  // Global GoTranscript shortcuts: Ctrl+K -> [inaudible 00:00:00], Ctrl+L -> [unintelligible 00:00:00]
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        insertTagIntoActiveSegment(`[inaudible ${formatTimestamp(currentTime)}]`);
      } else if (key === 'l') {
        e.preventDefault();
        insertTagIntoActiveSegment(`[unintelligible ${formatTimestamp(currentTime)}]`);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);

    const url = URL.createObjectURL(file);
    setMediaUrl(url);
    setMediaName(file.name);
    setIsVideo(file.type.startsWith('video/') || /\.(mp4|mkv|webm|mov|avi)$/i.test(file.name));
    setCurrentTime(0);
    setIsPlaying(false);
    setStatusMessage(`فایل «${file.name}» برای پخش و بازبینی آماده شد.`);

    // If running inside Tauri desktop, file.path or dialog path can trigger Whisper
    const desktopPath = (file as File & { path?: string }).path;
    if (isTauriDesktop() && desktopPath) {
      try {
        setIsTranscribing(true);
        const rawSegments = await transcribeMediaFile({
          filePath: desktopPath,
          modelId: selectedModel.filename,
          backend,
          language: 'fa',
        });
        const formatted = applyRulesToSegments(rawSegments, options);
        setSegments(formatted);
        setStatusMessage(`تبدیل گفتار با مدل ${selectedModel.name} انجام شد (${formatted.length} بند).`);
      } catch (err) {
        setStatusMessage(err instanceof Error ? err.message : 'خطا در تبدیل فایل');
      } finally {
        setIsTranscribing(false);
      }
    }
  };

  const seekTo = (seconds: number) => {
    setCurrentTime(seconds);
    if (mediaRef.current) {
      mediaRef.current.currentTime = seconds;
      void mediaRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
    }
  };

  const updateSegmentStartSec = (segId: string, nextStart: number) => {
    setSegments((prev) =>
      prev.map((item) => {
        if (item.id !== segId) return item;
        const segDuration = Math.max(0.5, item.endSec - item.startSec);
        return {
          ...item,
          startSec: nextStart,
          endSec: Number((nextStart + segDuration).toFixed(2)),
        };
      }),
    );
    if (mediaRef.current) {
      mediaRef.current.currentTime = nextStart;
      setCurrentTime(nextStart);
    }
  };

  const handleTimestampPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    seg: TranscriptSegment,
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();

    const startX = e.clientX;
    const initialSec = seg.startSec;
    let didDrag = false;
    const prevBodyCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;

    const onPointerMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      if (!didDrag && Math.abs(dx) < 4) return;
      if (!didDrag) {
        didDrag = true;
        setScrubbingSegId(seg.id);
        setActiveSegId(seg.id);
        document.body.style.cursor = 'ew-resize';
        document.body.style.userSelect = 'none';
      }
      const nextStart = computeScrubbedTimestampSeconds(initialSec, dx, {
        shiftKey: moveEvent.shiftKey,
        maxDuration: duration > 0 ? duration : undefined,
      });
      updateSegmentStartSec(seg.id, nextStart);
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      document.body.style.cursor = prevBodyCursor;
      document.body.style.userSelect = prevUserSelect;
      setScrubbingSegId(null);
      if (didDrag) {
        suppressTimestampClickRef.current = seg.id;
        window.setTimeout(() => {
          if (suppressTimestampClickRef.current === seg.id) {
            suppressTimestampClickRef.current = null;
          }
        }, 0);
      }
    };

    const onPointerUp = () => cleanup();

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  };

  const togglePlay = () => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  const handleApplyRules = () => {
    setSegments((prev) => applyRulesToSegments(prev, options));
    setStatusMessage('قواعد شیوه‌نامه GoTranscript (اعداد، درصد، نیم‌فاصله، زمان‌نما و پاراگراف ۵۰۰ کاراکتری) اعمال شد.');
  };

  const handleGlobalSpeakerRename = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameFrom.trim() || !renameTo.trim()) return;
    setSegments((prev) =>
      prev.map((seg) =>
        seg.speaker.trim() === renameFrom.trim() ? { ...seg, speaker: renameTo.trim() } : seg,
      ),
    );
    setRenameFrom(renameTo.trim());
    setRenameTo('');
    setStatusMessage(`نام گوینده در تمام بندها به «${renameTo.trim()}» تغییر یافت.`);
  };

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportDocx = async () => {
    const blob = await exportTranscriptToDocxBlob(segments);
    const base = mediaName ? mediaName.replace(/\.[^.]+$/, '') : 'navanevis-transcript';
    triggerDownload(blob, `${base}.docx`);
    setStatusMessage('فایل DOCX استاندارد GoTranscript آماده و ذخیره شد.');
  };

  const handleExportTxt = () => {
    const txt = renderTranscriptAsPlainText(segments);
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const base = mediaName ? mediaName.replace(/\.[^.]+$/, '') : 'navanevis-transcript';
    triggerDownload(blob, `${base}.txt`);
  };

  const handleExportSrt = () => {
    const srt = renderTranscriptAsSrt(segments);
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const base = mediaName ? mediaName.replace(/\.[^.]+$/, '') : 'navanevis-transcript';
    triggerDownload(blob, `${base}.srt`);
  };

  const addEmptySegment = () => {
    const last = segments[segments.length - 1];
    const start = last ? last.endSec : currentTime;
    const newSeg: TranscriptSegment = {
      id: `seg-${Date.now()}`,
      startSec: start,
      endSec: start + 5,
      speaker: last?.speaker || 'گوینده‌ی ۱',
      text: '',
      hasTimestamp: options.timestampCadence !== 'none',
    };
    setSegments((prev) => [...prev, newSeg]);
    setActiveSegId(newSeg.id);
  };

  const totalChars = segments.reduce((acc, s) => acc + s.text.length, 0);

  return (
    <div className="space-y-6">
      {/* Media Loader & Rules Control Surface */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0">
              <FileAudio className="w-4 h-4" />
              <span>انتخاب فایل صوتی یا تصویری</span>
              <input
                type="file"
                accept="audio/*,video/*,.mkv,.mp4,.mp3,.wav,.m4a,.ogg,.webm"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>

            <button
              type="button"
              onClick={handleApplyRules}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-zinc-900 dark:text-zinc-100 text-sm font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>اعمال قواعد شیوه‌نامه</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportDocx}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-zinc-200 text-sm font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              <span>خروجی DOCX</span>
            </button>
            <button
              type="button"
              onClick={handleExportTxt}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
            >
              <FileText className="w-4 h-4" />
              <span>TXT</span>
            </button>
            <button
              type="button"
              onClick={handleExportSrt}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
            >
              <span>SRT</span>
            </button>
          </div>
        </div>

        {/* Transcription Rule Options Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
              سبک ترانویسی (نوع متن)
            </label>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-800">
              {(['clean', 'full'] as VerbatimMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setOptions((o) => ({ ...o, verbatimMode: mode }))}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    options.verbatimMode === mode
                      ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-sm'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  {mode === 'clean' ? 'تروتمیز (Clean)' : 'تمام‌وکمال (Full)'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="cadence-select"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5"
            >
              تناوب زمان‌نما (Timestamp)
            </label>
            <select
              id="cadence-select"
              value={options.timestampCadence}
              onChange={(e) =>
                setOptions((o) => ({ ...o, timestampCadence: e.target.value as TimestampCadence }))
              }
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100"
            >
              <option value="speaker_change">موقع تغییر گوینده</option>
              <option value="every_10s">هر ۱۰ ثانیه</option>
              <option value="every_30s">هر ۳۰ ثانیه</option>
              <option value="every_2m">هر ۲ دقیقه</option>
              <option value="none">بدون زمان‌نما</option>
            </select>
          </div>

          <div className="lg:col-span-2 flex flex-wrap items-center gap-x-5 gap-y-2 pt-4 lg:pt-5">
            <label className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={options.applyPersianNumbers}
                onChange={(e) => setOptions((o) => ({ ...o, applyPersianNumbers: e.target.checked }))}
                className="rounded border-zinc-300 text-blue-600"
              />
              <span>اعداد زیر ۱۰ حروفی و درصد</span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={options.applyPersianOrthography}
                onChange={(e) =>
                  setOptions((o) => ({ ...o, applyPersianOrthography: e.target.checked }))
                }
                className="rounded border-zinc-300 text-blue-600"
              />
              <span>نیم‌فاصله و املای «هی»</span>
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={options.enforceMaxParagraphLength}
                onChange={(e) =>
                  setOptions((o) => ({ ...o, enforceMaxParagraphLength: e.target.checked }))
                }
                className="rounded border-zinc-300 text-blue-600"
              />
              <span>شکستن پاراگراف ۵۰۰ نویسه‌ای</span>
            </label>
          </div>
        </div>

        {/* Media Player Bar */}
        {mediaUrl && (
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/60 p-4 space-y-3">
            {isVideo ? (
              <video
                ref={mediaRef as React.RefObject<HTMLVideoElement>}
                src={mediaUrl}
                controls
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                className="w-full max-h-64 rounded-lg bg-black"
              />
            ) : (
              <audio
                ref={mediaRef as React.RefObject<HTMLAudioElement>}
                src={mediaUrl}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                className="hidden"
              />
            )}

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'توقف پخش' : 'شروع پخش'}
                className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-blue-600 hover:bg-blue-700 text-white shrink-0"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>

              <div className="flex-1 min-w-[200px]">
                <input
                  type="range"
                  min={0}
                  max={duration || 100}
                  step={0.2}
                  value={currentTime}
                  onChange={(e) => seekTo(Number(e.target.value))}
                  aria-label="نوار زمان پخش"
                  className="w-full accent-blue-600"
                />
              </div>

              <div className="font-mono text-xs text-zinc-600 dark:text-zinc-400 tabular-nums shrink-0" dir="ltr">
                {formatTimestamp(currentTime)} / {formatTimestamp(duration)}
              </div>
            </div>
          </div>
        )}

        {statusMessage && (
          <div className="flex items-center justify-between gap-3 rounded-lg bg-zinc-100 dark:bg-zinc-800 px-3.5 py-2 text-xs text-zinc-700 dark:text-zinc-300">
            <span>{isTranscribing ? 'در حال تبدیل گفتار به متن...' : statusMessage}</span>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
            >
              بستن
            </button>
          </div>
        )}
      </section>

      {/* Main Editor + Review Sidebar Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Transcript Segments Editor */}
        <section className="xl:col-span-8 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800 pb-3">
            <div>
              <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                ویرایشگر بازبینی انسانی
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                {segments.length} بند · {totalChars} نویسه · میانبرها: Ctrl+K (ناگویا) و Ctrl+L (نامفهوم)
              </p>
            </div>
            <button
              type="button"
              onClick={addEmptySegment}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>افزودن بند جدید</span>
            </button>
          </div>

          {/* Quick Tag Insertion Strip */}
          <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-zinc-100 dark:border-zinc-800">
            {QUICK_TAGS.map((tag) => (
              <button
                key={tag.label}
                type="button"
                onClick={() => insertTagIntoActiveSegment(tag.build(currentTime))}
                className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/70 hover:bg-blue-50 dark:hover:bg-blue-950/40 hover:border-blue-300 dark:hover:border-blue-800 text-xs text-zinc-700 dark:text-zinc-300 transition-colors whitespace-nowrap"
              >
                {tag.label}
              </button>
            ))}
          </div>

          {/* Segment Rows */}
          {segments.length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                هنوز متنی در میز کار وجود ندارد. یک فایل انتخاب کنید یا بند جدید اضافه کنید.
              </p>
              <button
                type="button"
                onClick={addEmptySegment}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium"
              >
                <Plus className="w-4 h-4" />
                <span>شروع نگارش دستی</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {segments.map((seg) => {
                const isOver500 = !seg.isLyrics && seg.text.length > 500;
                const isActive = activeSegId === seg.id;
                return (
                  <div
                    key={seg.id}
                    onClick={() => setActiveSegId(seg.id)}
                    className={`py-4 px-3 -mx-3 rounded-lg transition-colors ${
                      isActive ? 'bg-zinc-50 dark:bg-zinc-800/50' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onPointerDown={(e) => handleTimestampPointerDown(e, seg)}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (suppressTimestampClickRef.current === seg.id) {
                              suppressTimestampClickRef.current = null;
                              return;
                            }
                            seekTo(seg.startSec);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                              e.preventDefault();
                              const step = e.shiftKey ? 5 : 1;
                              const delta = e.key === 'ArrowRight' ? step : -step;
                              const nextStart = Math.max(
                                0,
                                duration > 0 ? Math.min(duration, seg.startSec + delta) : seg.startSec + delta,
                              );
                              updateSegmentStartSec(seg.id, nextStart);
                            }
                          }}
                          title="کلیک: پرش پخش‌کننده به این زمان | درگ به چپ و راست: تنظیم دقیق زمان"
                          aria-label={`زمان بند ${seg.speaker}: ${formatTimestamp(seg.startSec)}`}
                          className={`font-mono text-xs tabular-nums cursor-ew-resize select-none transition-colors ${
                            scrubbingSegId === seg.id
                              ? 'text-blue-700 dark:text-blue-300 underline'
                              : 'text-blue-600 dark:text-blue-400 hover:underline'
                          }`}
                          dir="ltr"
                        >
                          [{formatTimestamp(seg.startSec)}]
                        </button>

                        <input
                          type="text"
                          value={seg.speaker}
                          onChange={(e) =>
                            setSegments((prev) =>
                              prev.map((item) =>
                                item.id === seg.id ? { ...item, speaker: e.target.value } : item,
                              ),
                            )
                          }
                          aria-label="نام گوینده"
                          className="w-36 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-xs font-bold text-zinc-900 dark:text-zinc-100"
                        />

                        <label className="inline-flex items-center gap-1 text-xs text-zinc-500 dark:text-zinc-400 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(seg.uncertainSpeaker)}
                            onChange={(e) =>
                              setSegments((prev) =>
                                prev.map((item) =>
                                  item.id === seg.id
                                    ? { ...item, uncertainSpeaker: e.target.checked }
                                    : item,
                                ),
                              )
                            }
                            className="rounded border-zinc-300"
                          />
                          <span>گوینده نامشخص (؟)</span>
                        </label>

                        <label className="inline-flex items-center gap-1 text-xs text-zinc-500 dark:text-zinc-400 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(seg.isLyrics)}
                            onChange={(e) =>
                              setSegments((prev) =>
                                prev.map((item) =>
                                  item.id === seg.id ? { ...item, isLyrics: e.target.checked } : item,
                                ),
                              )
                            }
                            className="rounded border-zinc-300"
                          />
                          <Music className="w-3 h-3" />
                          <span>ترانه</span>
                        </label>
                      </div>

                      <div className="flex items-center gap-3">
                        <span
                          className={`font-mono text-xs tabular-nums ${
                            isOver500
                              ? 'text-red-600 dark:text-red-400 font-semibold'
                              : 'text-zinc-400 dark:text-zinc-500'
                          }`}
                        >
                          {seg.text.length}/500
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSegments((prev) => prev.filter((item) => item.id !== seg.id))
                          }
                          aria-label={`حذف بند ${seg.speaker}`}
                          className="text-zinc-400 hover:text-red-600 dark:hover:text-red-400 p-1"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <textarea
                      ref={(el) => {
                        textareasRef.current[seg.id] = el;
                      }}
                      rows={Math.max(2, Math.ceil(seg.text.length / 85))}
                      value={seg.text}
                      onFocus={() => setActiveSegId(seg.id)}
                      onChange={(e) =>
                        setSegments((prev) =>
                          prev.map((item) =>
                            item.id === seg.id ? { ...item, text: e.target.value } : item,
                          ),
                        )
                      }
                      aria-label={`متن ${seg.speaker}`}
                      className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-sm leading-7 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                    />

                    {seg.pauseAfterSec && seg.pauseAfterSec > 10 && (
                      <div className="mt-2 font-mono text-xs font-bold text-zinc-600 dark:text-zinc-400" dir="ltr">
                        [pause {formatTimestamp(seg.endSec)}]
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Compliance & Speaker Tools Column */}
        <aside className="xl:col-span-4 space-y-5">
          {/* Speaker Batch Renamer */}
          <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-zinc-500" />
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                تغییر گروهی نام گوینده
              </h3>
            </div>
            <form onSubmit={handleGlobalSpeakerRename} className="space-y-2.5">
              <div>
                <label htmlFor="rename-from" className="block text-xs text-zinc-500 mb-1">
                  گوینده فعلی
                </label>
                <select
                  id="rename-from"
                  value={renameFrom}
                  onChange={(e) => setRenameFrom(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100"
                >
                  {uniqueSpeakers.map((sp) => (
                    <option key={sp} value={sp}>
                      {sp}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="rename-to" className="block text-xs text-zinc-500 mb-1">
                  نام یا نقش جدید (مثلاً شاهین یا مصاحبه‌شونده)
                </label>
                <input
                  id="rename-to"
                  type="text"
                  value={renameTo}
                  onChange={(e) => setRenameTo(e.target.value)}
                  placeholder="نام جدید..."
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2 px-3 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-medium hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-colors"
              >
                اعمال در تمام بندها
              </button>
            </form>
          </section>

          {/* Compliance Checker */}
          <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                بررسی انطباق با شیوه‌نامه
              </h3>
              <span className="font-mono text-xs text-zinc-500 tabular-nums">
                {complianceIssues.length} مورد
              </span>
            </div>

            {complianceIssues.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 px-3 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>تمام قواعد قطعی شیوه‌نامه در متن رعایت شده است.</span>
              </div>
            ) : (
              <ul className="space-y-2 max-h-80 overflow-y-auto">
                {complianceIssues.map((issue, idx) => (
                  <li key={`${issue.segmentId}-${issue.ruleCode}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSegId(issue.segmentId);
                        textareasRef.current[issue.segmentId]?.focus();
                      }}
                      className="w-full text-right rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-950/40 transition-colors flex items-start gap-2"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                      <span>{issue.message}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
};
