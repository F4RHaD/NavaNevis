import React, { useEffect, useState } from 'react';
import {
  Cpu,
  Download,
  FolderOpen,
  RotateCcw,
  Sliders,
  X,
} from 'lucide-react';
import { APP_VERSION, type TranscriptionLanguage } from '../services/settingsStorage';
import { getModelsDirPath, isTauriDesktop, openModelsFolder } from '../services/desktopBridge';
import { ModelManagerView } from './ModelManagerView';
import type {
  ComputeBackend,
  HardwareCapabilities,
  ModelRuntimeState,
  ModelSpec,
  TimestampCadence,
  TimestampPlacement,
  TranscriptionOptions,
} from '../types/transcription';

export type SettingsModalSection = 'general' | 'models';

interface Props {
  isOpen: boolean;
  initialSection: SettingsModalSection;
  onClose: () => void;
  options: TranscriptionOptions;
  setOptions: React.Dispatch<React.SetStateAction<TranscriptionOptions>>;
  hardware: HardwareCapabilities | null;
  backend: ComputeBackend;
  setBackend: (b: ComputeBackend) => void;
  downloadConnections: number;
  setDownloadConnections: (n: number) => void;
  transcriptionLanguage: TranscriptionLanguage;
  setTranscriptionLanguage: (lang: TranscriptionLanguage) => void;
  autoApplyRulesAfterTranscribe: boolean;
  setAutoApplyRulesAfterTranscribe: (v: boolean) => void;
  seekStepSeconds: 3 | 5 | 10;
  setSeekStepSeconds: (v: 3 | 5 | 10) => void;
  onResetDraft: () => void;
  catalog: ModelSpec[];
  selectedModelId: string;
  runtimeMap: Record<string, ModelRuntimeState>;
  setRuntimeMap: React.Dispatch<React.SetStateAction<Record<string, ModelRuntimeState>>>;
  onSelectModel: (model: ModelSpec) => void;
  onRegisterCustomModel: (model: ModelSpec) => void;
  onRemoveCustomModel: (modelId: string) => void;
  onRefreshInstalled: () => Promise<void>;
}

