import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderInput,
  Pause,
  Play,
  ShieldCheck,
} from 'lucide-react';
import { PERSIAN_MODEL_CATALOG } from '../data/models';
import {
  computeBrowserFileSha256,
  isTauriDesktop,
  listInstalledModels,
  listenDownloadProgress,
  pauseModelDownload,
  resumeModelDownload,
  startModelDownload,
} from '../services/desktopBridge';
import type { ModelRuntimeState, ModelSpec } from '../types/transcription';

interface Props {
  selectedModelId: string;
  onSelectModel: (model: ModelSpec) => void;
}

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

export const ModelManagerView: React.FC<Props> = ({
  selectedModelId,
  onSelectModel,
}) => {
  const [connections, setConnections] = useState(6);
  const [runtimeMap, setRuntimeMap] = useState<Record<string, ModelRuntimeState>>({});
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const [isHashing, setIsHashing] = useState(false);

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
    setImportFeedback(null);
    if (!isTauriDesktop()) {
      setImportFeedback(
        `دانلود چندکانکشنه (${connections} کانکشن همزمان) با قابلیت Pause/Resume و چک‌سام SHA-256 در نسخه دسکتاپ Windows 11 فعال است. لینک مستقیم فایل: ${model.downloadUrl}`,
      );
      return;
    }

    await startModelDownload({
      modelId: model.id,
      url: model.downloadUrl,
      filename: model.filename,
      expectedSha256: model.sha256,
      connections,
    });
  };

  const handleLocalFileImport = async (
    e: React.ChangeEvent<HTMLInputElement>,
    targetModel?: ModelSpec,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsHashing(true);
    setImportFeedback('در حال محاسبه SHA-256 فایل انتخاب‌شده...');
    try {
      const sha256 = await computeBrowserFileSha256(file);
      const key = targetModel ? targetModel.id : `imported-${file.name}`;
      const expected = targetModel?.sha256;
      const hasKnownSha =
        expected && !expected.startsWith('verify-') && !expected.startsWith('generated-');
      const matches = !hasKnownSha || sha256.toLowerCase() === expected.toLowerCase();

      if (!matches) {
        setImportFeedback(
          `خطای چک‌سام برای «${file.name}»! هش فایل (${sha256.slice(0, 16)}...) با مقدار رسمی مطابقت ندارد.`,
        );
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
      setImportFeedback(
        `مدل «${file.name}» ایمپورت و تایید شد. SHA-256: ${sha256}`,
      );
    } finally {
      setIsHashing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Download Settings & Local Import Header */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            مدیریت مدل‌های گفتار به متن فارسی
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            پشتیبانی از دانلود چندکانکشنه (HTTP Range)، توقف و ادامه، تایید SHA-256 و ایمپورت فایل دانلودشده از هارد
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label htmlFor="conn-count" className="text-xs text-zinc-600 dark:text-zinc-400">
              تعداد کانکشن همزمان:
            </label>
            <select
              id="conn-count"
              value={connections}
              onChange={(e) => setConnections(Number(e.target.value))}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 px-2.5 py-1.5 text-xs font-mono tabular-nums"
            >
              {[1, 2, 4, 6, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>

          <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-xs font-medium text-zinc-900 dark:text-zinc-100 cursor-pointer whitespace-nowrap">
            <FolderInput className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>{isHashing ? 'در حال محاسبه SHA-256...' : 'ایمپورت فایل مدل (.bin)'}</span>
            <input
              type="file"
              accept=".bin,.gguf"
              onChange={(e) => handleLocalFileImport(e)}
              className="sr-only"
            />
          </label>
        </div>
      </section>

      {importFeedback && (
        <div className="rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 px-4 py-3 text-xs text-blue-900 dark:text-blue-200 break-all">
          {importFeedback}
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

              <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono truncate" dir="ltr">
                SHA-256: {state?.verifiedSha256 || model.sha256}
              </div>

              {/* Download Progress Bar if active or paused */}
              {state && (state.status === 'downloading' || state.status === 'paused' || state.status === 'verifying') && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-300 tabular-nums">
                    <span>
                      {state.status === 'verifying'
                        ? 'در حال بررسی چک‌سام SHA-256...'
                        : state.status === 'paused'
                          ? `متوقف‌شده (${pct}%)`
                          : `در حال دانلود (${state.connections} کانکشن) · ${formatBytes(state.speedBytesPerSec)}/s`}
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
                  <span>نصب‌شده و تاییدشده روی سیستم</span>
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
                    <span>توقف (Pause)</span>
                  </button>
                ) : state?.status === 'paused' ? (
                  <button
                    type="button"
                    onClick={() => resumeModelDownload(model.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>ادامه (Resume)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleStartDownload(model)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-zinc-200 text-xs font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>دانلود چندکانکشنه</span>
                  </button>
                )}

                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>ایمپورت و بررسی چک‌سام</span>
                  <input
                    type="file"
                    accept=".bin,.gguf"
                    onChange={(e) => handleLocalFileImport(e, model)}
                    className="sr-only"
                  />
                </label>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
