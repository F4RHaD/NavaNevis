import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderInput,
  Pause,
  Play,
} from 'lucide-react';
import { PERSIAN_MODEL_CATALOG } from '../data/models';
import {
  computeBrowserFileSha256,
  isTauriDesktop,
  listInstalledModels,
  listenDownloadProgress,
  pauseModelDownload,
  pickAndImportModelFile,
  resumeModelDownload,
  startModelDownload,
} from '../services/desktopBridge';
import type { ModelRuntimeState, ModelSpec } from '../types/transcription';

interface Props {
  selectedModelId: string;
  onSelectModel: (model: ModelSpec) => void;
}

const DEFAULT_PARALLEL_CONNECTIONS = 6;

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${seconds} ثانیه`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m} دقیقه و ${s} ثانیه`;
}

async function checkBrowserGgmlHeader(file: File): Promise<string | null> {
  if (file.size < 1024 * 1024) {
    return 'حجم فایل انتخاب‌شده بسیار کم است و نمی‌تواند یک مدل معتبر Whisper باشد.';
  }
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const magic = String.fromCharCode(...head);
  if (magic === 'GGUF') {
    return 'این فایل با فرمت GGUF ذخیره شده است. نوانویس برای مدل‌های گفتار به متن از فرمت GGML (فایل .bin) استفاده می‌کند.';
  }
  const validMagics = new Set(['lmgg', 'ggml', 'fmgg', 'ggmf', 'tjgg', 'ggjt']);
  if (!validMagics.has(magic)) {
    return 'فرمت این فایل معتبر نیست. لطفاً فایل مدل Whisper با فرمت GGML (.bin) را انتخاب کنید.';
  }
  return null;
}

