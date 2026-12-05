use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Sample, SampleFormat, Stream, StreamConfig};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use crate::whisper_engine::{self, ComputeBackend, LiveSegment};

#[derive(Default)]
pub struct AudioCaptureState {
    pub running_flag: Arc<Mutex<Option<Arc<AtomicBool>>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LiveLevelPayload {
    level_pct: u8,
}

fn resample_linear_mono(samples: &[f32], channels: usize, src_rate: u32, dst_rate: u32) -> Vec<f32> {
    if samples.is_empty() || channels == 0 || src_rate == 0 {
        return Vec::new();
    }
    let frame_count = samples.len() / channels;
    let mut mono = Vec::with_capacity(frame_count);
    for frame in samples.chunks_exact(channels) {
        let sum: f32 = frame.iter().copied().sum();
        mono.push(sum / channels as f32);
    }

    if src_rate == dst_rate {
        return mono;
    }

    let ratio = src_rate as f64 / dst_rate as f64;
    let out_len = ((mono.len() as f64) / ratio).floor() as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let pos = i as f64 * ratio;
        let idx = pos.floor() as usize;
        let frac = (pos - idx as f64) as f32;
        let s0 = mono.get(idx).copied().unwrap_or(0.0);
        let s1 = mono.get(idx + 1).copied().unwrap_or(s0);
        out.push(s0 + (s1 - s0) * frac);
    }
    out
}

fn build_capture_stream<T>(
    device: &cpal::Device,
    config: &StreamConfig,
    ring: Arc<Mutex<Vec<f32>>>,
    latest_rms: Arc<Mutex<f32>>,
    src_rate: u32,
) -> Result<Stream, String>
where
    T: Sample + cpal::SizedSample + 'static,
    f32: cpal::FromSample<T>,
{
    let channels = config.channels as usize;
    device
        .build_input_stream(
            config,
            move |data: &[T], _| {
                let floats: Vec<f32> = data.iter().map(|&s| f32::from_sample(s)).collect();
                let resampled = resample_linear_mono(&floats, channels, src_rate, 16_000);
                if !resampled.is_empty() {
                    let rms = (resampled.iter().map(|s| s * s).sum::<f32>()
                        / resampled.len() as f32)
                        .sqrt();
                    if let Ok(mut lv) = latest_rms.lock() {
                        *lv = (*lv * 0.5).max(rms);
                    }
                    if let Ok(mut buf) = ring.lock() {
                        buf.extend_from_slice(&resampled);
                    }
                }
            },
            |err| {
                eprintln!("CPAL capture error: {err}");
            },
            None,
        )
        .map_err(|e| format!("خطا در ساخت جریان صوتی: {e}"))
}

