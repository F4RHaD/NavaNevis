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
pub use whisper_rs::{WhisperContext, WhisperState};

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
fn build_proportional_words(text: &str, t0: f64, t1: f64) -> Vec<WordTiming> {
    let parts: Vec<&str> = text.split_whitespace().collect();
    if parts.is_empty() {
        return Vec::new();
    }
    let dur = (t1 - t0).max(0.25);
    let weights: Vec<f64> = parts
        .iter()
        .map(|w| {
            let core_len = w
                .chars()
                .filter(|c| !matches!(c, '\u{200c}' | '\u{200b}' | '.' | ',' | '،' | '؛' | ':' | '؟' | '!' | '«' | '»' | '"' | '(' | ')'))
                .count()
                .max(1) as f64;
            let pause_bonus = if w.ends_with(['.', '؟', '!']) {
                2.0
            } else if w.ends_with(['،', '؛', ':']) {
                1.0
            } else {
                0.0
            };
            core_len + pause_bonus
        })
        .collect();
    let total: f64 = weights.iter().sum::<f64>().max(1.0);
    let mut cursor = t0;
    let mut out = Vec::with_capacity(parts.len());
    for (idx, part) in parts.iter().enumerate() {
        let is_last = idx + 1 == parts.len();
        let span = dur * (weights[idx] / total);
        let next_end = if is_last {
            t1.max(cursor + 0.05)
        } else {
            (cursor + span).min(t1)
        };
        out.push(WordTiming {
            text: (*part).to_string(),
            start_sec: cursor,
            end_sec: next_end.max(cursor + 0.04),
        });
        cursor = next_end;
    }
    out
}

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
fn safe_clamp(val: f64, lo: f64, hi: f64) -> f64 {
    let min_v = if lo.is_finite() { lo } else { 0.0 };
    let max_v = if hi.is_finite() { hi.max(min_v) } else { min_v };
    let v = if val.is_finite() { val } else { min_v };
    v.max(min_v).min(max_v)
}

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
fn repair_segment_words(
    trimmed_text: &str,
    t0: f64,
    t1: f64,
    raw_words: Vec<WordTiming>,
) -> Vec<WordTiming> {
    let expected_count = trimmed_text.split_whitespace().count();
    if expected_count == 0 {
        return Vec::new();
    }
    let safe_t0 = if t0.is_finite() { t0.max(0.0) } else { 0.0 };
    let safe_t1 = if t1.is_finite() {
        t1.max(safe_t0 + 0.05)
    } else {
        safe_t0 + 0.2
    };
    let seg_span = (safe_t1 - safe_t0).max(0.2);

    let usable = !raw_words.is_empty()
        && raw_words.len() == expected_count
        && raw_words.iter().all(|w| w.start_sec.is_finite() && w.end_sec.is_finite());

    if usable {
        let first_s = safe_clamp(raw_words[0].start_sec, safe_t0, safe_t1);
        let last_e = safe_clamp(raw_words[raw_words.len() - 1].end_sec, safe_t0, safe_t1);
        let coverage = (last_e - first_s) / seg_span;
        let monotonic = raw_words
            .windows(2)
            .all(|pair| pair[1].start_sec + 0.02 >= pair[0].start_sec);

        if coverage >= 0.70 && monotonic {
            let mut prev = safe_t0;
            return raw_words
                .into_iter()
                .enumerate()
                .map(|(idx, mut w)| {
                    let is_last = idx + 1 == expected_count;
                    let s = safe_clamp(w.start_sec, prev, safe_t1);
                    let e = if is_last {
                        safe_t1.max(s + 0.04)
                    } else {
                        safe_clamp(w.end_sec, (s + 0.04).min(safe_t1), safe_t1)
                    };
                    prev = s;
                    w.start_sec = s;
                    w.end_sec = e;
                    w
                })
                .collect();
        }
    }

    build_proportional_words(trimmed_text, safe_t0, safe_t1)
}

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
fn compute_rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum_sq: f64 = samples.iter().map(|&s| (s as f64) * (s as f64)).sum();
    (sum_sq / (samples.len() as f64)).sqrt() as f32
}

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
const BILINGUAL_INITIAL_PROMPT: &str = "متن دوزبانه فارسی و انگلیسی. مثلاً، حتماً، دقیقاً، کاملاً. YouTube, Instagram, Google, Telegram, WhatsApp, Facebook, LinkedIn, TikTok, GitHub, ChatGPT, example.com. English stays in English: Is that you?";

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
fn is_auto_language(language: &str) -> bool {
    let trimmed = language.trim();
    trimmed.is_empty() || trimmed.eq_ignore_ascii_case("auto")
}

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
fn plan_bilingual_windows(samples: &[f32]) -> Vec<(usize, usize)> {
    const SR: usize = 16_000;
    const SINGLE_MAX: usize = 28 * SR;
    const MIN_WIN: usize = 14 * SR;
    const MAX_WIN: usize = 25 * SR;
    const VALLEY_LEN: usize = (SR as f64 * 0.35) as usize;
    const STEP: usize = (SR as f64 * 0.15) as usize;

    let total = samples.len();
    if total == 0 {
        return Vec::new();
    }
    if total <= SINGLE_MAX {
        return vec![(0, total)];
    }

    let mut windows = Vec::new();
    let mut cursor = 0usize;
    while cursor < total {
        if total - cursor <= SINGLE_MAX {
            windows.push((cursor, total));
            break;
        }
        let search_start = (cursor + MIN_WIN).min(total);
        let search_end = (cursor + MAX_WIN).min(total.saturating_sub(VALLEY_LEN));
        let mut best_split = (cursor + 21 * SR).min(total);
        let mut best_rms = f32::MAX;

        let mut pos = search_start;
        while pos <= search_end {
            let rms = compute_rms(&samples[pos..(pos + VALLEY_LEN).min(total)]);
            if rms < best_rms {
                best_rms = rms;
                best_split = pos + VALLEY_LEN / 2;
            }
            pos += STEP;
        }

        if best_split <= cursor {
            best_split = (cursor + 21 * SR).min(total);
        }
        windows.push((cursor, best_split));
        cursor = best_split;
    }

    windows
}

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
fn format_hhmmss(sec: f64) -> String {
    let total = sec.max(0.0).floor() as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    format!("{h:02}:{m:02}:{s:02}")
}

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
fn drain_valid_utf8(buf: &mut Vec<u8>) -> String {
    let mut out = String::new();
    loop {
        match std::str::from_utf8(buf) {
            Ok(valid) => {
                out.push_str(valid);
                buf.clear();
                break;
            }
            Err(err) => {
                let valid_up_to = err.valid_up_to();
                if valid_up_to > 0 {
                    if let Ok(valid) = std::str::from_utf8(&buf[..valid_up_to]) {
                        out.push_str(valid);
                    }
                    buf.drain(..valid_up_to);
                }
                match err.error_len() {
                    None => break,
                    Some(bad_len) => {
                        buf.drain(..bad_len);
                    }
                }
            }
        }
    }
    out
}

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
fn run_whisper_pass<F>(
    state: &mut WhisperState,
    samples: &[f32],
    offset_sec: f64,
    language: &str,
    use_bilingual_prompt: bool,
    relax_thresholds: bool,
    on_progress: Option<F>,
) -> Result<Vec<LiveSegment>, String>
where
    F: FnMut(i32) + 'static,
{
    use whisper_rs::{FullParams, SamplingStrategy};

    let bilingual_auto = is_auto_language(language);

    // Greedy decoding avoids beam-search repetition loops on music/silence and matches givia's recommendation
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    if bilingual_auto {
        params.set_language(None);
        if use_bilingual_prompt {
            params.set_initial_prompt(BILINGUAL_INITIAL_PROMPT);
        }
    } else {
        params.set_language(Some(language));
    }

    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(1, 8) as i32;
    params.set_n_threads(threads);

    // Enable standard temperature fallback (0.0 -> +0.2) and proper entropy_thold direction
    // (lower entropy = more repetition, so recovery uses 2.0 rather than >3.47).
    params.set_no_context(relax_thresholds || bilingual_auto);
    params.set_split_on_word(true);
    params.set_max_len(0);
    params.set_suppress_blank(true);
    params.set_translate(false);
    params.set_temperature(0.0);
    params.set_temperature_inc(0.2);
    params.set_no_speech_thold(if relax_thresholds { 0.99 } else { 0.90 });
    params.set_logprob_thold(if relax_thresholds { -3.0 } else { -1.5 });
    params.set_entropy_thold(if relax_thresholds { 2.0 } else { 2.4 });
    params.set_token_timestamps(true);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);

    if let Some(cb) = on_progress {
        params.set_progress_callback_safe(cb);
    }

    // Pad 0.6s trailing silence (16kHz) so trailing words are never clipped by chunk end
    let mut padded_samples = Vec::with_capacity(samples.len() + 9_600);
    padded_samples.extend_from_slice(samples);
    padded_samples.resize(samples.len() + 9_600, 0.0f32);

    let win_end_sec = offset_sec + samples.len() as f64 / 16_000.0;
    state
        .full(params, &padded_samples)
        .map_err(|e| {
            format!(
                "خطا در پردازش گفتار توسط مدل (بازه {} تا {}، زبان: {}): {e}",
                format_hhmmss(offset_sec),
                format_hhmmss(win_end_sec),
                if bilingual_auto { "auto" } else { language }
            )
        })?;

    let max_audio_sec = samples.len() as f64 / 16_000.0;
    let n = state
        .full_n_segments()
        .map_err(|e| format!("خطا در خواندن تعداد سگمنت‌ها: {e}"))?;

    let mut out = Vec::with_capacity(n as usize);
    for i in 0..n {
        // Use lossy UTF-8 extraction so mixed Persian/English byte boundaries never abort transcription
        let raw_text = state
            .full_get_segment_text_lossy(i)
            .unwrap_or_default()
            .replace('\u{FFFD}', "");
        let rel_t0 = ((state.full_get_segment_t0(i).unwrap_or(0).max(0) as f64) / 100.0)
            .min(max_audio_sec);
        let rel_t1 = ((state.full_get_segment_t1(i).unwrap_or(0).max(0) as f64) / 100.0)
            .min(max_audio_sec)
            .max(rel_t0 + 0.2);
        let trimmed = raw_text.trim();
        if trimmed.is_empty() {
            continue;
        }

        let mut words: Vec<WordTiming> = Vec::new();
        let n_tokens = state.full_n_tokens(i).unwrap_or(0);
        let mut pending_bytes: Vec<u8> = Vec::new();
        let mut cur_word = String::new();
        let mut cur_t0: Option<f64> = None;
        let mut cur_t1 = rel_t0;

        for j in 0..n_tokens {
            let tok_bytes = match state.full_get_token_bytes(i, j) {
                Ok(b) => b,
                Err(_) => continue,
            };
            if tok_bytes.is_empty() {
                continue;
            }
            if pending_bytes.is_empty() {
                if let Ok(tok_str) = std::str::from_utf8(&tok_bytes) {
                    if (tok_str.starts_with("[_") && tok_str.ends_with(']'))
                        || (tok_str.starts_with("<|") && tok_str.ends_with("|>"))
                    {
                        continue;
                    }
                }
            }
            let tok_data = match state.full_get_token_data(i, j) {
                Ok(d) => d,
                Err(_) => continue,
            };
            let w_t0 = (tok_data.t0.max(0) as f64) / 100.0;
            let w_t1 = (tok_data.t1.max(tok_data.t0).max(0) as f64) / 100.0;

            pending_bytes.extend_from_slice(&tok_bytes);
            let decoded = drain_valid_utf8(&mut pending_bytes);
            if decoded.is_empty() {
                if cur_t0.is_none() {
                    cur_t0 = Some(w_t0);
                }
                cur_t1 = w_t1.max(cur_t0.unwrap_or(w_t0) + 0.05);
                continue;
            }

            let mut started_with_ws = false;
            for (c_idx, ch) in decoded.chars().enumerate() {
                if ch.is_whitespace() {
                    if c_idx == 0 {
                        started_with_ws = true;
                    }
                    if !cur_word.is_empty() {
                        let ws = cur_t0.unwrap_or(rel_t0);
                        words.push(WordTiming {
                            text: cur_word.clone(),
                            start_sec: offset_sec + ws,
                            end_sec: offset_sec + cur_t1.max(ws + 0.05),
                        });
                        cur_word.clear();
                        cur_t0 = None;
                    }
                } else {
                    if cur_t0.is_none() {
                        cur_t0 = Some(w_t0);
                    }
                    cur_t1 = w_t1.max(cur_t0.unwrap_or(w_t0) + 0.05);
                    cur_word.push(ch);
                }
            }
            let _ = started_with_ws;
        }

        if !cur_word.is_empty() {
            let ws = cur_t0.unwrap_or(rel_t0);
            words.push(WordTiming {
                text: cur_word,
                start_sec: offset_sec + ws,
                end_sec: offset_sec + cur_t1.max(ws + 0.05),
            });
        }

        let abs_t0 = offset_sec + rel_t0;
        let abs_t1 = offset_sec + rel_t1;
        let clean_words = repair_segment_words(trimmed, abs_t0, abs_t1, words);

        out.push(LiveSegment {
            id: format!("seg_{}", i + 1),
            start_sec: abs_t0,
            end_sec: abs_t1,
            speaker: "گوینده".into(),
            text: trimmed.to_string(),
            words: clean_words,
        });
    }

    Ok(out)
}

