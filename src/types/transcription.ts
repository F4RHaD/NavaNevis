export type VerbatimMode = 'clean' | 'full';

export type SpeechToneMode = 'natural' | 'colloquial' | 'formal';

export type TimestampCadence =
  | 'none'
  | 'every_10s'
  | 'every_30s'
  | 'every_2m'
  | 'speaker_change';

export type ComputeBackend = 'auto' | 'cuda' | 'vulkan' | 'cpu';

export type AudioSourceKind = 'file' | 'microphone' | 'system_loopback' | 'mic_and_loopback';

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
}

export interface TranscriptionOptions {
  verbatimMode: VerbatimMode;
  toneMode: SpeechToneMode;
  timestampCadence: TimestampCadence;
  applyPersianNumbers: boolean;
  applyPersianOrthography: boolean;
  enforceMaxParagraphLength: boolean;
  removeExclamationMarks: boolean;
  insertSilenceMarkers: boolean;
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
