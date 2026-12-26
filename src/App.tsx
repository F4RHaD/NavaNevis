import { useEffect, useMemo, useRef, useState } from 'react';
import { Moon, Settings, Sun } from 'lucide-react';
import { PERSIAN_MODEL_CATALOG } from './data/models';
import { SAMPLE_TRANSCRIPT_SEGMENTS } from './data/sampleSession';
import { AppContextMenu } from './components/AppContextMenu';
import { SettingsModal, type SettingsModalSection } from './components/SettingsModal';
import { TranscriptionWorkbench } from './components/TranscriptionWorkbench';
import {
  getHardwareCapabilities,
  isTauriDesktop,
  listInstalledModels,
  listenDownloadProgress,
  loadAppSettingsFromDisk,
  saveAppSettingsToDisk,
} from './services/desktopBridge';
import {
  APP_VERSION,
  loadDraftSegments,
  loadLocalSettings,
  sanitizePersistedSettings,
  saveDraftSegments,
  saveLocalSettings,
  type PersistedAppSettings,
  type TranscriptionLanguage,
} from './services/settingsStorage';
import type {
  ComputeBackend,
  HardwareCapabilities,
  ModelRuntimeState,
  ModelSpec,
  TranscriptSegment,
  TranscriptionOptions,
} from './types/transcription';

export function resolveModelRuntimeState(
  model: ModelSpec,
  runtimeMap: Record<string, ModelRuntimeState>,
): ModelRuntimeState | undefined {
  return runtimeMap[model.id] || runtimeMap[model.filename];
}

