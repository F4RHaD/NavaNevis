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
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_dialog::DialogExt;
use whisper_engine::{ComputeBackend, HardwareCapabilities, LiveSegment};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportResult {
    filename: String,
    local_path: String,
    sha256: String,
    size_bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PickedMediaFile {
    path: String,
    name: String,
    size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TranscriptionProgressPayload {
    stage: String,
    percent: u8,
    message: String,
}

fn app_data_root() -> PathBuf {
    let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("NavaNevis");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn settings_file_path() -> PathBuf {
    app_data_root().join("settings.json")
}

#[tauri::command]
fn load_app_settings() -> Option<String> {
    fs::read_to_string(settings_file_path()).ok()
}

#[tauri::command]
fn save_app_settings(settings_json: String) -> Result<(), String> {
    fs::write(settings_file_path(), settings_json)
        .map_err(|e| format!("خطا در ذخیره تنظیمات روی دیسک: {e}"))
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
fn delete_installed_model(filename: String) -> Result<(), String> {
    let safe_name = PathBuf::from(&filename)
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_string())
        .ok_or("نام فایل مدل نامعتبر است.")?;
    let path = models_dir().join(&safe_name);
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("خطا در حذف فایل مدل: {e}"))?;
    }
    Ok(())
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
    let dest = models_dir().join(&filename);
    if src != dest {
        let src_copy = src.clone();
        let dest_copy = dest.clone();
        tokio::task::spawn_blocking(move || fs::copy(&src_copy, &dest_copy))
            .await
            .map_err(|e| format!("خطا در کپی مدل: {e}"))?
            .map_err(|e| format!("خطا در کپی مدل به پوشه برنامه: {e}"))?;
    }

    Ok(ImportResult {
        filename,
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
    let app_for_dialog = app.clone();
    let picked = tokio::task::spawn_blocking(move || {
        app_for_dialog
            .dialog()
            .file()
            .set_title("انتخاب فایل مدل گفتار به متن")
            .add_filter("مدل Whisper (.bin)", &["bin"])
            .blocking_pick_file()
    })
    .await
    .map_err(|e| format!("خطا در باز کردن پنجره انتخاب فایل: {e}"))?;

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
async fn pick_media_file(app: AppHandle) -> Result<Option<PickedMediaFile>, String> {
    let app_for_dialog = app.clone();
    let picked = tokio::task::spawn_blocking(move || {
        app_for_dialog
            .dialog()
            .file()
            .set_title("انتخاب فایل صوتی یا تصویری")
            .add_filter(
                "فایل‌های صوتی و تصویری",
                &[
                    "mp3", "wav", "m4a", "ogg", "flac", "aac", "wma", "opus", "mp4", "mkv", "webm",
                    "mov", "avi",
                ],
            )
            .blocking_pick_file()
    })
    .await
    .map_err(|e| format!("خطا در باز کردن پنجره انتخاب فایل: {e}"))?;

    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("مسیر فایل انتخاب‌شده قابل خواندن نیست: {e}"))?;

    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("media")
        .to_string();
    let size_bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);

    Ok(Some(PickedMediaFile {
        path: path.to_string_lossy().to_string(),
        name,
        size_bytes,
    }))
}

#[tauri::command]
async fn save_export_file(
    app: AppHandle,
    default_name: String,
    filter_name: String,
    extensions: Vec<String>,
    data: Vec<u8>,
) -> Result<Option<String>, String> {
    let app_for_dialog = app.clone();
    let default_name_clone = default_name.clone();
    let filter_name_clone = filter_name.clone();
    let ext_clone = extensions.clone();

    let picked = tokio::task::spawn_blocking(move || {
        let ext_refs: Vec<&str> = ext_clone.iter().map(|s| s.as_str()).collect();
        app_for_dialog
            .dialog()
            .file()
            .set_title("ذخیره فایل خروجی")
            .set_file_name(&default_name_clone)
            .add_filter(&filter_name_clone, &ext_refs)
            .blocking_save_file()
    })
    .await
    .map_err(|e| format!("خطا در باز کردن پنجره ذخیره فایل: {e}"))?;

    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path = file_path
        .into_path()
        .map_err(|e| format!("مسیر ذخیره‌سازی نامعتبر است: {e}"))?;

    fs::write(&path, &data).map_err(|e| format!("خطا در نوشتن فایل خروجی: {e}"))?;
    Ok(Some(path.to_string_lossy().to_string()))
}

#[tauri::command]
async fn transcribe_media_file(
    app: AppHandle,
    file_path: String,
    model_id: String,
    backend: ComputeBackend,
    language: String,
    initial_prompt: Option<String>,
) -> Result<Vec<LiveSegment>, String> {
    let input = PathBuf::from(&file_path);
    if !input.exists() {
        return Err("فایل صوتی یا تصویری یافت نشد.".into());
    }

    let model_path = models_dir().join(&model_id);
    if !model_path.exists() {
        return Err("مدل انتخاب‌شده نصب نیست. لطفاً ابتدا از بخش «مدیریت و دانلود مدل‌ها» آن را دانلود یا اضافه کنید.".into());
    }

    let unique_id = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let temp_wav = std::env::temp_dir().join(format!("navanevis_tmp_{unique_id}.wav"));

    let _ = app.emit(
        "transcription-progress",
        TranscriptionProgressPayload {
            stage: "extracting".into(),
            percent: 5,
            message: "در حال استخراج و آماده‌سازی صدای فایل...".into(),
        },
    );

    let app_for_task = app.clone();
    tokio::task::spawn_blocking(move || {
        ffmpeg::extract_wav_16k_mono(&input, &temp_wav)?;
        let samples = whisper_engine::read_wav_16k_f32(&temp_wav)?;
        let _ = fs::remove_file(&temp_wav);

        let _ = app_for_task.emit(
            "transcription-progress",
            TranscriptionProgressPayload {
                stage: "loading_model".into(),
                percent: 12,
                message: "در حال بارگذاری مدل گفتار به متن...".into(),
            },
        );

        let last_pct = Arc::new(AtomicI32::new(-1));
        let app_cb = app_for_task.clone();
        let last_pct_cb = last_pct.clone();

        let segments = whisper_engine::transcribe_pcm_segments(
            &model_path,
            &samples,
            &language,
            initial_prompt.as_deref(),
            backend,
            Some(move |pct: i32| {
                let mapped = 15 + ((pct.clamp(0, 100) * 85) / 100);
                let prev = last_pct_cb.swap(mapped, Ordering::Relaxed);
                if mapped != prev {
                    let _ = app_cb.emit(
                        "transcription-progress",
                        TranscriptionProgressPayload {
                            stage: "transcribing".into(),
                            percent: mapped as u8,
                            message: format!("در حال تبدیل گفتار به متن... ({pct}٪)"),
                        },
                    );
                }
            }),
        )?;

        let _ = app_for_task.emit(
            "transcription-progress",
            TranscriptionProgressPayload {
                stage: "done".into(),
                percent: 100,
                message: "تبدیل گفتار به متن با موفقیت تکمیل شد.".into(),
            },
        );

        Ok(segments)
    })
    .await
    .map_err(|e| format!("خطا در تسک تبدیل گفتار به متن: {e}"))?
}

#[tauri::command]
fn get_models_dir_path() -> String {
    models_dir().to_string_lossy().to_string()
}

#[tauri::command]
fn open_models_folder() -> Result<(), String> {
    let dir = models_dir();
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("خطا در باز کردن پوشه مدل‌ها: {e}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = dir;
    }
    Ok(())
}

#[tauri::command]
fn start_live_capture(
    app: AppHandle,
    capture_state: State<'_, AudioCaptureState>,
    source: String,
    model_id: String,
    backend: ComputeBackend,
    language: Option<String>,
    initial_prompt: Option<String>,
) -> Result<(), String> {
    let model_path = models_dir().join(&model_id);
    if !model_path.exists() {
        return Err("مدل انتخاب‌شده نصب نیست. ابتدا از بخش مدیریت مدل‌ها آن را دانلود یا از سیستم اضافه کنید.".into());
    }
    audio_capture::start_capture(
        app,
        capture_state.running_flag.clone(),
        source,
        model_path,
        backend,
        language.unwrap_or_else(|| "fa".to_string()),
        initial_prompt,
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
            load_app_settings,
            save_app_settings,
            get_models_dir_path,
            open_models_folder,
            get_hardware_capabilities,
            list_installed_models,
            delete_installed_model,
            start_model_download,
            pause_model_download,
            resume_model_download,
            import_local_model,
            pick_and_import_model,
            pick_media_file,
            save_export_file,
            transcribe_media_file,
            start_live_capture,
            stop_live_capture,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NavaNevis");
}
