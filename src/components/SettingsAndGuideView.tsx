import React from 'react';
import { Cpu } from 'lucide-react';
import type { ComputeBackend, HardwareCapabilities } from '../types/transcription';

interface Props {
  hardware: HardwareCapabilities | null;
  backend: ComputeBackend;
  setBackend: (b: ComputeBackend) => void;
}

export const SettingsAndGuideView: React.FC<Props> = ({
  hardware,
  backend,
  setBackend,
}) => {
  return (
    <div className="space-y-6">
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
              <option value="auto">خودکار (پیشنهادی: CUDA در صورت وجود، سپس Vulkan)</option>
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
              <li>اعداد زیر ۱۰ به حروف («یک» تا «نه») و ۱۰ به بالا به رقم با جداکننده «،»</li>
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
