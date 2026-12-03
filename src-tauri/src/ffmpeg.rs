use std::path::{Path, PathBuf};
use std::process::Command;

pub fn find_ffmpeg_binary() -> Option<PathBuf> {
    // 1. Check beside executable (bundled ffmpeg.exe on Windows)
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let bundled = dir.join(if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" });
            if bundled.exists() {
                return Some(bundled);
            }
            let resources_bundled = dir
                .join("resources")
                .join(if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" });
            if resources_bundled.exists() {
                return Some(resources_bundled);
            }
        }
    }

    // 2. Fallback to system PATH
    let cmd_name = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
    if let Ok(output) = Command::new(cmd_name).arg("-version").output() {
        if output.status.success() {
            return Some(PathBuf::from(cmd_name));
        }
    }
    None
}

/// Converts any audio or video file (mp4, mkv, webm, mov, mp3, m4a, ogg, flac, wav)
/// into 16kHz mono 16-bit PCM WAV required by whisper.cpp.
pub fn extract_wav_16k_mono(input_path: &Path, output_wav: &Path) -> Result<(), String> {
    let ffmpeg = find_ffmpeg_binary().ok_or_else(|| {
        "فایل اجرایی FFmpeg یافت نشد. لطفاً FFmpeg را کنار برنامه یا در PATH ویندوز قرار دهید.".to_string()
    })?;

    let status = Command::new(ffmpeg)
        .args([
            "-y",
            "-i",
            input_path.to_str().unwrap_or(""),
            "-vn",
            "-acodec",
            "pcm_s16le",
            "-ar",
            "16000",
            "-ac",
            "1",
            output_wav.to_str().unwrap_or(""),
        ])
        .output()
        .map_err(|e| format!("خطا در اجرای FFmpeg: {e}"))?;

    if !status.status.success() {
        let stderr = String::from_utf8_lossy(&status.stderr);
        return Err(format!("تبدیل صوتی با FFmpeg ناموفق بود: {stderr}"));
    }

    Ok(())
}
