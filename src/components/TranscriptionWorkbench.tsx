import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileAudio,
  FileText,
  Music,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Users,
  Wand2,
} from 'lucide-react';
import {
  applyRulesToSegments,
  applySpeechToneRegister,
  buildWhisperPromptForTone,
  computeScrubbedTimestampSeconds,
  extractBasename,
  findSegmentForTime,
  formatTimestamp,
  isModelBinaryFilename,
  isSupportedMediaFilename,
  renderTranscriptAsPlainText,
  renderTranscriptAsSrt,
  validateDocumentCompliance,
} from '../rules/gotranscript';
import { exportTranscriptToDocxBlob } from '../services/docxExport';
import {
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
  SpeechToneMode,
  TimestampCadence,
  TranscriptSegment,
  TranscriptionOptions,
  VerbatimMode,
} from '../types/transcription';

interface Props {
  isActiveTab: boolean;
  segments: TranscriptSegment[];
  setSegments: React.Dispatch<React.SetStateAction<TranscriptSegment[]>>;
  options: TranscriptionOptions;
  setOptions: React.Dispatch<React.SetStateAction<TranscriptionOptions>>;
  selectedModel: ModelSpec;
  isSelectedModelInstalled: boolean;
  onGoToModels: () => void;
  backend: ComputeBackend;
  transcriptionLanguage: string;
  autoApplyRulesAfterTranscribe: boolean;
  seekStepSeconds: 3 | 5 | 10;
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

interface DocumentLineProps {
  seg: TranscriptSegment;
  isActive: boolean;
  isSynced: boolean;
  isScrubbing: boolean;
  onSelectAndSyncLine: (seg: TranscriptSegment) => void;
  onTextChange: (segId: string, nextText: string) => void;
  onTimestampPointerDown: (e: React.PointerEvent<HTMLButtonElement>, seg: TranscriptSegment) => void;
  onTimestampClick: (e: React.MouseEvent<HTMLButtonElement>, seg: TranscriptSegment) => void;
  onTimestampKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>, seg: TranscriptSegment) => void;
  registerRowRef: (segId: string, el: HTMLDivElement | null) => void;
  registerTextareaRef: (segId: string, el: HTMLTextAreaElement | null) => void;
}