export const ModelManagerView: React.FC<Props> = ({
  selectedModelId,
  onSelectModel,
}) => {
  const [runtimeMap, setRuntimeMap] = useState<Record<string, ModelRuntimeState>>({});
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'success' | 'error'; text: string } | null>(null);
  const [isVerifyingFile, setIsVerifyingFile] = useState(false);

  useEffect(() => {
    listInstalledModels().then((installed) => {
      if (Object.keys(installed).length > 0) {
        setRuntimeMap((prev) => ({ ...prev, ...installed }));
      }
    });

    let unlisten: (() => void) | undefined;
    listenDownloadProgress(({ modelId, state }) => {
      setRuntimeMap((prev) => ({ ...prev, [modelId]: state }));
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleStartDownload = async (model: ModelSpec) => {
    setFeedback(null);
    if (!isTauriDesktop()) {
      setFeedback({
        kind: 'info',
        text: `دانلود خودکار مدل‌ها با قابلیت توقف و ادامه در نسخه دسکتاپ Windows 11 فعال است. لینک مستقیم دریافت این مدل: ${model.downloadUrl}`,
      });
      return;
    }

    await startModelDownload({
      modelId: model.id,
      url: model.downloadUrl,
      filename: model.filename,
      expectedSha256: model.sha256,
      connections: DEFAULT_PARALLEL_CONNECTIONS,
    });
  };

  const handleDesktopImport = async (targetModel?: ModelSpec) => {
    setFeedback(null);
    setIsVerifyingFile(true);
    try {
      const result = await pickAndImportModelFile({
        modelId: targetModel ? targetModel.id : `custom-${Date.now()}`,
        targetFilename: targetModel?.filename,
        expectedSha256: targetModel?.sha256,
      });
      if (!result) return;

      const key = targetModel ? targetModel.id : result.localPath;
      setRuntimeMap((prev) => ({
        ...prev,
        [key]: {
          status: 'installed',
          downloadedBytes: result.sizeBytes,
          totalBytes: result.sizeBytes,
          speedBytesPerSec: 0,
          etaSeconds: 0,
          connections: 0,
          localPath: result.localPath,
          verifiedSha256: result.sha256,
        },
      }));
      setFeedback({
        kind: 'success',
        text: targetModel
          ? `مدل «${targetModel.name}» با موفقیت بررسی و آماده استفاده شد.`
          : 'فایل مدل انتخاب‌شده با موفقیت بررسی و به برنامه اضافه شد.',
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'افزودن فایل مدل با خطا مواجه شد.',
      });
    } finally {
      setIsVerifyingFile(false);
    }
  };

  const handleBrowserFileImport = async (
    e: React.ChangeEvent<HTMLInputElement>,
    targetModel?: ModelSpec,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsVerifyingFile(true);
    setFeedback({ kind: 'info', text: 'در حال بررسی سلامت فایل انتخاب‌شده...' });
    try {
      const headerError = await checkBrowserGgmlHeader(file);
      if (headerError) {
        setFeedback({ kind: 'error', text: headerError });
        return;
      }

      const sha256 = await computeBrowserFileSha256(file);
      const key = targetModel ? targetModel.id : `imported-${file.name}`;
      const expected = targetModel?.sha256;
      const hasKnownSha =
        expected && !expected.startsWith('verify-') && !expected.startsWith('generated-');
      const matches = !hasKnownSha || sha256.toLowerCase() === expected.toLowerCase();

      if (!matches) {
        setFeedback({
          kind: 'error',
          text: `فایل «${file.name}» با نسخه‌ی رسمی این مدل مطابقت ندارد یا هنگام دانلود ناقص مانده است. اگر نسخه تبدیل‌شده‌ی شخصی دارید، از دکمه‌ی «افزودن فایل مدل از سیستم» در بالای صفحه استفاده کنید.`,
        });
        return;
      }

      setRuntimeMap((prev) => ({
        ...prev,
        [key]: {
          status: 'installed',
          downloadedBytes: file.size,
          totalBytes: file.size,
          speedBytesPerSec: 0,
          etaSeconds: 0,
          connections: 0,
          localPath: file.name,
          verifiedSha256: sha256,
        },
      }));
      setFeedback({
        kind: 'success',
        text: `فایل مدل «${file.name}» با موفقیت بررسی و آماده استفاده شد.`,
      });
    } finally {
      setIsVerifyingFile(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Download & Local Import Header */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            مدیریت مدل‌های گفتار به متن فارسی
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            دریافت مستقیم با سرعت بالا، امکان توقف و ادامه و افزودن فایل مدل از روی کامپیوتر
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isTauriDesktop() ? (
            <button
              type="button"
              disabled={isVerifyingFile}
              onClick={() => handleDesktopImport()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-xs font-medium text-zinc-900 dark:text-zinc-100 cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <FolderInput className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>{isVerifyingFile ? 'در حال بررسی فایل...' : 'افزودن فایل مدل از سیستم'}</span>
            </button>
          ) : (
            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-xs font-medium text-zinc-900 dark:text-zinc-100 cursor-pointer whitespace-nowrap">
              <FolderInput className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>{isVerifyingFile ? 'در حال بررسی فایل...' : 'افزودن فایل مدل از سیستم'}</span>
              <input
                type="file"
                accept=".bin"
                onChange={(e) => handleBrowserFileImport(e)}
                className="sr-only"
              />
            </label>
          )}
        </div>
      </section>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs break-words ${
            feedback.kind === 'error'
              ? 'border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-red-900 dark:text-red-200'
              : feedback.kind === 'success'
                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                : 'border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Model Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {PERSIAN_MODEL_CATALOG.map((model) => {
          const state = runtimeMap[model.id] || runtimeMap[model.filename];
          const isSelected = selectedModelId === model.id;
          const pct =
            state && state.totalBytes > 0
              ? Math.min(100, Math.round((state.downloadedBytes / state.totalBytes) * 100))
              : 0;

          return (
            <article
              key={model.id}
              className={`rounded-xl border p-5 space-y-4 transition-colors ${
                isSelected
                  ? 'border-blue-600 bg-white dark:bg-zinc-900'
                  : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100" dir="ltr">
                    {model.name}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 mt-1 tabular-nums">
                    <span className="font-mono">{model.quantization}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{model.sizeLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {model.minVramGb > 0
                        ? `حداقل ${model.minVramGb}GB VRAM`
                        : 'قابل اجرا روی CPU'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectModel(model)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-blue-600 text-white'
                      : 'border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  {isSelected ? 'مدل فعال' : 'انتخاب مدل'}
                </button>
              </div>

              <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                {model.recommendedFor} — {model.notes}
              </p>

              {/* Download Progress Bar if active or paused */}
              {state && (state.status === 'downloading' || state.status === 'paused' || state.status === 'verifying') && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-300 tabular-nums">
                    <span>
                      {state.status === 'verifying'
                        ? 'در حال بررسی سلامت فایل...'
                        : state.status === 'paused'
                          ? `متوقف‌شده (${pct}%)`
                          : `در حال دانلود پرسرعت · ${formatBytes(state.speedBytesPerSec)}/s`}
                    </span>
                    <span>
                      {formatBytes(state.downloadedBytes)} / {formatBytes(state.totalBytes)} · باقیمانده:{' '}
                      {formatEta(state.etaSeconds)}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-blue-600 transition-all duration-200"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              )}

              {state?.status === 'installed' && (
                <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>نصب‌شده و آماده استفاده</span>
                </div>
              )}

              {state?.status === 'error' && state.errorMessage && (
                <div className="text-xs text-red-600 dark:text-red-400">{state.errorMessage}</div>
              )}

              {/* Action Controls */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                {state?.status === 'downloading' ? (
                  <button
                    type="button"
                    onClick={() => pauseModelDownload(model.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>توقف موقت</span>
                  </button>
                ) : state?.status === 'paused' ? (
                  <button
                    type="button"
                    onClick={() => resumeModelDownload(model.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>ادامه دانلود</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleStartDownload(model)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-zinc-200 text-xs font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>دانلود مدل</span>
                  </button>
                )}

                {isTauriDesktop() ? (
                  <button
                    type="button"
                    disabled={isVerifyingFile}
                    onClick={() => handleDesktopImport(model)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-60"
                  >
                    <FolderInput className="w-3.5 h-3.5" />
                    <span>افزودن از کامپیوتر</span>
                  </button>
                ) : (
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer">
                    <FolderInput className="w-3.5 h-3.5" />
                    <span>افزودن از کامپیوتر</span>
                    <input
                      type="file"
                      accept=".bin"
                      onChange={(e) => handleBrowserFileImport(e, model)}
                      className="sr-only"
                    />
                  </label>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
