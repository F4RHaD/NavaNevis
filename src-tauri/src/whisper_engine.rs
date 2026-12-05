use serde::{Deserialize, Serialize};
use std::path::Path;

use crate::ffmpeg;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ComputeBackend {
    Auto,
    Cuda,
    Vulkan,
    Cpu,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareCapabilities {
    pub os: String,
    pub arch: String,
    pub cpu_threads: usize,
    pub total_ram_gb: u64,
    pub has_cuda: bool,
    pub has_vulkan: bool,
    pub gpu_name: Option<String>,
    pub ffmpeg_available: bool,
    pub is_desktop_runtime: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSegment {
    pub id: String,
    pub start_sec: f64,
    pub end_sec: f64,
    pub speaker: String,
    pub text: String,
}

pub fn format_hms(total_sec: f64) -> String {
    let s = total_sec.max(0.0) as u64;
    let h = s / 3600;
    let m = (s % 3600) / 60;
    let sec = s % 60;
    format!("{h:02}:{m:02}:{sec:02}")
}

pub fn detect_hardware() -> HardwareCapabilities {
    let cpu_threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);

    let has_cuda = cfg!(feature = "whisper-cuda")
        || Path::new("C:\\Windows\\System32\\nvcuda.dll").exists();
    let has_vulkan = cfg!(feature = "whisper-vulkan")
        || Path::new("C:\\Windows\\System32\\vulkan-1.dll").exists();

    HardwareCapabilities {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        cpu_threads,
        total_ram_gb: 0,
        has_cuda,
        has_vulkan,
        gpu_name: None,
        ffmpeg_available: ffmpeg::find_ffmpeg_binary().is_some(),
        is_desktop_runtime: true,
    }
}

pub fn read_wav_16k_f32(wav_path: &Path) -> Result<Vec<f32>, String> {
    let mut reader =
        hound::WavReader::open(wav_path).map_err(|e| format!("خطا در باز کردن WAV: {e}"))?;
    let samples: Vec<f32> = reader
        .samples::<i16>()
        .filter_map(Result::ok)
        .map(|s| s as f32 / 32768.0)
        .collect();
    Ok(samples)
}

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
pub use whisper_rs::WhisperContext;

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
pub fn load_whisper_context(
    model_path: &Path,
    backend: ComputeBackend,
) -> Result<WhisperContext, String> {
    use whisper_rs::WhisperContextParameters;

    let path_str = model_path.to_str().ok_or("مسیر مدل نامعتبر است")?;
    let want_gpu = !matches!(backend, ComputeBackend::Cpu);

    let mut ctx_params = WhisperContextParameters::default();
    ctx_params.use_gpu(want_gpu);

    match WhisperContext::new_with_params(path_str, ctx_params) {
        Ok(ctx) => Ok(ctx),
        Err(gpu_err) if matches!(backend, ComputeBackend::Auto) && want_gpu => {
            // Gracefully fall back to CPU if GPU initialization fails in Auto mode
            let mut cpu_params = WhisperContextParameters::default();
            cpu_params.use_gpu(false);
            WhisperContext::new_with_params(path_str, cpu_params).map_err(|cpu_err| {
                format!("خطا در بارگذاری مدل Whisper (GPU: {gpu_err} | CPU: {cpu_err})")
            })
        }
        Err(err) => Err(format!("خطا در بارگذاری مدل Whisper: {err}")),
    }
}

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
pub fn transcribe_pcm_with_context<F>(
    ctx: &WhisperContext,
    samples: &[f32],
    language: &str,
    initial_prompt: Option<&str>,
    on_progress: Option<F>,
) -> Result<Vec<LiveSegment>, String>
where
    F: FnMut(i32) + 'static,
{
    use whisper_rs::{FullParams, SamplingStrategy};

    let mut state = ctx
        .create_state()
        .map_err(|e| format!("خطا در ساخت WhisperState: {e}"))?;

    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    if language.trim().eq_ignore_ascii_case("auto") || language.trim().is_empty() {
        params.set_language(None);
    } else {
        params.set_language(Some(language));
    }
    if let Some(prompt) = initial_prompt {
        let trimmed_prompt = prompt.trim();
        if !trimmed_prompt.is_empty() {
            params.set_initial_prompt(trimmed_prompt);
        }
    }
    params.set_translate(false);
    // Disable temperature fallback per givia/whisper-large-v3-turbo-persian recommendation
    params.set_temperature_inc(0.0);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);

    if let Some(cb) = on_progress {
        params.set_progress_callback_safe(cb);
    }

    state
        .full(params, samples)
        .map_err(|e| format!("خطا در پردازش گفتار توسط مدل: {e}"))?;

    let n = state
        .full_n_segments()
        .map_err(|e| format!("خطا در خواندن تعداد سگمنت‌ها: {e}"))?;

    let mut out = Vec::with_capacity(n as usize);
    for i in 0..n {
        let text = state
            .full_get_segment_text(i)
            .map_err(|e| format!("خطا در خواندن متن سگمنت {i}: {e}"))?;
        let t0 = state.full_get_segment_t0(i).unwrap_or(0) as f64 / 100.0;
        let t1 = state.full_get_segment_t1(i).unwrap_or(0) as f64 / 100.0;
        let trimmed = text.trim();
        if !trimmed.is_empty() {
            out.push(LiveSegment {
                id: format!("seg_{}", i + 1),
                start_sec: t0,
                end_sec: t1.max(t0 + 0.2),
                speaker: "گوینده‌ی ۱".into(),
                text: trimmed.to_string(),
            });
        }
    }

    Ok(out)
}

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
pub fn transcribe_pcm_segments<F>(
    model_path: &Path,
    samples: &[f32],
    language: &str,
    initial_prompt: Option<&str>,
    backend: ComputeBackend,
    on_progress: Option<F>,
) -> Result<Vec<LiveSegment>, String>
where
    F: FnMut(i32) + 'static,
{
    let ctx = load_whisper_context(model_path, backend)?;
    transcribe_pcm_with_context(&ctx, samples, language, initial_prompt, on_progress)
}

#[cfg(not(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda")))]
pub struct WhisperContext;

#[cfg(not(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda")))]
pub fn load_whisper_context(
    _model_path: &Path,
    _backend: ComputeBackend,
) -> Result<WhisperContext, String> {
    Err("موتور whisper.cpp در این بیلد فعال نشده است. با feature `whisper-vulkan` یا `whisper-cuda` کامپایل کنید.".into())
}

#[cfg(not(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda")))]
pub fn transcribe_pcm_with_context<F>(
    _ctx: &WhisperContext,
    _samples: &[f32],
    _language: &str,
    _initial_prompt: Option<&str>,
    _on_progress: Option<F>,
) -> Result<Vec<LiveSegment>, String>
where
    F: FnMut(i32) + 'static,
{
    Err("موتور whisper.cpp در این بیلد فعال نشده است.".into())
}

#[cfg(not(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda")))]
pub fn transcribe_pcm_segments<F>(
    _model_path: &Path,
    _samples: &[f32],
    _language: &str,
    _initial_prompt: Option<&str>,
    _backend: ComputeBackend,
    _on_progress: Option<F>,
) -> Result<Vec<LiveSegment>, String>
where
    F: FnMut(i32) + 'static,
{
    Err("موتور whisper.cpp در این بیلد فعال نشده است. با feature `whisper-vulkan` یا `whisper-cuda` کامپایل کنید.".into())
}