const DocumentLineRow = React.memo<DocumentLineProps>(
  ({
    seg,
    isActive,
    isSynced,
    isScrubbing,
    onSelectAndSyncLine,
    onTextChange,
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

    return (
      <div
        ref={(el) => registerRowRef(seg.id, el)}
        data-seg-id={seg.id}
        data-synced={isSynced ? 'true' : 'false'}
        onClick={() => onSelectAndSyncLine(seg)}
        className={`group px-4 py-2.5 border-r-2 transition-colors cursor-text ${
          isSynced
            ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
            : isActive
              ? 'border-zinc-400 dark:border-zinc-500 bg-zinc-50 dark:bg-zinc-800/40'
              : 'border-transparent hover:bg-zinc-50/70 dark:hover:bg-zinc-800/25'
        }`}
      >
        <div className="flex items-start gap-2.5">
          {/* Timecode + Speaker Inline Lead */}
          <div className="flex items-center gap-2 shrink-0 pt-1 select-none">
            <button
              type="button"
              onPointerDown={(e) => onTimestampPointerDown(e, seg)}
              onClick={(e) => onTimestampClick(e, seg)}
              onKeyDown={(e) => onTimestampKeyDown(e, seg)}
              title="کلیک: پرش و پخش از این زمان | درگ به چپ و راست: تنظیم دقیق زمان"
              aria-label={`زمان بند ${seg.speaker}: ${formatTimestamp(seg.startSec)}`}
              className={`font-mono text-xs tabular-nums cursor-ew-resize select-none transition-colors ${
                isScrubbing
                  ? 'text-blue-700 dark:text-blue-300 underline'
                  : 'text-blue-600 dark:text-blue-400 hover:underline'
              }`}
              dir="ltr"
            >
              [{formatTimestamp(seg.startSec)}]
            </button>

            <span
              className={`text-xs font-bold whitespace-nowrap ${
                seg.uncertainSpeaker
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-zinc-900 dark:text-zinc-100'
              }`}
            >
              {seg.uncertainSpeaker ? '؟' : ''}
              {seg.speaker}:
            </span>
          </div>

          {/* Seamless Continuous Document Input */}
          <div className="flex-1 min-w-0">
            <textarea
              ref={(el) => {
                localTaRef.current = el;
                registerTextareaRef(seg.id, el);
              }}
              rows={1}
              value={seg.text}
              onFocus={() => onSelectAndSyncLine(seg)}
              onChange={(e) => onTextChange(seg.id, e.target.value)}
              aria-label={`متن ${seg.speaker}`}
              className="w-full resize-none overflow-hidden bg-transparent border-0 p-0 text-sm leading-7 text-zinc-900 dark:text-zinc-100 focus:outline-none"
            />
            {(isOver500 || (seg.pauseAfterSec && seg.pauseAfterSec > 10)) && (
              <div className="flex items-center gap-3 mt-1">
                {isOver500 && (
                  <span className="font-mono text-[11px] text-red-600 dark:text-red-400 tabular-nums">
                    {seg.text.length}/500 (نیازمند شکستن پاراگراف)
                  </span>
                )}
                {seg.pauseAfterSec && seg.pauseAfterSec > 10 && (
                  <span className="font-mono text-xs font-bold text-zinc-600 dark:text-zinc-400" dir="ltr">
                    [pause {formatTimestamp(seg.endSec)}]
                  </span>
                )}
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
  isActiveTab,
  segments,
  setSegments,
  options,
  setOptions,
  selectedModel,
  isSelectedModelInstalled,
  onGoToModels,
  backend,
  transcriptionLanguage,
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
  const [renameFrom, setRenameFrom] = useState('');
  const [renameTo, setRenameTo] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [progressInfo, setProgressInfo] = useState<{ percent: number; message: string } | null>(
    null,
  );
  const [scrubbingSegId, setScrubbingSegId] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<TranscriptSegment[][]>([]);

  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const docContainerRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const textareasRef = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const suppressTimestampClickRef = useRef<string | null>(null);
  const isTypingRef = useRef(false);

  const complianceIssues = useMemo(() => validateDocumentCompliance(segments), [segments]);
  const uniqueSpeakers = useMemo(
    () => Array.from(new Set(segments.map((s) => s.speaker.trim()).filter(Boolean))),
    [segments],
  );
  const activeSegment = useMemo(
    () => segments.find((s) => s.id === activeSegId) ?? segments[0] ?? null,
    [segments, activeSegId],
  );
  const maxSegmentEndSec = useMemo(
    () => segments.reduce((max, s) => Math.max(max, s.endSec), 0),
    [segments],
  );
  const timelineDuration = duration > 0 ? duration : Math.max(30, maxSegmentEndSec);

  useEffect(() => {
    if (!renameFrom && uniqueSpeakers.length > 0) {
      setRenameFrom(uniqueSpeakers[0]);
    }
  }, [uniqueSpeakers, renameFrom]);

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

  // Listen to Rust transcription progress events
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

  const insertTagIntoActiveSegment = useCallback(
    (tagText: string) => {
      const targetId = activeSegId || segments[0]?.id;
      if (!targetId) return;
      const el = textareasRef.current[targetId];

      setSegments((prev) =>
        prev.map((seg) => {
          if (seg.id !== targetId) return seg;
          if (el && typeof el.selectionStart === 'number') {
            const start = el.selectionStart;
            const end = el.selectionEnd;
            const next = `${seg.text.slice(0, start)} ${tagText} ${seg.text.slice(end)}`
              .replace(/\s{2,}/g, ' ')
              .trim();
            return { ...seg, text: next };
          }
          return { ...seg, text: `${seg.text} ${tagText}`.trim() };
        }),
      );
    },
    [activeSegId, segments, setSegments],
  );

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
  }, [currentTime, insertTagIntoActiveSegment]);

  // Sync Audio Position -> Active Text Line & Auto-Scroll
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

  // Explicit timeline seek + optional autoplay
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

  // Selecting or focusing a text line moves the audio slider cleanly to that line's start time
  const handleSelectAndSyncLine = useCallback(
    (seg: TranscriptSegment) => {
      setActiveSegId(seg.id);
      setSyncedSegId(seg.id);
      setCurrentTime(seg.startSec);
      if (mediaRef.current) {
        mediaRef.current.currentTime = seg.startSec;
      }
    },
    [],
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
      setStatusMessage(
        `فایل «${name}» بارگذاری شد. برای استخراج متن روی دکمه‌ی «شروع تبدیل گفتار به متن» کلیک کنید.`,
      );
    },
    [mediaUrl, mediaIsObjectUrl],
  );

  const loadDesktopMediaRef = useRef(loadDesktopMedia);
  loadDesktopMediaRef.current = loadDesktopMedia;

  // Native Tauri OS Drag & Drop listener when Workbench tab is active
  useEffect(() => {
    if (!isTauriDesktop() || !isActiveTab) {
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
            `فایل «${name}» یک فایل مدل گفتار به متن است. لطفاً آن را به تب «مدیریت و دانلود مدل‌ها» بکشید و رها کنید.`,
          );
        } else {
          setStatusMessage(
            `فرمت فایل «${name}» پشتیبانی نمی‌شود. لطفاً فایل صوتی یا تصویری (MP3، WAV، MP4، MKV و...) بکشید.`,
          );
        }
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [isActiveTab]);

  const handleDesktopPickMedia = async () => {
    try {
      const picked = await pickMediaFile();
      if (!picked) return;
      loadDesktopMedia(picked.path, picked.name);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'خطا در انتخاب فایل');
    }
  };

  const loadBrowserFile = (file: File) => {
    if (isModelBinaryFilename(file.name)) {
      setStatusMessage(
        `فایل «${file.name}» یک فایل مدل گفتار به متن است. لطفاً آن را در تب «مدیریت و دانلود مدل‌ها» رها کنید.`,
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
    setStatusMessage(`فایل «${file.name}» برای پخش و همگام‌سازی آماده شد.`);
  };

  const handleBrowserFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    loadBrowserFile(file);
  };

  const handleBrowserDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (isTauriDesktop()) return;
    e.preventDefault();
    e.stopPropagation();
    if (!isDraggingOver) setIsDraggingOver(true);
  };

  const handleBrowserDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (isTauriDesktop()) return;
    e.preventDefault();
    e.stopPropagation();
    const related = e.relatedTarget as Node | null;
    if (!related || !e.currentTarget.contains(related)) {
      setIsDraggingOver(false);
    }
  };

  const handleBrowserDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (isTauriDesktop()) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      loadBrowserFile(file);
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
        'تبدیل آفلاین گفتار به متن با مدل Whisper در نسخه نصبی دسکتاپ (Windows 11) انجام می‌شود. در محیط مرورگر می‌توانید پخش فایل، همگام‌سازی متن و خروجی استاندارد را آزمایش کنید.',
      );
      return;
    }

    if (!isSelectedModelInstalled) {
      setStatusMessage(
        `مدل «${selectedModel.name}» هنوز نصب نشده است. لطفاً از بخش «مدیریت و دانلود مدل‌ها» آن را دانلود یا از کامپیوتر اضافه کنید.`,
      );
      return;
    }

    if (!mediaPath) {
      setStatusMessage('لطفاً فایل را مجدداً از طریق دکمه‌ی «انتخاب فایل صوتی یا تصویری» یا کشیدن روی صفحه وارد کنید.');
      return;
    }

    try {
      setIsTranscribing(true);
      setProgressInfo({ percent: 5, message: 'در حال آماده‌سازی فایل صوتی...' });
      setStatusMessage(null);

      const rawSegments = await transcribeMediaFile({
        filePath: mediaPath,
        modelId: selectedModel.filename,
        backend,
        language: transcriptionLanguage,
        initialPrompt: buildWhisperPromptForTone(options.toneMode),
      });

      const formatted = autoApplyRulesAfterTranscribe
        ? applyRulesToSegments(rawSegments, options)
        : rawSegments;
      setSegments(formatted);
      setActiveSegId(formatted[0]?.id ?? null);
      setSyncedSegId(formatted[0]?.id ?? null);
      setStatusMessage(
        `تبدیل گفتار با مدل ${selectedModel.name} با موفقیت انجام شد (${formatted.length} بند).`,
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'خطا در تبدیل گفتار به متن');
    } finally {
      setIsTranscribing(false);
      setProgressInfo(null);
    }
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

  const handleApplyRules = () => {
    pushUndoSnapshot(segments);
    setSegments((prev) => applyRulesToSegments(prev, options));
    setStatusMessage(
      'قواعد قطعی شیوه‌نامه GoTranscript (اعداد، درصد، نیم‌فاصله، زمان‌نما و پاراگراف ۵۰۰ کاراکتری) اعمال شد.',
    );
  };

  const handleApplyExperimentalTone = (mode: 'colloquial' | 'formal') => {
    pushUndoSnapshot(segments);
    setSegments((prev) =>
      prev.map((seg) => ({
        ...seg,
        text: applySpeechToneRegister(seg.text, mode),
      })),
    );
    setStatusMessage(
      mode === 'colloquial'
        ? 'تبدیل آزمایشی متن به محاوره انجام شد. در صورت نیاز با دکمه‌ی «بازگشت (Undo)» به حالت قبل برگردانید.'
        : 'تبدیل آزمایشی متن به کتابی انجام شد. در صورت نیاز با دکمه‌ی «بازگشت (Undo)» به حالت قبل برگردانید.',
    );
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

  const handleExportDocx = async () => {
    const blob = await exportTranscriptToDocxBlob(segments);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const base = mediaName ? mediaName.replace(/\.[^.]+$/, '') : 'navanevis-transcript';
    const res = await saveExportFile({
      defaultName: `${base}.docx`,
      filterName: 'سند Word استاندارد (.docx)',
      extensions: ['docx'],
      bytes,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    if (res.saved) {
      setStatusMessage(
        res.path ? `فایل DOCX در مسیر «${res.path}» ذخیره شد.` : 'فایل DOCX ذخیره شد.',
      );
    }
  };

  const handleExportTxt = async () => {
    const txt = renderTranscriptAsPlainText(segments);
    const bytes = new TextEncoder().encode(txt);
    const base = mediaName ? mediaName.replace(/\.[^.]+$/, '') : 'navanevis-transcript';
    const res = await saveExportFile({
      defaultName: `${base}.txt`,
      filterName: 'فایل متنی (.txt)',
      extensions: ['txt'],
      bytes,
      mimeType: 'text/plain;charset=utf-8',
    });
    if (res.saved) {
      setStatusMessage(
        res.path ? `فایل TXT در مسیر «${res.path}» ذخیره شد.` : 'فایل TXT ذخیره شد.',
      );
    }
  };

  const handleExportSrt = async () => {
    const srt = renderTranscriptAsSrt(segments);
    const bytes = new TextEncoder().encode(srt);
    const base = mediaName ? mediaName.replace(/\.[^.]+$/, '') : 'navanevis-transcript';
    const res = await saveExportFile({
      defaultName: `${base}.srt`,
      filterName: 'فایل زیرنویس (.srt)',
      extensions: ['srt'],
      bytes,
      mimeType: 'text/plain;charset=utf-8',
    });
    if (res.saved) {
      setStatusMessage(
        res.path ? `فایل SRT در مسیر «${res.path}» ذخیره شد.` : 'فایل SRT ذخیره شد.',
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
      speaker: refSeg?.speaker || 'گوینده‌ی ۱',
      text: '',
      hasTimestamp: options.timestampCadence !== 'none',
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
  };

  const totalChars = segments.reduce((acc, s) => acc + s.text.length, 0);

  return (
    <div
      onDragEnter={handleBrowserDragOver}
      onDragOver={handleBrowserDragOver}
      onDragLeave={handleBrowserDragLeave}
      onDrop={handleBrowserDrop}
      className="space-y-6 relative"
    >
      {/* Media Loader & Rules Control Surface */}
      <section
        className={`rounded-xl border bg-white dark:bg-zinc-900 p-5 space-y-5 transition-colors ${
          isDraggingOver
            ? 'border-blue-500 ring-2 ring-blue-500/25 bg-blue-50/40 dark:bg-blue-950/20'
            : 'border-zinc-200 dark:border-zinc-800'
        }`}
      >
        {/* Drag & Drop Quick Strip */}
        <div
          data-testid="workbench-dropzone"
          className={`rounded-lg border border-dashed px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs transition-colors ${
            isDraggingOver
              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200'
              : 'border-zinc-300 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-950/50 text-zinc-600 dark:text-zinc-300'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Upload className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="truncate">
              {isDraggingOver
                ? 'فایل را رها کنید تا بلافاصله بارگذاری شود...'
                : mediaName
                  ? `فایل بارگذاری‌شده: «${mediaName}» — برای تعویض، فایل جدیدی بکشید و اینجا رها کنید.`
                  : 'فایل صوتی یا تصویری را بکشید و در هر جای این صفحه رها کنید (MP3، WAV، M4A، MP4، MKV...)'}
            </span>
          </div>
          <span className="font-mono text-[11px] text-zinc-400 shrink-0" dir="ltr">
            Drag &amp; Drop
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-4">
          <div className="flex flex-wrap items-center gap-2.5">
            {isTauriDesktop() ? (
              <button
                type="button"
                onClick={handleDesktopPickMedia}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-zinc-900 dark:text-zinc-100 text-sm font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <FileAudio className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>انتخاب فایل صوتی یا تصویری</span>
              </button>
            ) : (
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-zinc-900 dark:text-zinc-100 text-sm font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0">
                <FileAudio className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>انتخاب فایل صوتی یا تصویری</span>
                <input
                  type="file"
                  accept="audio/*,video/*,.mkv,.mp4,.mp3,.wav,.m4a,.ogg,.webm"
                  onChange={handleBrowserFileChange}
                  className="sr-only"
                />
              </label>
            )}

            <button
              type="button"
              disabled={isTranscribing}
              onClick={handleStartTranscription}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Wand2 className="w-4 h-4" />
              <span>{isTranscribing ? 'در حال تبدیل گفتار...' : 'شروع تبدیل گفتار به متن'}</span>
            </button>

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
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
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
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
              {options.verbatimMode === 'clean'
                ? 'با اعمال قواعد شیوه‌نامه (یا پس از تبدیل)، آواهای تردید و لکنت حذف می‌شوند.'
                : 'عین کلمات، تپق‌ها و آواهای گفتاری بدون حذف حفظ می‌شوند.'}
            </p>
          </div>

          <div>
            <label
              htmlFor="tone-mode-select"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5"
            >
              لحن پیشنهادی به مدل Whisper
            </label>
            <select
              id="tone-mode-select"
              value={options.toneMode}
              onChange={(e) =>
                setOptions((o) => ({ ...o, toneMode: e.target.value as SpeechToneMode }))
              }
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100"
            >
              <option value="natural">پیش‌فرض مدل (بدون راهنما)</option>
              <option value="colloquial">پیشنهاد محاوره‌ای به Whisper حین تبدیل</option>
              <option value="formal">پیشنهاد رسمی / کتابی به Whisper حین تبدیل</option>
            </select>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
              فقط هنگام تبدیل صوت به مدل پیشنهاد می‌دهد؛ بدون تغییر خودکار متن.
            </p>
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

          <div className="md:col-span-2 lg:col-span-3 flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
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

            {/* Separate Experimental Register Converter + Undo */}
            <div className="flex flex-wrap items-center gap-2 border-t lg:border-t-0 pt-2 lg:pt-0 border-zinc-200 dark:border-zinc-800">
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                تبدیل آزمایشی لحن (مجزا از شیوه‌نامه):
              </span>
              <button
                type="button"
                onClick={() => handleApplyExperimentalTone('colloquial')}
                className="px-2.5 py-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-xs text-zinc-700 dark:text-zinc-200 transition-colors whitespace-nowrap"
              >
                به محاوره (تست)
              </button>
              <button
                type="button"
                onClick={() => handleApplyExperimentalTone('formal')}
                className="px-2.5 py-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-xs text-zinc-700 dark:text-zinc-200 transition-colors whitespace-nowrap"
              >
                به کتابی (تست)
              </button>
              <button
                type="button"
                disabled={undoStack.length === 0}
                onClick={handleUndoLastChange}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/50 disabled:opacity-40 disabled:pointer-events-none text-xs font-medium text-amber-900 dark:text-amber-200 transition-colors whitespace-nowrap"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>بازگشت (Undo){undoStack.length > 0 ? ` (${undoStack.length})` : ''}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Active Transcription Progress Bar */}
        {isTranscribing && progressInfo && (
          <div className="rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs text-blue-900 dark:text-blue-200">
              <span>{progressInfo.message}</span>
              <span className="font-mono tabular-nums">{progressInfo.percent}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-blue-100 dark:bg-blue-900 overflow-hidden">
              <div
                className="h-full bg-blue-600 transition-all duration-200"
                style={{ width: `${progressInfo.percent}%` }}
              />
            </div>
          </div>
        )}

        {!isSelectedModelInstalled && mediaName && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200">
            <span>
              مدل «{selectedModel.name}» هنوز نصب نشده است و برای تبدیل گفتار به متن مورد نیاز است.
            </span>
            <button
              type="button"
              onClick={onGoToModels}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-medium"
            >
              رفتن به مدیریت مدل‌ها
            </button>
          </div>
        )}

        {statusMessage && (
          <div className="flex items-center justify-between gap-3 rounded-lg bg-zinc-100 dark:bg-zinc-800 px-3.5 py-2 text-xs text-zinc-700 dark:text-zinc-300">
            <span>{statusMessage}</span>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 shrink-0"
            >
              بستن
            </button>
          </div>
        )}
      </section>

      {/* Sticky Audio/Video Sync Player Bar (works with loaded media OR timeline preview) */}
      <section className="sticky top-2 z-20 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-900/95 backdrop-blur px-4 py-3 shadow-sm space-y-3">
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
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              className="w-full max-h-56 rounded-lg bg-black"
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
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              className="hidden"
            />
          )
        )}

        <div className="flex flex-wrap items-center gap-3">
          {mediaUrl && (
            <>
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'توقف پخش' : 'شروع پخش'}
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white shrink-0"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={() => seekMedia(currentTime - seekStepSeconds, isPlaying, true)}
                aria-label={`عقب‌گرد ${seekStepSeconds} ثانیه`}
                title={`${seekStepSeconds} ثانیه قبل`}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span dir="ltr">-{seekStepSeconds}s</span>
              </button>

              <button
                type="button"
                onClick={() => seekMedia(currentTime + seekStepSeconds, isPlaying, true)}
                aria-label={`جلوگرد ${seekStepSeconds} ثانیه`}
                title={`${seekStepSeconds} ثانیه بعد`}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span dir="ltr">+{seekStepSeconds}s</span>
              </button>
            </>
          )}

          <div className="flex-1 min-w-[200px] flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={timelineDuration}
              step={0.2}
              value={Math.min(currentTime, timelineDuration)}
              onChange={(e) => seekMedia(Number(e.target.value), false, true)}
              aria-label="نوار زمان پخش و همگام‌سازی متن"
              className="w-full accent-blue-600 cursor-pointer"
            />
          </div>

          <div className="font-mono text-xs text-zinc-600 dark:text-zinc-400 tabular-nums shrink-0" dir="ltr">
            {formatTimestamp(currentTime)} / {formatTimestamp(timelineDuration)}
          </div>

          {mediaUrl && (
            <select
              aria-label="سرعت پخش"
              value={playbackRate}
              onChange={(e) => setPlaybackRate(Number(e.target.value))}
              className="rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-2 py-1 text-xs text-zinc-700 dark:text-zinc-200"
            >
              <option value={0.75}>0.75x</option>
              <option value={1}>1.0x</option>
              <option value={1.25}>1.25x</option>
              <option value={1.5}>1.5x</option>
              <option value={2}>2.0x</option>
            </select>
          )}

          <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={autoFollowAudio}
              onChange={(e) => setAutoFollowAudio(e.target.checked)}
              className="rounded border-zinc-300 text-blue-600"
            />
            <span>همگام‌سازی خودکار</span>
          </label>
        </div>
      </section>

      {/* Main Document Editor + Review Sidebar Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Continuous Text-Editor Document Workbench */}
        <section className="xl:col-span-8 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden">
          <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800">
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
              onClick={() => addEmptySegment()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>افزودن بند جدید</span>
            </button>
          </div>

          {/* Quick Tags + Active Line Single-Bar Controls (keeps 1000+ lines clean & fast) */}
          <div className="px-5 py-3 bg-zinc-50/70 dark:bg-zinc-950/50 border-b border-zinc-200 dark:border-zinc-800 space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_TAGS.map((tag) => (
                <button
                  key={tag.label}
                  type="button"
                  onClick={() => insertTagIntoActiveSegment(tag.build(currentTime))}
                  className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800/80 hover:bg-blue-50 dark:hover:bg-blue-950/40 hover:border-blue-300 dark:hover:border-blue-800 text-xs text-zinc-700 dark:text-zinc-300 transition-colors whitespace-nowrap"
                >
                  {tag.label}
                </button>
              ))}
            </div>

            {activeSegment && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-200/70 dark:border-zinc-800">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    خط فعال:
                  </span>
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
                    className="w-32 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-xs font-bold text-zinc-900 dark:text-zinc-100"
                  />

                  <label className="inline-flex items-center gap-1 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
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
                      className="rounded border-zinc-300"
                    />
                    <span>گوینده نامشخص (؟)</span>
                  </label>

                  <label className="inline-flex items-center gap-1 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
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
                      className="rounded border-zinc-300"
                    />
                    <Music className="w-3 h-3" />
                    <span>ترانه</span>
                  </label>
                </div>

                <div className="flex items-center gap-2.5">
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      !activeSegment.isLyrics && activeSegment.text.length > 500
                        ? 'text-red-600 dark:text-red-400 font-semibold'
                        : 'text-zinc-500 dark:text-zinc-400'
                    }`}
                  >
                    {activeSegment.text.length}/500
                  </span>

                  <button
                    type="button"
                    onClick={() => addEmptySegment(activeSegment.id)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <Plus className="w-3 h-3" />
                    <span>خط جدید</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setSegments((prev) => prev.filter((item) => item.id !== activeSegment.id))
                    }
                    aria-label={`حذف بند ${activeSegment.speaker}`}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs text-zinc-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Continuous Scrollable Document Sheet */}
          {segments.length === 0 ? (
            <div className="py-14 text-center space-y-3 px-6">
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                هنوز متنی در میز کار وجود ندارد. یک فایل انتخاب کنید یا بند جدید اضافه کنید.
              </p>
              <button
                type="button"
                onClick={() => addEmptySegment()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium"
              >
                <Plus className="w-4 h-4" />
                <span>شروع نگارش دستی</span>
              </button>
            </div>
          ) : (
            <div
              ref={docContainerRef}
              onFocusCapture={() => {
                isTypingRef.current = true;
              }}
              onBlurCapture={() => {
                isTypingRef.current = false;
              }}
              className="max-h-[66vh] overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/70 bg-white dark:bg-zinc-950/30"
            >
              {segments.map((seg) => (
                <DocumentLineRow
                  key={seg.id}
                  seg={seg}
                  isActive={activeSegId === seg.id}
                  isSynced={syncedSegId === seg.id}
                  isScrubbing={scrubbingSegId === seg.id}
                  onSelectAndSyncLine={handleSelectAndSyncLine}
                  onTextChange={handleTextChange}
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
                        setSyncedSegId(issue.segmentId);
                        rowRefs.current[issue.segmentId]?.scrollIntoView({
                          block: 'center',
                          behavior: 'smooth',
                        });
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
