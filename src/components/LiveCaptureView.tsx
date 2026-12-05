import React, { useEffect, useRef, useState } from 'react';
import { Mic, MonitorSpeaker, Radio, Square, ArrowLeft, Download } from 'lucide-react';
import {
  isTauriDesktop,
  listenLiveAudioLevel,
  listenLiveCaptureError,
  listenLiveTranscriptSegment,
  startLiveAudioCapture,
  stopLiveAudioCapture,
} from '../services/desktopBridge';
import { buildWhisperPromptForTone, formatTimestamp } from '../rules/gotranscript';
import type {
  AudioSourceKind,
  ComputeBackend,
  ModelSpec,
  SpeechToneMode,
  TranscriptSegment,
} from '../types/transcription';

interface Props {
  selectedModel: ModelSpec;
  isSelectedModelInstalled: boolean;
  onGoToModels: () => void;
  backend: ComputeBackend;
  transcriptionLanguage: string;
  toneMode: SpeechToneMode;
  onSendToWorkbench: (segments: TranscriptSegment[]) => void;
}

export const LiveCaptureView: React.FC<Props> = ({
  selectedModel,
  isSelectedModelInstalled,
  onGoToModels,
  backend,
  transcriptionLanguage,
  toneMode,
  onSendToWorkbench,
}) => {
  const [source, setSource] = useState<AudioSourceKind>('mic_and_loopback');
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [levelPct, setLevelPct] = useState(0);
  const [liveSegments, setLiveSegments] = useState<TranscriptSegment[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    let unlistenSeg: (() => void) | undefined;
    let unlistenErr: (() => void) | undefined;
    let unlistenLvl: (() => void) | undefined;

    listenLiveTranscriptSegment((seg) => {
      setLiveSegments((prev) => [...prev, seg]);
    }).then((fn) => {
      unlistenSeg = fn;
    });

    listenLiveCaptureError((msg) => {
      setErrorMsg(msg);
      setIsRecording(false);
      setLevelPct(0);
    }).then((fn) => {
      unlistenErr = fn;
    });

    listenLiveAudioLevel((pct) => {
      setLevelPct(pct);
    }).then((fn) => {
      unlistenLvl = fn;
    });

    return () => {
      if (unlistenSeg) unlistenSeg();
      if (unlistenErr) unlistenErr();
      if (unlistenLvl) unlistenLvl();
    };
  }, []);

  useEffect(() => {
    if (!isRecording) return;
    const timer = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  const stopAll = async () => {
    setIsRecording(false);
    setLevelPct(0);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      await audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (isTauriDesktop()) {
      await stopLiveAudioCapture().catch(() => {});
    }
  };

  useEffect(() => {
    return () => {
      void stopAll();
    };
  }, []);

  const handleToggleCapture = async () => {
    setErrorMsg(null);
    if (isRecording) {
      await stopAll();
      return;
    }

    setElapsedSec(0);

    if (isTauriDesktop()) {
      if (!isSelectedModelInstalled) {
        setErrorMsg(
          `مدل «${selectedModel.name}» هنوز نصب نشده است. لطفاً ابتدا از بخش مدیریت مدل‌ها آن را دانلود یا اضافه کنید.`,
        );
        return;
      }
      try {
        await startLiveAudioCapture({
          source,
          modelId: selectedModel.filename,
          backend,
          language: transcriptionLanguage,
          initialPrompt: buildWhisperPromptForTone(toneMode),
        });
        setIsRecording(true);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'خطا در شروع ضبط صوت');
      }
      return;
    }

    // Browser preview: real Web Audio API microphone meter (WASAPI loopback requires Windows 11 desktop build)
    if (source === 'system_loopback') {
      setErrorMsg(
        'ضبط مستقیم صدای مرورگر/ویندوز (WASAPI Loopback) در نسخه نصبی Windows 11 اجرا می‌شود. در پیش‌نمایش مرورگر می‌توانید گزینه «میکروفون فیزیکی» را تست کنید.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        const avg = data.reduce((a, b) => a + b, 0) / data.length;
        setLevelPct(Math.min(100, Math.round((avg / 140) * 100)));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
      setIsRecording(true);
    } catch {
      setErrorMsg('دسترسی به میکروفون در مرورگر داده نشد یا میکروفون متصل نیست.');
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              تبدیل آنلاین گفتار به متن (میکروفون و صدای ویندوز)
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              مدل فعال: <span dir="ltr">{selectedModel.name}</span> · وضعیت:{' '}
              {isSelectedModelInstalled ? 'آماده' : 'نصب‌نشده'} · موتور: {backend.toUpperCase()}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <span className="font-mono text-sm font-medium text-zinc-700 dark:text-zinc-300 tabular-nums" dir="ltr">
              {formatTimestamp(elapsedSec)}
            </span>
            <button
              type="button"
              onClick={handleToggleCapture}
              className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isRecording
                  ? 'bg-red-600 hover:bg-red-700 text-white'
                  : 'bg-blue-600 hover:bg-blue-700 text-white'
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="w-4 h-4" />
                  <span>توقف ضبط</span>
                </>
              ) : (
                <>
                  <Radio className="w-4 h-4" />
                  <span>شروع ضبط و تبدیل زنده</span>
                </>
              )}
            </button>
          </div>
        </div>

        {!isSelectedModelInstalled && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
            <span>
              برای تبدیل زنده گفتار به متن، ابتدا باید مدل «{selectedModel.name}» را دانلود یا از سیستم اضافه کنید.
            </span>
            <button
              type="button"
              onClick={onGoToModels}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>رفتن به مدیریت مدل‌ها</span>
            </button>
          </div>
        )}

        {/* Source Selection */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {[
            {
              id: 'microphone' as AudioSourceKind,
              title: 'میکروفون فیزیکی',
              desc: 'دریافت مستقیم صدا از میکروفون پیش‌فرض ویندوز',
              icon: Mic,
            },
            {
              id: 'system_loopback' as AudioSourceKind,
              title: 'صدای محیط ویندوز / مرورگر',
              desc: 'ضبط مستقیم خروجی اسپیکر با WASAPI Loopback (ویدیوها و جلسات وب)',
              icon: MonitorSpeaker,
            },
            {
              id: 'mic_and_loopback' as AudioSourceKind,
              title: 'ترکیب میکروفون + صدای ویندوز',
              desc: 'مناسب ضبط مکالمات آنلاین و مصاحبه‌های دوطرفه',
              icon: Radio,
            },
          ].map((item) => {
            const Icon = item.icon;
            const active = source === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={isRecording}
                onClick={() => setSource(item.id)}
                className={`text-right rounded-lg border p-4 transition-colors ${
                  active
                    ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/20'
                    : 'border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                }`}
              >
                <div className="flex items-center gap-2 text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  <Icon className={`w-4 h-4 ${active ? 'text-blue-600 dark:text-blue-400' : 'text-zinc-500'}`} />
                  <span>{item.title}</span>
                </div>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1.5 leading-relaxed">
                  {item.desc}
                </p>
              </button>
            );
          })}
        </div>

        {/* Live Signal Level Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>سطح ورودی صدا</span>
            <span className="font-mono tabular-nums">{levelPct}%</span>
          </div>
          <div className="h-2 w-full rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
            <div
              className="h-full bg-blue-600 transition-all duration-75"
              style={{ width: `${levelPct}%` }}
            />
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
            {errorMsg}
          </div>
        )}
      </section>

      {/* Live Output Stream */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            خروجی لحظه‌ای
          </h3>
          {liveSegments.length > 0 && (
            <button
              type="button"
              onClick={() => onSendToWorkbench(liveSegments)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-medium"
            >
              <span>انتقال به میز کار ویرایش</span>
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {liveSegments.length === 0 ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400 py-8 text-center">
            {isRecording
              ? 'در حال شنود جریان صوتی؛ جملات پس از پردازش در هر بازه ۳ ثانیه‌ای اینجا ظاهر می‌شوند.'
              : 'با زدن دکمه «شروع ضبط و تبدیل زنده»، جملات به‌صورت پیوسته اینجا ثبت می‌شوند.'}
          </p>
        ) : (
          <div className="space-y-3">
            {liveSegments.map((seg) => (
              <div
                key={seg.id}
                className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 text-sm"
              >
                <div className="flex items-center gap-2 text-xs text-zinc-500 mb-1">
                  <span className="font-bold text-zinc-900 dark:text-zinc-100">{seg.speaker}:</span>
                  <span className="font-mono tabular-nums" dir="ltr">
                    [{formatTimestamp(seg.startSec)}]
                  </span>
                </div>
                <p className="text-zinc-800 dark:text-zinc-200 leading-relaxed">{seg.text}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
