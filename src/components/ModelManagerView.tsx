import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FolderInput,
  Pause,
  Play,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  extractBasename,
  isModelBinaryFilename,
  matchCatalogModel,
} from '../rules/transcriptionRules';
import {
  computeBrowserFileSha256,
  deleteInstalledModel,
  extractBridgeErrorMessage,
  importLocalModelFile,
  isTauriDesktop,
  listenTauriFileDrop,
  pauseModelDownload,
  pickAndImportModelFile,
  resumeModelDownload,
  startModelDownload,
} from '../services/desktopBridge';
import type { ModelRuntimeState, ModelSpec } from '../types/transcription';

interface Props {
  isActive: boolean;
  catalog: ModelSpec[];
  selectedModelId: string;
  downloadConnections: number;
  runtimeMap: Record<string, ModelRuntimeState>;
  setRuntimeMap: React.Dispatch<React.SetStateAction<Record<string, ModelRuntimeState>>>;
  onSelectModel: (model: ModelSpec) => void;
  onRegisterCustomModel: (model: ModelSpec) => void;
  onRemoveCustomModel: (modelId: string) => void;
  onRefreshInstalled: () => Promise<void>;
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

async function checkBrowserGgmlHeader(file: File): Promise<string | null> {
  if (file.size < 1024 * 1024) {
    return 'حجم فایل انتخاب‌شده بسیار کم است و نمی‌تواند یک مدل معتبر Whisper باشد.';
  }
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const magic = String.fromCharCode(...head);
  if (magic === 'GGUF') {
    return 'این فایل با فرمت GGUF ذخیره شده است. Transync برای مدل‌های گفتار به متن از فرمت GGML (فایل .bin) استفاده می‌کند.';
  }
  const validMagics = new Set(['lmgg', 'ggml', 'fmgg', 'ggmf', 'tjgg', 'ggjt']);
  if (!validMagics.has(magic)) {
    return 'فرمت این فایل معتبر نیست. لطفاً فایل مدل Whisper با فرمت GGML (.bin) را انتخاب کنید.';
  }
  return null;
}

export const ModelManagerView: React.FC<Props> = ({
  isActive,
  catalog,
  selectedModelId,
  downloadConnections,
  runtimeMap,
  setRuntimeMap,
  onSelectModel,
  onRegisterCustomModel,
  onRemoveCustomModel,
  onRefreshInstalled,
}) => {
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'success' | 'error'; text: string } | null>(null);
  const [isVerifyingFile, setIsVerifyingFile] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const handleStartDownload = async (model: ModelSpec) => {
    setFeedback(null);
    if (!isTauriDesktop()) {
      setFeedback({
        kind: 'info',
        text: `دانلود پرسرعت مدل با قابلیت توقف و ادامه در نسخه دسکتاپ Windows 11 فعال است. لینک مستقیم دریافت: ${model.downloadUrl}`,
      });
      return;
    }

    await startModelDownload({
      modelId: model.id,
      url: model.downloadUrl,
      filename: model.filename,
      expectedSha256: model.sha256,
      connections: downloadConnections,
    });
  };

  const applyImportedResult = useCallback(
    (
      targetModel: ModelSpec | undefined,
      filename: string,
      localPath: string,
      sizeBytes: number,
      sha256: string,
    ) => {
      const matched = targetModel ?? matchCatalogModel(catalog, filename, sha256) ?? undefined;
      const state: ModelRuntimeState = {
        status: 'installed',
        downloadedBytes: sizeBytes,
        totalBytes: sizeBytes,
        speedBytesPerSec: 0,
        etaSeconds: 0,
        connections: 0,
        localPath,
        verifiedSha256: sha256,
      };

      if (matched) {
        setRuntimeMap((prev) => ({
          ...prev,
          [matched.id]: state,
          [matched.filename]: state,
          [filename]: state,
        }));
        onSelectModel(matched);
        setFeedback({
          kind: 'success',
          text: `مدل «${matched.name}» با موفقیت بررسی، نصب و فعال شد.`,
        });
      } else {
        const customSpec: ModelSpec = {
          id: `custom-${filename}`,
          name: filename.replace(/\.bin$/i, ''),
          repoId: 'local-import',
          filename,
          format: 'ggml',
          quantization: 'Custom GGML',
          sizeBytes,
          sizeLabel: formatBytes(sizeBytes),
          minVramGb: 2,
          recommendedFor: 'مدل شخصی اضافه‌شده از سیستم',
          downloadUrl: '',
          sha256,
          notes: 'فایل مدل گفتار به متن اضافه‌شده از کامپیوتر شما.',
        };
        onRegisterCustomModel(customSpec);
        setRuntimeMap((prev) => ({
          ...prev,
          [customSpec.id]: state,
          [customSpec.filename]: state,
        }));
        onSelectModel(customSpec);
        setFeedback({
          kind: 'success',
          text: `مدل شخصی «${customSpec.name}» با موفقیت بررسی، نصب و فعال شد.`,
        });
      }
    },
    [catalog, onRegisterCustomModel, onSelectModel, setRuntimeMap],
  );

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

