export type TimestampPlacement = 'none' | 'start_before_speaker' | 'start_and_end';

export type TimestampCadence =
  | 'every_10s'
  | 'every_30s'
  | 'every_2m'
  | 'speaker_change';

export type ComputeBackend = 'auto' | 'cuda' | 'vulkan' | 'cpu';

export interface WordTiming {
  text: string;
  startSec: number;
  endSec: number;
}

export interface TranscriptSegment {
  id: string;
  startSec: number;
  endSec: number;
  speaker: string;
  uncertainSpeaker?: boolean;
  text: string;
  isLyrics?: boolean;
  hasTimestamp?: boolean;
  pauseAfterSec?: number;
  words?: WordTiming[];
}

export interface TranscriptionOptions {
  timestampPlacement: TimestampPlacement;
  timestampCadence: TimestampCadence;
  applyPersianNumbers: boolean;
  thousandsSeparator: string;
  applyPersianOrthography: boolean;
  applyPersianTanween: boolean;
  removeExclamationMarks: boolean;
  insertSilenceMarkers: boolean;
  autoSplitLongParagraphs: boolean;
}

export interface ComplianceIssue {
  segmentId: string;
  severity: 'warning' | 'error';
  ruleCode: string;
  message: string;
}

export interface ModelSpec {
  id: string;
  name: string;
  repoId: string;
  filename: string;
  format: 'ggml' | 'ct2';
  quantization: string;
  sizeBytes: number;
  sizeLabel: string;
  minVramGb: number;
  recommendedFor: string;
  downloadUrl: string;
  sha256: string;
  notes: string;
}

export type DownloadStatus =
  | 'not_installed'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'installed'
  | 'error';

export interface ModelRuntimeState {
  status: DownloadStatus;
  downloadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  connections: number;
  localPath?: string;
  verifiedSha256?: string;
  errorMessage?: string;
}

export interface HardwareCapabilities {
  os: string;
  arch: string;
  cpuThreads: number;
  totalRamGb: number;
  hasCuda: boolean;
  hasVulkan: boolean;
  gpuName: string | null;
  ffmpegAvailable: boolean;
  isDesktopRuntime: boolean;
}
