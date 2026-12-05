import type {
  ComputeBackend,
  ModelRuntimeState,
  ModelSpec,
  TranscriptSegment,
  TranscriptionOptions,
} from '../types/transcription';

export const APP_VERSION = '0.3.0';

export type TranscriptionLanguage = 'fa' | 'auto';

export interface PersistedAppSettings {
  isDark: boolean;
  selectedModelId: string;
  backend: ComputeBackend;
  downloadConnections: number;
  transcriptionLanguage: TranscriptionLanguage;
  autoApplyRulesAfterTranscribe: boolean;
  seekStepSeconds: 3 | 5 | 10;
  options: TranscriptionOptions;
  customModels: ModelSpec[];
  browserInstalledModels: Record<string, ModelRuntimeState>;
}

const SETTINGS_STORAGE_KEY = 'navanevis.settings.v1';
const DRAFT_SEGMENTS_STORAGE_KEY = 'navanevis.draft.segments.v1';

export const DEFAULT_TRANSCRIPTION_OPTIONS: TranscriptionOptions = {
  verbatimMode: 'clean',
  toneMode: 'natural',
  timestampCadence: 'speaker_change',
  applyPersianNumbers: true,
  applyPersianOrthography: true,
  enforceMaxParagraphLength: true,
  removeExclamationMarks: true,
  insertSilenceMarkers: true,
};

export function createDefaultSettings(defaultModelId: string): PersistedAppSettings {
  return {
    isDark: false,
    selectedModelId: defaultModelId,
    backend: 'auto',
    downloadConnections: 6,
    transcriptionLanguage: 'fa',
    autoApplyRulesAfterTranscribe: true,
    seekStepSeconds: 5,
    options: { ...DEFAULT_TRANSCRIPTION_OPTIONS },
    customModels: [],
    browserInstalledModels: {},
  };
}

export function sanitizePersistedSettings(
  raw: unknown,
  defaultModelId: string,
): PersistedAppSettings {
  const fallback = createDefaultSettings(defaultModelId);
  if (!raw || typeof raw !== 'object') return fallback;

  const obj = raw as Record<string, unknown>;
  const validBackends = new Set<ComputeBackend>(['auto', 'cuda', 'vulkan', 'cpu']);
  const backend =
    typeof obj.backend === 'string' && validBackends.has(obj.backend as ComputeBackend)
      ? (obj.backend as ComputeBackend)
      : fallback.backend;

  const rawConns = Number(obj.downloadConnections);
  const downloadConnections =
    Number.isFinite(rawConns) && rawConns >= 1 && rawConns <= 8
      ? Math.round(rawConns)
      : fallback.downloadConnections;

  const transcriptionLanguage: TranscriptionLanguage =
    obj.transcriptionLanguage === 'auto' ? 'auto' : 'fa';

  const autoApplyRulesAfterTranscribe =
    typeof obj.autoApplyRulesAfterTranscribe === 'boolean'
      ? obj.autoApplyRulesAfterTranscribe
      : fallback.autoApplyRulesAfterTranscribe;

  const seekStepSeconds: 3 | 5 | 10 =
    obj.seekStepSeconds === 3 || obj.seekStepSeconds === 10 ? obj.seekStepSeconds : 5;

  const rawOpts =
    obj.options && typeof obj.options === 'object'
      ? (obj.options as Record<string, unknown>)
      : {};

  const validCadences = new Set([
    'none',
    'every_10s',
    'every_30s',
    'every_2m',
    'speaker_change',
  ]);

  const options: TranscriptionOptions = {
    verbatimMode: rawOpts.verbatimMode === 'full' ? 'full' : 'clean',
    toneMode:
      rawOpts.toneMode === 'colloquial' || rawOpts.toneMode === 'formal'
        ? rawOpts.toneMode
        : 'natural',
    timestampCadence:
      typeof rawOpts.timestampCadence === 'string' && validCadences.has(rawOpts.timestampCadence)
        ? (rawOpts.timestampCadence as TranscriptionOptions['timestampCadence'])
        : fallback.options.timestampCadence,
    applyPersianNumbers:
      typeof rawOpts.applyPersianNumbers === 'boolean'
        ? rawOpts.applyPersianNumbers
        : fallback.options.applyPersianNumbers,
    applyPersianOrthography:
      typeof rawOpts.applyPersianOrthography === 'boolean'
        ? rawOpts.applyPersianOrthography
        : fallback.options.applyPersianOrthography,
    enforceMaxParagraphLength:
      typeof rawOpts.enforceMaxParagraphLength === 'boolean'
        ? rawOpts.enforceMaxParagraphLength
        : fallback.options.enforceMaxParagraphLength,
    removeExclamationMarks:
      typeof rawOpts.removeExclamationMarks === 'boolean'
        ? rawOpts.removeExclamationMarks
        : fallback.options.removeExclamationMarks,
    insertSilenceMarkers:
      typeof rawOpts.insertSilenceMarkers === 'boolean'
        ? rawOpts.insertSilenceMarkers
        : fallback.options.insertSilenceMarkers,
  };

  const customModels = Array.isArray(obj.customModels)
    ? (obj.customModels as ModelSpec[]).filter(
        (m) => m && typeof m.id === 'string' && typeof m.filename === 'string',
      )
    : [];

  const browserInstalledModels =
    obj.browserInstalledModels && typeof obj.browserInstalledModels === 'object'
      ? (obj.browserInstalledModels as Record<string, ModelRuntimeState>)
      : {};

  return {
    isDark: typeof obj.isDark === 'boolean' ? obj.isDark : fallback.isDark,
    selectedModelId:
      typeof obj.selectedModelId === 'string' && obj.selectedModelId.trim()
        ? obj.selectedModelId
        : fallback.selectedModelId,
    backend,
    downloadConnections,
    transcriptionLanguage,
    autoApplyRulesAfterTranscribe,
    seekStepSeconds,
    options,
    customModels,
    browserInstalledModels,
  };
}

export function loadLocalSettings(defaultModelId: string): PersistedAppSettings {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return createDefaultSettings(defaultModelId);
    }
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return createDefaultSettings(defaultModelId);
    return sanitizePersistedSettings(JSON.parse(raw), defaultModelId);
  } catch {
    return createDefaultSettings(defaultModelId);
  }
}

export function saveLocalSettings(settings: PersistedAppSettings): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function loadDraftSegments(fallback: TranscriptSegment[]): TranscriptSegment[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(DRAFT_SEGMENTS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as TranscriptSegment[];
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function saveDraftSegments(segments: TranscriptSegment[]): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(DRAFT_SEGMENTS_STORAGE_KEY, JSON.stringify(segments));
    }
  } catch {
    // Ignore storage quota errors
  }
}
