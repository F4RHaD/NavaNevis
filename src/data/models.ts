import type { ModelSpec } from '../types/transcription';

export const PERSIAN_MODEL_CATALOG: ModelSpec[] = [
  {
    id: 'givia-whisper-v3-turbo-fa-f16',
    name: 'Whisper Large-v3-Turbo Persian (F16)',
    repoId: 'givia/whisper-large-v3-turbo-persian',
    filename: 'ggml-persian-v3-turbo.bin',
    format: 'ggml',
    quantization: 'F16',
    sizeBytes: 1_624_555_275,
    sizeLabel: '1.51 GB',
    minVramGb: 2,
    recommendedFor: 'مدل سریع و محاوره‌پسند فارسی برای استفاده عمومی روی همه سیستم‌ها',
    downloadUrl:
      'https://huggingface.co/givia/whisper-large-v3-turbo-persian/resolve/main/ggml-persian-v3-turbo.bin',
    sha256: 'bca7276dbf3be1a99dd4d40e4fa91b0d2de1ebca54abdb61084d103c19dd7c83',
    notes:
      'نسخه اصلی بدون افت دقت مدل فارسی givia؛ بسیار سریع، محاوره‌پسند (نمی‌دونم، میشه) و بدون توهم روی سکوت و موسیقی.',
  },
  {
    id: 'nezamisafa-whisper-persian-v4-q8',
    name: 'nezamisafa / Whisper-Persian-v4 (GGML Q8_0)',
    repoId: 'nezamisafa/whisper-persian-v4',
    filename: 'ggml-nezamisafa-whisper-persian-v4-q8_0.bin',
    format: 'ggml',
    quantization: 'Q8_0',
    sizeBytes: 1_656_538_283,
    sizeLabel: '1.54 GB',
    minVramGb: 4,
    recommendedFor: 'بالاترین دقت فارسی برای فایل‌های صوتی و تصویری (ایده‌آل روی RTX 4060)',
    downloadUrl:
      'https://github.com/F4RHaD/NavaNevis/releases/download/models-v1/ggml-nezamisafa-whisper-persian-v4-q8_0.bin',
    sha256: '0c0f99688eccc689931f9088dd9095106225084cdc9dc32d05650e57c43eedcd',
    notes:
      'خطای کلمه (WER) حدود ۱۳٪ در بنچمارک PESTE. نسخه‌ی Q8_0 تقریباً دقت کامل مدل اصلی را بدون افت محسوس حفظ می‌کند.',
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
    minVramGb: 2,
    recommendedFor: 'مدل رسمی سریع OpenAI برای فایل‌های دوزبانه (فارسی + اصطلاحات انگلیسی)',
    downloadUrl:
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin',
    sha256: '1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69',
    notes:
      'نسخه اصلی رسمی OpenAI Large-v3-Turbo با سرعت بالا و پشتیبانی قوی از لغات فنی انگلیسی و اصطلاحات تخصصی.',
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
    recommendedFor: 'مرجع کامل رسمی OpenAI برای فایل‌های سنگین چندزبانه و تخصصی',
    downloadUrl:
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3.bin',
    sha256: '64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2',
    notes:
      'بالاترین نسخه رسمی OpenAI بدون فشرده‌سازی؛ مناسب کارت‌های گرافیک ۵ گیگ VRAM به بالا مثل RTX 4060.',
  },
];
