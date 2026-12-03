mod audio_capture;
mod downloader;
mod ffmpeg;
mod whisper_engine;

use audio_capture::AudioCaptureState;
use downloader::{
    compute_file_sha256, models_dir, start_or_resume_download, validate_ggml_model_file,
    DownloadManager, ModelRuntimeState,
};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use whisper_engine::{ComputeBackend, HardwareCapabilities, LiveSegment};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportResult {
    local_path: String,
    sha256: String,
    size_bytes: u64,
}

#[tauri::command]
fn get_hardware_capabilities() -> HardwareCapabilities {
    whisper_engine::detect_hardware()
}

#[tauri::command]
fn list_installed_models() -> HashMap<String, ModelRuntimeState> {
    let dir = models_dir();
    let mut map = HashMap::new();
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("bin") {
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                    map.insert(
                        name.to_string(),
                        ModelRuntimeState {
                            status: "installed".into(),
                            downloaded_bytes: size,
                            total_bytes: size,
                            speed_bytes_per_sec: 0,
                            eta_seconds: Some(0),
                            connections: 0,
                            local_path: Some(path.to_string_lossy().to_string()),
                            verified_sha256: None,
                            error_message: None,
                        },
                    );
                }
            }
        }
    }
    map
}

#[tauri::command]
async fn start_model_download(
    app: AppHandle,
    manager: State<'_, DownloadManager>,
    model_id: String,
    url: String,
    filename: String,
    expected_sha256: Option<String>,
    connections: u8,
) -> Result<(), String> {
    let active_jobs = manager.active_jobs.clone();
    tokio::spawn(async move {
        let _ = start_or_resume_download(
            app,
            active_jobs,
            model_id,
            url,
            filename,
            expected_sha256,
            connections,
        )
        .await;
    });
    Ok(())
}

#[tauri::command]
fn pause_model_download(manager: State<'_, DownloadManager>, model_id: String) -> Result<(), String> {
    let guard = manager
        .active_jobs
        .lock()
        .map_err(|_| "قفل دانلود در دسترس نیست")?;
    if let Some(job) = guard.get(&model_id) {
        job.cancel_flag.store(true, Ordering::SeqCst);
    }
    Ok(())
}

#[tauri::command]
async fn resume_model_download(
    app: AppHandle,
    manager: State<'_, DownloadManager>,
    model_id: String,
) -> Result<(), String> {
    let (url, filename, expected_sha256, connections) = {
        let guard = manager
            .active_jobs
            .lock()
            .map_err(|_| "قفل دانلود در دسترس نیست")?;
        let job = guard
            .get(&model_id)
            .ok_or_else(|| "سابقه‌ی دانلود فعالی برای ادامه یافت نشد.".to_string())?;
        (
            job.url.clone(),
            job.filename.clone(),
            job.expected_sha256.clone(),
            job.connections,
        )
    };
    let active_jobs = manager.active_jobs.clone();
    tokio::spawn(async move {
        let _ = start_or_resume_download(
            app,
            active_jobs,
            model_id,
            url,
            filename,
            expected_sha256,
            connections,
        )
        .await;
    });
    Ok(())
}

async fn perform_model_import(
    model_id: String,
    src: PathBuf,
    target_filename: Option<String>,
    expected_sha256: Option<String>,
) -> Result<ImportResult, String> {
    if !src.exists() {
        return Err("فایل مدل انتخاب‌شده وجود ندارد.".into());
    }
    let size_bytes = fs::metadata(&src).map(|m| m.len()).unwrap_or(0);
    let src_for_hash = src.clone();
    let sha = tokio::task::spawn_blocking(move || -> Result<String, String> {
        validate_ggml_model_file(&src_for_hash)?;
        compute_file_sha256(&src_for_hash)
    })
    .await
    .map_err(|e| format!("خطا در بررسی سلامت فایل: {e}"))??;

    if let Some(expected) = expected_sha256 {
        let clean = expected.trim().to_lowercase();
        if !clean.is_empty()
            && !clean.starts_with("verify-")
            && !clean.starts_with("generated-")
            && sha != clean
        {
            return Err("این فایل با نسخه‌ی رسمی مدل انتخاب‌شده مطابقت ندارد. اگر فایل شخصی یا تبدیل‌شده‌ی دیگری دارید، از دکمه‌ی «افزودن فایل مدل از سیستم» در بالای صفحه استفاده کنید.".into());
        }
    }

    let filename = target_filename
        .filter(|s| !s.trim().is_empty())
        .or_else(|| src.file_name().map(|n| n.to_string_lossy().to_string()))
        .unwrap_or_else(|| format!("{model_id}.bin"));
    let dest = models_dir().join(filename);
    if src != dest {
        fs::copy(&src, &dest).map_err(|e| format!("خطا در کپی مدل به پوشه برنامه: {e}"))?;
    }

    Ok(ImportResult {
        local_path: dest.to_string_lossy().to_string(),
        sha256: sha,
        size_bytes,
    })
}

