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
pub struct WordTiming {
    pub text: String,
    pub start_sec: f64,
    pub end_sec: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSegment {
    pub id: String,
    pub start_sec: f64,
    pub end_sec: f64,
    pub speaker: String,
    pub text: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub words: Vec<WordTiming>,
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

    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(1, 8) as i32;
    params.set_n_threads(threads);

    // Prevent dropped segments: enable temperature fallback and relax silence/logprob rejection thresholds
    params.set_no_context(true);
    params.set_split_on_word(true);
    params.set_max_len(0);
    params.set_suppress_blank(false);
    params.set_translate(false);
    params.set_temperature_inc(0.2);
    params.set_no_speech_thold(0.90);
    params.set_logprob_thold(-1.5);
    params.set_entropy_thold(2.8);
    params.set_token_timestamps(true);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);

    if let Some(cb) = on_progress {
        params.set_progress_callback_safe(cb);
    }

    // Pad 0.75s trailing silence (16kHz) so trailing words are never clipped by chunk end
    let mut padded_samples = Vec::with_capacity(samples.len() + 12_000);
    padded_samples.extend_from_slice(samples);
    padded_samples.resize(samples.len() + 12_000, 0.0f32);

    state
        .full(params, &padded_samples)
        .map_err(|e| format!("خطا در پردازش گفتار توسط مدل: {e}"))?;

    let n = state
        .full_n_segments()
        .map_err(|e| format!("خطا در خواندن تعداد سگمنت‌ها: {e}"))?;

    let mut out = Vec::with_capacity(n as usize);
    for i in 0..n {
        let text = state
            .full_get_segment_text(i)
            .map_err(|e| format!("خطا در خواندن متن سگمنت {i}: {e}"))?;
        let t0 = (state.full_get_segment_t0(i).unwrap_or(0).max(0) as f64) / 100.0;
        let t1 = (state.full_get_segment_t1(i).unwrap_or(0).max(0) as f64) / 100.0;
        let trimmed = text.trim();
        if trimmed.is_empty() {
            continue;
        }

        let mut words: Vec<WordTiming> = Vec::new();
        let n_tokens = state.full_n_tokens(i).unwrap_or(0);
        let mut cur_word = String::new();
        let mut cur_t0: Option<f64> = None;
        let mut cur_t1 = t0;
        let mut utf8_ok = true;

        for j in 0..n_tokens {
            let tok_text = match state.full_get_token_text(i, j) {
                Ok(s) => s,
                Err(_) => {
                    utf8_ok = false;
                    break;
                }
            };
            if (tok_text.starts_with("[_") && tok_text.ends_with(']'))
                || (tok_text.starts_with("<|") && tok_text.ends_with("|>"))
            {
                continue;
            }
            let tok_data = match state.full_get_token_data(i, j) {
                Ok(d) => d,
                Err(_) => continue,
            };
            let w_t0 = (tok_data.t0.max(0) as f64) / 100.0;
            let w_t1 = (tok_data.t1.max(tok_data.t0).max(0) as f64) / 100.0;
            let starts_new = tok_text.starts_with(char::is_whitespace);
            let piece = tok_text.trim();
            if piece.is_empty() {
                continue;
            }
            if starts_new && !cur_word.is_empty() {
                let ws = cur_t0.unwrap_or(t0);
                words.push(WordTiming {
                    text: cur_word.clone(),
                    start_sec: ws,
                    end_sec: cur_t1.max(ws + 0.05),
                });
                cur_word.clear();
                cur_t0 = None;
            }
            if cur_t0.is_none() {
                cur_t0 = Some(w_t0);
            }
            cur_t1 = w_t1.max(cur_t0.unwrap_or(w_t0) + 0.05);
            cur_word.push_str(piece);
        }

        if utf8_ok && !cur_word.is_empty() {
            let ws = cur_t0.unwrap_or(t0);
            words.push(WordTiming {
                text: cur_word,
                start_sec: ws,
                end_sec: cur_t1.max(ws + 0.05),
            });
        }
        if !utf8_ok {
            words.clear();
        }

        out.push(LiveSegment {
            id: format!("seg_{}", i + 1),
            start_sec: t0,
            end_sec: t1.max(t0 + 0.2),
            speaker: "گوینده".into(),
            text: trimmed.to_string(),
            words,
        });
    }

    Ok(out)
}

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
pub fn transcribe_pcm_segments<F>(
    model_path: &Path,
    samples: &[f32],
    language: &str,
    backend: ComputeBackend,
    on_progress: Option<F>,
) -> Result<Vec<LiveSegment>, String>
where
    F: FnMut(i32) + 'static,
{
    let ctx = load_whisper_context(model_path, backend)?;
    transcribe_pcm_with_context(&ctx, samples, language, on_progress)
}

#[cfg(not(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda")))]
pub fn transcribe_pcm_segments<F>(
    _model_path: &Path,
    _samples: &[f32],
    _language: &str,
    _backend: ComputeBackend,
    _on_progress: Option<F>,
) -> Result<Vec<LiveSegment>, String>
where
    F: FnMut(i32) + 'static,
{
    Err("موتور whisper.cpp در این بیلد فعال نشده است. با feature `whisper-vulkan` یا `whisper-cuda` کامپایل کنید.".into())
}
