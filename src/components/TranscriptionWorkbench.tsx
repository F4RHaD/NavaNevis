import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  Copy,
  Download,
  FileAudio,
  FilePlus2,
  GitMerge,
  Info,
  Music,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Upload,
  Users,
  Wand2,
} from 'lucide-react';
import {
  applyRulesToSegments,
  applyTransformToTextSelection,
  coalesceWhisperSegmentsIntoParagraphs,
  computeScrubbedTimestampSeconds,
  countWords,
  extractBasename,
  findActiveWordIndex,
  findSegmentForTime,
  findWordTimingAtCharOffset,
  formatTimestamp,
  isModelBinaryFilename,
  isSupportedMediaFilename,
  mergeSegmentWithNext,
  renameSpeakerInSegments,
  resolveSegmentWordTimings,
  splitSegmentAtCursor,
  tokenizeDisplayText,
  validateDocumentCompliance,
} from '../rules/transcriptionRules';
import { exportTranscriptToDocxBlob } from '../services/docxExport';
import {
  extractBridgeErrorMessage,
  isTauriDesktop,
  listenTauriFileDrop,
  listenTranscriptionProgress,
  pickMediaFile,
  resolveMediaPlaybackSrc,
  saveExportFile,
  transcribeMediaFile,
} from '../services/desktopBridge';
import type {
  ComputeBackend,
  ModelSpec,
  TimestampPlacement,
  TranscriptSegment,
  TranscriptionOptions,
} from '../types/transcription';

interface Props {
  isSettingsOpen: boolean;
  segments: TranscriptSegment[];
  setSegments: React.Dispatch<React.SetStateAction<TranscriptSegment[]>>;
  options: TranscriptionOptions;
  selectedModel: ModelSpec;
  isSelectedModelInstalled: boolean;
  onOpenModels: () => void;
  onOpenStyleSettings: () => void;
  backend: ComputeBackend;
  transcriptionLanguage: string;
  onToggleTranscriptionLanguage: () => void;
  autoApplyRulesAfterTranscribe: boolean;
  seekStepSeconds: 3 | 5 | 10;
}

interface QuickTagDef {
  label: string;
  tooltip: string;
  ltr?: boolean;
  build: (t: number) => string;
}

const QUICK_TAGS: QuickTagDef[] = [
  {
    label: '[inaudible] (Ctrl+K)',
    tooltip: 'ناگویا — زمانی که به‌خاطر نویز، خراب بودن یا افت شدید صدا اصلاً شنیده نمی‌شود چه گفته شده است.',
    ltr: true,
    build: (t: number) => `[inaudible ${formatTimestamp(t)}]`,
  },
  {
    label: '[unintelligible] (Ctrl+L)',
    tooltip: 'نامفهوم — زمانی که صدا شنیده می‌شود اما به‌دلیل تندگویی، لهجه یا هم‌زمانی گفتار قابل تشخیص نیست.',
    ltr: true,
    build: (t: number) => `[unintelligible ${formatTimestamp(t)}]`,
  },
  {
    label: '[pause >10s]',
    tooltip: 'مکث بیش از ۱۰ ثانیه در گفتار (به‌صورت خودکار نیز پس از تبدیل درج می‌شود).',
    ltr: true,
    build: (t: number) => `[pause ${formatTimestamp(t)}]`,
  },
  {
    label: 'سکوت ۴–۱۰ثانیه',
    tooltip: 'درج برچسب سکوت میان‌جمله‌ای بین ۴ تا ۱۰ ثانیه.',
    build: () => '[سکوت]',
  },
  {
    label: 'می‌خندد',
    tooltip: 'خنده یک گوینده حین صحبت.',
    build: () => '[می‌خندد]',
  },
  {
    label: 'خنده جمع',
    tooltip: 'خنده دسته‌جمعی یا چند نفر هم‌زمان.',
    build: () => '[خنده]',
  },
  {
    label: 'سروصدای محیط',
    tooltip: 'صدای مزاحم محیطی یا پس‌زمینه خارج از گفتار.',
    build: () => '[سروصدای محیط]',
  },
  {
    label: 'صحبت هم‌زمان',
    tooltip: 'وقتی چند نفر هم‌زمان صحبت می‌کنند و تفکیک بخشی از کلام ممکن نیست.',
    build: () => '[صحبت هم‌زمان]',
  },
  {
    label: 'قطع صدا',
    tooltip: 'قطع شدن موقت صدا در فایل ضبط‌شده.',
    build: () => '[قطع صدا]',
  },
];

interface CaretSelectionSnapshot {
  segId: string;
  start: number;
  end: number;
}

interface DocumentLineProps {
  seg: TranscriptSegment;
  timestampPlacement: TimestampPlacement;
  isActive: boolean;
  isSynced: boolean;
  isScrubbing: boolean;
  playbackTimeSec: number | null;
  onSelectLineOnly: (seg: TranscriptSegment) => void;
  onSelectAndSyncLine: (seg: TranscriptSegment) => void;
  onSeekToWord: (seg: TranscriptSegment, wordStartSec: number) => void;
  onTextChange: (segId: string, nextText: string) => void;
  onCaretSync: (segId: string, el: HTMLTextAreaElement) => void;
  onTimestampPointerDown: (e: React.PointerEvent<HTMLButtonElement>, seg: TranscriptSegment) => void;
  onTimestampClick: (e: React.MouseEvent<HTMLButtonElement>, seg: TranscriptSegment) => void;
  onTimestampKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>, seg: TranscriptSegment) => void;
  registerRowRef: (segId: string, el: HTMLDivElement | null) => void;
  registerTextareaRef: (segId: string, el: HTMLTextAreaElement | null) => void;
}

