import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AudioSourceKind,
  ComputeBackend,
  HardwareCapabilities,
  ModelRuntimeState,
  TranscriptSegment,
} from '../types/transcription';

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function getHardwareCapabilities(): Promise<HardwareCapabilities> {
  if (isTauriDesktop()) {
    return invoke<HardwareCapabilities>('get_hardware_capabilities');
  }
  return {
    os: navigator.platform || 'Browser Preview',
    arch: 'x86_64',
    cpuThreads: navigator.hardwareConcurrency || 8,
    totalRamGb: 0,
    hasCuda: false,
    hasVulkan: false,
    gpuName: null,
    ffmpegAvailable: false,
    isDesktopRuntime: false,
  };
}

export async function startModelDownload(params: {
  modelId: string;
  url: string;
  filename: string;
  expectedSha256?: string;
  connections: number;
}): Promise<void> {
  if (!isTauriDesktop()) {
    throw new Error('دانلود خودکار مدل‌ها فقط در نسخه دسکتاپ Windows 11 فعال است.');
  }
  return invoke('start_model_download', params);
}

export async function pauseModelDownload(modelId: string): Promise<void> {
  if (!isTauriDesktop()) return;
  return invoke('pause_model_download', { modelId });
}

export async function resumeModelDownload(modelId: string): Promise<void> {
  if (!isTauriDesktop()) return;
  return invoke('resume_model_download', { modelId });
}

export async function importLocalModelFile(params: {
  modelId: string;
  sourcePath: string;
  targetFilename?: string;
  expectedSha256?: string;
}): Promise<{ localPath: string; sha256: string; sizeBytes: number }> {
  if (!isTauriDesktop()) {
    throw new Error('در پیش‌نمایش وب از دکمه افزودن فایل مدل استفاده کنید.');
  }
  return invoke('import_local_model', params);
}

export async function pickAndImportModelFile(params: {
  modelId: string;
  targetFilename?: string;
  expectedSha256?: string;
}): Promise<{ localPath: string; sha256: string; sizeBytes: number } | null> {
  if (!isTauriDesktop()) return null;
  return invoke('pick_and_import_model', params);
}

export async function listInstalledModels(): Promise<Record<string, ModelRuntimeState>> {
  if (!isTauriDesktop()) return {};
  return invoke('list_installed_models');
}

export async function transcribeMediaFile(params: {
  filePath: string;
  modelId: string;
  backend: ComputeBackend;
  language: string;
}): Promise<TranscriptSegment[]> {
  if (!isTauriDesktop()) {
    throw new Error('موتور آفلاین whisper.cpp در نسخه دسکتاپ اجرا می‌شود.');
  }
  return invoke('transcribe_media_file', params);
}

export async function startLiveAudioCapture(params: {
  source: AudioSourceKind;
  modelId: string;
  backend: ComputeBackend;
}): Promise<void> {
  if (!isTauriDesktop()) {
    throw new Error('ضبط WASAPI Loopback صدای مرورگر/سیستم مخصوص نسخه دسکتاپ Windows 11 است.');
  }
  return invoke('start_live_capture', params);
}

export async function stopLiveAudioCapture(): Promise<void> {
  if (!isTauriDesktop()) return;
  return invoke('stop_live_capture');
}

export async function listenDownloadProgress(
  handler: (payload: { modelId: string; state: ModelRuntimeState }) => void,
): Promise<UnlistenFn> {
  if (!isTauriDesktop()) return () => {};
  return listen('download-progress', (event) => {
    handler(event.payload as { modelId: string; state: ModelRuntimeState });
  });
}

export async function listenLiveTranscriptSegment(
  handler: (segment: TranscriptSegment) => void,
): Promise<UnlistenFn> {
  if (!isTauriDesktop()) return () => {};
  return listen('live-transcript-segment', (event) => {
    handler(event.payload as TranscriptSegment);
  });
}

export async function computeBrowserFileSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