#[cfg(any(feature = "whisper-cpu", feature = "whisper-vulkan", feature = "whisper-cuda"))]
pub fn transcribe_pcm_with_context<F>(
    ctx: &WhisperContext,
    samples: &[f32],
    language: &str,
    on_progress: Option<F>,
) -> Result<Vec<LiveSegment>, String>
where
    F: FnMut(i32) + Send + 'static,
{
    let total_samples = samples.len().max(1);
    let total_sec = samples.len() as f64 / 16_000.0;
    let bilingual_auto = is_auto_language(language);

    // Allocate WhisperState ONCE and reuse across all windows to prevent GPU/VRAM exhaustion mid-file
    let mut state = ctx
        .create_state()
        .map_err(|e| format!("خطا در ساخت حافظه پردازش Whisper (WhisperState): {e}"))?;

    let mut segments: Vec<LiveSegment> = if bilingual_auto && total_sec > 28.0 {
        let windows = plan_bilingual_windows(samples);
        let shared_cb = on_progress.map(|cb| std::sync::Arc::new(std::sync::Mutex::new(cb)));
        let mut combined: Vec<LiveSegment> = Vec::new();

        for (win_idx, (ws, we)) in windows.iter().copied().enumerate() {
            let slice = &samples[ws..we];
            let win_offset_sec = ws as f64 / 16_000.0;
            let win_end_sec = we as f64 / 16_000.0;
            let win_len = (we - ws) as f64;
            let base_pct = (ws as f64 / total_samples as f64) * 100.0;
            let span_pct = (win_len / total_samples as f64) * 100.0;

            // Skip genuinely silent windows so the bilingual prompt never hallucinates on silence
            if slice.len() < 1_600 || compute_rms(slice) < 0.005 {
                if let Some(ref cb_arc) = shared_cb {
                    if let Ok(mut guard) = cb_arc.lock() {
                        guard(safe_clamp((base_pct + span_pct).round(), 0.0, 100.0) as i32);
                    }
                }
                continue;
            }

            let win_cb = shared_cb.as_ref().map(|cb_arc| {
                let cb_clone = std::sync::Arc::clone(cb_arc);
                move |pct: i32| {
                    let mapped = base_pct + (pct.clamp(0, 100) as f64 / 100.0) * span_pct;
                    if let Ok(mut guard) = cb_clone.lock() {
                        guard(safe_clamp(mapped.round(), 0.0, 100.0) as i32);
                    }
                }
            });

            let win_segments = match run_whisper_pass(
                &mut state,
                slice,
                win_offset_sec,
                language,
                true,
                false,
                win_cb,
            ) {
                Ok(s) => s,
                Err(first_err) => {
                    // Retry this single window cleanly in Persian without the bilingual prompt
                    match run_whisper_pass::<fn(i32)>(
                        &mut state,
                        slice,
                        win_offset_sec,
                        "fa",
                        false,
                        false,
                        None,
                    ) {
                        Ok(fallback_s) => fallback_s,
                        Err(second_err) => {
                            return Err(format!(
                                "خطا در پنجره {} از {} (زمان {} تا {}): {} | تلاش مجدد فارسی: {}",
                                win_idx + 1,
                                windows.len(),
                                format_hhmmss(win_offset_sec),
                                format_hhmmss(win_end_sec),
                                first_err,
                                second_err
                            ));
                        }
                    }
                }
            };
            for seg in win_segments {
                if !seg.text.trim().is_empty() {
                    combined.push(seg);
                }
            }
        }

        combined.sort_by(|a, b| {
            a.start_sec
                .partial_cmp(&b.start_sec)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        for (idx, seg) in combined.iter_mut().enumerate() {
            seg.id = format!("seg_{}", idx + 1);
        }
        combined
    } else {
        run_whisper_pass(
            &mut state,
            samples,
            0.0,
            language,
            bilingual_auto,
            false,
            on_progress,
        )?
    };

    // Detect & recover skipped spoken passages (gaps >= 3.5s where real voice energy exists)
    if total_sec >= 4.0 && !segments.is_empty() {
        let mut gaps: Vec<(f64, f64)> = Vec::new();
        if segments[0].start_sec >= 3.5 {
            gaps.push((0.0, segments[0].start_sec));
        }
        for pair in segments.windows(2) {
            let g0 = pair[0].end_sec;
            let g1 = pair[1].start_sec;
            if g1 - g0 >= 3.5 {
                gaps.push((g0, g1));
            }
        }
        let tail_start = segments[segments.len() - 1].end_sec;
        if total_sec - tail_start >= 3.5 {
            gaps.push((tail_start, total_sec));
        }

        let mut recovered: Vec<LiveSegment> = Vec::new();
        for (g0, g1) in gaps {
            let s_idx = ((g0 * 16_000.0) as usize).min(samples.len());
            let e_idx = ((g1 * 16_000.0) as usize).min(samples.len());
            if e_idx <= s_idx + 16_000 {
                continue;
            }
            if compute_rms(&samples[s_idx..e_idx]) < 0.010 {
                continue; // Genuine silence — leave untouched for [pause HH:MM:SS]
            }
            let pad_s = g0.max(0.0);
            let pad_e = g1.min(total_sec);
            let ps = (pad_s * 16_000.0) as usize;
            let pe = (pad_e * 16_000.0) as usize;
            if pe <= ps {
                continue;
            }
            if let Ok(extra) = run_whisper_pass::<fn(i32)>(
                &mut state,
                &samples[ps..pe],
                pad_s,
                language,
                false,
                true,
                None,
            ) {
                for seg in extra {
                    if !seg.text.trim().is_empty() {
                        recovered.push(seg);
                    }
                }
            }
        }

        if !recovered.is_empty() {
            segments.extend(recovered);
            segments.sort_by(|a, b| a.start_sec.partial_cmp(&b.start_sec).unwrap_or(std::cmp::Ordering::Equal));
            for (idx, seg) in segments.iter_mut().enumerate() {
                seg.id = format!("seg_{}", idx + 1);
            }
        }
    }

    Ok(segments)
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
    F: FnMut(i32) + Send + 'static,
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