#[tauri::command]
async fn import_local_model(
    model_id: String,
    source_path: String,
    target_filename: Option<String>,
    expected_sha256: Option<String>,
) -> Result<ImportResult, String> {
    perform_model_import(
        model_id,
        PathBuf::from(source_path),
        target_filename,
        expected_sha256,
    )
    .await
}

#[tauri::command]
async fn pick_and_import_model(
    app: AppHandle,
    model_id: String,
    target_filename: Option<String>,
    expected_sha256: Option<String>,
) -> Result<Option<ImportResult>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("انتخاب فایل مدل گفتار به متن")
        .add_filter("مدل Whisper (.bin)", &["bin"])
        .blocking_pick_file();

    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("مسیر فایل انتخاب‌شده قابل خواندن نیست: {e}"))?;

    let result = perform_model_import(model_id, path, target_filename, expected_sha256).await?;
    Ok(Some(result))
}

#[tauri::command]
async fn transcribe_media_file(
    file_path: String,
    model_id: String,
    backend: ComputeBackend,
    language: String,
) -> Result<Vec<LiveSegment>, String> {
    let input = PathBuf::from(&file_path);
    if !input.exists() {
        return Err("فایل صوتی یا تصویری یافت نشد.".into());
    }

    let model_path = models_dir().join(&model_id);
    if !model_path.exists() {
        return Err("فایل مدل انتخاب‌شده نصب نیست. از بخش مدیریت مدل‌ها آن را دانلود یا ایمپورت کنید.".into());
    }

    let temp_wav = std::env::temp_dir().join("navanevis_tmp_16k.wav");
    tokio::task::spawn_blocking(move || {
        ffmpeg::extract_wav_16k_mono(&input, &temp_wav)?;
        let samples = whisper_engine::read_wav_16k_f32(&temp_wav)?;
        let _ = fs::remove_file(&temp_wav);
        whisper_engine::transcribe_pcm_segments(&model_path, &samples, &language, backend)
    })
    .await
    .map_err(|e| format!("خطا در تسک تبدیل گفتار به متن: {e}"))?
}

#[tauri::command]
fn start_live_capture(
    app: AppHandle,
    capture_state: State<'_, AudioCaptureState>,
    source: String,
    model_id: String,
    backend: ComputeBackend,
) -> Result<(), String> {
    let model_path = models_dir().join(&model_id);
    if !model_path.exists() {
        return Err("فایل مدل انتخاب‌شده نصب نیست.".into());
    }
    audio_capture::start_capture(
        app,
        capture_state.running_flag.clone(),
        source,
        model_path,
        backend,
    )
}

#[tauri::command]
fn stop_live_capture(capture_state: State<'_, AudioCaptureState>) -> Result<(), String> {
    let mut guard = capture_state
        .running_flag
        .lock()
        .map_err(|_| "قفل ضبط صوت در دسترس نیست")?;
    if let Some(flag) = guard.take() {
        flag.store(true, Ordering::SeqCst);
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(DownloadManager::default())
        .manage(AudioCaptureState::default())
        .invoke_handler(tauri::generate_handler![
            get_hardware_capabilities,
            list_installed_models,
            start_model_download,
            pause_model_download,
            resume_model_download,
            import_local_model,
            pick_and_import_model,
            transcribe_media_file,
            start_live_capture,
            stop_live_capture,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NavaNevis");
}