      const filename = result.filename || extractBasename(result.localPath);
      applyImportedResult(targetModel, filename, result.localPath, result.sizeBytes, result.sha256);
      await onRefreshInstalled();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: extractBridgeErrorMessage(err, 'افزودن فایل مدل با خطا مواجه شد.'),
      });
    } finally {
      setIsVerifyingFile(false);
    }
  };

  const handleDesktopDropPath = useCallback(
    async (sourcePath: string) => {
      const base = extractBasename(sourcePath);
      if (!isModelBinaryFilename(base)) {
        setFeedback({
          kind: 'error',
          text: `فایل «${base}» فرمت مدل .bin نیست. فایل‌های صوتی را روی صفحه اصلی بکشید.`,
        });
        return;
      }

      setFeedback({ kind: 'info', text: `در حال بررسی و افزودن مدل «${base}»...` });
      setIsVerifyingFile(true);
      try {
        const matched = matchCatalogModel(catalog, base);
        const result = await importLocalModelFile({
          modelId: matched ? matched.id : `custom-${Date.now()}`,
          sourcePath,
          targetFilename: matched?.filename,
          expectedSha256: matched?.sha256,
        });
        const filename = result.filename || extractBasename(result.localPath);
        applyImportedResult(matched ?? undefined, filename, result.localPath, result.sizeBytes, result.sha256);
        await onRefreshInstalled();
      } catch (err) {
        setFeedback({
          kind: 'error',
          text: extractBridgeErrorMessage(err, 'افزودن فایل مدل با خطا مواجه شد.'),
        });
      } finally {
        setIsVerifyingFile(false);
      }
    },
    [applyImportedResult, catalog, onRefreshInstalled],
  );

  const handleDesktopDropPathRef = useRef(handleDesktopDropPath);
  handleDesktopDropPathRef.current = handleDesktopDropPath;

  useEffect(() => {
    if (!isTauriDesktop() || !isActive) {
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
        if (firstPath) {
          void handleDesktopDropPathRef.current(firstPath);
        }
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [isActive]);

  const importBrowserFile = async (file: File, targetModel?: ModelSpec) => {
    if (!isModelBinaryFilename(file.name)) {
      setFeedback({
        kind: 'error',
        text: `فایل «${file.name}» پسوند .bin ندارد.`,
      });
      return;
    }

    setIsVerifyingFile(true);
    setFeedback({ kind: 'info', text: 'در حال بررسی سلامت فایل انتخاب‌شده...' });
    try {
      const headerError = await checkBrowserGgmlHeader(file);
      if (headerError) {
        setFeedback({ kind: 'error', text: headerError });
        return;
      }

      const sha256 = await computeBrowserFileSha256(file);
      const expected = targetModel?.sha256;
      const hasKnownSha =
        expected && !expected.startsWith('verify-') && !expected.startsWith('generated-');
      const matches = !hasKnownSha || sha256.toLowerCase() === expected.toLowerCase();

      if (!matches) {
        setFeedback({
          kind: 'error',
          text: `فایل «${file.name}» با نسخه‌ی رسمی این مدل مطابقت ندارد. از دکمه‌ی «افزودن فایل مدل از سیستم» استفاده کنید.`,
        });
        return;
      }

      applyImportedResult(targetModel, targetModel?.filename ?? file.name, file.name, file.size, sha256);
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
    await importBrowserFile(file, targetModel);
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
      void importBrowserFile(file);
    }
  };

  const handleDeleteModel = async (model: ModelSpec) => {
    setFeedback(null);
    try {
      if (isTauriDesktop()) {
        await deleteInstalledModel(model.filename);
      }
      setRuntimeMap((prev) => {
        const next = { ...prev };
        delete next[model.id];
        delete next[model.filename];
        return next;
      });
      if (model.repoId === 'local-import') {
        onRemoveCustomModel(model.id);
      }
      setFeedback({
        kind: 'info',
        text: `فایل مدل «${model.name}» از حافظه برنامه حذف شد.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: extractBridgeErrorMessage(err, 'حذف فایل مدل ناموفق بود.'),
      });
    }
  };

  return (
    <div
      onDragEnter={handleBrowserDragOver}
      onDragOver={handleBrowserDragOver}
      onDragLeave={handleBrowserDragLeave}
      onDrop={handleBrowserDrop}
      className="space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 glass-subtle rounded-xl p-4">
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
            مدل‌های آفلاین گفتار به متن فارسی
          </h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            دانلود مستقیم با قابلیت توقف و ادامه، یا کشیدن و رها کردن فایل مدل (.bin)
          </p>
        </div>

        {isTauriDesktop() ? (
          <button
            type="button"
            disabled={isVerifyingFile}
            onClick={() => handleDesktopImport()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300/70 dark:border-white/15 bg-white/75 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-xs font-medium text-slate-900 dark:text-zinc-100 cursor-pointer whitespace-nowrap disabled:opacity-60 transition-colors"
          >
            <FolderInput className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <span>{isVerifyingFile ? 'در حال بررسی فایل...' : 'افزودن فایل مدل از سیستم'}</span>
          </button>
        ) : (
          <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300/70 dark:border-white/15 bg-white/75 dark:bg-white/5 hover:bg-white dark:hover:bg-white/10 text-xs font-medium text-slate-900 dark:text-zinc-100 cursor-pointer whitespace-nowrap transition-colors">
            <FolderInput className="w-4 h-4 text-sky-600 dark:text-sky-400" />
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

      <div
        data-testid="models-dropzone"
        className={`rounded-xl border border-dashed px-4 py-2.5 flex items-center gap-2 text-xs transition-colors ${
          isDraggingOver
            ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/40 text-sky-900 dark:text-sky-200'
            : 'border-slate-300/70 dark:border-white/15 bg-white/35 dark:bg-white/[0.02] text-slate-600 dark:text-zinc-300'
        }`}
      >
        <Upload className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
        <span>
          {isDraggingOver
            ? 'فایل مدل (.bin) را رها کنید تا بررسی و نصب شود...'
            : 'فایل مدل GGML (.bin) را می‌توانید مستقیم بکشید و اینجا رها کنید.'}
        </span>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs break-words ${
            feedback.kind === 'error'
              ? 'border-red-300/70 dark:border-red-800/60 bg-red-50/75 dark:bg-red-950/30 text-red-900 dark:text-red-200'
              : feedback.kind === 'success'
                ? 'border-emerald-300/70 dark:border-emerald-800/60 bg-emerald-50/75 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                : 'border-sky-300/70 dark:border-sky-800/60 bg-sky-50/75 dark:bg-sky-950/30 text-sky-900 dark:text-sky-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {catalog.map((model) => {
          const state = runtimeMap[model.id] || runtimeMap[model.filename];
          const isInstalled = state?.status === 'installed';
          const isSelected = selectedModelId === model.id;
          const pct =
            state && state.totalBytes > 0
              ? Math.min(100, Math.round((state.downloadedBytes / state.totalBytes) * 100))
              : 0;

          return (
            <article
              key={model.id}
              className={`rounded-xl p-4 space-y-3 transition-all glass-subtle ${
                isSelected ? 'ring-2 ring-sky-500/70 border-sky-400/60' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-2.5">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-zinc-100" dir="ltr">
                    {model.name}
                  </h4>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-zinc-400 mt-1 tabular-nums">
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
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    isSelected
                      ? 'bg-sky-600 text-white'
                      : 'border border-slate-300/70 dark:border-white/15 text-slate-700 dark:text-zinc-200 hover:bg-white/80 dark:hover:bg-white/10'
                  }`}
                >
                  {isSelected ? 'مدل فعال' : 'انتخاب مدل'}
                </button>
              </div>

              <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                {model.recommendedFor} — {model.notes}
              </p>

              {state && (state.status === 'downloading' || state.status === 'paused' || state.status === 'verifying') && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-zinc-300 tabular-nums">
                    <span>
                      {state.status === 'verifying'
                        ? 'در حال بررسی سلامت فایل...'
                        : state.status === 'paused'
                          ? `متوقف‌شده (${pct}%)`
                          : `در حال دانلود · ${formatBytes(state.speedBytesPerSec)}/s`}
                    </span>
                    <span>
                      {formatBytes(state.downloadedBytes)} / {formatBytes(state.totalBytes)} ·{' '}
                      {formatEta(state.etaSeconds)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200/70 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-sky-600 transition-all duration-200"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              )}

              {isInstalled && (() => {
                const catalogSha = model.sha256.trim().toLowerCase();
                const hasRealCatalogSha =
                  catalogSha.length === 64 && /^[0-9a-f]{64}$/.test(catalogSha);
                const installedSha = state?.verifiedSha256?.trim().toLowerCase() ?? '';
                const isOutdated =
                  hasRealCatalogSha && installedSha.length === 64 && installedSha !== catalogSha;
                return isOutdated ? (
                  <div className="flex items-start gap-1.5 rounded-lg border border-amber-300/80 dark:border-amber-700/60 bg-amber-50/80 dark:bg-amber-950/35 px-2.5 py-2 text-xs text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      نسخه جدیدتر این مدل منتشر شده است؛ برای دریافت نسخه جدید، مدل را حذف و دوباره دانلود کنید.
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>نصب‌شده و آماده استفاده</span>
                  </div>
                );
              })()}

              {state?.status === 'error' && state.errorMessage && (
                <div className="text-xs text-red-600 dark:text-red-400">{state.errorMessage}</div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/60 dark:border-white/10">
                {isInstalled ? (
                  <button
                    type="button"
                    onClick={() => handleDeleteModel(model)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-50/80 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف مدل</span>
                  </button>
                ) : state?.status === 'downloading' ? (
                  <button
                    type="button"
                    onClick={() => pauseModelDownload(model.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-white/15 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-white/70 dark:hover:bg-white/10"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>توقف موقت</span>
                  </button>
                ) : state?.status === 'paused' ? (
                  <button
                    type="button"
                    onClick={() => resumeModelDownload(model.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>ادامه دانلود</span>
                  </button>
                ) : model.downloadUrl ? (
                  <button
                    type="button"
                    onClick={() => handleStartDownload(model)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:bg-slate-800 dark:hover:bg-zinc-200 text-xs font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>دانلود مدل</span>
                  </button>
                ) : null}

                {model.repoId !== 'local-import' && (
                  isTauriDesktop() ? (
                    <button
                      type="button"
                      disabled={isVerifyingFile}
                      onClick={() => handleDesktopImport(model)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300/80 dark:border-white/15 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-white/80 dark:hover:bg-white/10 cursor-pointer disabled:opacity-60"
                    >
                      <FolderInput className="w-3.5 h-3.5" />
                      <span>{isInstalled ? 'جایگزینی فایل' : 'افزودن از کامپیوتر'}</span>
                    </button>
                  ) : (
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300/80 dark:border-white/15 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-white/80 dark:hover:bg-white/10 cursor-pointer">
                      <FolderInput className="w-3.5 h-3.5" />
                      <span>{isInstalled ? 'جایگزینی فایل' : 'افزودن از کامپیوتر'}</span>
                      <input
                        type="file"
                        accept=".bin"
                        onChange={(e) => handleBrowserFileImport(e, model)}
                        className="sr-only"
                      />
                    </label>
                  )
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
