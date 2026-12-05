import React, { useEffect, useState } from 'react';
import { Cpu, Download, FolderOpen, Info, RotateCcw, Sliders } from 'lucide-react';
import { APP_VERSION, type TranscriptionLanguage } from '../services/settingsStorage';
import { getModelsDirPath, isTauriDesktop, openModelsFolder } from '../services/desktopBridge';
import type { ComputeBackend, HardwareCapabilities } from '../types/transcription';

interface Props {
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
}

export const SettingsAndGuideView: React.FC<Props> = ({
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
}) => {
  const [modelsDir, setModelsDir] = useState<string | null>(null);
  const [draftResetNotice, setDraftResetNotice] = useState(false);

  useEffect(() => {
    getModelsDirPath().then(setModelsDir).catch(() => {});
  }, []);

  return (
    <div className="space-y-6">
      {/* Hardware & Engine Settings */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            تنظیمات سخت‌افزار و شتاب‌دهنده پردازش
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="backend-select"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5"
            >
              موتور اجرای مدل Whisper
            </label>
            <select
              id="backend-select"
              value={backend}
              onChange={(e) => setBackend(e.target.value as ComputeBackend)}
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100"
            >
              <option value="auto">خودکار (پیشنهادی: Vulkan/CUDA در صورت وجود)</option>
              <option value="cuda">NVIDIA CUDA (مناسب RTX 4060 و کارت‌های انویدیا)</option>
              <option value="vulkan">Vulkan GPU (همگانی برای NVIDIA / AMD / Intel)</option>
              <option value="cpu">پردازنده مرکزی (CPU AVX2 برای سیستم‌های بدون گرافیک)</option>
            </select>
          </div>

          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-3.5 text-xs space-y-1.5 text-zinc-600 dark:text-zinc-300">
            <div>
              محیط اجرا: {hardware?.isDesktopRuntime ? 'دسکتاپ بومی Windows 11' : 'پیش‌نمایش مرورگر'}
            </div>
            <div className="tabular-nums">تعداد هسته‌های پردازنده: {hardware?.cpuThreads ?? '—'}</div>
            <div>
              شتاب‌دهنده‌های شناسایی‌شده:{' '}
              {hardware?.hasCuda
                ? 'NVIDIA CUDA آماده'
                : hardware?.hasVulkan
                  ? 'Vulkan آماده'
                  : 'CPU / وب'}
            </div>
          </div>
        </div>
      </section>

      {/* Download, Transcription & Editor Behavior */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-5">
        <div className="flex items-center gap-2">
          <Sliders className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            تنظیمات دانلود، زبان و ویرایشگر
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor="download-connections-range"
                className="font-medium text-zinc-700 dark:text-zinc-300"
              >
                تعداد اتصال همزمان برای دانلود مدل
              </label>
              <span className="font-mono font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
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
              className="w-full accent-blue-600 cursor-pointer"
            />
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              مقدار ۶ تا ۸ برای اینترنت‌های سریع و مقدار ۱ تا ۳ برای اینترنت‌های ناپایدار مناسب‌تر است.
            </p>
          </div>

          <div>
            <label
              htmlFor="language-select"
              className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
            >
              زبان تشخیص گفتار پیش‌فرض
            </label>
            <select
              id="language-select"
              value={transcriptionLanguage}
              onChange={(e) => setTranscriptionLanguage(e.target.value as TranscriptionLanguage)}
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100"
            >
              <option value="fa">فارسی (دقت حداکثری برای فایل‌های فارسی)</option>
              <option value="auto">تشخیص خودکار (مناسب فایل‌های دوزبانه فارسی و انگلیسی)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="seek-step-select"
              className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
            >
              گام دکمه‌های پرش عقب و جلو در پخش‌کننده
            </label>
            <select
              id="seek-step-select"
              value={seekStepSeconds}
              onChange={(e) => setSeekStepSeconds(Number(e.target.value) as 3 | 5 | 10)}
              className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100"
            >
              <option value={3}>۳ ثانیه (دقیق برای بازبینی سریع)</option>
              <option value={5}>۵ ثانیه (پیش‌فرض استاندارد)</option>
              <option value={10}>۱۰ ثانیه (مرور فایل‌های طولانی)</option>
            </select>
          </div>

          <div className="flex items-center pt-3">
            <label className="inline-flex items-start gap-2.5 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer leading-relaxed">
              <input
                type="checkbox"
                checked={autoApplyRulesAfterTranscribe}
                onChange={(e) => setAutoApplyRulesAfterTranscribe(e.target.checked)}
                className="rounded border-zinc-300 text-blue-600 mt-0.5"
              />
              <span>
                اعمال خودکار قواعد شیوه‌نامه (از جمله سبک تروتمیز یا تمام‌وکمال، اعداد و نیم‌فاصله) بلافاصله پس از پایان تبدیل فایل
              </span>
            </label>
          </div>
        </div>
      </section>

      {/* Version, Storage & Maintenance */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Info className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            نسخه برنامه، مسیر مدل‌ها و بازنشانی
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-zinc-600 dark:text-zinc-300">
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span>نام و نسخه برنامه:</span>
              <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100" dir="ltr">
                NavaNevis v{APP_VERSION}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>پلتفرم هدف:</span>
              <span>Windows 11 x64 · ۱۰۰٪ آفلاین</span>
            </div>
            {modelsDir && (
              <div className="pt-1 border-t border-zinc-100 dark:border-zinc-800">
                <span className="block text-zinc-500 mb-1">پوشه ذخیره‌سازی مدل‌ها:</span>
                <code className="block text-[11px] break-all text-zinc-700 dark:text-zinc-300" dir="ltr">
                  {modelsDir}
                </code>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-4 flex flex-col justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {isTauriDesktop() && (
                <button
                  type="button"
                  onClick={() => openModelsFolder()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>باز کردن پوشه مدل‌ها</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onResetDraft();
                  setDraftResetNotice(true);
                  window.setTimeout(() => setDraftResetNotice(false), 3000);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>بازنشانی پیش‌نویس ویرایشگر</span>
              </button>
            </div>

            {draftResetNotice && (
              <span className="text-emerald-600 dark:text-emerald-400">
                پیش‌نویس میز کار به متن نمونه اولیه برگردانده شد.
              </span>
            )}

            <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>نسخه‌های جدید نصب‌کننده از صفحه‌ی GitHub Releases منتشر می‌شوند.</span>
            </div>
          </div>
        </div>
      </section>

      {/* Guidelines Reference */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 space-y-4">
        <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
          خلاصه قواعد شیوه‌نامه GoTranscript فارسی (مورد بررسی و اجرا در برنامه)
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-4 space-y-2">
            <h3 className="font-semibold text-zinc-900 dark:text-zinc-100">
              موارد خودکار در موتور قوانین
            </h3>
            <ul className="list-disc pr-4 space-y-1">
              <li>سبک تروتمیز (Clean): حذف آواهای تردید (اوم، امم) و لکنت‌های خط‌تیره‌دار (م-من) پس از تولید متن</li>
              <li>اعداد زیر ۱۰ به حروف («یک» تا «نه») و ۱۰ به بالا به رقم با جداکننده «،» (به‌جز ساعت، تاریخ و آدرس)</li>
              <li>درصدها با رقم و واژه‌ی «درصد» (مثلاً ۲۵ درصد)؛ ساعت به رقم (۵:۳۰)</li>
              <li>تبدیل اجباری «هٔ / ۀ» به «هی» (مانند «خانه‌ی من»)</li>
              <li>نیم‌فاصله بعد از «می / نمی» و قبل از «ها / تر / ترین» با استثناهای رسمی</li>
              <li>حذف کامل علامت تعجب (!) و شکستن پاراگراف‌های بالای ۵۰۰ نویسه</li>
              <li>پررنگ‌کردن خودکار برچسب گوینده + یک Space و زمان‌نماهای [00:00:00] در DOCX</li>
            </ul>
          </div>

          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-4 space-y-2">
            <h3 className="font-semibold text-zinc-900 dark:text-zinc-100">
              موارد سریع در بازبینی انسانی
            </h3>
            <ul className="list-disc pr-4 space-y-1">
              <li>حذف «بله»های واکنشی غیرپاسخ‌به‌سؤال در حالت تروتمیز (Clean Verbatim)</li>
              <li>حذف تکیه‌کلام‌ها و حفظ تکرارهای تأکیدی («نه. نه. نه.»)</li>
              <li>نگارش دقیق «ه» ناملفوظ با ضمیر متصل گفتاری («واسه م»، «خونه تون»)</li>
              <li>درج سریع با میانبر: Ctrl+K برای [inaudible] و Ctrl+L برای [unintelligible]</li>
              <li>تشخیص و انتخاب نقش گوینده («مصاحبه‌کننده»، «میزبان» یا «؟گوینده‌ی ۲»)</li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
};
