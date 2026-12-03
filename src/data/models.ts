import type { ModelSpec } from '../types/transcription';

export const PERSIAN_MODEL_CATALOG: ModelSpec[] = [
  {
    id: 'givia-whisper-v3-turbo-fa-q5',
    name: 'Whisper Large-v3-Turbo Persian (Q5_0)',
    repoId: 'pejmans21/whisper-large-v3-turbo-persian-ggml',
    filename: 'ggml-persian-v3-turbo-q5_0.bin',
    format: 'ggml',
    quantization: 'Q5_0',
    sizeBytes: 574_000_000,
    sizeLabel: '547 MB',
    minVramGb: 2,
    recommendedFor: 'تبدیل آنلاین (میکروفون و صدای مرورگر) و سیستم‌های عمومی',
    downloadUrl:
      'https://huggingface.co/pejmans21/whisper-large-v3-turbo-persian-ggml/resolve/main/ggml-model-q5_0.bin',
    sha256: 'verify-on-import-or-manifest',
    notes:
      'فاین‌تیون‌شده برای گفتار محاوره‌ای فارسی با کمترین توهم در سکوت. روی RTX 4060 بسیار سریع و روی CPU هم قابل اجراست.',
  },
  {
    id: 'givia-whisper-v3-turbo-fa-f16',
    name: 'Whisper Large-v3-Turbo Persian (F16)',
    repoId: 'givia/whisper-large-v3-turbo-persian',
    filename: 'ggml-persian-v3-turbo.bin',
    format: 'ggml',
    quantization: 'F16',
    sizeBytes: 1_620_000_000,
    sizeLabel: '1.51 GB',
    minVramGb: 4,
    recommendedFor: 'تعادل عالی سرعت و دقت روی کارت‌های گرافیک ۴ گیگابایت به بالا',
    downloadUrl:
      'https://huggingface.co/givia/whisper-large-v3-turbo-persian/resolve/main/ggml-persian-v3-turbo.bin',
    sha256: 'verify-on-import-or-manifest',
    notes:
      'نسخه اصلی GGML مدل givia با حفظ واژگان محاوره‌ای (نمی‌دونم، میشه) و نشانه‌گذاری دقیق فارسی.',
  },
  {
    id: 'nezamisafa-whisper-persian-v4-q8',
    name: 'nezamisafa / Whisper-Persian-v4 (GGML Q8_0)',
    repoId: 'nezamisafa/whisper-persian-v4',
    filename: 'ggml-nezamisafa-whisper-persian-v4-q8_0.bin',
    format: 'ggml',
    quantization: 'Q8_0 (Converted)',
    sizeBytes: 1_660_000_000,
    sizeLabel: '1.55 GB',
    minVramGb: 6,
    recommendedFor: 'بالاترین دقت فارسی برای فایل‌های طولانی روی RTX 4060 (8GB VRAM)',
    downloadUrl:
      'https://github.com/F4RHaD/NavaNevis/releases/latest/download/ggml-nezamisafa-whisper-persian-v4-q8_0.bin',
    sha256: 'generated-by-release-workflow',
    notes:
      'خطای کلمه (WER) حدود ۱۳٪ در بنچمارک PESTE. با اجرای ورک‌فلو تبدیل گیت‌هاب یا اسکریپت محلی به GGML تبدیل و منتشر می‌شود.',
  },
  {
    id: 'openai-whisper-medium-q5',
    name: 'OpenAI Whisper Medium (Q5_0 Fallback)',
    repoId: 'ggerganov/whisper.cpp',
    filename: 'ggml-medium-q5_0.bin',
    format: 'ggml',
    quantization: 'Q5_0',
    sizeBytes: 539_000_000,
    sizeLabel: '514 MB',
    minVramGb: 0,
    recommendedFor: 'سیستم‌های قدیمی‌تر و اجرای تماماً روی CPU بدون کارت گرافیک',
    downloadUrl:
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium-q5_0.bin',
    sha256: '19fea4b380c3a618ec4723c3eef2eb785ffba0d0538cf43f8f235e7b3b34220f',
    notes:
      'مدل چندزبانه استاندارد برای سیستم‌های عمومی با رم محدود؛ دارای هش رسمی تاییدشده در مخزن whisper.cpp.',
  },
];
