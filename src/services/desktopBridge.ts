import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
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

export async function loadAppSettingsFromDisk(): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await invoke<string | null>('load_app_settings');
  } catch {
    return null;
  }
}

export async function saveAppSettingsToDisk(settingsJson: string): Promise<void> {
  if (!isTauriDesktop()) return;
  try {
    await invoke('save_app_settings', { settingsJson });
  } catch {
    // Fallback to localStorage already saved synchronously
  }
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
}): Promise<{ filename: string; localPath: string; sha256: string; sizeBytes: number }> {
  if (!isTauriDesktop()) {
    throw new Error('در پیش‌نمایش وب از دکمه افزودن فایل مدل استفاده کنید.');
  }
  return invoke('import_local_model', params);
}

export async function pickAndImportModelFile(params: {
  modelId: string;
  targetFilename?: string;
  expectedSha256?: string;
}): Promise<{ filename: string; localPath: string; sha256: string; sizeBytes: number } | null> {
  if (!isTauriDesktop()) return null;
  return invoke('pick_and_import_model', params);
}

export async function listInstalledModels(): Promise<Record<string, ModelRuntimeState>> {
  if (!isTauriDesktop()) return {};
  return invoke('list_installed_models');
}

export async function deleteInstalledModel(filename: string): Promise<void> {
  if (!isTauriDesktop()) return;
  return invoke('delete_installed_model', { filename });
}

export async function pickMediaFile(): Promise<{
  path: string;
  name: string;
  sizeBytes: number;
} | null> {
  if (!isTauriDesktop()) return null;
  return invoke('pick_media_file');
}

export function resolveMediaPlaybackSrc(filePath: string): string {
  if (!isTauriDesktop()) return filePath;
  return convertFileSrc(filePath);
}

export async function saveExportFile(params: {
  defaultName: string;
  filterName: string;
  extensions: string[];
  bytes: Uint8Array;
  mimeType: string;
}): Promise<{ saved: boolean; path?: string }> {
  if (isTauriDesktop()) {
    const savedPath = await invoke<string | null>('save_export_file', {
      defaultName: params.defaultName,
      filterName: params.filterName,
      extensions: params.extensions,
      data: Array.from(params.bytes),
    });
    return savedPath ? { saved: true, path: savedPath } : { saved: false };
  }

  // Modern Chromium browsers support native Save As dialog via File System Access API
  const win = window as Window & {
    showSaveFilePicker?: (opts: {
      suggestedName?: string;
      types?: Array<{ description?: string; accept: Record<string, string[]> }>;
    }) => Promise<{
      name: string;
      createWritable: () => Promise<{
        write: (data: BlobPart) => Promise<void>;
        close: () => Promise<void>;
      }>;
    }>;
  };

  if (typeof win.showSaveFilePicker === 'function') {
    try {
      const acceptExts = params.extensions.map((ext) =>
        ext.startsWith('.') ? ext : `.${ext}`,
      );
      const handle = await win.showSaveFilePicker({
        suggestedName: params.defaultName,
        types: [
          {
            description: params.filterName,
            accept: { [params.mimeType]: acceptExts },
          },
        ],
      });
      const writable = await handle.createWritable();
      const bufferCopy = new Uint8Array(params.bytes).buffer;
      await writable.write(new Blob([bufferCopy], { type: params.mimeType }));
      await writable.close();
      return { saved: true, path: handle.name };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { saved: false };
      }
      // Fall through to anchor download if blocked by iframe cross-origin policy
    }
  }

  const bufferCopy = new Uint8Array(params.bytes).buffer;
  const blob = new Blob([bufferCopy], { type: params.mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = params.defaultName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return { saved: true, path: params.defaultName };
}

export async function transcribeMediaFile(params: {
  filePath: string;
  modelId: string;
  backend: ComputeBackend;
  language: string;
  initialPrompt?: string;
}): Promise<TranscriptSegment[]> {
  if (!isTauriDesktop()) {
    throw new Error('موتور آفلاین whisper.cpp در نسخه دسکتاپ اجرا می‌شود.');
  }
  return invoke('transcribe_media_file', params);
}

export async function getModelsDirPath(): Promise<string | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await invoke<string>('get_models_dir_path');
  } catch {
    return null;
  }
}

export async function openModelsFolder(): Promise<void> {
  if (!isTauriDesktop()) return;
  return invoke('open_models_folder');
}

export async function startLiveAudioCapture(params: {
  source: AudioSourceKind;
  modelId: string;
  backend: ComputeBackend;
  language?: string;
  initialPrompt?: string;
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

export type TauriFileDropPayload =
  | { type: 'enter'; paths: string[] }
  | { type: 'over' }
  | { type: 'leave' }
  | { type: 'drop'; paths: string[] };

export async function listenTauriFileDrop(
  handler: (payload: TauriFileDropPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriDesktop()) return () => {};
  return getCurrentWebview().onDragDropEvent((event) => {
    const p = event.payload;
    if (p.type === 'enter') {
      handler({ type: 'enter', paths: p.paths });
    } else if (p.type === 'over') {
      handler({ type: 'over' });
    } else if (p.type === 'drop') {
      handler({ type: 'drop', paths: p.paths });
    } else {
      handler({ type: 'leave' });
    }
  });
}

export async function listenDownloadProgress(
  handler: (payload: { modelId: string; state: ModelRuntimeState }) => void,
): Promise<UnlistenFn> {
  if (!isTauriDesktop()) return () => {};
  return listen('download-progress', (event) => {
    handler(event.payload as { modelId: string; state: ModelRuntimeState });
  });
}

export async function listenTranscriptionProgress(
  handler: (payload: { stage: string; percent: number; message: string }) => void,
): Promise<UnlistenFn> {
  if (!isTauriDesktop()) return () => {};
  return listen('transcription-progress', (event) => {
    handler(event.payload as { stage: string; percent: number; message: string });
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

export async function listenLiveCaptureError(
  handler: (message: string) => void,
): Promise<UnlistenFn> {
  if (!isTauriDesktop()) return () => {};
  return listen('live-capture-error', (event) => {
    handler(String(event.payload ?? 'خطا در ضبط زنده صدا'));
  });
}

export async function listenLiveAudioLevel(
  handler: (levelPct: number) => void,
): Promise<UnlistenFn> {
  if (!isTauriDesktop()) return () => {};
  return listen('live-audio-level', (event) => {
    const payload = event.payload as { levelPct?: number };
    if (typeof payload?.levelPct === 'number') {
      handler(payload.levelPct);
    }
  });
}

export async function computeBrowserFileSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
