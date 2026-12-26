import type {
  ComputeBackend,
  ModelRuntimeState,
  ModelSpec,
  TimestampCadence,
  TimestampPlacement,
  TranscriptSegment,
  TranscriptionOptions,
} from '../types/transcription';

export const APP_VERSION = '0.4.10';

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

const SETTINGS_STORAGE_KEY = 'transync.settings.v1';
const LEGACY_SETTINGS_STORAGE_KEY = 'navanevis.settings.v1';
const DRAFT_SEGMENTS_STORAGE_KEY = 'transync.draft.segments.v1';
const LEGACY_DRAFT_SEGMENTS_STORAGE_KEY = 'navanevis.draft.segments.v1';

export const DEFAULT_TRANSCRIPTION_OPTIONS: TranscriptionOptions = {
  timestampPlacement: 'none',
  timestampCadence: 'speaker_change',
  applyPersianNumbers: true,
  thousandsSeparator: '،',
  applyPersianOrthography: true,
  applyPersianTanween: true,
  removeExclamationMarks: true,
  insertSilenceMarkers: true,
  autoSplitLongParagraphs: true,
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

  const validPlacements = new Set<TimestampPlacement>([
    'none',
    'start_before_speaker',
    'start_and_end',
  ]);
  const validCadences = new Set<TimestampCadence>([
    'every_10s',
    'every_30s',
    'every_2m',
    'speaker_change',
  ]);

  let timestampPlacement: TimestampPlacement = fallback.options.timestampPlacement;
  if (
    typeof rawOpts.timestampPlacement === 'string' &&
    validPlacements.has(rawOpts.timestampPlacement as TimestampPlacement)
  ) {
    timestampPlacement = rawOpts.timestampPlacement as TimestampPlacement;
  } else if (rawOpts.timestampCadence === 'none') {
    timestampPlacement = 'none';
  }

  const timestampCadence: TimestampCadence =
    typeof rawOpts.timestampCadence === 'string' &&
    validCadences.has(rawOpts.timestampCadence as TimestampCadence)
      ? (rawOpts.timestampCadence as TimestampCadence)
      : fallback.options.timestampCadence;

  const thousandsSeparator =
    typeof rawOpts.thousandsSeparator === 'string' && rawOpts.thousandsSeparator.length <= 4
      ? rawOpts.thousandsSeparator
      : fallback.options.thousandsSeparator;

  const options: TranscriptionOptions = {
    timestampPlacement,
    timestampCadence,
    applyPersianNumbers:
      typeof rawOpts.applyPersianNumbers === 'boolean'
        ? rawOpts.applyPersianNumbers
        : fallback.options.applyPersianNumbers,
    thousandsSeparator,
    applyPersianOrthography:
      typeof rawOpts.applyPersianOrthography === 'boolean'
        ? rawOpts.applyPersianOrthography
        : fallback.options.applyPersianOrthography,
    applyPersianTanween:
      typeof rawOpts.applyPersianTanween === 'boolean'
        ? rawOpts.applyPersianTanween
        : fallback.options.applyPersianTanween,
    removeExclamationMarks:
      typeof rawOpts.removeExclamationMarks === 'boolean'
        ? rawOpts.removeExclamationMarks
        : fallback.options.removeExclamationMarks,
    insertSilenceMarkers:
      typeof rawOpts.insertSilenceMarkers === 'boolean'
        ? rawOpts.insertSilenceMarkers
        : fallback.options.insertSilenceMarkers,
    autoSplitLongParagraphs:
      typeof rawOpts.autoSplitLongParagraphs === 'boolean'
        ? rawOpts.autoSplitLongParagraphs
        : fallback.options.autoSplitLongParagraphs,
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
    const raw =
      window.localStorage.getItem(SETTINGS_STORAGE_KEY) ||
      window.localStorage.getItem(LEGACY_SETTINGS_STORAGE_KEY);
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

function formatLegacyPauseTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = String(Math.floor(safe / 3600)).padStart(2, '0');
  const m = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

export function loadDraftSegments(fallback: TranscriptSegment[]): TranscriptSegment[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw =
      window.localStorage.getItem(DRAFT_SEGMENTS_STORAGE_KEY) ||
      window.localStorage.getItem(LEGACY_DRAFT_SEGMENTS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return (parsed as TranscriptSegment[]).map((seg) => {
        if (seg.pauseAfterSec && seg.pauseAfterSec > 10) {
          const tag = `[pause ${formatLegacyPauseTime(seg.endSec)}]`;
          const hasTag = seg.text.toLowerCase().includes('[pause');
          return {
            ...seg,
            text: hasTag ? seg.text : `${seg.text.trim()}\n${tag}`.trim(),
            pauseAfterSec: undefined,
          };
        }
        return seg;
      });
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
