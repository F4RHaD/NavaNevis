use futures_util::StreamExt;
use reqwest::header::RANGE;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRuntimeState {
    pub status: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub speed_bytes_per_sec: u64,
    pub eta_seconds: Option<u64>,
    pub connections: u8,
    pub local_path: Option<String>,
    pub verified_sha256: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChunkRange {
    index: usize,
    start: u64,
    current: u64,
    end: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DownloadMeta {
    model_id: String,
    url: String,
    filename: String,
    total_bytes: u64,
    expected_sha256: Option<String>,
    supports_range: bool,
    chunks: Vec<ChunkRange>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgressPayload {
    model_id: String,
    state: ModelRuntimeState,
}

pub struct DownloadJob {
    pub cancel_flag: Arc<AtomicBool>,
    pub url: String,
    pub filename: String,
    pub expected_sha256: Option<String>,
    pub connections: u8,
}

#[derive(Default)]
pub struct DownloadManager {
    pub active_jobs: Arc<Mutex<HashMap<String, DownloadJob>>>,
}

pub fn models_dir() -> PathBuf {
    let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Transync").join("models");
    let _ = fs::create_dir_all(&dir);

    // Preserve any existing downloaded models from legacy NavaNevis folder automatically
    let legacy_dir = base.join("NavaNevis").join("models");
    if legacy_dir.exists() {
        if let Ok(entries) = fs::read_dir(&legacy_dir) {
            for entry in entries.flatten() {
                let src = entry.path();
                if src.is_file() {
                    if let Some(name) = src.file_name() {
                        let dst = dir.join(name);
                        if !dst.exists() {
                            let _ = fs::rename(&src, &dst);
                        }
                    }
                }
            }
        }
    }

    dir
}

pub fn validate_ggml_model_file(path: &Path) -> Result<(), String> {
    let mut file = File::open(path).map_err(|e| format!("خطا در باز کردن فایل مدل: {e}"))?;
    let meta = file.metadata().map_err(|e| format!("خطا در خواندن اطلاعات فایل: {e}"))?;
    if meta.len() < 1024 * 1024 {
        return Err("حجم فایل انتخاب‌شده بسیار کم است و نمی‌تواند یک مدل معتبر Whisper باشد.".into());
    }
    let mut magic = [0u8; 4];
    file.read_exact(&mut magic)
        .map_err(|e| format!("خطا در خواندن ابتدای فایل مدل: {e}"))?;
    if &magic == b"GGUF" {
        return Err("فایل انتخاب‌شده از نوع GGUF است. Transync برای مدل‌های Whisper از فرمت GGML (فایل .bin) استفاده می‌کند.".into());
    }
    let is_ggml = matches!(
        &magic,
        b"lmgg" | b"ggml" | b"fmgg" | b"ggmf" | b"tjgg" | b"ggjt"
    );
    if !is_ggml {
        return Err("فرمت این فایل معتبر نیست. لطفاً فایل مدل Whisper با فرمت GGML (.bin) را انتخاب کنید.".into());
    }
    Ok(())
}

pub fn compute_file_sha256(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("خطا در باز کردن فایل مدل: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
        let n = file
            .read(&mut buffer)
            .map_err(|e| format!("خطا در خواندن فایل: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

fn emit_state(app: &AppHandle, model_id: &str, state: ModelRuntimeState) {
    let _ = app.emit(
        "download-progress",
        DownloadProgressPayload {
            model_id: model_id.to_string(),
            state,
        },
    );
}

pub async fn start_or_resume_download(
    app: AppHandle,
    manager: Arc<Mutex<HashMap<String, DownloadJob>>>,
    model_id: String,
    url: String,
    filename: String,
    expected_sha256: Option<String>,
    connections: u8,
) -> Result<(), String> {
    let connections = connections.clamp(1, 8);
    let cancel_flag = Arc::new(AtomicBool::new(false));

    {
        let mut guard = manager.lock().map_err(|_| "قفل مدیر دانلود در دسترس نیست")?;
        if let Some(existing) = guard.get(&model_id) {
            existing.cancel_flag.store(true, Ordering::SeqCst);
        }
        guard.insert(
            model_id.clone(),
            DownloadJob {
                cancel_flag: cancel_flag.clone(),
                url: url.clone(),
                filename: filename.clone(),
                expected_sha256: expected_sha256.clone(),
                connections,
            },
        );
    }

    let dir = models_dir();
    let final_path = dir.join(&filename);
    let part_path = dir.join(format!("{filename}.part"));
    let meta_path = dir.join(format!("{filename}.part.meta.json"));

    let client = reqwest::Client::builder()
        .user_agent("Transync/0.4.10")
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(45))
        .build()
        .map_err(|e| format!("خطا در ساخت کلاینت HTTP: {e}"))?;

    // Load existing metadata if resuming, or probe server with Range 0-0 / HEAD
    let mut meta: DownloadMeta = if meta_path.exists() && part_path.exists() {
        let raw = fs::read_to_string(&meta_path)
            .map_err(|e| format!("خطا در خواندن فایل وضعیت ادامه دانلود: {e}"))?;
        serde_json::from_str(&raw).map_err(|e| format!("فایل وضعیت دانلود نامعتبر است: {e}"))?
    } else {
        let head_resp = client
            .head(&url)
            .send()
            .await
            .map_err(|e| format!("خطا در اتصال به سرور دانلود: {e}"))?;

        if !head_resp.status().is_success() {
            return Err(format!("سرور کد وضعیت {} برگرداند.", head_resp.status()));
        }

        let total_bytes = head_resp
            .headers()
            .get(reqwest::header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);

        let supports_range = head_resp
            .headers()
            .get(reqwest::header::ACCEPT_RANGES)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.eq_ignore_ascii_case("bytes"))
            .unwrap_or(false);

        // Pre-allocate .part file if total_bytes is known
        let part_file = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&part_path)
            .map_err(|e| format!("خطا در ساخت فایل موقت: {e}"))?;
        if total_bytes > 0 {
            part_file
                .set_len(total_bytes)
                .map_err(|e| format!("خطا در تخصیص فضای دیسک: {e}"))?;
        }

        let effective_conns = if supports_range && total_bytes > 1024 * 1024 {
            connections as u64
        } else {
            1
        };

        let mut chunks = Vec::new();
        if total_bytes > 0 {
            let chunk_size = total_bytes / effective_conns;
            for i in 0..effective_conns {
                let start = i * chunk_size;
                let end = if i == effective_conns - 1 {
                    total_bytes - 1
                } else {
                    (i + 1) * chunk_size - 1
                };
                chunks.push(ChunkRange {
                    index: i as usize,
                    start,
                    current: start,
                    end,
                });
            }
        } else {
            chunks.push(ChunkRange {
                index: 0,
                start: 0,
                current: 0,
                end: u64::MAX,
            });
        }

        let created = DownloadMeta {
            model_id: model_id.clone(),
            url: url.clone(),
            filename: filename.clone(),
            total_bytes,
            expected_sha256: expected_sha256.clone(),
            supports_range,
            chunks,
        };
        let serialized = serde_json::to_string_pretty(&created)
            .map_err(|e| format!("خطا در ذخیره متادیتا: {e}"))?;
        fs::write(&meta_path, serialized).map_err(|e| format!("خطا در نوشتن متادیتا: {e}"))?;
        created
    };

    let meta_shared = Arc::new(Mutex::new(meta.clone()));
    let initial_downloaded: u64 = meta
        .chunks
        .iter()
        .map(|c| c.current.saturating_sub(c.start))
        .sum();
    let downloaded_counter = Arc::new(AtomicU64::new(initial_downloaded));

    // Spawn progress reporter task
    let reporter_cancel = cancel_flag.clone();
    let reporter_done = Arc::new(AtomicBool::new(false));
    let reporter_done_clone = reporter_done.clone();
    let reporter_counter = downloaded_counter.clone();
    let reporter_app = app.clone();
    let reporter_model_id = model_id.clone();
    let total_bytes = meta.total_bytes;
    let active_conns = meta.chunks.len() as u8;

    let reporter_handle = tokio::spawn(async move {
        let mut last_bytes = reporter_counter.load(Ordering::Relaxed);
        let mut last_tick = Instant::now();
        while !reporter_done_clone.load(Ordering::Relaxed) && !reporter_cancel.load(Ordering::Relaxed) {
            tokio::time::sleep(Duration::from_millis(450)).await;
            let now = Instant::now();
            let dt = now.duration_since(last_tick).as_secs_f64().max(0.1);
            let cur_bytes = reporter_counter.load(Ordering::Relaxed);
            let delta = cur_bytes.saturating_sub(last_bytes);
            let speed = (delta as f64 / dt) as u64;
            let remaining = total_bytes.saturating_sub(cur_bytes);
            let eta = if speed > 0 && total_bytes > 0 {
                Some(remaining / speed)
            } else {
                None
            };

            last_bytes = cur_bytes;
            last_tick = now;

            emit_state(
                &reporter_app,
                &reporter_model_id,
                ModelRuntimeState {
                    status: "downloading".into(),
                    downloaded_bytes: cur_bytes,
                    total_bytes,
                    speed_bytes_per_sec: speed,
                    eta_seconds: eta,
                    connections: active_conns,
                    local_path: None,
                    verified_sha256: None,
                    error_message: None,
                },
            );
        }
    });

    // Launch parallel chunk workers with retry, read timeout, and strict HTTP 206 validation
    let mut handles = Vec::new();
    let active_conns_u8 = active_conns;
    for chunk in meta.chunks.iter().cloned() {
        if meta.total_bytes > 0 && chunk.current > chunk.end {
            continue;
        }
        let client_c = client.clone();
        let url_c = meta.url.clone();
        let part_path_c = part_path.clone();
        let meta_path_c = meta_path.clone();
        let meta_shared_c = meta_shared.clone();
        let counter_c = downloaded_counter.clone();
        let cancel_c = cancel_flag.clone();
        let supports_range = meta.supports_range;

        handles.push(tokio::spawn(async move {
            const MAX_ATTEMPTS: usize = 4;
            let mut offset = chunk.current;
            let mut attempt: usize = 0;

            let persist_offset = |val: u64| {
                if let Ok(mut guard) = meta_shared_c.lock() {
                    if let Some(c) = guard.chunks.get_mut(chunk.index) {
                        c.current = val;
                    }
                    if let Ok(json) = serde_json::to_string(&*guard) {
                        let _ = fs::write(&meta_path_c, json);
                    }
                }
            };

            loop {
                if cancel_c.load(Ordering::Relaxed) {
                    persist_offset(offset);
                    return Ok::<(), String>(());
                }
                if chunk.end != u64::MAX && offset > chunk.end {
                    persist_offset(offset);
                    return Ok::<(), String>(());
                }

                let use_range = supports_range && chunk.end != u64::MAX;
                let strict_206 = use_range && (offset > 0 || active_conns_u8 > 1);
                let mut req = client_c.get(&url_c);
                if use_range {
                    req = req.header(RANGE, format!("bytes={}-{}", offset, chunk.end));
                }

                let resp = match req.send().await {
                    Ok(r) => r,
                    Err(e) => {
                        attempt += 1;
                        if attempt >= MAX_ATTEMPTS || cancel_c.load(Ordering::Relaxed) {
                            persist_offset(offset);
                            return Err(format!(
                                "خطا در اتصال برای دریافت قطعه {} پس از {} تلاش: {e}",
                                chunk.index, attempt
                            ));
                        }
                        let backoff_secs = (1u64 << (attempt - 1)).min(6);
                        tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
                        continue;
                    }
                };

                let status = resp.status();
                if strict_206 && status.as_u16() != 206 {
                    persist_offset(offset);
                    return Err(format!(
                        "سرور دانلود تکه‌ای را نپذیرفت (قطعه {}، کد وضعیت {}). برای جلوگیری از خراب شدن فایل، دانلود متوقف شد.",
                        chunk.index, status
                    ));
                }
                if !status.is_success() && status.as_u16() != 206 {
                    let retryable = matches!(status.as_u16(), 408 | 429 | 500 | 502 | 503 | 504);
                    attempt += 1;
                    if !retryable || attempt >= MAX_ATTEMPTS {
                        persist_offset(offset);
                        return Err(format!("خطای سرور در قطعه {}: {}", chunk.index, status));
                    }
                    let backoff_secs = (1u64 << (attempt - 1)).min(6);
                    tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
                    continue;
                }

                let mut file = OpenOptions::new()
                    .write(true)
                    .open(&part_path_c)
                    .map_err(|e| format!("خطا در باز کردن فایل موقت: {e}"))?;
                file.seek(SeekFrom::Start(offset))
                    .map_err(|e| format!("خطا در Seek فایل: {e}"))?;

                let mut since_flush: u64 = 0;
                let mut stream = resp.bytes_stream();
                let mut stream_err: Option<String> = None;

                while let Some(item) = stream.next().await {
                    if cancel_c.load(Ordering::Relaxed) {
                        break;
                    }
                    let bytes = match item {
                        Ok(b) => b,
                        Err(e) => {
                            stream_err = Some(format!("قطع جریان داده یا اتمام زمان انتظار: {e}"));
                            break;
                        }
                    };
                    let slice = if chunk.end != u64::MAX {
                        let remaining = chunk.end.saturating_add(1).saturating_sub(offset) as usize;
                        if remaining == 0 {
                            break;
                        }
                        &bytes[..bytes.len().min(remaining)]
                    } else {
                        &bytes[..]
                    };
                    if slice.is_empty() {
                        break;
                    }
                    file.write_all(slice)
                        .map_err(|e| format!("خطا در نوشتن دیسک: {e}"))?;
                    let len = slice.len() as u64;
                    offset += len;
                    since_flush += len;
                    counter_c.fetch_add(len, Ordering::Relaxed);

                    if since_flush >= 512 * 1024 {
                        since_flush = 0;
                        persist_offset(offset);
                    }
                }

                persist_offset(offset);

                if cancel_c.load(Ordering::Relaxed) {
                    return Ok::<(), String>(());
                }
                if let Some(err_msg) = stream_err {
                    attempt += 1;
                    if attempt >= MAX_ATTEMPTS {
                        return Err(format!(
                            "دانلود قطعه {} پس از {} تلاش ناموفق ماند: {err_msg}",
                            chunk.index, attempt
                        ));
                    }
                    let backoff_secs = (1u64 << (attempt - 1)).min(6);
                    tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
                    continue;
                }
                if chunk.end != u64::MAX && offset <= chunk.end {
                    attempt += 1;
                    if attempt >= MAX_ATTEMPTS {
                        return Err(format!(
                            "دانلود قطعه {} ناقص پایان یافت ({} از {} بایت).",
                            chunk.index,
                            offset.saturating_sub(chunk.start),
                            chunk.end.saturating_sub(chunk.start).saturating_add(1)
                        ));
                    }
                    let backoff_secs = (1u64 << (attempt - 1)).min(6);
                    tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
                    continue;
                }

                return Ok::<(), String>(());
            }
        }));
    }

    let mut first_error: Option<String> = None;
    for h in handles {
        match h.await {
            Ok(Ok(())) => {}
            Ok(Err(err)) => {
                if first_error.is_none() {
                    first_error = Some(err);
                }
            }
            Err(join_err) => {
                if first_error.is_none() {
                    first_error = Some(format!("خطای تسک دانلود: {join_err}"));
                }
            }
        }
    }

    reporter_done.store(true, Ordering::SeqCst);
    let _ = reporter_handle.await;

    if cancel_flag.load(Ordering::Relaxed) {
        let cur = downloaded_counter.load(Ordering::Relaxed);
        emit_state(
            &app,
            &model_id,
            ModelRuntimeState {
                status: "paused".into(),
                downloaded_bytes: cur,
                total_bytes: meta.total_bytes,
                speed_bytes_per_sec: 0,
                eta_seconds: None,
                connections: active_conns,
                local_path: None,
                verified_sha256: None,
                error_message: None,
            },
        );
        return Ok(());
    }

    if let Some(err) = first_error {
        let cur = downloaded_counter.load(Ordering::Relaxed);
        emit_state(
            &app,
            &model_id,
            ModelRuntimeState {
                status: "error".into(),
                downloaded_bytes: cur,
                total_bytes: meta.total_bytes,
                speed_bytes_per_sec: 0,
                eta_seconds: None,
                connections: active_conns,
                local_path: None,
                verified_sha256: None,
                error_message: Some(err.clone()),
            },
        );
        return Err(err);
    }

    // Refresh meta after completion
    if let Ok(guard) = meta_shared.lock() {
        meta = guard.clone();
    }

    // Verify SHA-256 checksum
    emit_state(
        &app,
        &model_id,
        ModelRuntimeState {
            status: "verifying".into(),
            downloaded_bytes: meta.total_bytes,
            total_bytes: meta.total_bytes,
            speed_bytes_per_sec: 0,
            eta_seconds: Some(0),
            connections: active_conns,
            local_path: None,
            verified_sha256: None,
            error_message: None,
        },
    );

    // Verify exact expected file size before computing SHA-256
    if meta.total_bytes > 0 {
        let actual_len = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);
        if actual_len != meta.total_bytes {
            let msg = format!(
                "حجم فایل دانلودشده ناقص است ({actual_len} از {} بایت). لطفاً دانلود را ادامه دهید یا دوباره امتحان کنید.",
                meta.total_bytes
            );
            emit_state(
                &app,
                &model_id,
                ModelRuntimeState {
                    status: "error".into(),
                    downloaded_bytes: actual_len,
                    total_bytes: meta.total_bytes,
                    speed_bytes_per_sec: 0,
                    eta_seconds: None,
                    connections: active_conns,
                    local_path: None,
                    verified_sha256: None,
                    error_message: Some(msg.clone()),
                },
            );
            return Err(msg);
        }
    }

    let part_path_verify = part_path.clone();
    let actual_sha = tokio::task::spawn_blocking(move || compute_file_sha256(&part_path_verify))
        .await
        .map_err(|e| format!("خطا در بررسی سلامت فایل: {e}"))??;

    if let Some(ref expected) = expected_sha256 {
        let clean_expected = expected.trim().to_lowercase();
        let is_placeholder = clean_expected.is_empty()
            || clean_expected.starts_with("verify-")
            || clean_expected.starts_with("generated-");
        if !is_placeholder && actual_sha != clean_expected {
            let msg = "فایل دانلودشده با نسخه‌ی اصلی مدل مطابقت ندارد یا در حین دانلود ناقص مانده است. لطفاً دوباره امتحان کنید.".to_string();
            emit_state(
                &app,
                &model_id,
                ModelRuntimeState {
                    status: "error".into(),
                    downloaded_bytes: meta.total_bytes,
                    total_bytes: meta.total_bytes,
                    speed_bytes_per_sec: 0,
                    eta_seconds: None,
                    connections: active_conns,
                    local_path: None,
                    verified_sha256: Some(actual_sha),
                    error_message: Some(msg.clone()),
                },
            );
            return Err(msg);
        }
    }

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&part_path, &final_path).map_err(|e| format!("خطا در ذخیره نهایی فایل مدل: {e}"))?;
    let _ = fs::remove_file(&meta_path);

    let final_size = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(meta.total_bytes);
    emit_state(
        &app,
        &model_id,
        ModelRuntimeState {
            status: "installed".into(),
            downloaded_bytes: final_size,
            total_bytes: final_size,
            speed_bytes_per_sec: 0,
            eta_seconds: Some(0),
            connections: active_conns,
            local_path: Some(final_path.to_string_lossy().to_string()),
            verified_sha256: Some(actual_sha),
            error_message: None,
        },
    );

    Ok(())
}