pub fn start_capture(
    app: AppHandle,
    state: Arc<Mutex<Option<Arc<AtomicBool>>>>,
    source: String,
    model_path: std::path::PathBuf,
    backend: ComputeBackend,
    language: String,
    initial_prompt: Option<String>,
) -> Result<(), String> {
    let stop_flag = Arc::new(AtomicBool::new(false));
    {
        let mut guard = state.lock().map_err(|_| "قفل ضبط صوت در دسترس نیست")?;
        if let Some(prev) = guard.take() {
            prev.store(true, Ordering::SeqCst);
        }
        *guard = Some(stop_flag.clone());
    }

    let worker_stop = stop_flag.clone();
    std::thread::spawn(move || {
        // Load Whisper model ONCE before capture loop so chunks transcribe fast without reloading 1.5GB
        let ctx = match whisper_engine::load_whisper_context(&model_path, backend) {
            Ok(c) => c,
            Err(err) => {
                let _ = app.emit("live-capture-error", err);
                return;
            }
        };

        let host = cpal::default_host();
        let buffer = Arc::new(Mutex::new(Vec::<f32>::new()));
        let latest_rms = Arc::new(Mutex::new(0.0_f32));
        let mut streams: Vec<Stream> = Vec::new();
        let mut init_errors: Vec<String> = Vec::new();

        // Physical microphone
        if source == "microphone" || source == "mic_and_loopback" {
            match host.default_input_device() {
                Some(mic) => match mic.default_input_config() {
                    Ok(cfg) => {
                        let fmt = cfg.sample_format();
                        let sc = cfg.config();
                        let rate = sc.sample_rate.0;
                        let res = match fmt {
                            SampleFormat::F32 => build_capture_stream::<f32>(
                                &mic,
                                &sc,
                                buffer.clone(),
                                latest_rms.clone(),
                                rate,
                            ),
                            SampleFormat::I16 => build_capture_stream::<i16>(
                                &mic,
                                &sc,
                                buffer.clone(),
                                latest_rms.clone(),
                                rate,
                            ),
                            SampleFormat::U16 => build_capture_stream::<u16>(
                                &mic,
                                &sc,
                                buffer.clone(),
                                latest_rms.clone(),
                                rate,
                            ),
                            _ => Err("فرمت میکروفون پشتیبانی نمی‌شود".into()),
                        };
                        match res {
                            Ok(stream) => {
                                if let Err(e) = stream.play() {
                                    init_errors.push(format!("خطا در شروع میکروفون: {e}"));
                                } else {
                                    streams.push(stream);
                                }
                            }
                            Err(e) => init_errors.push(e),
                        }
                    }
                    Err(e) => init_errors.push(format!("پیکربندی میکروفون یافت نشد: {e}")),
                },
                None => init_errors.push("میکروفون فعالی در ویندوز پیدا نشد.".into()),
            }
        }

        // Windows WASAPI Loopback (browser & system audio)
        if source == "system_loopback" || source == "mic_and_loopback" {
            match host.default_output_device() {
                Some(out_dev) => match out_dev.default_output_config() {
                    Ok(cfg) => {
                        let fmt = cfg.sample_format();
                        let sc = cfg.config();
                        let rate = sc.sample_rate.0;
                        let res = match fmt {
                            SampleFormat::F32 => build_capture_stream::<f32>(
                                &out_dev,
                                &sc,
                                buffer.clone(),
                                latest_rms.clone(),
                                rate,
                            ),
                            SampleFormat::I16 => build_capture_stream::<i16>(
                                &out_dev,
                                &sc,
                                buffer.clone(),
                                latest_rms.clone(),
                                rate,
                            ),
                            SampleFormat::U16 => build_capture_stream::<u16>(
                                &out_dev,
                                &sc,
                                buffer.clone(),
                                latest_rms.clone(),
                                rate,
                            ),
                            _ => Err("فرمت خروجی ویندوز پشتیبانی نمی‌شود".into()),
                        };
                        match res {
                            Ok(stream) => {
                                if let Err(e) = stream.play() {
                                    init_errors.push(format!("خطا در شروع ضبط صدای سیستم: {e}"));
                                } else {
                                    streams.push(stream);
                                }
                            }
                            Err(e) => init_errors.push(e),
                        }
                    }
                    Err(e) => init_errors.push(format!("پیکربندی خروجی ویندوز خوانده نشد: {e}")),
                },
                None => init_errors.push("دستگاه خروجی صدای ویندوز پیدا نشد.".into()),
            }
        }

        if streams.is_empty() {
            let msg = if init_errors.is_empty() {
                "دستگاه صوتی ورودی یا خروجی ویندوز پیدا نشد.".to_string()
            } else {
                init_errors.join(" | ")
            };
            let _ = app.emit("live-capture-error", msg);
            return;
        }

        let mut elapsed_sec = 0.0_f64;
        let mut silence_acc_sec = 0.0_f64;
        let mut chunk_index = 0_usize;
        let mut last_chunk_at = Instant::now();

        while !worker_stop.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(120));
            if worker_stop.load(Ordering::Relaxed) {
                break;
            }

            // Emit real-time audio level meter
            if let Ok(mut lv) = latest_rms.lock() {
                let pct = ((*lv * 500.0).min(100.0)).round() as u8;
                *lv = 0.0;
                let _ = app.emit("live-audio-level", LiveLevelPayload { level_pct: pct });
            }

            if last_chunk_at.elapsed() < Duration::from_millis(3200) {
                continue;
            }
            last_chunk_at = Instant::now();

            let samples: Vec<f32> = {
                if let Ok(mut guard) = buffer.lock() {
                    std::mem::take(&mut *guard)
                } else {
                    Vec::new()
                }
            };

            if samples.len() < 8000 {
                elapsed_sec += 3.2;
                continue;
            }

            let chunk_dur = samples.len() as f64 / 16_000.0;
            let rms = (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt();

            // VAD silence threshold
            if rms < 0.0035 {
                silence_acc_sec += chunk_dur;
                elapsed_sec += chunk_dur;
                if silence_acc_sec > 10.0 {
                    chunk_index += 1;
                    let _ = app.emit(
                        "live-transcript-segment",
                        LiveSegment {
                            id: format!("live_{chunk_index}"),
                            start_sec: (elapsed_sec - chunk_dur).max(0.0),
                            end_sec: elapsed_sec,
                            speaker: if source == "system_loopback" {
                                "صدای سیستم".into()
                            } else {
                                "گوینده‌ی ۱".into()
                            },
                            text: format!("[pause {}]", whisper_engine::format_hms(elapsed_sec)),
                        },
                    );
                    silence_acc_sec = 0.0;
                }
                continue;
            }

            if (4.0..=10.0).contains(&silence_acc_sec) {
                chunk_index += 1;
                let _ = app.emit(
                    "live-transcript-segment",
                    LiveSegment {
                        id: format!("live_sil_{chunk_index}"),
                        start_sec: (elapsed_sec - silence_acc_sec).max(0.0),
                        end_sec: elapsed_sec,
                        speaker: "گوینده‌ی ۱".into(),
                        text: "[سکوت]".into(),
                    },
                );
            }
            silence_acc_sec = 0.0;

            match whisper_engine::transcribe_pcm_with_context::<fn(i32)>(
                &ctx,
                &samples,
                &language,
                initial_prompt.as_deref(),
                None,
            ) {
                Ok(segs) => {
                    let combined = segs
                        .into_iter()
                        .map(|s| s.text)
                        .collect::<Vec<_>>()
                        .join(" ");
                    let trimmed = combined.trim();
                    if !trimmed.is_empty() {
                        chunk_index += 1;
                        let _ = app.emit(
                            "live-transcript-segment",
                            LiveSegment {
                                id: format!("live_{chunk_index}"),
                                start_sec: elapsed_sec,
                                end_sec: elapsed_sec + chunk_dur,
                                speaker: if source == "system_loopback" {
                                    "صدای سیستم".into()
                                } else {
                                    "گوینده‌ی ۱".into()
                                },
                                text: trimmed.to_string(),
                            },
                        );
                    }
                }
                Err(err) => {
                    let _ = app.emit("live-capture-error", err);
                    break;
                }
            }
            elapsed_sec += chunk_dur;
        }
    });

    Ok(())
}
