use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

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
    let mut probe = Command::new(cmd_name);
    probe.arg("-version");
    #[cfg(windows)]
    probe.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    if let Ok(output) = probe.output() {
        if output.status.success() {
            return Some(PathBuf::from(cmd_name));
        }
    }
    None
}

fn is_already_16k_mono_pcm_wav(input_path: &Path) -> bool {
    if input_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.eq_ignore_ascii_case("wav"))
        != Some(true)
    {
        return false;
    }
    if let Ok(reader) = hound::WavReader::open(input_path) {
        let spec = reader.spec();
        return spec.sample_rate == 16_000
            && spec.channels == 1
            && spec.bits_per_sample == 16
            && spec.sample_format == hound::SampleFormat::Int;
    }
    false
}

/// Converts any audio or video file (mp4, mkv, webm, mov, mp3, m4a, ogg, flac, wav)
/// into 16kHz mono 16-bit PCM WAV required by whisper.cpp.
pub fn extract_wav_16k_mono(input_path: &Path, output_wav: &Path) -> Result<(), String> {
    let ffmpeg_bin = find_ffmpeg_binary();
    if ffmpeg_bin.is_none() && is_already_16k_mono_pcm_wav(input_path) {
        fs::copy(input_path, output_wav)
            .map_err(|e| format!("خطا در آماده سازی فایل WAV: {e}"))?;
        return Ok(());
    }

    let ffmpeg = ffmpeg_bin.ok_or_else(|| {
        "فایل اجرایی FFmpeg یافت نشد. برای تبدیل فایل‌های MP3/MP4/MKV لطفاً FFmpeg را نصب یا کنار برنامه قرار دهید (یا فایل WAV 16kHz استفاده کنید).".to_string()
    })?;

    let mut cmd = Command::new(ffmpeg);
    cmd.args([
        "-y",
        "-i",
        input_path.to_str().unwrap_or(""),
        "-vn",
        "-af",
        "highpass=f=60,dynaudnorm=f=150:g=15:p=0.9",
        "-acodec",
        "pcm_s16le",
        "-ar",
        "16000",
        "-ac",
        "1",
        output_wav.to_str().unwrap_or(""),
    ]);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW (prevent console flash on Windows)

    let status = cmd
        .output()
        .map_err(|e| format!("خطا در اجرای FFmpeg: {e}"))?;

    if !status.status.success() {
        let stderr = String::from_utf8_lossy(&status.stderr);
        return Err(format!("تبدیل صوتی با FFmpeg ناموفق بود: {stderr}"));
    }

    Ok(())
}
