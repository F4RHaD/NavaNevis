use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Sample, SampleFormat, Stream, StreamConfig};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::whisper_engine::{self, ComputeBackend, LiveSegment};

#[derive(Default)]
pub struct AudioCaptureState {
    pub running_flag: Arc<Mutex<Option<Arc<AtomicBool>>>>,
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
                if let Ok(mut buf) = ring.lock() {
                    buf.extend_from_slice(&resampled);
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
        let host = cpal::default_host();
        let buffer = Arc::new(Mutex::new(Vec::<f32>::new()));
        let mut streams: Vec<Stream> = Vec::new();

        // Physical microphone
        if source == "microphone" || source == "mic_and_loopback" {
            if let Some(mic) = host.default_input_device() {
                if let Ok(cfg) = mic.default_input_config() {
                    let fmt = cfg.sample_format();
                    let sc = cfg.config();
                    let rate = sc.sample_rate.0;
                    let res = match fmt {
                        SampleFormat::F32 => build_capture_stream::<f32>(&mic, &sc, buffer.clone(), rate),
                        SampleFormat::I16 => build_capture_stream::<i16>(&mic, &sc, buffer.clone(), rate),
                        SampleFormat::U16 => build_capture_stream::<u16>(&mic, &sc, buffer.clone(), rate),
                        _ => Err("فرمت میکروفون پشتیبانی نمی‌شود".into()),
                    };
                    if let Ok(stream) = res {
                        if stream.play().is_ok() {
                            streams.push(stream);
                        }
                    }
                }
            }
        }

        // Windows WASAPI Loopback (browser & system audio)
        if source == "system_loopback" || source == "mic_and_loopback" {
            if let Some(out_dev) = host.default_output_device() {
                if let Ok(cfg) = out_dev.default_output_config() {
                    let fmt = cfg.sample_format();
                    let sc = cfg.config();
                    let rate = sc.sample_rate.0;
                    let res = match fmt {
                        SampleFormat::F32 => build_capture_stream::<f32>(&out_dev, &sc, buffer.clone(), rate),
                        SampleFormat::I16 => build_capture_stream::<i16>(&out_dev, &sc, buffer.clone(), rate),
                        SampleFormat::U16 => build_capture_stream::<u16>(&out_dev, &sc, buffer.clone(), rate),
                        _ => Err("فرمت خروجی ویندوز پشتیبانی نمی‌شود".into()),
                    };
                    if let Ok(stream) = res {
                        if stream.play().is_ok() {
                            streams.push(stream);
                        }
                    }
                }
            }
        }

        if streams.is_empty() {
            let _ = app.emit("live-capture-error", "دستگاه صوتی ورودی یا خروجی ویندوز پیدا نشد.");
            return;
        }

        let mut elapsed_sec = 0.0_f64;
        let mut silence_acc_sec = 0.0_f64;
        let mut chunk_index = 0_usize;

        while !worker_stop.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(3500));
            if worker_stop.load(Ordering::Relaxed) {
                break;
            }

            let samples: Vec<f32> = {
                if let Ok(mut guard) = buffer.lock() {
                    std::mem::take(&mut *guard)
                } else {
                    Vec::new()
                }
            };

            if samples.len() < 8000 {
                continue;
            }

            let chunk_dur = samples.len() as f64 / 16_000.0;
            let rms = (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt();

            // VAD silence threshold
            if rms < 0.008 {
                silence_acc_sec += chunk_dur;
                elapsed_sec += chunk_dur;
                if silence_acc_sec > 10.0 {
                    chunk_index += 1;
                    let _ = app.emit(
                        "live-transcript-segment",
                        LiveSegment {
                            id: format!("live_{chunk_index}"),
                            start_sec: elapsed_sec - chunk_dur,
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
                        start_sec: elapsed_sec - silence_acc_sec,
                        end_sec: elapsed_sec,
                        speaker: "گوینده‌ی ۱".into(),
                        text: "[سکوت]".into(),
                    },
                );
            }
            silence_acc_sec = 0.0;

            if let Ok(text) = whisper_engine::transcribe_live_chunk(&model_path, &samples, backend) {
                let trimmed = text.trim();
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
            elapsed_sec += chunk_dur;
        }
    });

    Ok(())
}
