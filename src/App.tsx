import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cpu,
  Download,
  FileAudio,
  Moon,
  Radio,
  Sun,
} from 'lucide-react';
import { PERSIAN_MODEL_CATALOG } from './data/models';
import { SAMPLE_TRANSCRIPT_SEGMENTS } from './data/sampleSession';
import { AppContextMenu } from './components/AppContextMenu';
import { LiveCaptureView } from './components/LiveCaptureView';
import { ModelManagerView } from './components/ModelManagerView';
import { SettingsAndGuideView } from './components/SettingsAndGuideView';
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

type ActiveTab = 'workbench' | 'live' | 'models' | 'settings';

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

  const [activeTab, setActiveTab] = useState<ActiveTab>('workbench');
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

  // Hydrate persisted settings from Tauri disk JSON (survives WebView cache resets)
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

  // Persist settings immediately to localStorage and Tauri disk file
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

  // Autosave working transcript draft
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

  // Prevent accidental browser/webview navigation if a file is dropped outside a specific dropzone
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

  const navItems: Array<{ id: ActiveTab; label: string; icon: typeof FileAudio }> = [
    { id: 'workbench', label: 'میز کار ترانویسی', icon: FileAudio },
    { id: 'live', label: 'ضبط آنلاین و ویندوز', icon: Radio },
    { id: 'models', label: 'مدیریت و دانلود مدل‌ها', icon: Download },
    { id: 'settings', label: 'تنظیمات و شیوه‌نامه', icon: Cpu },
  ];

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
      <AppContextMenu />

      {/* Sidebar Navigation */}
      <aside className="w-full lg:w-72 shrink-0 border-b lg:border-b-0 lg:border-l border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 flex flex-col justify-between gap-4">
        <div className="space-y-6">
          <div className="px-2 pt-1 flex items-center justify-between">
            <span className="text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              نوانویس
            </span>
            <span className="font-mono text-[11px] text-zinc-400" dir="ltr">
              v{APP_VERSION}
            </span>
          </div>

          <nav aria-label="ناوبری اصلی" className="flex lg:flex-col gap-1 overflow-x-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 text-right ${
                    isActive
                      ? 'bg-blue-600 text-white'
                      : 'text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden lg:block border-t border-zinc-200 dark:border-zinc-800 pt-4 px-2 space-y-1.5 text-xs text-zinc-500 dark:text-zinc-400">
          <div className="truncate font-medium text-zinc-700 dark:text-zinc-300" dir="ltr">
            {selectedModel.name}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>{isSelectedModelInstalled ? 'مدل آماده استفاده' : 'مدل هنوز نصب نشده'}</span>
            {!isSelectedModelInstalled && (
              <button
                type="button"
                onClick={() => setActiveTab('models')}
                className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
              >
                نصب / افزودن
              </button>
            )}
          </div>
          <div>هدف: Windows 11 x64 · آفلاین</div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Single-Row Top Header */}
        <header className="h-16 px-6 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center justify-between gap-8">
          <div className="text-sm font-medium text-zinc-600 dark:text-zinc-300 whitespace-nowrap truncate">
            {navItems.find((n) => n.id === activeTab)?.label}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              aria-label={isDark ? 'تغییر به پوسته روشن' : 'تغییر به پوسته تاریک'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{isDark ? 'حالت روشن' : 'حالت تاریک'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">
          {/* Keep workbench and live capture mounted so switching tabs never loses selected file or live recording */}
          <div className={activeTab === 'workbench' ? 'block' : 'hidden'}>
            <TranscriptionWorkbench
              isActiveTab={activeTab === 'workbench'}
              segments={segments}
              setSegments={setSegments}
              options={options}
              setOptions={setOptions}
              selectedModel={selectedModel}
              isSelectedModelInstalled={isSelectedModelInstalled}
              onGoToModels={() => setActiveTab('models')}
              backend={backend}
              transcriptionLanguage={transcriptionLanguage}
              autoApplyRulesAfterTranscribe={autoApplyRulesAfterTranscribe}
              seekStepSeconds={seekStepSeconds}
            />
          </div>

          <div className={activeTab === 'live' ? 'block' : 'hidden'}>
            <LiveCaptureView
              selectedModel={selectedModel}
              isSelectedModelInstalled={isSelectedModelInstalled}
              onGoToModels={() => setActiveTab('models')}
              backend={backend}
              transcriptionLanguage={transcriptionLanguage}
              toneMode={options.toneMode}
              onSendToWorkbench={(captured) => {
                setSegments((prev) => [...prev, ...captured]);
                setActiveTab('workbench');
              }}
            />
          </div>

          {activeTab === 'models' && (
            <ModelManagerView
              isActiveTab={activeTab === 'models'}
              catalog={allModels}
              selectedModelId={selectedModel.id}
              downloadConnections={downloadConnections}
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
          )}

          {activeTab === 'settings' && (
            <SettingsAndGuideView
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
            />
          )}
        </main>
      </div>
    </div>
  );
}