export default function App() {
  const initialSettingsRef = useRef<PersistedAppSettings | null>(null);
  if (!initialSettingsRef.current) {
    initialSettingsRef.current = loadLocalSettings(PERSIAN_MODEL_CATALOG[0].id);
  }
  const initialSettings = initialSettingsRef.current;

  const [isDark, setIsDark] = useState<boolean>(initialSettings.isDark);
  const [segments, setSegments] = useState<TranscriptSegment[]>(() =>
    loadDraftSegments(SAMPLE_TRANSCRIPT_SEGMENTS),
  );
  const [customModels, setCustomModels] = useState<ModelSpec[]>(
    initialSettings.customModels,
  );
  const [selectedModelId, setSelectedModelId] = useState<string>(
    initialSettings.selectedModelId,
  );
  const [backend, setBackend] = useState<ComputeBackend>(initialSettings.backend);
  const [downloadConnections, setDownloadConnections] = useState<number>(
    initialSettings.downloadConnections,
  );
  const [transcriptionLanguage, setTranscriptionLanguage] = useState<TranscriptionLanguage>(
    initialSettings.transcriptionLanguage,
  );
  const [autoApplyRulesAfterTranscribe, setAutoApplyRulesAfterTranscribe] = useState<boolean>(
    initialSettings.autoApplyRulesAfterTranscribe,
  );
  const [seekStepSeconds, setSeekStepSeconds] = useState<3 | 5 | 10>(
    initialSettings.seekStepSeconds,
  );
  const [options, setOptions] = useState<TranscriptionOptions>(initialSettings.options);
  const [hardware, setHardware] = useState<HardwareCapabilities | null>(null);
  const [runtimeMap, setRuntimeMap] = useState<Record<string, ModelRuntimeState>>(() =>
    isTauriDesktop() ? {} : initialSettings.browserInstalledModels,
  );
  const [hasLoadedDiskSettings, setHasLoadedDiskSettings] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsModalSection>('general');

  const allModels = useMemo(
    () => [...PERSIAN_MODEL_CATALOG, ...customModels],
    [customModels],
  );
  const allModelsRef = useRef<ModelSpec[]>(allModels);
  allModelsRef.current = allModels;

  const selectedModel = useMemo(
    () => allModels.find((m) => m.id === selectedModelId) ?? PERSIAN_MODEL_CATALOG[0],
    [allModels, selectedModelId],
  );

  const isSelectedModelInstalled = useMemo(() => {
    const state = resolveModelRuntimeState(selectedModel, runtimeMap);
    return state?.status === 'installed';
  }, [selectedModel, runtimeMap]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    let active = true;
    (async () => {
      const diskJson = await loadAppSettingsFromDisk();
      if (diskJson && active) {
        try {
          const parsed = sanitizePersistedSettings(
            JSON.parse(diskJson),
            PERSIAN_MODEL_CATALOG[0].id,
          );
          setIsDark(parsed.isDark);
          setSelectedModelId(parsed.selectedModelId);
          setBackend(parsed.backend);
          setDownloadConnections(parsed.downloadConnections);
          setTranscriptionLanguage(parsed.transcriptionLanguage);
          setAutoApplyRulesAfterTranscribe(parsed.autoApplyRulesAfterTranscribe);
          setSeekStepSeconds(parsed.seekStepSeconds);
          setOptions(parsed.options);
          setCustomModels(parsed.customModels);
        } catch {
          // Ignore malformed settings file
        }
      }
      if (active) setHasLoadedDiskSettings(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const browserInstalledModels: Record<string, ModelRuntimeState> = {};
    if (!isTauriDesktop()) {
      for (const [k, v] of Object.entries(runtimeMap)) {
        if (v.status === 'installed') {
          browserInstalledModels[k] = v;
        }
      }
    }
    const payload: PersistedAppSettings = {
      isDark,
      selectedModelId,
      backend,
      downloadConnections,
      transcriptionLanguage,
      autoApplyRulesAfterTranscribe,
      seekStepSeconds,
      options,
      customModels,
      browserInstalledModels,
    };
    saveLocalSettings(payload);
    if (hasLoadedDiskSettings && isTauriDesktop()) {
      void saveAppSettingsToDisk(JSON.stringify(payload, null, 2));
    }
  }, [
    isDark,
    selectedModelId,
    backend,
    downloadConnections,
    transcriptionLanguage,
    autoApplyRulesAfterTranscribe,
    seekStepSeconds,
    options,
    customModels,
    runtimeMap,
    hasLoadedDiskSettings,
  ]);

  useEffect(() => {
    saveDraftSegments(segments);
  }, [segments]);

  const refreshInstalledModels = async () => {
    if (!isTauriDesktop()) return;
    try {
      const installed = await listInstalledModels();
      setRuntimeMap((prev) => {
        const next: Record<string, ModelRuntimeState> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v.status !== 'installed') {
            next[k] = v;
          }
        }
        return { ...next, ...installed };
      });

      const knownFilenames = new Set(
        PERSIAN_MODEL_CATALOG.map((m) => m.filename.toLowerCase()),
      );
      const discoveredCustoms: ModelSpec[] = [];
      for (const [filename, state] of Object.entries(installed)) {
        if (!knownFilenames.has(filename.toLowerCase())) {
          const sizeBytes = state.totalBytes || 0;
          const mb = sizeBytes / (1024 * 1024);
          const sizeLabel =
            mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
          discoveredCustoms.push({
            id: `custom-${filename}`,
            name: filename.replace(/\.bin$/i, ''),
            repoId: 'local-import',
            filename,
            format: 'ggml',
            quantization: 'Custom GGML',
            sizeBytes,
            sizeLabel,
            minVramGb: 2,
            recommendedFor: 'مدل شخصی اضافه‌شده از سیستم',
            downloadUrl: '',
            sha256: state.verifiedSha256 || '',
            notes: 'فایل مدل محلی اضافه شده به پوشه برنامه.',
          });
        }
      }
      if (discoveredCustoms.length > 0) {
        setCustomModels((prev) => {
          const existing = new Set(prev.map((m) => m.filename.toLowerCase()));
          const merged = [...prev];
          for (const item of discoveredCustoms) {
            if (!existing.has(item.filename.toLowerCase())) {
              merged.push(item);
            }
          }
          return merged;
        });
      }
    } catch {
      // Ignore desktop query failure
    }
  };

  useEffect(() => {
    getHardwareCapabilities().then(setHardware).catch(() => {});
    void refreshInstalledModels();

    let unlisten: (() => void) | undefined;
    listenDownloadProgress(({ modelId, state }) => {
      setRuntimeMap((prev) => {
        const next = { ...prev, [modelId]: state };
        const matched = allModelsRef.current.find((m) => m.id === modelId);
        if (matched) {
          next[matched.filename] = state;
        }
        return next;
      });
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    const preventFileDropNav = (e: DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener('dragover', preventFileDropNav);
    window.addEventListener('drop', preventFileDropNav);
    return () => {
      window.removeEventListener('dragover', preventFileDropNav);
      window.removeEventListener('drop', preventFileDropNav);
    };
  }, []);

  const openModalAt = (section: SettingsModalSection) => {
    setSettingsSection(section);
    setSettingsOpen(true);
  };

  return (
    <div className="min-h-screen transync-canvas flex flex-col text-slate-900 dark:text-zinc-100 overflow-x-clip">
      <AppContextMenu />

      {/* Clean Minimal Single-Row Top Header */}
      <header className="sticky top-0 z-40 border-b border-white/60 dark:border-white/10 bg-white/60 dark:bg-zinc-950/60 backdrop-blur-2xl">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate" dir="ltr">
              Transync
            </h1>
            <span className="text-xs text-slate-500 dark:text-zinc-400 hidden sm:inline">
              ویرایشگر تخصصی GoTranscript فارسی
            </span>
            <span className="font-mono text-[11px] text-slate-400 dark:text-zinc-500 shrink-0" dir="ltr">
              v{APP_VERSION}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openModalAt('models')}
              className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-xl glass-subtle text-xs text-slate-700 dark:text-zinc-200 hover:bg-white/80 dark:hover:bg-white/10 transition-colors"
              title="مدیریت و انتخاب مدل گفتار به متن"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isSelectedModelInstalled ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <span className="truncate max-w-64 font-mono text-[11px]" dir="ltr">
                {selectedModel.name}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              aria-label={isDark ? 'تغییر به پوسته روشن' : 'تغییر به پوسته تاریک'}
              className="w-9 h-9 rounded-xl glass-subtle inline-flex items-center justify-center text-slate-700 dark:text-zinc-200 hover:bg-white/80 dark:hover:bg-white/10 transition-colors"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => openModalAt('general')}
              aria-label="تنظیمات و مدیریت مدل‌ها"
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl glass-subtle text-xs font-medium text-slate-800 dark:text-zinc-100 hover:bg-white/80 dark:hover:bg-white/10 transition-colors whitespace-nowrap"
            >
              <Settings className="w-4 h-4" />
              <span>تنظیمات</span>
            </button>
          </div>
        </div>
      </header>

      {/* Single Focused Workspace — Never Resets or Loses Media */}
      <main className="flex-1 min-w-0 px-3 sm:px-6 py-5 max-w-7xl w-full mx-auto">
        <TranscriptionWorkbench
          isSettingsOpen={settingsOpen}
          segments={segments}
          setSegments={setSegments}
          options={options}
          selectedModel={selectedModel}
          isSelectedModelInstalled={isSelectedModelInstalled}
          onOpenModels={() => openModalAt('models')}
          onOpenStyleSettings={() => openModalAt('general')}
          backend={backend}
          transcriptionLanguage={transcriptionLanguage}
          onToggleTranscriptionLanguage={() =>
            setTranscriptionLanguage((prev) => (prev === 'auto' ? 'fa' : 'auto'))
          }
          autoApplyRulesAfterTranscribe={autoApplyRulesAfterTranscribe}
          seekStepSeconds={seekStepSeconds}
        />
      </main>

      <SettingsModal
        isOpen={settingsOpen}
        initialSection={settingsSection}
        onClose={() => setSettingsOpen(false)}
        options={options}
        setOptions={setOptions}
        hardware={hardware}
        backend={backend}
        setBackend={setBackend}
        downloadConnections={downloadConnections}
        setDownloadConnections={setDownloadConnections}
        transcriptionLanguage={transcriptionLanguage}
        setTranscriptionLanguage={setTranscriptionLanguage}
        autoApplyRulesAfterTranscribe={autoApplyRulesAfterTranscribe}
        setAutoApplyRulesAfterTranscribe={setAutoApplyRulesAfterTranscribe}
        seekStepSeconds={seekStepSeconds}
        setSeekStepSeconds={setSeekStepSeconds}
        onResetDraft={() => setSegments(SAMPLE_TRANSCRIPT_SEGMENTS)}
        catalog={allModels}
        selectedModelId={selectedModel.id}
        runtimeMap={runtimeMap}
        setRuntimeMap={setRuntimeMap}
        onSelectModel={(model) => setSelectedModelId(model.id)}
        onRegisterCustomModel={(customSpec) => {
          setCustomModels((prev) => {
            if (
              prev.some(
                (m) =>
                  m.id === customSpec.id ||
                  m.filename.toLowerCase() === customSpec.filename.toLowerCase(),
              )
            ) {
              return prev;
            }
            return [...prev, customSpec];
          });
        }}
        onRemoveCustomModel={(modelId) => {
          setCustomModels((prev) => prev.filter((m) => m.id !== modelId));
          if (selectedModelId === modelId) {
            setSelectedModelId(PERSIAN_MODEL_CATALOG[0].id);
          }
        }}
        onRefreshInstalled={refreshInstalledModels}
      />
    </div>
  );
}
