import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileAudio,
  GitMerge,
  Music,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Scissors,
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
  formatTimestamp,
  isModelBinaryFilename,
  isSupportedMediaFilename,
  mergeSegmentWithNext,
  renameSpeakerInSegments,
  resolveSegmentWordTimings,
  splitSegmentAtCursor,
  tokenizeDisplayText,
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

interface CaretSelectionSnapshot {
  segId: string;
  start: number;
  end: number;
}

interface DocumentLineProps {
  seg: TranscriptSegment;
  timestampPlacement: TimestampPlacement;
  isActive: boolean;
  isEditing: boolean;
  isSynced: boolean;
  isScrubbing: boolean;
  playbackTimeSec: number | null;
  onSelectAndSyncLine: (seg: TranscriptSegment) => void;
  onSeekToWord: (seg: TranscriptSegment, wordStartSec: number) => void;
  onStartEdit: (segId: string) => void;
  onEndEdit: (segId: string) => void;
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
    isEditing,
    isSynced,
    isScrubbing,
    playbackTimeSec,
    onSelectAndSyncLine,
    onSeekToWord,
    onStartEdit,
    onEndEdit,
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
      if (!el || !isEditing) return;
      el.style.height = 'auto';
      el.style.height = `${Math.max(36, el.scrollHeight)}px`;
    }, [seg.text, isEditing]);

    const isOver500 = !seg.isLyrics && seg.text.length > 500;
    const isStartBoldExport =
      timestampPlacement === 'start_and_end' ||
      (timestampPlacement === 'start_before_speaker' && Boolean(seg.hasTimestamp));

    const tokenized = useMemo(() => tokenizeDisplayText(seg.text), [seg.text]);
    const wordTimings = useMemo(() => resolveSegmentWordTimings(seg), [seg]);
    const activeWordIdx =
      !isEditing && playbackTimeSec !== null
        ? findActiveWordIndex(wordTimings, playbackTimeSec)
        : -1;

    return (
      <div
        ref={(el) => registerRowRef(seg.id, el)}
        data-seg-id={seg.id}
        data-synced={isSynced ? 'true' : 'false'}
        data-over-limit={isOver500 ? 'true' : 'false'}
        onClick={() => onSelectAndSyncLine(seg)}
        className={`group px-4 py-3 border-r-4 transition-colors cursor-text ${
          isOver500
            ? 'border-red-500 bg-red-50/75 dark:bg-red-950/35'
            : isSynced
              ? 'border-sky-500 bg-sky-50/60 dark:bg-sky-950/30'
              : isActive
                ? 'border-slate-400 dark:border-zinc-500 bg-white/60 dark:bg-white/[0.04]'
                : 'border-transparent hover:bg-white/45 dark:hover:bg-white/[0.03]'
        }`}
      >
        <div className="flex items-start gap-2.5">
          {/* Timecode + Bold Speaker Lead + Direct Edit Trigger */}
          <div className="flex items-center gap-2 shrink-0 pt-1 select-none">
            <button
              type="button"
              onPointerDown={(e) => onTimestampPointerDown(e, seg)}
              onClick={(e) => onTimestampClick(e, seg)}
              onKeyDown={(e) => onTimestampKeyDown(e, seg)}
              title={
                isStartBoldExport
                  ? 'زمان‌نمای شروع (در DOCX با قالب Bold درج می‌شود) — کلیک: پخش | درگ: تنظیم زمان'
                  : 'زمان‌نمای همگام‌سازی صوت (Bold در محیط کار؛ در حالت «فقط متن» داخل DOCX چاپ نمی‌شود)'
              }
              aria-label={`زمان بند ${seg.speaker}: ${formatTimestamp(seg.startSec)}`}
              className={`font-mono text-xs font-bold tabular-nums cursor-ew-resize select-none transition-colors ${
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

          {/* Interactive Word-Synced Reading View <-> Seamless Inline Textarea */}
          <div className="flex-1 min-w-0">
            <div className="flex items-start gap-2">
              {isEditing ? (
                <textarea
                  ref={(el) => {
                    localTaRef.current = el;
                    registerTextareaRef(seg.id, el);
                  }}
                  autoFocus
                  rows={2}
                  value={seg.text}
                  onFocus={(e) => {
                    onSelectAndSyncLine(seg);
                    onCaretSync(seg.id, e.currentTarget);
                  }}
                  onClick={(e) => onCaretSync(seg.id, e.currentTarget)}
                  onKeyUp={(e) => onCaretSync(seg.id, e.currentTarget)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.currentTarget.blur();
                    }
                  }}
                  onSelect={(e) => onCaretSync(seg.id, e.currentTarget)}
                  onBlur={() => onEndEdit(seg.id)}
                  onChange={(e) => {
                    onTextChange(seg.id, e.target.value);
                    onCaretSync(seg.id, e.currentTarget);
                  }}
                  aria-label={`متن ${seg.speaker}`}
                  className="w-full resize-none overflow-hidden bg-transparent border-0 p-0 text-sm leading-7 text-slate-900 dark:text-zinc-100 focus:outline-none"
                />
              ) : (
                <div
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onSelectAndSyncLine(seg);
                    onStartEdit(seg.id);
                  }}
                  className="w-full text-sm leading-7 text-slate-900 dark:text-zinc-100 whitespace-pre-wrap break-words min-h-[28px]"
                >
                  {seg.text ? (
                    tokenized.tokens.map((tok, idx) => {
                      if (tok.kind === 'space') {
                        return <React.Fragment key={idx}>{tok.text}</React.Fragment>;
                      }
                      if (tok.kind === 'tag') {
                        return (
                          <button
                            key={idx}
                            type="button"
                            dir="ltr"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectAndSyncLine(seg);
                              onStartEdit(seg.id);
                            }}
                            title="کلیک برای ویرایش یا حذف این برچسب"
                            className="inline font-mono text-[13px] font-bold text-slate-950 dark:text-white mx-0.5 border-0 bg-transparent p-0 align-baseline cursor-text hover:text-sky-700 dark:hover:text-sky-300"
                          >
                            {tok.text}
                          </button>
                        );
                      }

                      const wIdx = tok.wordIndex ?? -1;
                      const wt = wIdx >= 0 ? wordTimings[wIdx] : undefined;
                      const isWordActive = wIdx >= 0 && wIdx === activeWordIdx;

                      return (
                        <button
                          key={idx}
                          type="button"
                          data-word-idx={wIdx}
                          data-word-active={isWordActive ? 'true' : 'false'}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (wt) {
                              onSeekToWord(seg, wt.startSec);
                            } else {
                              onSelectAndSyncLine(seg);
                            }
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            onSelectAndSyncLine(seg);
                            onStartEdit(seg.id);
                          }}
                          title={
                            wt
                              ? `پخش از «${tok.text}» (${formatTimestamp(wt.startSec)}) · دابل‌کلیک: ویرایش`
                              : 'دابل‌کلیک برای ویرایش متن'
                          }
                          className={`inline border-0 p-0 m-0 align-baseline font-inherit cursor-pointer transition-colors rounded px-0.5 ${
                            isWordActive
                              ? 'bg-amber-300/85 dark:bg-amber-400/35 text-slate-950 dark:text-white font-semibold ring-1 ring-amber-500/45'
                              : 'bg-transparent text-inherit hover:bg-sky-200/60 dark:hover:bg-sky-500/25'
                          }`}
                        >
                          {tok.text}
                        </button>
                      );
                    })
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectAndSyncLine(seg);
                        onStartEdit(seg.id);
                      }}
                      className="text-slate-400 dark:text-zinc-500 text-xs bg-transparent border-0 p-0 cursor-text"
                    >
                      برای نوشتن متن این بند کلیک کنید...
                    </button>
                  )}
                </div>
              )}

              {!isEditing && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectAndSyncLine(seg);
                    onStartEdit(seg.id);
                  }}
                  aria-label={`ویرایش متن ${seg.speaker}`}
                  title="ویرایش متن این بند (یا دابل‌کلیک روی متن)"
                  className="shrink-0 mt-1 p-1 rounded-md text-slate-400 hover:text-sky-600 dark:hover:text-sky-300 hover:bg-white/80 dark:hover:bg-white/10 opacity-70 group-hover:opacity-100 transition-opacity"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              )}

              {timestampPlacement === 'start_and_end' && (
                <span
                  className="font-mono text-xs font-bold text-sky-700 dark:text-sky-300 tabular-nums shrink-0 pt-1 select-none"
                  dir="ltr"
                >
                  [{formatTimestamp(seg.endSec)}]
                </span>
              )}
            </div>

            {isOver500 && (
              <div className="flex flex-wrap items-center gap-3 mt-1.5">
                <span className="font-mono text-[11px] font-semibold text-red-600 dark:text-red-400 tabular-nums">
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
  const [editingSegId, setEditingSegId] = useState<string | null>(null);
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
  const timelineDuration = duration > 0 ? duration : Math.max(30, maxSegmentEndSec);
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
      seekMedia(wordStartSec, true, false);
    },
    [seekMedia],
  );

  const handleStartEdit = useCallback((segId: string) => {
    setEditingSegId(segId);
  }, []);

  const handleEndEdit = useCallback((segId: string) => {
    setEditingSegId((prev) => (prev === segId ? null : prev));
  }, []);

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
        `فایل «${name}» بارگذاری شد. برای شروع روی «شروع تبدیل گفتار به متن» کلیک کنید.`,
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
      setStatusMessage(err instanceof Error ? err.message : 'خطا در انتخاب فایل');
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

    try {
      setIsTranscribing(true);
      setProgressInfo({ percent: 5, message: 'در حال آماده‌سازی فایل صوتی...' });
      setStatusMessage(null);

      const rawSegments = await transcribeMediaFile({
        filePath: mediaPath,
        modelId: selectedModel.filename,
        backend,
        language: transcriptionLanguage,
      });

      const coalesced = coalesceWhisperSegmentsIntoParagraphs(rawSegments, {
        insertSilenceMarkers: options.insertSilenceMarkers,
        autoSplitLongParagraphs: options.autoSplitLongParagraphs,
      });
      const formatted = autoApplyRulesAfterTranscribe
        ? applyRulesToSegments(coalesced, options)
        : coalesced;
      setSegments(formatted);
      setActiveSegId(formatted[0]?.id ?? null);
      setSyncedSegId(formatted[0]?.id ?? null);
      setStatusMessage(
        `تبدیل گفتار با مدل ${selectedModel.name} تکمیل شد (${formatted.length} بند).`,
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

  const handleApplyRules = () => {
    pushUndoSnapshot(segments);
    setSegments((prev) => applyRulesToSegments(prev, options));
    setStatusMessage('قواعد قطعی شیوه‌نامه GoTranscript (اعداد، درصد، املای هی و نیم‌فاصله) اعمال شد.');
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
    setEditingSegId(secondSeg.id);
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
      filterName: 'سند Word استاندارد GoTranscript (.docx)',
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
    setEditingSegId(newSeg.id);
    setSyncedSegId(newSeg.id);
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
      className="space-y-5 relative"
    >
      {/* Minimal Glassmorphic Media & Primary Actions Surface */}
      <section
        className={`rounded-2xl p-4 sm:p-5 space-y-4 transition-all glass-surface ${
          isDraggingOver ? 'ring-2 ring-sky-500/70' : ''
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {isTauriDesktop() ? (
              <button
                type="button"
                onClick={handleDesktopPickMedia}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300/75 dark:border-white/15 bg-white/75 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-slate-900 dark:text-zinc-100 text-xs sm:text-sm font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <FileAudio className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <span>انتخاب فایل صوتی یا ویدیو</span>
              </button>
            ) : (
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300/75 dark:border-white/15 bg-white/75 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-slate-900 dark:text-zinc-100 text-xs sm:text-sm font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0">
                <FileAudio className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <span>انتخاب فایل صوتی یا ویدیو</span>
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
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs sm:text-sm font-medium shadow-sm transition-colors whitespace-nowrap shrink-0"
            >
              <Wand2 className="w-4 h-4" />
              <span>{isTranscribing ? 'در حال تبدیل گفتار...' : 'شروع تبدیل گفتار به متن'}</span>
            </button>

            <button
              type="button"
              onClick={handleApplyRules}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300/75 dark:border-white/15 bg-white/70 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-slate-900 dark:text-zinc-100 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <span>اعمال قواعد شیوه‌نامه</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportDocx}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-zinc-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white text-xs sm:text-sm font-medium shadow-sm transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>خروجی DOCX</span>
          </button>
        </div>

        {/* Clean Single-Line Drop Hint */}
        <div
          data-testid="workbench-dropzone"
          className={`rounded-xl border border-dashed px-4 py-2 flex items-center justify-between gap-3 text-xs transition-colors ${
            isDraggingOver
              ? 'border-sky-500 bg-sky-50/75 dark:bg-sky-950/40 text-sky-900 dark:text-sky-200'
              : 'border-slate-300/70 dark:border-white/15 bg-white/40 dark:bg-white/[0.02] text-slate-600 dark:text-zinc-300'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Upload className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            <span className="truncate">
              {isDraggingOver
                ? 'فایل را رها کنید تا بارگذاری شود...'
                : mediaName
                  ? `فایل فعال: «${mediaName}» — برای تعویض، فایل جدیدی بکشید و رها کنید.`
                  : 'فایل صوتی یا تصویری را بکشید و در صفحه رها کنید (MP3، WAV، M4A، MP4، MKV)'}
            </span>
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
              <span className="font-mono tabular-nums">{progressInfo.percent}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-sky-200/60 dark:bg-sky-900/50 overflow-hidden">
              <div
                className="h-full bg-sky-600 transition-all duration-200"
                style={{ width: `${progressInfo.percent}%` }}
              />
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
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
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
                title="پخش / مکث (F1)"
                className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-sky-600 hover:bg-sky-700 text-white shrink-0"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={stopMedia}
                aria-label="توقف کامل پخش"
                title="توقف کامل و بازگشت به ابتدا (F2)"
                className="inline-flex items-center justify-center w-9 h-9 rounded-xl border border-slate-300/70 dark:border-white/15 bg-white/75 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-slate-700 dark:text-zinc-200 shrink-0"
              >
                <Square className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => seekMedia(currentTime - seekStepSeconds, isPlaying, true)}
                aria-label={`عقب‌گرد ${seekStepSeconds} ثانیه`}
                title={`عقب‌گرد ${seekStepSeconds} ثانیه (F3)`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-300/70 dark:border-white/15 text-xs text-slate-700 dark:text-zinc-300 hover:bg-white/70 dark:hover:bg-white/10 shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span dir="ltr">-{seekStepSeconds}s</span>
              </button>

              <button
                type="button"
                onClick={() => seekMedia(currentTime + seekStepSeconds, isPlaying, true)}
                aria-label={`جلوگرد ${seekStepSeconds} ثانیه`}
                title={`جلوگرد ${seekStepSeconds} ثانیه (F4)`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-300/70 dark:border-white/15 text-xs text-slate-700 dark:text-zinc-300 hover:bg-white/70 dark:hover:bg-white/10 shrink-0"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span dir="ltr">+{seekStepSeconds}s</span>
              </button>
            </>
          )}

          <div className="flex-1 min-w-[200px] flex items-center">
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

          <div className="font-mono text-xs text-slate-600 dark:text-zinc-400 tabular-nums shrink-0" dir="ltr">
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
          <span>برای پرش صوت به هر واژه روی آن کلمه کلیک کنید · دابل‌کلیک یا آیکن مداد برای ویرایش متن</span>
          <span className="font-mono tabular-nums" dir="ltr">
            F1: Play/Pause · F2: Stop · F3/F4: ±{seekStepSeconds}s · F6: 0.5x · F7: 1x · F8: 1.5x · F9: 2x
          </span>
        </div>
      </section>

      {/* Main Editor + Review Tools Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <section className="xl:col-span-8 rounded-2xl glass-surface overflow-hidden">
          <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 dark:border-white/10">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                سند ترانویسی GoTranscript
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                {segments.length} بند · {totalWords} واژه · Ctrl+K (ناگویا) · Ctrl+L (نامفهوم)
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
            <div className="flex flex-wrap items-center gap-1">
              {QUICK_TAGS.map((tag) => (
                <button
                  key={tag.label}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertTagIntoActiveSegment(tag.build(currentTime))}
                  className="px-2 py-0.5 rounded-lg border border-slate-300/70 dark:border-white/10 bg-white/75 dark:bg-white/5 hover:bg-sky-50 dark:hover:bg-sky-950/40 hover:border-sky-300 text-[11px] text-slate-700 dark:text-zinc-300 transition-colors whitespace-nowrap"
                >
                  {tag.label}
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
                    title="مکان‌نما را وسط بند قرار دهید و برای تقسیم به دو پاراگراف کلیک کنید"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-sky-300/80 dark:border-sky-800 bg-sky-50/80 dark:bg-sky-950/35 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-xs font-medium text-sky-800 dark:text-sky-200 transition-colors whitespace-nowrap"
                  >
                    <Scissors className="w-3 h-3" />
                    <span>تقسیم بند در محل مکان‌نما</span>
                  </button>

                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleMergeActiveWithNextParagraph}
                    disabled={!canMergeActiveWithNext}
                    title="ترکیب بند انتخاب‌شده با بند بعدی به صورت یک پاراگراف پیوسته"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-indigo-300/80 dark:border-indigo-800 bg-indigo-50/80 dark:bg-indigo-950/35 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 disabled:opacity-40 disabled:pointer-events-none text-xs font-medium text-indigo-800 dark:text-indigo-200 transition-colors whitespace-nowrap"
                  >
                    <GitMerge className="w-3 h-3" />
                    <span>ادغام با بند بعدی</span>
                  </button>

                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplySelectionTone('colloquial')}
                    title="فقط روی بخش انتخاب‌شده (هایلایت‌شده) اعمال می‌شود"
                    className="px-2 py-1 rounded-lg border border-slate-300/80 dark:border-white/15 bg-white/75 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-xs text-slate-700 dark:text-zinc-200 whitespace-nowrap"
                  >
                    انتخاب ← محاوره
                  </button>

                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplySelectionTone('formal')}
                    title="فقط روی بخش انتخاب‌شده (هایلایت‌شده) اعمال می‌شود"
                    className="px-2 py-1 rounded-lg border border-slate-300/80 dark:border-white/15 bg-white/75 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-xs text-slate-700 dark:text-zinc-200 whitespace-nowrap"
                  >
                    انتخاب ← کتابی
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
            <div className="py-14 text-center space-y-3 px-6">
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
              className="max-h-[65vh] overflow-y-auto divide-y divide-slate-200/50 dark:divide-white/10"
            >
              {segments.map((seg) => (
                <DocumentLineRow
                  key={seg.id}
                  seg={seg}
                  timestampPlacement={options.timestampPlacement}
                  isActive={activeSegId === seg.id}
                  isEditing={editingSegId === seg.id}
                  isSynced={syncedSegId === seg.id}
                  isScrubbing={scrubbingSegId === seg.id}
                  playbackTimeSec={
                    currentTime >= seg.startSec - 0.15 && currentTime <= seg.endSec + 0.15
                      ? currentTime
                      : null
                  }
                  onSelectAndSyncLine={handleSelectAndSyncLine}
                  onSeekToWord={handleSeekToWord}
                  onStartEdit={handleStartEdit}
                  onEndEdit={handleEndEdit}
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
        <aside className="xl:col-span-4 space-y-5">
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
                انطباق با شیوه‌نامه GoTranscript
              </h3>
              <span className="font-mono text-xs text-slate-500 dark:text-zinc-400 tabular-nums">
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
                        setEditingSegId(issue.segmentId);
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
    </div>
  );
};