const DocumentLineRow = React.memo<DocumentLineProps>(
  ({
    seg,
    timestampPlacement,
    isActive,
    isSynced,
    isScrubbing,
    playbackTimeSec,
    onSelectLineOnly,
    onSelectAndSyncLine,
    onSeekToWord,
    onTextChange,
    onCaretSync,
    onTimestampPointerDown,
    onTimestampClick,
    onTimestampKeyDown,
    registerRowRef,
    registerTextareaRef,
  }) => {
    const localTaRef = useRef<HTMLTextAreaElement | null>(null);

    useEffect(() => {
      const el = localTaRef.current;
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${Math.max(28, el.scrollHeight)}px`;
    }, [seg.text]);

    const isOver500 = !seg.isLyrics && seg.text.length > 500;
    const isStartBoldExport =
      timestampPlacement === 'start_and_end' ||
      (timestampPlacement === 'start_before_speaker' && Boolean(seg.hasTimestamp));

    const tokenized = useMemo(() => tokenizeDisplayText(seg.text), [seg.text]);
    const wordTimings = useMemo(() => resolveSegmentWordTimings(seg), [seg]);
    const activeWordIdx =
      playbackTimeSec !== null ? findActiveWordIndex(wordTimings, playbackTimeSec) : -1;

    return (
      <div
        ref={(el) => registerRowRef(seg.id, el)}
        data-seg-id={seg.id}
        data-synced={isSynced ? 'true' : 'false'}
        data-active={isActive ? 'true' : 'false'}
        data-over-limit={isOver500 ? 'true' : 'false'}
        onClick={() => onSelectAndSyncLine(seg)}
        className={`group px-4 py-3 border-r-4 transition-colors cursor-text ${
          isOver500
            ? 'border-red-500 bg-red-50/75 dark:bg-red-950/35'
            : isActive
              ? 'border-sky-500 bg-sky-500/[0.08] dark:bg-sky-500/[0.11]'
              : isSynced
                ? 'border-sky-400/70 bg-sky-50/50 dark:bg-sky-950/25'
                : 'border-transparent hover:bg-white/45 dark:hover:bg-white/[0.03]'
        }`}
      >
        <div className="flex flex-wrap sm:flex-nowrap items-start gap-2.5">
          {/* Timecode + Bold Speaker Lead */}
          <div className="flex items-center gap-2 shrink-0 pt-1 select-none">
            <button
              type="button"
              onPointerDown={(e) => onTimestampPointerDown(e, seg)}
              onClick={(e) => onTimestampClick(e, seg)}
              onKeyDown={(e) => onTimestampKeyDown(e, seg)}
              title={
                isStartBoldExport
                  ? 'زمان‌نمای شروع (در DOCX با قالب Bold درج می‌شود) — کلیک: پخش | درگ: تنظیم زمان'
                  : 'زمان‌نمای همگام‌سازی صوت (در حالت «فقط متن» داخل DOCX چاپ نمی‌شود)'
              }
              aria-label={`زمان بند ${seg.speaker}: ${formatTimestamp(seg.startSec)}`}
              className={`tabular-nums text-xs font-bold cursor-ew-resize select-none transition-colors ${
                isScrubbing
                  ? 'text-sky-700 dark:text-sky-300 underline'
                  : isStartBoldExport
                    ? 'text-sky-700 dark:text-sky-300 hover:underline'
                    : 'text-slate-600 dark:text-zinc-300 hover:text-sky-600 dark:hover:text-sky-400'
              }`}
              dir="ltr"
            >
              [{formatTimestamp(seg.startSec)}]
            </button>

            <span
              className={`text-xs font-bold whitespace-nowrap ${
                seg.uncertainSpeaker
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-slate-900 dark:text-zinc-100'
              }`}
            >
              {seg.uncertainSpeaker ? '؟' : ''}
              {seg.speaker}:
            </span>
          </div>

          {/* Always-Editable Textarea Layered Over Word-Highlight Mirror Backdrop */}
          <div className="flex-1 min-w-0">
            <div className="flex items-start gap-2">
              <div className="grid flex-1 min-w-0">
                <div
                  aria-hidden="true"
                  className="col-start-1 row-start-1 w-full text-sm leading-7 text-transparent whitespace-pre-wrap break-words [overflow-wrap:anywhere] select-none pointer-events-none"
                >
                  {tokenized.tokens.map((tok, idx) => {
                    if (tok.kind === 'space') {
                      return <React.Fragment key={idx}>{tok.text}</React.Fragment>;
                    }
                    if (tok.kind === 'tag') {
                      return (
                        <span
                          key={idx}
                          className="bg-sky-500/15 dark:bg-sky-400/20 rounded-sm [box-decoration-clone]"
                        >
                          {tok.text}
                        </span>
                      );
                    }

                    const wIdx = tok.wordIndex ?? -1;
                    const isWordActive = wIdx >= 0 && wIdx === activeWordIdx;
                    return (
                      <span
                        key={idx}
                        data-word-idx={wIdx}
                        data-word-active={isWordActive ? 'true' : 'false'}
                        className={
                          isWordActive
                            ? 'bg-amber-300/85 dark:bg-amber-400/40 rounded-sm [box-decoration-clone]'
                            : undefined
                        }
                      >
                        {tok.text}
                      </span>
                    );
                  })}
                  {seg.text.endsWith('\n') ? ' ' : null}
                </div>

                <textarea
                  ref={(el) => {
                    localTaRef.current = el;
                    registerTextareaRef(seg.id, el);
                  }}
                  rows={1}
                  value={seg.text}
                  placeholder="برای نوشتن متن این بند اینجا تایپ کنید..."
                  onFocus={(e) => {
                    onSelectLineOnly(seg);
                    onCaretSync(seg.id, e.currentTarget);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCaretSync(seg.id, e.currentTarget);
                    const selStart = e.currentTarget.selectionStart ?? 0;
                    const selEnd = e.currentTarget.selectionEnd ?? 0;
                    if (selStart !== selEnd) {
                      onSelectLineOnly(seg);
                      return;
                    }
                    const hit = findWordTimingAtCharOffset(seg.text, wordTimings, selStart);
                    if (hit) {
                      onSeekToWord(seg, hit.timing.startSec);
                    } else {
                      onSelectAndSyncLine(seg);
                    }
                  }}
                  onKeyUp={(e) => onCaretSync(seg.id, e.currentTarget)}
                  onSelect={(e) => onCaretSync(seg.id, e.currentTarget)}
                  onChange={(e) => {
                    onTextChange(seg.id, e.target.value);
                    onCaretSync(seg.id, e.currentTarget);
                  }}
                  aria-label={`متن ${seg.speaker}`}
                  className="col-start-1 row-start-1 relative z-10 w-full resize-none overflow-hidden bg-transparent border-0 p-0 text-sm leading-7 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 whitespace-pre-wrap break-words [overflow-wrap:anywhere] focus:outline-none selection:bg-sky-500/25"
                />
              </div>

              {timestampPlacement === 'start_and_end' && (
                <span
                  className="tabular-nums text-xs font-bold text-sky-700 dark:text-sky-300 shrink-0 pt-1 select-none"
                  dir="ltr"
                >
                  [{formatTimestamp(seg.endSec)}]
                </span>
              )}
            </div>

            {isOver500 && (
              <div className="flex flex-wrap items-center gap-3 mt-1.5">
                <span className="text-[11px] font-semibold text-red-600 dark:text-red-400 tabular-nums">
                  {seg.text.length}/500 نویسه ({countWords(seg.text)} واژه) — طولانی است؛ مکان‌نما را وسط متن بگذارید و «تقسیم بند» را بزنید
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  },
);
DocumentLineRow.displayName = 'DocumentLineRow';

export const TranscriptionWorkbench: React.FC<Props> = ({
  isSettingsOpen,
  segments,
  setSegments,
  options,
  selectedModel,
  isSelectedModelInstalled,
  onOpenModels,
  onOpenStyleSettings,
  backend,
  transcriptionLanguage,
  onToggleTranscriptionLanguage,
  autoApplyRulesAfterTranscribe,
  seekStepSeconds,
}) => {
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaIsObjectUrl, setMediaIsObjectUrl] = useState(false);
  const [mediaPath, setMediaPath] = useState<string | null>(null);
  const [mediaName, setMediaName] = useState<string>('');
  const [isVideo, setIsVideo] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [autoFollowAudio, setAutoFollowAudio] = useState(true);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const [activeSegId, setActiveSegId] = useState<string | null>(segments[0]?.id ?? null);
  const [syncedSegId, setSyncedSegId] = useState<string | null>(segments[0]?.id ?? null);
  const [hasTranscribedCurrentFile, setHasTranscribedCurrentFile] = useState(false);
  const [hasAppliedRules, setHasAppliedRules] = useState(false);
  const [hasExportedCurrentFile, setHasExportedCurrentFile] = useState(false);
  const [renameFrom, setRenameFrom] = useState('');
  const [renameTo, setRenameTo] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<{
    title: string;
    detail: string;
    context: string;
    hint?: string;
    copied?: boolean;
  } | null>(null);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [showRetranscribeConfirm, setShowRetranscribeConfirm] = useState(false);
  const [progressInfo, setProgressInfo] = useState<{ percent: number; message: string } | null>(
    null,
  );
  const [scrubbingSegId, setScrubbingSegId] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<TranscriptSegment[][]>([]);
  const browserFileInputRef = useRef<HTMLInputElement | null>(null);

  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const textareasRef = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const suppressTimestampClickRef = useRef<string | null>(null);
  const isTypingRef = useRef(false);
  const caretSnapshotRef = useRef<CaretSelectionSnapshot | null>(null);

  const complianceIssues = useMemo(() => validateDocumentCompliance(segments), [segments]);
  const uniqueSpeakers = useMemo(
    () => Array.from(new Set(segments.map((s) => s.speaker.trim()).filter(Boolean))),
    [segments],
  );
  const effectiveRenameFrom = useMemo(
    () => (uniqueSpeakers.includes(renameFrom) ? renameFrom : (uniqueSpeakers[0] ?? '')),
    [uniqueSpeakers, renameFrom],
  );
  const activeSegment = useMemo(
    () => segments.find((s) => s.id === activeSegId) ?? segments[0] ?? null,
    [segments, activeSegId],
  );
  const maxSegmentEndSec = useMemo(
    () => segments.reduce((max, s) => Math.max(max, s.endSec), 0),
    [segments],
  );
  const timelineDuration =
    Number.isFinite(duration) && duration > 0 ? duration : Math.max(30, maxSegmentEndSec);
  const overLimitCount = useMemo(
    () => segments.filter((s) => !s.isLyrics && s.text.length > 500).length,
    [segments],
  );

  useEffect(() => {
    return () => {
      if (mediaUrl && mediaIsObjectUrl) {
        URL.revokeObjectURL(mediaUrl);
      }
    };
  }, [mediaUrl, mediaIsObjectUrl]);

  useEffect(() => {
    if (mediaRef.current) {
      mediaRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, mediaUrl]);

  // Smooth 60fps playback clock so word highlighting never trails behind fast Persian speech
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const el = mediaRef.current;
      if (el && !el.paused) {
        const t = el.currentTime;
        setCurrentTime(t);
        rafId = window.requestAnimationFrame(tick);
      }
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    listenTranscriptionProgress((payload) => {
      setProgressInfo({ percent: payload.percent, message: payload.message });
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleCaretSync = useCallback((segId: string, el: HTMLTextAreaElement) => {
    caretSnapshotRef.current = {
      segId,
      start: el.selectionStart ?? 0,
      end: el.selectionEnd ?? 0,
    };
  }, []);

  const pushUndoSnapshot = useCallback((snapshot: TranscriptSegment[]) => {
    setUndoStack((prev) => [...prev.slice(-14), snapshot.map((s) => ({ ...s }))]);
  }, []);

  const handleUndoLastChange = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setSegments(previous);
    setStatusMessage('تغییر قبلی لغو شد و متن به حالت قبل بازگشت.');
  };

  const insertTagIntoActiveSegment = useCallback(
    (tagText: string) => {
      const targetId = activeSegId || segments[0]?.id;
      if (!targetId) return;
      const el = textareasRef.current[targetId];
      const snap =
        caretSnapshotRef.current?.segId === targetId ? caretSnapshotRef.current : null;

      setSegments((prev) =>
        prev.map((seg) => {
          if (seg.id !== targetId) return seg;
          const start = el ? el.selectionStart : snap?.start ?? seg.text.length;
          const end = el ? el.selectionEnd : snap?.end ?? seg.text.length;
          if (typeof start === 'number' && typeof end === 'number') {
            const next = `${seg.text.slice(0, start)} ${tagText} ${seg.text.slice(end)}`
              .replace(/[^\S\n]{2,}/g, ' ')
              .trim();
            return { ...seg, text: next };
          }
          return { ...seg, text: `${seg.text} ${tagText}`.trim() };
        }),
      );
    },
    [activeSegId, segments, setSegments],
  );

  const syncAudioTimeToEditor = useCallback(
    (timeSec: number, shouldScroll: boolean) => {
      const matched = findSegmentForTime(segments, timeSec);
      if (!matched) return;
      setSyncedSegId(matched.id);
      if (shouldScroll && autoFollowAudio && !isTypingRef.current) {
        const rowEl = rowRefs.current[matched.id];
        if (rowEl && typeof rowEl.scrollIntoView === 'function') {
          rowEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      }
    },
    [segments, autoFollowAudio],
  );

  const seekMedia = useCallback(
    (seconds: number, autoplay: boolean, forceScroll = false) => {
      const safe = Math.max(0, timelineDuration > 0 ? Math.min(timelineDuration, seconds) : seconds);
      setCurrentTime(safe);
      if (mediaRef.current) {
        mediaRef.current.currentTime = safe;
        if (autoplay) {
          void mediaRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
        }
      }
      syncAudioTimeToEditor(safe, forceScroll);
    },
    [timelineDuration, syncAudioTimeToEditor],
  );

  const togglePlay = useCallback(() => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      el.pause();
      setIsPlaying(false);
    }
  }, []);

  const stopMedia = useCallback(() => {
    const el = mediaRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    setIsPlaying(false);
    setCurrentTime(0);
    syncAudioTimeToEditor(0, true);
  }, [syncAudioTimeToEditor]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isSettingsOpen) return;

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        switch (e.key) {
          case 'F1':
            e.preventDefault();
            togglePlay();
            return;
          case 'F2':
            e.preventDefault();
            stopMedia();
            return;
          case 'F3':
            e.preventDefault();
            seekMedia(currentTime - seekStepSeconds, isPlaying, true);
            return;
          case 'F4':
            e.preventDefault();
            seekMedia(currentTime + seekStepSeconds, isPlaying, true);
            return;
          case 'F6':
            e.preventDefault();
            setPlaybackRate(0.5);
            return;
          case 'F7':
            e.preventDefault();
            setPlaybackRate(1);
            return;
          case 'F8':
            e.preventDefault();
            setPlaybackRate(1.5);
            return;
          case 'F9':
            e.preventDefault();
            setPlaybackRate(2);
            return;
          default:
            break;
        }
      }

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
  }, [
    isSettingsOpen,
    currentTime,
    isPlaying,
    seekStepSeconds,
    insertTagIntoActiveSegment,
    seekMedia,
    stopMedia,
    togglePlay,
  ]);

  const handleSelectLineOnly = useCallback((seg: TranscriptSegment) => {
    setActiveSegId(seg.id);
    setSyncedSegId(seg.id);
  }, []);

  const handleSelectAndSyncLine = useCallback((seg: TranscriptSegment) => {
    setActiveSegId(seg.id);
    setSyncedSegId(seg.id);
    setCurrentTime(seg.startSec);
    if (mediaRef.current) {
      mediaRef.current.currentTime = seg.startSec;
    }
  }, []);

  const handleSeekToWord = useCallback(
    (seg: TranscriptSegment, wordStartSec: number) => {
      setActiveSegId(seg.id);
      setSyncedSegId(seg.id);
      seekMedia(wordStartSec, Boolean(mediaUrl), false);
    },
    [seekMedia, mediaUrl],
  );

  const handleTextChange = useCallback(
    (segId: string, nextText: string) => {
      setSegments((prev) =>
        prev.map((item) => (item.id === segId ? { ...item, text: nextText } : item)),
      );
    },
    [setSegments],
  );

  const loadDesktopMedia = useCallback(
    (path: string, name: string) => {
      if (mediaUrl && mediaIsObjectUrl) URL.revokeObjectURL(mediaUrl);
      setMediaPath(path);
      setMediaName(name);
      setMediaUrl(resolveMediaPlaybackSrc(path));
      setMediaIsObjectUrl(false);
      setIsVideo(/\.(mp4|mkv|webm|mov|avi)$/i.test(name));
      setCurrentTime(0);
      setDuration(0);
      setIsPlaying(false);
      setProgressInfo(null);
      setHasTranscribedCurrentFile(false);
      setHasAppliedRules(false);
      setHasExportedCurrentFile(false);
      setStatusMessage(
        `فایل «${name}» بارگذاری شد. برای شروع روی «۲. شروع تبدیل» کلیک کنید.`,
      );
    },
    [mediaUrl, mediaIsObjectUrl],
  );

  const loadDesktopMediaRef = useRef(loadDesktopMedia);
  loadDesktopMediaRef.current = loadDesktopMedia;

  useEffect(() => {
    if (!isTauriDesktop() || isSettingsOpen) {
      setIsDraggingOver(false);
      return;
    }
    let unlisten: (() => void) | undefined;
    listenTauriFileDrop((payload) => {
      if (payload.type === 'enter' || payload.type === 'over') {
        setIsDraggingOver(true);
      } else if (payload.type === 'leave') {
        setIsDraggingOver(false);
      } else if (payload.type === 'drop') {
        setIsDraggingOver(false);
        const firstPath = payload.paths[0];
        if (!firstPath) return;
        const name = extractBasename(firstPath);
        if (isSupportedMediaFilename(name)) {
          loadDesktopMediaRef.current(firstPath, name);
        } else if (isModelBinaryFilename(name)) {
          setStatusMessage(
            `فایل «${name}» یک مدل Whisper است. تنظیمات (⚙️) ← «مدیریت مدل‌ها» را باز کنید و آن را آنجا رها کنید.`,
          );
        } else {
          setStatusMessage(
            `فرمت فایل «${name}» پشتیبانی نمی‌شود. لطفاً فایل صوتی یا تصویری (MP3، WAV، MP4، MKV...) بکشید.`,
          );
        }
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [isSettingsOpen]);

  const handleDesktopPickMedia = async () => {
    try {
      const picked = await pickMediaFile();
      if (!picked) return;
      loadDesktopMedia(picked.path, picked.name);
    } catch (err) {
      setStatusMessage(extractBridgeErrorMessage(err, 'خطا در انتخاب فایل'));
    }
  };

  const loadBrowserFile = (file: File) => {
    if (isModelBinaryFilename(file.name)) {
      setStatusMessage(
        `فایل «${file.name}» یک فایل مدل است. پنجره تنظیمات (⚙️) ← «مدیریت مدل‌ها» را باز کنید و آن را آنجا اضافه کنید.`,
      );
      return;
    }
    if (
      !file.type.startsWith('audio/') &&
      !file.type.startsWith('video/') &&
      !isSupportedMediaFilename(file.name)
    ) {
      setStatusMessage(
        `فرمت فایل «${file.name}» پشتیبانی نمی‌شود. لطفاً فایل صوتی یا تصویری رها کنید.`,
      );
      return;
    }

    if (mediaUrl && mediaIsObjectUrl) URL.revokeObjectURL(mediaUrl);

    const url = URL.createObjectURL(file);
    setMediaUrl(url);
    setMediaIsObjectUrl(true);
    setMediaPath(null);
    setMediaName(file.name);
    setIsVideo(file.type.startsWith('video/') || /\.(mp4|mkv|webm|mov|avi)$/i.test(file.name));
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    setProgressInfo(null);
    setHasTranscribedCurrentFile(false);
    setHasAppliedRules(false);
    setHasExportedCurrentFile(false);
    setStatusMessage(`فایل «${file.name}» برای پخش و همگام‌سازی آماده شد.`);
  };

  const handleBrowserFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    loadBrowserFile(file);
  };

  const handleBrowserDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (isTauriDesktop() || isSettingsOpen) return;
    e.preventDefault();
    e.stopPropagation();
    if (!isDraggingOver) setIsDraggingOver(true);
  };

  const handleBrowserDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (isTauriDesktop() || isSettingsOpen) return;
    e.preventDefault();
    e.stopPropagation();
    const related = e.relatedTarget as Node | null;
    if (!related || !e.currentTarget.contains(related)) {
      setIsDraggingOver(false);
    }
  };

  const handleBrowserDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (isTauriDesktop() || isSettingsOpen) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      loadBrowserFile(file);
    }
  };

  const runTranscriptionNow = async () => {
    setShowRetranscribeConfirm(false);
    try {
      setIsTranscribing(true);
      setProgressInfo({ percent: 5, message: 'در حال آماده‌سازی فایل صوتی...' });
      setStatusMessage(null);
      setErrorBanner(null);

      const rawSegments = await transcribeMediaFile({
        filePath: mediaPath!,
        modelId: selectedModel.filename,
        backend,
        language: transcriptionLanguage,
      });

      const coalesced = coalesceWhisperSegmentsIntoParagraphs(rawSegments, {
        insertSilenceMarkers: options.insertSilenceMarkers,
        autoSplitLongParagraphs: options.autoSplitLongParagraphs,
      });
      const formatted = autoApplyRulesAfterTranscribe
        ? applyRulesToSegments(coalesced, options, {
            bilingualEnglish: transcriptionLanguage === 'auto',
          })
        : coalesced;
      if (segments.length > 0) {
        pushUndoSnapshot(segments);
      }
      setSegments(formatted);
      setActiveSegId(formatted[0]?.id ?? null);
      setSyncedSegId(formatted[0]?.id ?? null);
      setHasTranscribedCurrentFile(true);
      setHasAppliedRules(autoApplyRulesAfterTranscribe);
      setHasExportedCurrentFile(false);
      setStatusMessage(
        `تبدیل گفتار با مدل ${selectedModel.name} تکمیل شد (${formatted.length} بند).`,
      );
    } catch (err) {
      const detail = extractBridgeErrorMessage(
        err,
        'خطای نامشخص در موتور تبدیل گفتار به متن رخ داد.',
      );
      const isGpuRelated = /vulkan|cuda|gpu|memory|vram|whisperstate/i.test(detail);
      const isBilingualPersianModel =
        transcriptionLanguage === 'auto' && selectedModel.repoId !== 'ggerganov/whisper.cpp';
      const hint = isGpuRelated
        ? 'پیشنهاد: از تنظیمات ← شتاب‌دهنده پردازش را روی CPU بگذارید یا برنامه را ببندید و دوباره باز کنید.'
        : isBilingualPersianModel
          ? 'پیشنهاد: مدل انتخاب‌شده اختصاصی فارسی است. برای حالت دوزبانه (FA/EN)، استفاده از مدل رسمی OpenAI (Large-v3-Turbo یا Large-v3) پایدارتر و دقیق‌تر است.'
          : undefined;
      const context = `مدل: ${selectedModel.name} | موتور: ${backend} | حالت: ${
        transcriptionLanguage === 'auto' ? 'دوزبانه FA/EN' : 'فارسی'
      }${mediaName ? ` | فایل: ${mediaName}` : ''}`;

      setErrorBanner({
        title: 'تبدیل گفتار به متن ناموفق بود',
        detail,
        context,
        hint,
      });
      setStatusMessage(null);
    } finally {
      setIsTranscribing(false);
      setProgressInfo(null);
    }
  };

  const handleStartTranscription = async () => {
    if (!mediaName && !mediaPath) {
      if (isTauriDesktop()) {
        await handleDesktopPickMedia();
      } else {
        setStatusMessage('ابتدا یک فایل صوتی یا تصویری انتخاب کنید یا بکشید.');
      }
      return;
    }

    if (!isTauriDesktop()) {
      setStatusMessage(
        'تبدیل آفلاین گفتار به متن با مدل Whisper در نسخه دسکتاپ Windows 11 اجرا می‌شود.',
      );
      return;
    }

    if (!isSelectedModelInstalled) {
      setStatusMessage(
        `مدل «${selectedModel.name}» هنوز نصب نشده است. از آیکن تنظیمات (⚙️) ← «مدیریت مدل‌ها» آن را نصب کنید.`,
      );
      onOpenModels();
      return;
    }

    if (!mediaPath) {
      setStatusMessage('لطفاً فایل را مجدداً وارد کنید.');
      return;
    }

    if (hasTranscribedCurrentFile || segments.length > 0) {
      setShowRetranscribeConfirm(true);
      return;
    }

    await runTranscriptionNow();
  };

  const updateSegmentStartSec = useCallback(
    (segId: string, nextStart: number) => {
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
      setCurrentTime(nextStart);
      if (mediaRef.current) {
        mediaRef.current.currentTime = nextStart;
      }
    },
    [setSegments],
  );

  const handleTimestampPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>, seg: TranscriptSegment) => {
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
          setSyncedSegId(seg.id);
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
    },
    [duration, updateSegmentStartSec],
  );

  const handleTimestampClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>, seg: TranscriptSegment) => {
      e.stopPropagation();
      if (suppressTimestampClickRef.current === seg.id) {
        suppressTimestampClickRef.current = null;
        return;
      }
      setActiveSegId(seg.id);
      seekMedia(seg.startSec, true, false);
    },
    [seekMedia],
  );

  const handleTimestampKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, seg: TranscriptSegment) => {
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
    },
    [duration, updateSegmentStartSec],
  );

  const registerRowRef = useCallback((segId: string, el: HTMLDivElement | null) => {
    rowRefs.current[segId] = el;
  }, []);

  const registerTextareaRef = useCallback((segId: string, el: HTMLTextAreaElement | null) => {
    textareasRef.current[segId] = el;
  }, []);

  const handleApplyRules = () => {
    const isBilingual = transcriptionLanguage === 'auto';
    pushUndoSnapshot(segments);
    setSegments((prev) =>
      applyRulesToSegments(prev, options, { bilingualEnglish: isBilingual }),
    );
    setHasAppliedRules(true);
    setStatusMessage(
      isBilingual
        ? 'قواعد نگارش (اعداد، درصد، نیم‌فاصله، تنوین و نام‌های انگلیسی سایت‌ها و شبکه‌های اجتماعی) اعمال شد.'
        : 'قواعد نگارش فارسی (اعداد، درصد، املای هی، نیم‌فاصله و تنوین) اعمال شد.',
    );
  };

  const handleResetWorkspaceForNextFile = () => {
    if (segments.length > 0) {
      pushUndoSnapshot(segments);
    }
    if (mediaRef.current) {
      mediaRef.current.pause();
    }
    if (mediaUrl && mediaIsObjectUrl) {
      URL.revokeObjectURL(mediaUrl);
    }
    setMediaUrl(null);
    setMediaIsObjectUrl(false);
    setMediaPath(null);
    setMediaName('');
    setIsVideo(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setProgressInfo(null);
    setSegments([]);
    setActiveSegId(null);
    setSyncedSegId(null);
    caretSnapshotRef.current = null;
    setHasTranscribedCurrentFile(false);
    setHasAppliedRules(false);
    setHasExportedCurrentFile(false);
    setErrorBanner(null);
    setStatusMessage('متن‌ها و فایل فعلی پاک شد؛ محیط برای فایل بعدی آماده است (برای بازیابی متن قبلی از Undo استفاده کنید).');
  };

  const handlePickFileTrigger = () => {
    if (isTauriDesktop()) {
      void handleDesktopPickMedia();
    } else {
      browserFileInputRef.current?.click();
    }
  };

  const handleSplitActiveParagraphAtCursor = () => {
    if (!activeSegment) return;
    const el = textareasRef.current[activeSegment.id];
    const snap =
      caretSnapshotRef.current?.segId === activeSegment.id ? caretSnapshotRef.current : null;
    const cursorPos = el ? el.selectionStart : snap?.start ?? Math.floor(activeSegment.text.length / 2);

    const parts = splitSegmentAtCursor(activeSegment, cursorPos);
    if (!parts) {
      setStatusMessage('برای تقسیم بند، مکان‌نما را داخل متن (بین دو کلمه یا دو جمله) قرار دهید.');
      return;
    }

    pushUndoSnapshot(segments);
    const [firstSeg, secondSeg] = parts;
    setSegments((prev) => {
      const idx = prev.findIndex((s) => s.id === activeSegment.id);
      if (idx < 0) return prev;
      const next = [...prev];
      next.splice(idx, 1, firstSeg, secondSeg);
      return next;
    });
    setActiveSegId(secondSeg.id);
    setSyncedSegId(secondSeg.id);
    setStatusMessage('بند در محل مکان‌نما به دو پاراگراف مجزا تقسیم شد.');
    window.setTimeout(() => {
      textareasRef.current[secondSeg.id]?.focus();
    }, 20);
  };

  const activeSegmentIndex = activeSegment
    ? segments.findIndex((s) => s.id === activeSegment.id)
    : -1;
  const canMergeActiveWithNext =
    activeSegmentIndex >= 0 && activeSegmentIndex < segments.length - 1;

  const handleMergeActiveWithNextParagraph = () => {
    if (!activeSegment || !canMergeActiveWithNext) return;
    const { nextSegments, mergedId } = mergeSegmentWithNext(segments, activeSegment.id);
    if (!mergedId) return;
    pushUndoSnapshot(segments);
    setSegments(nextSegments);
    setActiveSegId(mergedId);
    setSyncedSegId(mergedId);
    setStatusMessage('بند فعال با بند بعدی ادغام شد (برای لغو از Undo استفاده کنید).');
  };

  const handleApplySelectionTone = (mode: 'colloquial' | 'formal') => {
    const targetId = caretSnapshotRef.current?.segId ?? activeSegment?.id;
    if (!targetId) return;
    const targetSeg = segments.find((s) => s.id === targetId);
    if (!targetSeg) return;

    const el = textareasRef.current[targetId];
    const snap = caretSnapshotRef.current?.segId === targetId ? caretSnapshotRef.current : null;
    const selStart = el && typeof el.selectionStart === 'number' ? el.selectionStart : snap?.start ?? 0;
    const selEnd = el && typeof el.selectionEnd === 'number' ? el.selectionEnd : snap?.end ?? 0;

    if (selStart === selEnd) {
      setStatusMessage('ابتدا بخش دلخواهی از متن را داخل ویرایشگر انتخاب (Select) کنید، سپس این دکمه را بزنید.');
      return;
    }

    const res = applyTransformToTextSelection(targetSeg.text, selStart, selEnd, mode);
    if (!res.changed) {
      setStatusMessage('در محدوده انتخاب‌شده واژه‌ای برای تغییر وجود نداشت.');
      return;
    }

    pushUndoSnapshot(segments);
    setSegments((prev) =>
      prev.map((s) => (s.id === targetId ? { ...s, text: res.nextText } : s)),
    );
    caretSnapshotRef.current = {
      segId: targetId,
      start: res.nextSelStart,
      end: res.nextSelEnd,
    };
    setStatusMessage(
      mode === 'colloquial'
        ? 'بخش انتخاب‌شده به محاوره تبدیل شد (برای لغو از Undo استفاده کنید).'
        : 'بخش انتخاب‌شده به کتابی تبدیل شد (برای لغو از Undo استفاده کنید).',
    );
    window.setTimeout(() => {
      const updatedEl = textareasRef.current[targetId];
      if (updatedEl) {
        updatedEl.focus();
        updatedEl.setSelectionRange(res.nextSelStart, res.nextSelEnd);
      }
    }, 10);
  };

  const handleGlobalSpeakerRename = (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveRenameFrom || !renameTo.trim()) {
      setStatusMessage('لطفاً نام جدید گوینده را وارد کنید.');
      return;
    }
    const { nextSegments, updatedCount } = renameSpeakerInSegments(
      segments,
      effectiveRenameFrom,
      renameTo,
    );
    if (updatedCount === 0) {
      setStatusMessage('بندی با این نام گوینده برای تغییر یافت نشد.');
      return;
    }
    pushUndoSnapshot(segments);
    setSegments(nextSegments);
    const trimmedTarget = renameTo.trim();
    setRenameFrom(trimmedTarget);
    setRenameTo('');
    setStatusMessage(`نام گوینده در ${updatedCount} بند به «${trimmedTarget}» تغییر یافت.`);
  };

  const handleExportDocx = async () => {
    const blob = await exportTranscriptToDocxBlob(segments, options.timestampPlacement);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const base = mediaName ? mediaName.replace(/\.[^.]+$/, '') : 'transync-transcript';
    const res = await saveExportFile({
      defaultName: `${base}.docx`,
      filterName: 'سند Word استاندارد (.docx)',
      extensions: ['docx'],
      bytes,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    if (res.saved) {
      setHasExportedCurrentFile(true);
      setStatusMessage(
        isTauriDesktop()
          ? res.path
            ? `فایل DOCX در مسیر «${res.path}» ذخیره و به‌صورت خودکار باز شد.`
            : 'فایل DOCX ذخیره و باز شد.'
          : res.path
            ? `فایل DOCX «${res.path}» با موفقیت دانلود شد.`
            : 'فایل DOCX ذخیره شد.',
      );
    }
  };

  const addEmptySegment = (afterSegId?: string) => {
    const idx = afterSegId ? segments.findIndex((s) => s.id === afterSegId) : segments.length - 1;
    const refSeg = idx >= 0 ? segments[idx] : segments[segments.length - 1];
    const start = refSeg ? refSeg.endSec : currentTime;
    const newSeg: TranscriptSegment = {
      id: `seg-${Date.now()}`,
      startSec: start,
      endSec: start + 5,
      speaker: refSeg?.speaker || 'گوینده',
      text: '',
      hasTimestamp: options.timestampPlacement !== 'none',
    };
    setSegments((prev) => {
      if (afterSegId && idx >= 0) {
        const next = [...prev];
        next.splice(idx + 1, 0, newSeg);
        return next;
      }
      return [...prev, newSeg];
    });
    setActiveSegId(newSeg.id);
    setSyncedSegId(newSeg.id);
    window.setTimeout(() => {
      textareasRef.current[newSeg.id]?.focus();
    }, 20);
  };

  const totalWords = useMemo(
    () => segments.reduce((acc, s) => acc + countWords(s.text), 0),
    [segments],
  );

  return (
    <div
      onDragEnter={handleBrowserDragOver}
      onDragOver={handleBrowserDragOver}
      onDragLeave={handleBrowserDragLeave}
      onDrop={handleBrowserDrop}
      className="space-y-5 relative min-w-0 w-full"
    >
      {/* 4-Step Guided Workflow Header & Active Media Drop Surface */}
      <section
        className={`relative z-30 rounded-2xl p-4 sm:p-5 space-y-3.5 transition-all glass-surface ${
          isDraggingOver ? 'ring-2 ring-sky-500/70' : ''
        }`}
      >
        {!isTauriDesktop() && (
          <input
            ref={browserFileInputRef}
            type="file"
            accept="audio/*,video/*,.mkv,.mp4,.mp3,.wav,.m4a,.ogg,.webm"
            onChange={handleBrowserFileChange}
            className="sr-only"
          />
        )}

        {/* Sleek Header Row: Workflow Label + iOS Bilingual Toggle + New File Icon */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-zinc-100">
              مراحل تبدیل فایل
            </h2>
            <span className="text-xs text-slate-500 dark:text-zinc-400 hidden sm:inline">
              · از انتخاب صدا تا دریافت خروجی Word
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* iOS-Style Bilingual Persian + English Auto-Detect Toggle */}
            {(() => {
              const isBilingual = transcriptionLanguage === 'auto';
              const isMultilingualModel = selectedModel.repoId === 'ggerganov/whisper.cpp';
              return (
                <button
                  type="button"
                  role="switch"
                  aria-checked={isBilingual}
                  aria-label="تشخیص خودکار فارسی و انگلیسی"
                  onClick={onToggleTranscriptionLanguage}
                  className={`group/tip relative inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl border transition-colors cursor-pointer whitespace-nowrap ${
                    isBilingual
                      ? 'border-emerald-400/75 dark:border-emerald-600/70 bg-emerald-50/75 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-100'
                      : 'border-slate-300/80 dark:border-white/15 bg-white/75 dark:bg-white/[0.05] hover:bg-white dark:hover:bg-white/[0.09] text-slate-700 dark:text-zinc-200'
                  }`}
                >
                  <span className="text-xs font-medium inline-flex items-center gap-1.5">
                    <span>دوزبانه</span>
                    <span
                      dir="ltr"
                      className={`text-[10px] font-bold tracking-tight ${
                        isBilingual
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-slate-500 dark:text-zinc-400'
                      }`}
                    >
                      FA/EN
                    </span>
                  </span>

                  <span
                    dir="ltr"
                    aria-hidden="true"
                    className={`relative inline-flex items-center w-10 h-5.5 rounded-full transition-colors duration-200 shrink-0 ${
                      isBilingual ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-zinc-600'
                    }`}
                  >
                    <span
                      className={`w-[18px] h-[18px] rounded-full bg-white shadow-sm transition-transform duration-200 ${
                        isBilingual ? 'translate-x-[20px]' : 'translate-x-[2px]'
                      }`}
                    />
                  </span>

                  <span
                    role="tooltip"
                    className="pointer-events-none hidden group-hover/tip:block absolute top-full mt-2 left-0 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl bg-slate-900 text-white text-[11px] leading-5 p-3 shadow-xl text-right whitespace-normal font-normal"
                  >
                    <span className="font-semibold block mb-1">
                      تشخیص خودکار همزمان فارسی و انگلیسی ({isBilingual ? 'روشن' : 'خاموش'})
                    </span>
                    <span className="block text-slate-200">
                      هنگام تبدیل صوت، تشخیص زبان را در پنجره‌های کوتاه تازه می‌کند تا جملات انگلیسی، نام سایت‌ها و شبکه‌های اجتماعی (مثل <span dir="ltr" className="inline-block">YouTube</span>، <span dir="ltr" className="inline-block">Instagram</span>، <span dir="ltr" className="inline-block">Google</span> و «<span dir="ltr" className="inline-block">Is that you?</span>») به حروف انگلیسی نوشته شوند.
                    </span>
                    {!isMultilingualModel && (
                      <span className="block mt-1.5 pt-1.5 border-t border-white/15 text-amber-300">
                        نکته: برای بهترین دقت روی جملات کامل انگلیسی، مدل رسمی OpenAI (<span dir="ltr" className="inline-block">Large-v3-Turbo</span> یا <span dir="ltr" className="inline-block">Large-v3</span>) را از تنظیمات ← مدیریت مدل‌ها انتخاب کنید.
                      </span>
                    )}
                  </span>
                </button>
              );
            })()}

            {/* Compact New File Icon Button */}
            <button
              type="button"
              onClick={handleResetWorkspaceForNextFile}
              aria-label="فایل جدید — پاک کردن متن و فایل فعلی"
              className="group/tip relative inline-flex items-center justify-center w-9 h-9 rounded-xl border border-rose-300/80 dark:border-rose-800/70 bg-rose-50/75 dark:bg-rose-950/30 hover:bg-rose-100/85 dark:hover:bg-rose-950/50 text-rose-700 dark:text-rose-200 transition-colors shrink-0 cursor-pointer"
            >
              <FilePlus2 className="w-4 h-4 shrink-0" />
              <span
                role="tooltip"
                className="pointer-events-none hidden group-hover/tip:block absolute top-full mt-2 left-0 z-50 w-56 max-w-[calc(100vw-2rem)] rounded-xl bg-slate-900 text-white text-[11px] leading-5 p-2.5 shadow-xl text-right whitespace-normal font-normal"
              >
                <span className="font-semibold block" dir="ltr">New File</span>
                متن فعلی و فایل بارگذاری‌شده را پاک می‌کند تا محیط برای فایل بعدی آماده شود.
              </span>
            </button>
          </div>
        </div>

        {/* Sleek Spacious 4-Step Pipeline Grid (RTL: 1 -> 2 -> 3 -> 4) */}
        <nav
          aria-label="مراحل کار با فایل"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-5 min-w-0 w-full"
        >
          {/* Step 1: Select File */}
          <div className="relative flex items-stretch min-w-0">
            <button
              type="button"
              onClick={handlePickFileTrigger}
              className={`w-full min-h-[82px] flex items-center gap-3.5 p-3.5 sm:p-4 rounded-2xl border text-right transition-all cursor-pointer ${
                mediaName
                  ? 'border-sky-500/75 bg-sky-500/12 dark:bg-sky-500/18 text-sky-950 dark:text-sky-50 shadow-sm'
                  : 'border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-white/[0.04] hover:border-sky-400/70 hover:bg-white dark:hover:bg-white/[0.07] text-slate-900 dark:text-zinc-100'
              }`}
            >
              <span
                className={`w-10 h-10 rounded-xl inline-flex items-center justify-center text-sm font-bold shrink-0 transition-colors ${
                  mediaName
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'bg-sky-500/12 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300'
                }`}
              >
                {mediaName ? <Check className="w-5 h-5" /> : '۱'}
              </span>
              <span className="flex flex-col items-start min-w-0 flex-1 gap-0.5">
                <span className="inline-flex items-center gap-1.5 text-sm sm:text-[15px] font-bold whitespace-nowrap">
                  <FileAudio className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>انتخاب فایل</span>
                </span>
                <span className="text-[11px] text-slate-500 dark:text-zinc-400 truncate max-w-full">
                  {mediaName ? mediaName : 'MP3، WAV، M4A، MP4، MKV'}
                </span>
              </span>
            </button>
            <span
              aria-hidden="true"
              className="hidden lg:inline-flex items-center justify-center w-6 h-6 rounded-full bg-white/95 dark:bg-zinc-900 border border-slate-200/90 dark:border-white/15 shadow-sm text-slate-500 dark:text-zinc-400 absolute -left-[22px] top-1/2 -translate-y-1/2 z-10 pointer-events-none"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </span>
          </div>

          {/* Step 2: Start Transcription */}
          <div className="relative flex items-stretch min-w-0">
            <button
              type="button"
              disabled={isTranscribing}
              onClick={handleStartTranscription}
              className={`w-full min-h-[82px] flex items-center gap-3.5 p-3.5 sm:p-4 rounded-2xl border text-right transition-all shadow-sm disabled:opacity-65 ${
                hasTranscribedCurrentFile
                  ? 'border-emerald-500/70 bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'border-sky-600 bg-sky-600 hover:bg-sky-700 text-white'
              }`}
            >
              <span className="w-10 h-10 rounded-xl bg-white/20 inline-flex items-center justify-center text-sm font-bold shrink-0">
                {hasTranscribedCurrentFile ? <Check className="w-5 h-5" /> : '۲'}
              </span>
              <span className="flex flex-col items-start min-w-0 flex-1 gap-0.5">
                <span className="inline-flex items-center gap-1.5 text-sm sm:text-[15px] font-bold whitespace-nowrap">
                  <Wand2 className="w-4 h-4 shrink-0" />
                  <span>
                    {isTranscribing
                      ? 'در حال تبدیل...'
                      : hasTranscribedCurrentFile
                        ? 'تبدیل مجدد'
                        : 'شروع تبدیل'}
                  </span>
                </span>
                <span className="text-[11px] text-white/85 truncate max-w-full">
                  {isTranscribing
                    ? `${progressInfo?.percent ?? 0}٪ در حال پردازش`
                    : hasTranscribedCurrentFile
                      ? 'تکمیل شد · کلیک برای تبدیل مجدد (با تأیید)'
                      : 'تبدیل آفلاین گفتار به متن'}
                </span>
              </span>
            </button>
            <span
              aria-hidden="true"
              className="hidden lg:inline-flex items-center justify-center w-6 h-6 rounded-full bg-white/95 dark:bg-zinc-900 border border-slate-200/90 dark:border-white/15 shadow-sm text-slate-500 dark:text-zinc-400 absolute -left-[22px] top-1/2 -translate-y-1/2 z-10 pointer-events-none"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </span>
          </div>

          {/* Step 3: Apply Rules + Direct Style Settings Shortcut */}
          <div className="relative flex items-stretch min-w-0">
            <div
              className={`w-full min-h-[82px] flex flex-col justify-center gap-1.5 p-3.5 sm:p-4 rounded-2xl border transition-all ${
                hasAppliedRules
                  ? 'border-sky-500/70 bg-sky-500/12 dark:bg-sky-500/18 text-sky-950 dark:text-sky-50'
                  : 'border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-white/[0.04] text-slate-900 dark:text-zinc-100'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={handleApplyRules}
                  className="flex items-center gap-3 min-w-0 flex-1 text-right hover:opacity-85 transition-opacity"
                >
                  <span
                    className={`w-10 h-10 rounded-xl inline-flex items-center justify-center text-sm font-bold shrink-0 ${
                      hasAppliedRules
                        ? 'bg-sky-600 text-white'
                        : 'bg-sky-500/12 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300'
                    }`}
                  >
                    {hasAppliedRules ? <Check className="w-5 h-5" /> : '۳'}
                  </span>
                  <span className="flex flex-col items-start min-w-0 flex-1 gap-0.5">
                    <span className="inline-flex items-center gap-1.5 text-sm sm:text-[15px] font-bold whitespace-nowrap">
                      <Sparkles className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                      <span>اعمال قواعد</span>
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-zinc-400 truncate max-w-full">
                      شیوه‌نامه و نیم‌فاصله
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onOpenStyleSettings}
                  aria-label="میانبر تنظیمات شیوه‌نامه"
                  className="group/tip relative inline-flex items-center justify-center w-8 h-8 rounded-xl border border-slate-300/70 dark:border-white/15 bg-white/85 dark:bg-white/5 hover:border-sky-400 hover:text-sky-700 dark:hover:text-sky-300 text-slate-600 dark:text-zinc-300 transition-colors shrink-0"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                  <span
                    role="tooltip"
                    className="pointer-events-none hidden group-hover/tip:block group-focus-visible/tip:block absolute top-full mt-2 left-0 z-50 w-56 max-w-[calc(100vw-2rem)] rounded-xl bg-slate-900 text-white text-[11px] leading-5 p-2.5 shadow-xl text-right whitespace-normal font-normal"
                  >
                    میانبر مستقیم به تنظیمات شیوه‌نامه (زمان‌نما، اعداد، جداکننده هزارگان و نیم‌فاصله)
                  </span>
                </button>
              </div>
            </div>
            <span
              aria-hidden="true"
              className="hidden lg:inline-flex items-center justify-center w-6 h-6 rounded-full bg-white/95 dark:bg-zinc-900 border border-slate-200/90 dark:border-white/15 shadow-sm text-slate-500 dark:text-zinc-400 absolute -left-[22px] top-1/2 -translate-y-1/2 z-10 pointer-events-none"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </span>
          </div>

          {/* Step 4: Export DOCX (auto-opens on Windows) */}
          <div className="relative flex items-stretch min-w-0">
            <button
              type="button"
              onClick={handleExportDocx}
              className="group/tip relative w-full min-h-[82px] flex items-center gap-3.5 p-3.5 sm:p-4 rounded-2xl border border-slate-900 dark:border-zinc-100 bg-slate-900 dark:bg-zinc-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white text-right transition-all shadow-sm"
            >
              <span className="w-10 h-10 rounded-xl bg-white/15 dark:bg-slate-900/15 inline-flex items-center justify-center text-sm font-bold shrink-0">
                {hasExportedCurrentFile ? <Check className="w-5 h-5" /> : '۴'}
              </span>
              <span className="flex flex-col items-start min-w-0 flex-1 gap-0.5">
                <span className="inline-flex items-center gap-1.5 text-sm sm:text-[15px] font-bold whitespace-nowrap">
                  <Download className="w-4 h-4 shrink-0" />
                  <span>خروجی DOCX</span>
                </span>
                <span className="text-[11px] text-white/75 dark:text-slate-600 truncate max-w-full">
                  ذخیره و باز شدن خودکار
                </span>
              </span>
              <span
                role="tooltip"
                className="pointer-events-none hidden group-hover/tip:block group-focus-visible/tip:block absolute top-full mt-2 left-0 z-50 w-56 max-w-[calc(100vw-2rem)] rounded-xl bg-slate-900 text-white text-[11px] leading-5 p-2.5 shadow-xl text-right whitespace-normal font-normal"
              >
                ذخیره فایل Word استاندارد و باز کردن خودکار آن پس از ذخیره
              </span>
            </button>
          </div>
        </nav>

        {/* Highlighted Blue Active File Indicator or Dropzone */}
        <div
          data-testid="workbench-dropzone"
          className={`rounded-xl border px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs transition-colors ${
            isDraggingOver
              ? 'border-sky-500 border-dashed bg-sky-500/15 text-sky-950 dark:text-sky-100'
              : mediaName
                ? 'border-sky-500/70 bg-sky-500/12 dark:bg-sky-500/15 text-sky-950 dark:text-sky-100'
                : 'border-dashed border-slate-300/75 dark:border-white/15 bg-white/40 dark:bg-white/[0.02] text-slate-600 dark:text-zinc-300'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {mediaName ? (
              <FileAudio className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            ) : (
              <Upload className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            )}
            {isDraggingOver ? (
              <span className="font-medium text-sky-700 dark:text-sky-300">
                فایل را رها کنید تا بارگذاری شود...
              </span>
            ) : mediaName ? (
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="text-sky-800 dark:text-sky-200">فایل انتخاب‌شده:</span>
                <span
                  className="font-bold text-sky-700 dark:text-sky-300 bg-white/80 dark:bg-sky-950/60 border border-sky-400/50 rounded-lg px-2 py-0.5 truncate max-w-full sm:max-w-[360px]"
                  dir="auto"
                >
                  {mediaName}
                </span>
                {Number.isFinite(duration) && duration > 0 && (
                  <span className="text-[11px] text-sky-700/90 dark:text-sky-300/90 tabular-nums" dir="ltr">
                    ({formatTimestamp(duration)})
                  </span>
                )}
              </div>
            ) : (
              <span className="truncate">
                فایل صوتی یا تصویری را بکشید و در صفحه رها کنید (MP3، WAV، M4A، MP4، MKV)
              </span>
            )}
          </div>
          {overLimitCount > 0 && (
            <span className="text-[11px] font-medium text-red-600 dark:text-red-400 shrink-0 tabular-nums">
              {overLimitCount} پاراگراف بالای ۵۰۰ نویسه
            </span>
          )}
        </div>

        {isTranscribing && progressInfo && (
          <div className="rounded-xl border border-sky-200/70 dark:border-sky-800/50 bg-sky-50/70 dark:bg-sky-950/30 p-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-sky-900 dark:text-sky-200">
              <span>{progressInfo.message}</span>
              <span className="tabular-nums">{progressInfo.percent}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-sky-200/60 dark:bg-sky-900/50 overflow-hidden">
              <div
                className="h-full bg-sky-600 transition-all duration-200"
                style={{ width: `${progressInfo.percent}%` }}
              />
            </div>
          </div>
        )}

        {errorBanner && (
          <div
            role="alert"
            className="rounded-xl border border-rose-300/85 dark:border-rose-800/75 bg-rose-50/90 dark:bg-rose-950/45 p-3.5 space-y-2.5 text-xs text-rose-950 dark:text-rose-100"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-1">
                  <div className="font-bold">{errorBanner.title}</div>
                  <p
                    className="text-rose-900/95 dark:text-rose-100/90 leading-5 break-words select-text"
                    dir="auto"
                  >
                    {errorBanner.detail}
                  </p>
                  <p className="text-[11px] text-rose-800/80 dark:text-rose-200/75 break-words select-text">
                    {errorBanner.context}
                  </p>
                  {errorBanner.hint && (
                    <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300 leading-5">
                      {errorBanner.hint}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const report = [
                      errorBanner.title,
                      `علت: ${errorBanner.detail}`,
                      errorBanner.context,
                    ].join('\n');
                    void navigator.clipboard?.writeText(report).then(() => {
                      setErrorBanner((prev) => (prev ? { ...prev, copied: true } : null));
                      window.setTimeout(() => {
                        setErrorBanner((prev) => (prev ? { ...prev, copied: false } : null));
                      }, 2000);
                    });
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-300/80 dark:border-rose-700/70 bg-white/80 dark:bg-white/10 hover:bg-white text-[11px] font-medium text-rose-800 dark:text-rose-100 cursor-pointer"
                >
                  {errorBanner.copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{errorBanner.copied ? 'کپی شد' : 'کپی خطا'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleStartTranscription()}
                  className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-medium cursor-pointer"
                >
                  تلاش مجدد
                </button>
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  className="px-2 py-1 text-[11px] text-rose-700 dark:text-rose-200 hover:underline cursor-pointer"
                >
                  بستن
                </button>
              </div>
            </div>
          </div>
        )}

        {statusMessage && (
          <div className="flex items-center justify-between gap-3 rounded-xl glass-subtle px-3.5 py-2 text-xs text-slate-700 dark:text-zinc-200">
            <span>{statusMessage}</span>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="text-slate-500 hover:text-slate-900 dark:hover:text-white shrink-0"
            >
              بستن
            </button>
          </div>
        )}
      </section>

      {/* Sticky Glass Sync Player */}
      <section className="sticky top-2 z-20 rounded-2xl glass-surface px-4 py-3 space-y-3">
        {mediaUrl && (
          isVideo ? (
            <video
              ref={mediaRef as React.RefObject<HTMLVideoElement>}
              src={mediaUrl}
              controls
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                setCurrentTime(t);
                syncAudioTimeToEditor(t, true);
              }}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                setDuration(Number.isFinite(d) && d > 0 ? d : 0);
              }}
              onDurationChange={(e) => {
                const d = e.currentTarget.duration;
                setDuration(Number.isFinite(d) && d > 0 ? d : 0);
              }}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              className="w-full max-h-56 rounded-xl bg-black"
            />
          ) : (
            <audio
              ref={mediaRef as React.RefObject<HTMLAudioElement>}
              src={mediaUrl}
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                setCurrentTime(t);
                syncAudioTimeToEditor(t, true);
              }}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                setDuration(Number.isFinite(d) && d > 0 ? d : 0);
              }}
              onDurationChange={(e) => {
                const d = e.currentTarget.duration;
                setDuration(Number.isFinite(d) && d > 0 ? d : 0);
              }}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              className="hidden"
            />
          )
        )}

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={() => {
              if (!mediaUrl) {
                setStatusMessage('برای پخش صدا، ابتدا یک فایل صوتی یا تصویری انتخاب کنید.');
                return;
              }
              togglePlay();
            }}
            aria-label={isPlaying ? 'توقف پخش' : 'شروع پخش'}
            title={mediaUrl ? 'پخش / مکث (F1)' : 'ابتدا یک فایل صوتی انتخاب کنید (F1)'}
            className={`inline-flex items-center justify-center w-9 h-9 rounded-xl text-white shrink-0 transition-colors ${
              mediaUrl
                ? 'bg-sky-600 hover:bg-sky-700'
                : 'bg-sky-600/50 hover:bg-sky-600/70'
            }`}
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          </button>

          <button
            type="button"
            disabled={!mediaUrl}
            onClick={stopMedia}
            aria-label="توقف کامل پخش"
            title="توقف کامل و بازگشت به ابتدا (F2)"
            className="inline-flex items-center justify-center w-9 h-9 rounded-xl border border-slate-300/70 dark:border-white/15 bg-white/75 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 disabled:opacity-45 disabled:pointer-events-none text-slate-700 dark:text-zinc-200 shrink-0"
          >
            <Square className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={!mediaUrl}
            onClick={() => seekMedia(currentTime - seekStepSeconds, isPlaying, true)}
            aria-label={`عقب‌گرد ${seekStepSeconds} ثانیه`}
            title={`عقب‌گرد ${seekStepSeconds} ثانیه (F3)`}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-300/70 dark:border-white/15 text-xs text-slate-700 dark:text-zinc-300 hover:bg-white/70 dark:hover:bg-white/10 disabled:opacity-45 disabled:pointer-events-none shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span dir="ltr">-{seekStepSeconds}s</span>
          </button>

          <button
            type="button"
            disabled={!mediaUrl}
            onClick={() => seekMedia(currentTime + seekStepSeconds, isPlaying, true)}
            aria-label={`جلوگرد ${seekStepSeconds} ثانیه`}
            title={`جلوگرد ${seekStepSeconds} ثانیه (F4)`}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-300/70 dark:border-white/15 text-xs text-slate-700 dark:text-zinc-300 hover:bg-white/70 dark:hover:bg-white/10 disabled:opacity-45 disabled:pointer-events-none shrink-0"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span dir="ltr">+{seekStepSeconds}s</span>
          </button>

          <div className="flex-1 min-w-[120px] flex items-center">
            <input
              type="range"
              min={0}
              max={timelineDuration}
              step={0.2}
              value={Math.min(currentTime, timelineDuration)}
              onChange={(e) => seekMedia(Number(e.target.value), false, true)}
              aria-label="نوار زمان پخش و همگام‌سازی متن"
              className="w-full accent-sky-600 cursor-pointer"
            />
          </div>

          <div className="text-xs text-slate-600 dark:text-zinc-400 tabular-nums shrink-0" dir="ltr">
            {formatTimestamp(currentTime)} / {formatTimestamp(timelineDuration)}
          </div>

          <select
            aria-label="سرعت پخش"
            value={playbackRate}
            onChange={(e) => setPlaybackRate(Number(e.target.value))}
            className="rounded-xl border border-slate-300/70 dark:border-white/15 bg-white/80 dark:bg-zinc-900/80 px-2 py-1 text-xs text-slate-700 dark:text-zinc-200"
          >
            <option value={0.5}>0.5x</option>
            <option value={0.75}>0.75x</option>
            <option value={1}>1.0x</option>
            <option value={1.25}>1.25x</option>
            <option value={1.5}>1.5x</option>
            <option value={2}>2.0x</option>
          </select>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-zinc-300 cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={autoFollowAudio}
              onChange={(e) => setAutoFollowAudio(e.target.checked)}
              className="rounded border-slate-300 text-sky-600"
            />
            <span>همگام‌سازی خودکار</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-zinc-400 pt-1 border-t border-slate-200/50 dark:border-white/10">
          <span>با کلیک روی هر کلمه هم‌زمان ویرایش کنید و پخش صوت از همان کلمه آغاز می‌شود</span>
          <span className="tabular-nums" dir="ltr">
            F1: Play/Pause · F2: Stop · F3/F4: ±{seekStepSeconds}s · F6: 0.5x · F7: 1x · F8: 1.5x · F9: 2x
          </span>
        </div>
      </section>

      {/* Main Editor + Review Tools Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <section className="xl:col-span-8 min-w-0 rounded-2xl glass-surface overflow-visible">
          <div className="px-5 py-3.5 rounded-t-2xl flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 dark:border-white/10">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                سند ترانویسی فارسی
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                {segments.length} بند · {totalWords} واژه · Ctrl+K ([inaudible]) · Ctrl+L ([unintelligible])
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={undoStack.length === 0}
                onClick={handleUndoLastChange}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/75 dark:bg-amber-950/30 hover:bg-amber-100/80 disabled:opacity-40 disabled:pointer-events-none text-xs font-medium text-amber-900 dark:text-amber-200 transition-colors whitespace-nowrap"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>بازگشت (Undo){undoStack.length > 0 ? ` (${undoStack.length})` : ''}</span>
              </button>
              <button
                type="button"
                onClick={() => addEmptySegment()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300/75 dark:border-white/15 bg-white/60 dark:bg-white/5 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-white dark:hover:bg-white/10 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>بند جدید</span>
              </button>
            </div>
          </div>

          {/* Tags, Paragraph Cursor Split & Selection-Only Transform Bar */}
          <div className="px-5 py-3 bg-white/40 dark:bg-white/[0.02] border-b border-slate-200/70 dark:border-white/10 space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_TAGS.map((tag) => (
                <button
                  key={tag.label}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertTagIntoActiveSegment(tag.build(currentTime))}
                  dir={tag.ltr ? 'ltr' : 'rtl'}
                  className="group/tip relative px-2.5 py-1 rounded-lg border border-slate-300/70 dark:border-white/10 bg-white/80 dark:bg-white/5 hover:bg-sky-50 dark:hover:bg-sky-950/40 hover:border-sky-300 text-[11px] text-slate-700 dark:text-zinc-200 transition-colors whitespace-nowrap"
                >
                  <span>{tag.label}</span>
                  <span
                    role="tooltip"
                    dir="rtl"
                    className="pointer-events-none hidden group-hover/tip:block group-focus-visible/tip:block absolute bottom-full mb-2 right-0 z-50 w-56 max-w-[calc(100vw-2rem)] rounded-xl bg-slate-900 text-white text-[11px] leading-5 p-2.5 shadow-xl text-right whitespace-normal font-normal"
                  >
                    {tag.tooltip}
                  </span>
                </button>
              ))}
            </div>

            {activeSegment && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-200/60 dark:border-white/10">
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    type="text"
                    value={activeSegment.speaker}
                    onChange={(e) =>
                      setSegments((prev) =>
                        prev.map((item) =>
                          item.id === activeSegment.id
                            ? { ...item, speaker: e.target.value }
                            : item,
                        ),
                      )
                    }
                    aria-label="نام گوینده خط فعال"
                    className="w-32 rounded-lg border border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-zinc-900/70 px-2.5 py-1 text-xs font-bold text-slate-900 dark:text-zinc-100"
                  />

                  <label className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-zinc-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(activeSegment.uncertainSpeaker)}
                      onChange={(e) =>
                        setSegments((prev) =>
                          prev.map((item) =>
                            item.id === activeSegment.id
                              ? { ...item, uncertainSpeaker: e.target.checked }
                              : item,
                          ),
                        )
                      }
                      className="rounded border-slate-300"
                    />
                    <span>نامشخص (؟)</span>
                  </label>

                  <label className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-zinc-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(activeSegment.isLyrics)}
                      onChange={(e) =>
                        setSegments((prev) =>
                          prev.map((item) =>
                            item.id === activeSegment.id
                              ? { ...item, isLyrics: e.target.checked }
                              : item,
                          ),
                        )
                      }
                      className="rounded border-slate-300"
                    />
                    <Music className="w-3 h-3" />
                    <span>ترانه</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleSplitActiveParagraphAtCursor}
                    className="group/tip relative inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-sky-300/80 dark:border-sky-800 bg-sky-50/80 dark:bg-sky-950/35 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-xs font-medium text-sky-800 dark:text-sky-200 transition-colors whitespace-nowrap"
                  >
                    <Scissors className="w-3 h-3" />
                    <span>تقسیم بند در محل مکان‌نما</span>
                    <span
                      role="tooltip"
                      className="pointer-events-none hidden group-hover/tip:block group-focus-visible/tip:block absolute bottom-full mb-2 right-0 z-50 w-56 max-w-[calc(100vw-2rem)] rounded-xl bg-slate-900 text-white text-[11px] leading-5 p-2.5 shadow-xl text-right whitespace-normal font-normal"
                    >
                      مکان‌نما را وسط متن بگذارید و کلیک کنید تا بند در همان نقطه به دو پاراگراف تقسیم شود.
                    </span>
                  </button>

                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleMergeActiveWithNextParagraph}
                    disabled={!canMergeActiveWithNext}
                    className="group/tip relative inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-indigo-300/80 dark:border-indigo-800 bg-indigo-50/80 dark:bg-indigo-950/35 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 disabled:opacity-40 disabled:pointer-events-none text-xs font-medium text-indigo-800 dark:text-indigo-200 transition-colors whitespace-nowrap"
                  >
                    <GitMerge className="w-3 h-3" />
                    <span>ادغام با بند بعدی</span>
                    <span
                      role="tooltip"
                      className="pointer-events-none hidden group-hover/tip:block group-focus-visible/tip:block absolute bottom-full mb-2 right-0 z-50 w-56 max-w-[calc(100vw-2rem)] rounded-xl bg-slate-900 text-white text-[11px] leading-5 p-2.5 shadow-xl text-right whitespace-normal font-normal"
                    >
                      بند فعال را با بند بعدی ترکیب می‌کند تا یک پاراگراف پیوسته تشکیل شود.
                    </span>
                  </button>

                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplySelectionTone('colloquial')}
                    className="group/tip relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-xs text-slate-700 dark:text-zinc-200 whitespace-nowrap"
                  >
                    <span>تبدیل به محاوره</span>
                    <Info className="w-3.5 h-3.5 text-slate-400 dark:text-zinc-400" />
                    <span
                      role="tooltip"
                      className="pointer-events-none hidden group-hover/tip:block group-focus-visible/tip:block absolute bottom-full mb-2 left-0 z-50 w-60 max-w-[calc(100vw-2rem)] rounded-xl bg-slate-900 text-white text-[11px] leading-5 p-2.5 shadow-xl text-right whitespace-normal font-normal"
                    >
                      ابتدا بخشی از متن را داخل ویرایشگر با ماوس هایلایت کنید، سپس کلیک کنید تا فقط همان بخش به گفتار محاوره‌ای تبدیل شود.
                    </span>
                  </button>

                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplySelectionTone('formal')}
                    className="group/tip relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-xs text-slate-700 dark:text-zinc-200 whitespace-nowrap"
                  >
                    <span>تبدیل به کتابی</span>
                    <Info className="w-3.5 h-3.5 text-slate-400 dark:text-zinc-400" />
                    <span
                      role="tooltip"
                      className="pointer-events-none hidden group-hover/tip:block group-focus-visible/tip:block absolute bottom-full mb-2 left-0 z-50 w-60 max-w-[calc(100vw-2rem)] rounded-xl bg-slate-900 text-white text-[11px] leading-5 p-2.5 shadow-xl text-right whitespace-normal font-normal"
                    >
                      ابتدا بخشی از متن را داخل ویرایشگر با ماوس هایلایت کنید، سپس کلیک کنید تا فقط همان بخش به نثر رسمی و کتابی تبدیل شود.
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      pushUndoSnapshot(segments);
                      setSegments((prev) => prev.filter((item) => item.id !== activeSegment.id));
                    }}
                    aria-label={`حذف بند ${activeSegment.speaker}`}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50/75 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Continuous Scrollable Document Sheet */}
          {segments.length === 0 ? (
            <div className="py-14 text-center space-y-3 px-6 rounded-b-2xl">
              <p className="text-sm text-slate-600 dark:text-zinc-400">
                هنوز متنی در میز کار وجود ندارد. یک فایل بکشید یا بند جدید اضافه کنید.
              </p>
              <button
                type="button"
                onClick={() => addEmptySegment()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-600 text-white text-sm font-medium"
              >
                <Plus className="w-4 h-4" />
                <span>افزودن بند جدید</span>
              </button>
            </div>
          ) : (
            <div
              onFocusCapture={() => {
                isTypingRef.current = true;
              }}
              onBlurCapture={() => {
                isTypingRef.current = false;
              }}
              className="max-h-[65vh] overflow-y-auto rounded-b-2xl divide-y divide-slate-200/50 dark:divide-white/10"
            >
              {segments.map((seg) => (
                <DocumentLineRow
                  key={seg.id}
                  seg={seg}
                  timestampPlacement={options.timestampPlacement}
                  isActive={activeSegId === seg.id}
                  isSynced={syncedSegId === seg.id}
                  isScrubbing={scrubbingSegId === seg.id}
                  playbackTimeSec={
                    currentTime >= seg.startSec - 0.2 && currentTime <= seg.endSec + 0.35
                      ? currentTime
                      : null
                  }
                  onSelectLineOnly={handleSelectLineOnly}
                  onSelectAndSyncLine={handleSelectAndSyncLine}
                  onSeekToWord={handleSeekToWord}
                  onTextChange={handleTextChange}
                  onCaretSync={handleCaretSync}
                  onTimestampPointerDown={handleTimestampPointerDown}
                  onTimestampClick={handleTimestampClick}
                  onTimestampKeyDown={handleTimestampKeyDown}
                  registerRowRef={registerRowRef}
                  registerTextareaRef={registerTextareaRef}
                />
              ))}
            </div>
          )}
        </section>

        {/* Speaker Batch Rename & Compliance Checker */}
        <aside className="xl:col-span-4 min-w-0 space-y-5">
          <section className="rounded-2xl glass-surface p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                تغییر گروهی نام گوینده
              </h3>
            </div>
            <form onSubmit={handleGlobalSpeakerRename} className="space-y-2.5">
              <div>
                <label htmlFor="rename-from" className="block text-xs text-slate-500 dark:text-zinc-400 mb-1">
                  گوینده فعلی
                </label>
                <select
                  id="rename-from"
                  value={effectiveRenameFrom}
                  onChange={(e) => setRenameFrom(e.target.value)}
                  className="w-full rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-zinc-900/75 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                >
                  {uniqueSpeakers.map((sp) => (
                    <option key={sp} value={sp}>
                      {sp}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="rename-to" className="block text-xs text-slate-500 dark:text-zinc-400 mb-1">
                  نام یا نقش جدید
                </label>
                <input
                  id="rename-to"
                  type="text"
                  value={renameTo}
                  onChange={(e) => setRenameTo(e.target.value)}
                  placeholder="مثلاً شاهین یا مصاحبه‌شونده..."
                  className="w-full rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-zinc-900/75 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2 px-3 rounded-xl bg-slate-900 dark:bg-zinc-100 text-white dark:text-slate-900 text-xs font-medium hover:bg-slate-800 dark:hover:bg-white transition-colors"
              >
                اعمال در تمام بندها
              </button>
            </form>
          </section>

          <section className="rounded-2xl glass-surface p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                انطباق با شیوه‌نامه نگارش
              </h3>
              <span className="text-xs text-slate-500 dark:text-zinc-400 tabular-nums">
                {complianceIssues.length} مورد
              </span>
            </div>

            {complianceIssues.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl bg-emerald-50/75 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60 px-3 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>قواعد قطعی شیوه‌نامه در متن رعایت شده است.</span>
              </div>
            ) : (
              <ul className="space-y-2 max-h-80 overflow-y-auto">
                {complianceIssues.map((issue, idx) => (
                  <li key={`${issue.segmentId}-${issue.ruleCode}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSegId(issue.segmentId);
                        setSyncedSegId(issue.segmentId);
                        rowRefs.current[issue.segmentId]?.scrollIntoView({
                          block: 'center',
                          behavior: 'smooth',
                        });
                        window.setTimeout(() => {
                          textareasRef.current[issue.segmentId]?.focus();
                        }, 20);
                      }}
                      className={`w-full text-right rounded-xl border px-3 py-2 text-xs transition-colors flex items-start gap-2 ${
                        issue.ruleCode === 'RULE_2_PARAGRAPH_LENGTH'
                          ? 'border-red-300/80 dark:border-red-900/70 bg-red-50/75 dark:bg-red-950/30 text-red-900 dark:text-red-200 hover:bg-red-100/80'
                          : 'border-amber-200/80 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70'
                      }`}
                    >
                      <AlertTriangle
                        className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                          issue.ruleCode === 'RULE_2_PARAGRAPH_LENGTH'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      />
                      <span>{issue.message}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      {showRetranscribeConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="retranscribe-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-white/15 shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 inline-flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3
                  id="retranscribe-confirm-title"
                  className="text-sm font-bold text-slate-900 dark:text-zinc-100"
                >
                  تبدیل مجدد و جایگزینی متن فعلی؟
                </h3>
                <p className="text-xs leading-6 text-slate-600 dark:text-zinc-300">
                  در حال حاضر {segments.length} بند در ویرایشگر وجود دارد. با شروع تبدیل مجدد، متن فعلی با خروجی جدید جایگزین می‌شود. یک نسخه پشتیبان هم در دکمه «بازگشت (Undo)» ذخیره خواهد شد.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowRetranscribeConfirm(false)}
                className="px-4 py-2 rounded-xl border border-slate-300/80 dark:border-white/15 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={() => void runTranscriptionNow()}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors"
              >
                بله، دوباره تبدیل کن
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