export const SettingsModal: React.FC<Props> = ({
  isOpen,
  initialSection,
  onClose,
  options,
  setOptions,
  hardware,
  backend,
  setBackend,
  downloadConnections,
  setDownloadConnections,
  transcriptionLanguage,
  setTranscriptionLanguage,
  autoApplyRulesAfterTranscribe,
  setAutoApplyRulesAfterTranscribe,
  seekStepSeconds,
  setSeekStepSeconds,
  onResetDraft,
  catalog,
  selectedModelId,
  runtimeMap,
  setRuntimeMap,
  onSelectModel,
  onRegisterCustomModel,
  onRemoveCustomModel,
  onRefreshInstalled,
}) => {
  const [section, setSection] = useState<SettingsModalSection>(initialSection);
  const [modelsDir, setModelsDir] = useState<string | null>(null);
  const [draftResetNotice, setDraftResetNotice] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSection(initialSection);
    }
  }, [isOpen, initialSection]);

  useEffect(() => {
    if (!isOpen) return;
    getModelsDirPath().then(setModelsDir).catch(() => {});
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="تنظیمات و مدیریت مدل‌های Transync"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 backdrop-blur-sm p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl glass-surface overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-6 py-4 flex items-center justify-between gap-4 border-b border-slate-200/70 dark:border-white/10">
          <div className="flex items-center gap-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
              تنظیمات برنامه و مدل‌ها
            </h2>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/60 dark:bg-white/5">
              <button
                type="button"
                onClick={() => setSection('general')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  section === 'general'
                    ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-sm'
                    : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>شیوه‌نامه و سیستم</span>
              </button>
              <button
                type="button"
                onClick={() => setSection('models')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  section === 'models'
                    ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-sm'
                    : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100'
                }`}
              >
                <Download className="w-3.5 h-3.5" />
                <span>مدیریت مدل‌ها</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="بستن پنجره تنظیمات"
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-zinc-100 hover:bg-slate-200/60 dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {section === 'models' ? (
            <ModelManagerView
              isActive={isOpen && section === 'models'}
              catalog={catalog}
              selectedModelId={selectedModelId}
              downloadConnections={downloadConnections}
              runtimeMap={runtimeMap}
              setRuntimeMap={setRuntimeMap}
              onSelectModel={onSelectModel}
              onRegisterCustomModel={onRegisterCustomModel}
              onRemoveCustomModel={onRemoveCustomModel}
              onRefreshInstalled={onRefreshInstalled}
            />
          ) : (
            <>
              {/* GoTranscript Formatting Rules Section */}
              <section className="glass-subtle rounded-xl p-5 space-y-4">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  تنظیمات شیوه‌نامه GoTranscript
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="timestamp-placement-select"
                      className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1.5"
                    >
                      قالب درج زمان‌نما در خروجی DOCX
                    </label>
                    <select
                      id="timestamp-placement-select"
                      value={options.timestampPlacement}
                      onChange={(e) =>
                        setOptions((o) => ({
                          ...o,
                          timestampPlacement: e.target.value as TimestampPlacement,
                        }))
                      }
                      className="w-full rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-zinc-900/80 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                    >
                      <option value="none">فقط متن و نام گوینده (بدون زمان‌نما — رایج‌ترین خروجی)</option>
                      <option value="start_before_speaker">زمان‌نمای شروع قبل از گوینده ([00:00:00] گوینده: متن)</option>
                      <option value="start_and_end">زمان‌نمای شروع و پایان در ابتدا و انتهای هر سطر</option>
                    </select>
                  </div>

                  {options.timestampPlacement === 'start_before_speaker' ? (
                    <div>
                      <label
                        htmlFor="cadence-select"
                        className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1.5"
                      >
                        تناوب درج زمان‌نمای شروع
                      </label>
                      <select
                        id="cadence-select"
                        value={options.timestampCadence}
                        onChange={(e) =>
                          setOptions((o) => ({
                            ...o,
                            timestampCadence: e.target.value as TimestampCadence,
                          }))
                        }
                        className="w-full rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-zinc-900/80 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                      >
                        <option value="speaker_change">هنگام تغییر گوینده</option>
                        <option value="every_10s">هر ۱۰ ثانیه</option>
                        <option value="every_30s">هر ۳۰ ثانیه</option>
                        <option value="every_2m">هر ۲ دقیقه</option>
                      </select>
                    </div>
                  ) : (
                    <div />
                  )}

                  {/* Thousands Separator Control */}
                  <div className="md:col-span-2">
                    <label
                      htmlFor="thousands-separator-select"
                      className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1.5"
                    >
                      جداکننده هزارگان برای اعداد ۴ رقم و بیشتر (نمونه: ۲۵{options.thousandsSeparator}۰۰۰)
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        id="thousands-separator-select"
                        value={
                          ['،', '٫', ',', ''].includes(options.thousandsSeparator)
                            ? options.thousandsSeparator
                            : '__custom__'
                        }
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === '__custom__') {
                            setOptions((o) => ({
                              ...o,
                              thousandsSeparator: ['،', '٫', ',', ''].includes(o.thousandsSeparator)
                                ? '٬'
                                : o.thousandsSeparator,
                            }));
                          } else {
                            setOptions((o) => ({ ...o, thousandsSeparator: v }));
                          }
                        }}
                        className="flex-1 min-w-[220px] rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-zinc-900/80 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                      >
                        <option value="،">ویرگول فارسی ( ، ) — ۲۵،۰۰۰</option>
                        <option value="٫">جداکننده / ممیز فارسی ( ٫ ) — ۲۵٫۰۰۰</option>
                        <option value=",">کاما انگلیسی ( , ) — ۲۵,۰۰۰</option>
                        <option value="">بدون علامت جداکننده — ۲۵۰۰۰</option>
                        <option value="__custom__">کاراکتر دلخواه...</option>
                      </select>

                      <input
                        type="text"
                        maxLength={3}
                        aria-label="کاراکتر دلخواه جداکننده هزارگان"
                        value={options.thousandsSeparator}
                        onChange={(e) =>
                          setOptions((o) => ({ ...o, thousandsSeparator: e.target.value }))
                        }
                        placeholder="دلخواه"
                        className="w-24 text-center font-mono rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-zinc-900/80 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                        dir="ltr"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.applyPersianNumbers}
                      onChange={(e) =>
                        setOptions((o) => ({ ...o, applyPersianNumbers: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-sky-600"
                    />
                    <span>اعداد زیر ۱۰ حروفی و درصد</span>
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.applyPersianOrthography}
                      onChange={(e) =>
                        setOptions((o) => ({ ...o, applyPersianOrthography: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-sky-600"
                    />
                    <span>نیم‌فاصله (می‌ / ها) و املای «هی»</span>
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.removeExclamationMarks}
                      onChange={(e) =>
                        setOptions((o) => ({ ...o, removeExclamationMarks: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-sky-600"
                    />
                    <span>حذف علامت تعجب (!) و جایگزینی با نقطه</span>
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.insertSilenceMarkers}
                      onChange={(e) =>
                        setOptions((o) => ({ ...o, insertSilenceMarkers: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-sky-600"
                    />
                    <span>تشخیص خودکار مکث بالای ۱۰ ثانیه (Bold)</span>
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.applyPersianTanween}
                      onChange={(e) =>
                        setOptions((o) => ({ ...o, applyPersianTanween: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-sky-600"
                    />
                    <span>درج تنوین نصب (ـً) مثل مثلاً، حتماً، دقیقاً</span>
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={options.autoSplitLongParagraphs}
                      onChange={(e) =>
                        setOptions((o) => ({ ...o, autoSplitLongParagraphs: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-sky-600"
                    />
                    <span>تقسیم هوشمند پاراگراف بالای ۵۰۰ نویسه در پایان جمله</span>
                  </label>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  یادآوری: تمام زمان‌نماها (شروع، پایان، [pause HH:MM:SS] و ناگویا) و نام گوینده در محیط ویرایش و فایل Word به‌صورت Bold نمایش داده می‌شوند.
                </p>
              </section>

              {/* Engine, GPU & Download Settings */}
              <section className="glass-subtle rounded-xl p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                    سخت‌افزار، سرعت دانلود و زبان
                  </h3>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="backend-select"
                      className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1.5"
                    >
                      موتور شتاب‌دهنده پردازش Whisper
                    </label>
                    <select
                      id="backend-select"
                      value={backend}
                      onChange={(e) => setBackend(e.target.value as ComputeBackend)}
                      className="w-full rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-zinc-900/80 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                    >
                      <option value="auto">خودکار (Vulkan/CUDA در صورت وجود)</option>
                      <option value="cuda">NVIDIA CUDA (سری RTX)</option>
                      <option value="vulkan">Vulkan GPU (همگانی NVIDIA / AMD / Intel)</option>
                      <option value="cpu">پردازنده مرکزی (CPU)</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="language-select"
                      className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1.5"
                    >
                      زبان تشخیص گفتار پیش‌فرض
                    </label>
                    <select
                      id="language-select"
                      value={transcriptionLanguage}
                      onChange={(e) =>
                        setTranscriptionLanguage(e.target.value as TranscriptionLanguage)
                      }
                      className="w-full rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-zinc-900/80 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                    >
                      <option value="fa">فارسی (دقت حداکثری)</option>
                      <option value="auto">تشخیص خودکار دوزبانه (فارسی و انگلیسی)</option>
                    </select>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
                      همین گزینه با کلید دوزبانه FA/EN در صفحه اصلی هم قابل خاموش و روشن کردن است.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label
                        htmlFor="download-connections-range"
                        className="font-medium text-slate-700 dark:text-zinc-300"
                      >
                        تعداد کانکشن همزمان دانلود مدل
                      </label>
                      <span className="font-semibold text-sky-600 dark:text-sky-400 tabular-nums">
                        {downloadConnections} اتصال
                      </span>
                    </div>
                    <input
                      id="download-connections-range"
                      type="range"
                      min={1}
                      max={8}
                      step={1}
                      value={downloadConnections}
                      onChange={(e) => setDownloadConnections(Number(e.target.value))}
                      className="w-full accent-sky-600 cursor-pointer"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="seek-step-select"
                      className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1.5"
                    >
                      گام پرش عقب/جلو در پخش‌کننده
                    </label>
                    <select
                      id="seek-step-select"
                      value={seekStepSeconds}
                      onChange={(e) => setSeekStepSeconds(Number(e.target.value) as 3 | 5 | 10)}
                      className="w-full rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/80 dark:bg-zinc-900/80 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                    >
                      <option value={3}>۳ ثانیه</option>
                      <option value={5}>۵ ثانیه</option>
                      <option value={10}>۱۰ ثانیه</option>
                    </select>
                  </div>
                </div>

                <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoApplyRulesAfterTranscribe}
                      onChange={(e) => setAutoApplyRulesAfterTranscribe(e.target.checked)}
                      className="rounded border-slate-300 text-sky-600"
                    />
                    <span>اعمال خودکار قواعد شیوه‌نامه بلافاصله پس از پایان تبدیل</span>
                  </label>

                  <span className="text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
                    پردازنده: {hardware?.cpuThreads ?? '—'} هسته ·{' '}
                    {hardware?.hasCuda
                      ? 'CUDA آماده'
                      : hardware?.hasVulkan
                        ? 'Vulkan آماده'
                        : 'CPU'}
                  </span>
                </div>
              </section>

              {/* Version & Data Actions */}
              <section className="glass-subtle rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div className="space-y-1">
                  <div className="font-mono font-semibold text-slate-900 dark:text-zinc-100" dir="ltr">
                    Transync v{APP_VERSION} · Windows 11 x64
                  </div>
                  {modelsDir && (
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400 break-all" dir="ltr">
                      {modelsDir}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isTauriDesktop() && (
                    <button
                      type="button"
                      onClick={() => openModelsFolder()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300/80 dark:border-white/15 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-white/75 dark:hover:bg-white/10"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>پوشه مدل‌ها</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onResetDraft();
                      setDraftResetNotice(true);
                      window.setTimeout(() => setDraftResetNotice(false), 2500);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300/80 dark:border-white/15 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-white/75 dark:hover:bg-white/10"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{draftResetNotice ? 'بازنشانی شد' : 'بازنشانی متن نمونه'}</span>
                  </button>
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
