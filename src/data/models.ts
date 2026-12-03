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
    recommendedFor: 'تبدیل آنلاین (میکروفون و صدای مرورگر) و سیستم‌های ۲ گیگ VRAM به بالا',
    downloadUrl:
      'https://huggingface.co/pejmans21/whisper-large-v3-turbo-persian-ggml/resolve/main/ggml-model-q5_0.bin',
    sha256: 'verify-on-import-or-manifest',
    notes:
      'فاین‌تیون‌شده برای گفتار محاوره‌ای فارسی با کمترین توهم در سکوت. مناسب هم‌زمان برای RTX 4060 و سیستم‌های عمومی ۲GB+.',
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
    recommendedFor: 'تعادل عالی سرعت و دقت فارسی روی کارت‌های ۴ گیگابایت به بالا',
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
    id: 'openai-whisper-large-v3-turbo-q5',
    name: 'OpenAI Official — Whisper Large-v3-Turbo (Q5_0)',
    repoId: 'ggerganov/whisper.cpp',
    filename: 'ggml-large-v3-turbo-q5_0.bin',
    format: 'ggml',
    quantization: 'Q5_0',
    sizeBytes: 574_041_195,
    sizeLabel: '547 MB',
    minVramGb: 2,
    recommendedFor: 'مدل رسمی سریع OpenAI برای فایل‌های دوزبانه (فارسی + انگلیسی) روی ۲GB+ VRAM',
    downloadUrl:
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin',
    sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
    notes:
      'مدل رسمی کوانتایزشده OpenAI با سرعت بالا و پشتیبانی قوی از لغات فنی انگلیسی میان گفتار فارسی، دارای SHA-256 رسمی.',
  },
  {
    id: 'openai-whisper-large-v3-turbo-f16',
    name: 'OpenAI Official — Whisper Large-v3-Turbo (F16)',
    repoId: 'ggerganov/whisper.cpp',
    filename: 'ggml-large-v3-turbo.bin',
    format: 'ggml',
    quantization: 'F16',
    sizeBytes: 1_624_555_275,
    sizeLabel: '1.51 GB',
    minVramGb: 3,
    recommendedFor: 'مدل رسمی کامل Large-v3-Turbo OpenAI با سرعت بالا و دقت کامل',
    downloadUrl:
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin',
    sha256: '1fc70f774d38eb169993ac391eea357ef7c88757ef72ee5943879b7e8e2bc69',
    notes:
      'نسخه اصلی بدون کوانتایز Large-v3-Turbo رسمی OpenAI با پشتیبانی عالی از اصطلاحات تخصصی و چندزبانه.',
  },
  {
    id: 'openai-whisper-large-v3-q5',
    name: 'OpenAI Official — Whisper Large-v3 (Q5_0)',
    repoId: 'ggerganov/whisper.cpp',
    filename: 'ggml-large-v3-q5_0.bin',
    format: 'ggml',
    quantization: 'Q5_0',
    sizeBytes: 1_081_140_203,
    sizeLabel: '1.01 GB',
    minVramGb: 2,
    recommendedFor: 'مدل رسمی سنگین Large-v3 در نسخه سبک‌تر مناسب سیستم‌های ۲ تا ۴ گیگ VRAM',
    downloadUrl:
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-q5_0.bin',
    sha256: 'verify-on-import-or-manifest',
    notes:
      'کوانتایز Q5_0 مدل رسمی Large-v3 OpenAI؛ دقت بالاتر در اصطلاحات تخصصی نسبت به مدل‌های کوچک‌تر با مصرف VRAM پایین.',
  },
  {
    id: 'openai-whisper-large-v3-f16',
    name: 'OpenAI Official — Whisper Large-v3 (F16)',
    repoId: 'ggerganov/whisper.cpp',
    filename: 'ggml-large-v3.bin',
    format: 'ggml',
    quantization: 'F16',
    sizeBytes: 3_095_033_483,
    sizeLabel: '2.88 GB',
    minVramGb: 5,
    recommendedFor: 'نسخه کامل رسمی OpenAI Large-v3 برای سیستم‌های دارای GPU بالای ۵ گیگ مثل RTX 4060',
    downloadUrl:
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3.bin',
    sha256: '64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2',
    notes:
      'مرجع رسمی OpenAI برای تبدیل فایل‌های چندزبانه و فنی پیچیده روی کارت‌های گرافیک مدرن مثل RTX 4060.',
  },
];
