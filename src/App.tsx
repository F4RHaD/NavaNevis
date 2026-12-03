import { useEffect, useState } from 'react';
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
import { LiveCaptureView } from './components/LiveCaptureView';
import { ModelManagerView } from './components/ModelManagerView';
import { SettingsAndGuideView } from './components/SettingsAndGuideView';
import { TranscriptionWorkbench } from './components/TranscriptionWorkbench';
import { getHardwareCapabilities } from './services/desktopBridge';
import type {
  ComputeBackend,
  HardwareCapabilities,
  ModelSpec,
  TranscriptSegment,
  TranscriptionOptions,
} from './types/transcription';

type ActiveTab = 'workbench' | 'live' | 'models' | 'settings';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('workbench');
  const [isDark, setIsDark] = useState(false);
  const [segments, setSegments] = useState<TranscriptSegment[]>(SAMPLE_TRANSCRIPT_SEGMENTS);
  const [selectedModel, setSelectedModel] = useState<ModelSpec>(PERSIAN_MODEL_CATALOG[0]);
  const [backend, setBackend] = useState<ComputeBackend>('auto');
  const [hardware, setHardware] = useState<HardwareCapabilities | null>(null);

  const [options, setOptions] = useState<TranscriptionOptions>({
    verbatimMode: 'clean',
    timestampCadence: 'speaker_change',
    applyPersianNumbers: true,
    applyPersianOrthography: true,
    enforceMaxParagraphLength: true,
    removeExclamationMarks: true,
    insertSilenceMarkers: true,
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    getHardwareCapabilities().then(setHardware).catch(() => {});
  }, []);

  const navItems: Array<{ id: ActiveTab; label: string; icon: typeof FileAudio }> = [
    { id: 'workbench', label: 'میز کار ترانویسی', icon: FileAudio },
    { id: 'live', label: 'ضبط آنلاین و ویندوز', icon: Radio },
    { id: 'models', label: 'مدیریت و دانلود مدل‌ها', icon: Download },
    { id: 'settings', label: 'سخت‌افزار و شیوه‌نامه', icon: Cpu },
  ];

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
      {/* Sidebar Navigation */}
      <aside className="w-full lg:w-72 shrink-0 border-b lg:border-b-0 lg:border-l border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 flex flex-col justify-between gap-4">
        <div className="space-y-6">
          <div className="px-2 pt-1">
            <span className="text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              نوانویس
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

        <div className="hidden lg:block border-t border-zinc-200 dark:border-zinc-800 pt-4 px-2 space-y-1 text-xs text-zinc-500 dark:text-zinc-400">
          <div className="truncate font-medium text-zinc-700 dark:text-zinc-300" dir="ltr">
            {selectedModel.name}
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
          {activeTab === 'workbench' && (
            <TranscriptionWorkbench
              segments={segments}
              setSegments={setSegments}
              options={options}
              setOptions={setOptions}
              selectedModel={selectedModel}
              backend={backend}
            />
          )}

          {activeTab === 'live' && (
            <LiveCaptureView
              selectedModel={selectedModel}
              backend={backend}
              onSendToWorkbench={(captured) => {
                setSegments((prev) => [...prev, ...captured]);
                setActiveTab('workbench');
              }}
            />
          )}

          {activeTab === 'models' && (
            <ModelManagerView
              selectedModelId={selectedModel.id}
              onSelectModel={setSelectedModel}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsAndGuideView
              hardware={hardware}
              backend={backend}
              setBackend={setBackend}
            />
          )}
        </main>
      </div>
    </div>
  );
}
