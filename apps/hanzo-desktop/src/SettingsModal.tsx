import { KEYS } from '@hanzo/app/help';
import {
  BACKGROUNDS,
  apply as applyDesignPreference,
  read as readDesignPreference,
  write as writeDesignPreference,
  type Preference as DesignPreference,
} from '@hanzo/appearance';
import { DEV_MODE_KEY, DEV_MODE_NOTE, useDevMode } from '@hanzo/build/dev-mode';
import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  Brain,
  Check,
  Cpu,
  ExternalLink,
  FlaskConical,
  Globe,
  KeyRound,
  Keyboard,
  Laptop,
  Network,
  Palette,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';

import { DESKTOP_GLOBAL_KEYS } from './desktop-shortcuts';
import { ResearchOptInPanel } from './components/ResearchOptInPanel';
import { ProvidersListSection } from './LibraryPane';
import {
  LocalAiSettingsPanel,
  NodeSettingsPanel,
  type LocalAiSubTab,
} from './local-ai';
import { isTauriAvailable as isTauri } from './utils/tauri-check';

/* ============================================================================
 * Storage Keys (100% aligned with hanzo.app & Hanzo Dev)
 * ============================================================================ */

export const STORAGE_KEYS = {
  devMode: DEV_MODE_KEY, // 'hanzo.dev_mode'
  devModeAlias: 'hanzo.dev-mode',
  general: 'hanzo.settings.personal.general',
  appearance: 'hanzo.appearance',
  personalization: 'hanzo.settings.personal.personalization',
  memoryPolicy: 'hanzo.settings.personal.memory-policy',
  memories: 'hanzo.settings.personal.memories',
  privacy: 'hanzo.settings.personal.privacy',
  voice: 'hanzo.settings.personal.voice',
  capabilities: 'hanzo.settings.personal.capabilities',
  aiCapabilitiesAlias: 'hanzo.settings.personal.ai-capabilities',
  extension: 'hanzo.settings.desktop.extension',
  linkedDevices: 'hanzo.settings.desktop.linked-devices',
} as const;

export type SettingsSectionId =
  | 'general'
  | 'appearance'
  | 'personalization'
  | 'memory'
  | 'privacy'
  | 'keyboard'
  | 'capabilities'
  | 'local-ai'
  | 'node'
  | 'research-network'
  | 'extension'
  | 'devices'
  | 'account';

export type SettingsGroupId = 'personal' | 'ai-local' | 'connections';

export interface SettingsSectionMeta {
  id: SettingsSectionId;
  group: SettingsGroupId;
  label: string;
  description: string;
  keywords: string[];
  icon: ComponentType<{ size?: number; strokeWidth?: number }>;
}

export const SETTINGS_GROUPS: ReadonlyArray<{ id: SettingsGroupId; label: string }> = [
  { id: 'personal', label: 'Personal' },
  { id: 'ai-local', label: 'AI & Local' },
  { id: 'connections', label: 'Connections & Account' },
];

export const SETTINGS_SECTIONS: ReadonlyArray<SettingsSectionMeta> = [
  {
    id: 'general',
    group: 'personal',
    label: 'General',
    description: 'Developer mode, startup behavior, window defaults, and reset.',
    keywords: ['developer', 'dev mode', 'startup', 'window', 'tray', 'updates', 'restore', 'defaults'],
    icon: Settings2,
  },
  {
    id: 'appearance',
    group: 'personal',
    label: 'Appearance',
    description: 'Theme, accent color, surface tone, typography, density, width, and accessibility.',
    keywords: ['theme', 'dark', 'light', 'system', 'accent', 'color', 'background', 'surface', 'text size', 'font', 'density', 'width', 'contrast', 'motion', 'accessibility', 'focus'],
    icon: Palette,
  },
  {
    id: 'personalization',
    group: 'personal',
    label: 'Personalization',
    description: 'AI display name, persona preset, custom instructions, goals, and tone.',
    keywords: ['persona', 'pragmatic', 'researcher', 'architect', 'concise', 'instructions', 'role', 'goals', 'formality', 'emoji', 'citations', 'style'],
    icon: Sparkles,
  },
  {
    id: 'memory',
    group: 'personal',
    label: 'Memory',
    description: 'Cross-chat memory policy, isolation, retention window, and saved memories.',
    keywords: ['memory', 'memories', 'remember', 'forget', 'chats', 'retention', 'isolation', 'history'],
    icon: Brain,
  },
  {
    id: 'privacy',
    group: 'personal',
    label: 'Privacy',
    description: 'Zero-data-retention training opt-outs, telemetry, export, and transcript deletion.',
    keywords: ['privacy', 'training', 'zdr', 'telemetry', 'export', 'json', 'delete', 'transcripts', 'data'],
    icon: Shield,
  },
  {
    id: 'keyboard',
    group: 'personal',
    label: 'Keyboard & Voice',
    description: 'Global desktop shortcuts, workspace chords, and Fn voice dictation controls.',
    keywords: ['keyboard', 'shortcuts', 'keybindings', 'voice', 'fn', 'push-to-talk', 'hands-free', 'mic', 'spotlight', 'dictation'],
    icon: Keyboard,
  },
  {
    id: 'capabilities',
    group: 'ai-local',
    label: 'Capabilities & Providers',
    description: 'Web search, code execution, artifacts, browser, computer access, and AI providers.',
    keywords: ['capabilities', 'web search', 'code execution', 'artifacts', 'browser', 'computer', 'scheduled', 'providers', 'openai', 'anthropic', 'gemini', 'api key'],
    icon: Sliders,
  },
  {
    id: 'local-ai',
    group: 'ai-local',
    label: 'Local AI',
    description: 'Zen 6 / Qwen3+ model browser, Hugging Face GGUF search, Ollama pull, engines, and options.',
    keywords: ['local ai', 'models', 'zen6', 'qwen3', 'gguf', 'hugging face', 'ollama', 'hanzo-engine', 'lm studio', '36900', '11434', '1234', 'gpu', 'vram', 'unload'],
    icon: Cpu,
  },
  {
    id: 'node',
    group: 'ai-local',
    label: 'Node',
    description: 'hanzod daemon & validator node (:9630 RPC / :9631 P2P), network, controls, and live logs.',
    keywords: ['node', 'hanzod', 'validator', 'rpc', '9630', '9631', 'blockchain', 'mainnet', 'testnet', 'logs'],
    icon: Network,
  },
  {
    id: 'research-network',
    group: 'ai-local',
    label: 'Research & Network',
    description: 'Opt-in compute sharing pools (HIP-1475/1477), local harness orchestration, and native 1→19 benchmarks.',
    keywords: ['research', 'network', 'sharing', 'compute', 'pools', 'open-research', 'open-source', 'free-network', 'idle-resale', 'intelligence-resale', 'harnesses', 'benchmark', 'hip-1475', 'hip-1477', 'hip-1350'],
    icon: FlaskConical,
  },
  {
    id: 'extension',
    group: 'connections',
    label: 'Browser Extension',
    description: 'Connect Chrome, Firefox, or Safari via ZAP & CDP for tab inspection and linked browsing.',
    keywords: ['browser', 'extension', 'chrome', 'firefox', 'safari', 'zap', 'cdp', 'tabs'],
    icon: Globe,
  },
  {
    id: 'devices',
    group: 'connections',
    label: 'Environments & Devices',
    description: 'Linked local and LAN machines (dgx.local, evo-wsl.local, evo-win.local, isis.local) and Dev runtime.',
    keywords: ['devices', 'environments', 'machines', 'dgx', 'evo', 'isis', 'hanzod', 'lan', 'dev', 'linked'],
    icon: Laptop,
  },
  {
    id: 'account',
    group: 'connections',
    label: 'Account & KMS',
    description: 'Hanzo IAM sign-in, organization scope, Cloud KMS secrets, credits, and billing portal.',
    keywords: ['account', 'kms', 'iam', 'login', 'sign in', 'organization', 'credits', 'billing', 'usage', 'secrets'],
    icon: KeyRound,
  },
];

export function resolveSettingsSection(pathname: string): SettingsSectionId {
  const seg = pathname
    .replace(/^\/settings\/?/, '')
    .split('/')[0]
    ?.trim()
    .toLowerCase();
  switch (seg) {
    case 'appearance':
    case 'theme':
      return 'appearance';
    case 'personalization':
    case 'persona':
      return 'personalization';
    case 'memory':
      return 'memory';
    case 'privacy':
      return 'privacy';
    case 'keyboard':
    case 'shortcuts':
    case 'keybindings':
    case 'voice':
      return 'keyboard';
    case 'capabilities':
    case 'providers':
      return 'capabilities';
    case 'local-ai':
    case 'models':
    case 'engine':
      return 'local-ai';
    case 'node':
    case 'hanzod':
      return 'node';
    case 'research':
    case 'research-network':
    case 'sharing':
    case 'compute-sharing':
      return 'research-network';
    case 'extension':
    case 'browser':
      return 'extension';
    case 'devices':
    case 'environments':
    case 'machines':
      return 'devices';
    case 'account':
    case 'kms':
    case 'billing':
      return 'account';
    case 'general':
    default:
      return 'general';
  }
}

/* ============================================================================
 * Helpers & Persistence Types
 * ============================================================================ */

function readJson<T extends object>(key: string, defaults: T): T {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
    if (!raw) return { ...defaults };
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? { ...defaults, ...(parsed as Partial<T>) } : { ...defaults };
  } catch {
    return { ...defaults };
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // ignore storage quota errors
  }
}

/* --- General --- */
interface GeneralPrefs {
  defaultLanding: 'chat' | 'dev' | 'design' | 'last';
  launchAtLogin: boolean;
  keepInTray: boolean;
  confirmCloseActiveTerminals: boolean;
  updateChannel: 'stable' | 'beta';
}

const DEFAULT_GENERAL: GeneralPrefs = {
  defaultLanding: 'chat',
  launchAtLogin: false,
  keepInTray: true,
  confirmCloseActiveTerminals: true,
  updateChannel: 'stable',
};

/* --- Appearance --- */
export interface DesktopAppearanceState {
  theme: 'system' | 'light' | 'dark';
  accent: string;
  background: string;
  textSize: 'S' | 'M' | 'L' | 'XL';
  density: 'compact' | 'default' | 'comfortable';
  width: 'narrow' | 'default' | 'wide';
  highContrast: boolean;
  reducedMotion: boolean;
  largerControls: boolean;
  visibleKeyboardFocus: boolean;
}

export const DEFAULT_APPEARANCE: DesktopAppearanceState = {
  theme: 'dark',
  accent: '',
  background: '',
  textSize: 'M',
  density: 'default',
  width: 'default',
  highContrast: false,
  reducedMotion: false,
  largerControls: false,
  visibleKeyboardFocus: true,
};

// Monochrome + 9 curated colors (plus custom color input)
export const CURATED_ACCENTS: ReadonlyArray<{ label: string; value: string; swatch: string }> = [
  { label: 'Monochrome', value: '', swatch: 'linear-gradient(135deg, #ffffff 50%, #27272a 50%)' },
  { label: 'Blue', value: '#3b82f6', swatch: '#3b82f6' },
  { label: 'Sky', value: '#0ea5e9', swatch: '#0ea5e9' },
  { label: 'Cyan', value: '#06b6d4', swatch: '#06b6d4' },
  { label: 'Teal', value: '#14b8a6', swatch: '#14b8a6' },
  { label: 'Emerald', value: '#10b981', swatch: '#10b981' },
  { label: 'Olive', value: '#808000', swatch: '#808000' },
  { label: 'Amber', value: '#f59e0b', swatch: '#f59e0b' },
  { label: 'Orange', value: '#f97316', swatch: '#f97316' },
  { label: 'Rose', value: '#f43f5e', swatch: '#f43f5e' },
];

export const CURATED_BACKGROUNDS: ReadonlyArray<{ label: string; value: string; swatch: string }> = [
  { label: 'Default', value: '', swatch: '#0a0a0a' },
  ...BACKGROUNDS.filter((b) => Boolean(b.value)).map((b) => ({
    label: b.label,
    value: b.value!,
    swatch: b.value!,
  })),
];

const TEXT_SIZE_TO_TYPE: Record<DesktopAppearanceState['textSize'], number> = {
  S: 0.9,
  M: 1,
  L: 1.15,
  XL: 1.3,
};

function typeToTextSize(type?: number): DesktopAppearanceState['textSize'] {
  if (typeof type !== 'number') return 'M';
  if (type <= 0.94) return 'S';
  if (type >= 1.24) return 'XL';
  if (type >= 1.06) return 'L';
  return 'M';
}

export function readAppearanceState(): DesktopAppearanceState {
  const pref = readDesignPreference() as DesignPreference & Partial<DesktopAppearanceState>;
  const raw = readJson<Partial<DesktopAppearanceState & { type?: number; contrast?: string }>>(
    STORAGE_KEYS.appearance,
    {},
  );
  return {
    theme: (pref.theme ?? raw.theme ?? DEFAULT_APPEARANCE.theme) as DesktopAppearanceState['theme'],
    accent: pref.accent ?? raw.accent ?? DEFAULT_APPEARANCE.accent,
    background: pref.background ?? raw.background ?? DEFAULT_APPEARANCE.background,
    textSize:
      raw.textSize ??
      (pref.type !== undefined ? typeToTextSize(pref.type) : DEFAULT_APPEARANCE.textSize),
    density: (pref.density ?? raw.density ?? DEFAULT_APPEARANCE.density) as DesktopAppearanceState['density'],
    width: (pref.width ?? raw.width ?? DEFAULT_APPEARANCE.width) as DesktopAppearanceState['width'],
    highContrast: Boolean(pref.contrast === 'high' || raw.highContrast),
    reducedMotion: Boolean(raw.reducedMotion),
    largerControls: Boolean(raw.largerControls),
    visibleKeyboardFocus: raw.visibleKeyboardFocus ?? DEFAULT_APPEARANCE.visibleKeyboardFocus,
  };
}

export function resolveEffectiveScheme(theme: DesktopAppearanceState['theme'], background?: string): 'light' | 'dark' {
  if (background && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(background.trim())) {
    const h = background.trim().slice(1);
    const full = h.length === 3 ? h.replace(/./g, '$&$&') : h;
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
    if (0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5) return 'light';
    return 'dark';
  }
  if (theme === 'light' || theme === 'dark') return theme;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

export function applyAppearanceState(next: DesktopAppearanceState, persist = true): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;

  const designPref: DesignPreference = {
    theme: next.theme,
    type: TEXT_SIZE_TO_TYPE[next.textSize] ?? 1,
    density: next.density,
    width: next.width,
    ...(next.accent ? { accent: next.accent } : {}),
    ...(next.background ? { background: next.background } : {}),
    ...(next.highContrast ? { contrast: 'high' } : {}),
  };

  if (persist) {
    try {
      writeDesignPreference(designPref);
      // Preserve extended desktop/accessibility flags inside the exact `hanzo.appearance` key
      const stored = readJson<Record<string, unknown>>(STORAGE_KEYS.appearance, {});
      writeJson(STORAGE_KEYS.appearance, {
        ...stored,
        ...designPref,
        textSize: next.textSize,
        highContrast: next.highContrast,
        reducedMotion: next.reducedMotion,
        largerControls: next.largerControls,
        visibleKeyboardFocus: next.visibleKeyboardFocus,
      });
    } catch {
      // ignore storage errors
    }
  }

  try {
    applyDesignPreference(designPref);
  } catch {
    // fallback if jsdom lacks matchMedia or CSS features
  }

  const resolved = resolveEffectiveScheme(next.theme, next.background);
  root.classList.remove('dark', 'light', 't_dark', 't_light');
  root.classList.add(resolved, `t_${resolved}`);

  root.style.setProperty('--type-scale', String(TEXT_SIZE_TO_TYPE[next.textSize] ?? 1));
  if (next.accent) {
    root.style.setProperty('--hz-accent', next.accent);
    root.style.setProperty('--accent', next.accent);
  } else {
    root.style.removeProperty('--hz-accent');
    root.style.removeProperty('--accent');
  }

  if (next.background) {
    root.style.setProperty('--hz-surface-bg', next.background);
  } else {
    root.style.removeProperty('--hz-surface-bg');
  }

  root.dataset.density = next.density;
  root.dataset.conversationWidth = next.width;
  root.dataset.highContrast = next.highContrast ? 'true' : 'false';
  root.dataset.motion = next.reducedMotion ? 'reduced' : 'system';
  root.dataset.largerControls = next.largerControls ? 'true' : 'false';
  root.dataset.focusVisible = next.visibleKeyboardFocus ? 'true' : 'false';

  if (persist && typeof window !== 'undefined') {
    window.dispatchEvent(new Event('hanzo:appearance'));
  }
}

export function applySavedAppearance(): DesktopAppearanceState {
  const current = readAppearanceState();
  applyAppearanceState(current, false);
  return current;
}

/* --- Personalization --- */
interface PersonalizationPrefs {
  aiDisplayName: string;
  personaPreset: 'pragmatic' | 'researcher' | 'architect' | 'concise' | 'custom';
  customInstructions: string;
  userRoleAndBackground: string;
  activeGoals: string;
  formality: 'casual' | 'balanced' | 'formal';
  concision: 'brief' | 'balanced' | 'thorough';
  formattingPreference: 'prose' | 'structured' | 'tables_lists';
  directness: 'diplomatic' | 'balanced' | 'candid';
  emojiUse: 'never' | 'sparingly' | 'allowed';
  citationBehavior: 'always' | 'when_browsing' | 'on_request';
}

const DEFAULT_PERSONALIZATION: PersonalizationPrefs = {
  aiDisplayName: 'Hanzo',
  personaPreset: 'pragmatic',
  customInstructions: '',
  userRoleAndBackground: '',
  activeGoals: '',
  formality: 'balanced',
  concision: 'balanced',
  formattingPreference: 'structured',
  directness: 'candid',
  emojiUse: 'never',
  citationBehavior: 'when_browsing',
};

/* --- Memory --- */
interface MemoryPolicyPrefs {
  enabled: boolean;
  referencePreviousChats: boolean;
  autoGenerateMemories: boolean;
  projectIsolation: boolean;
  orgIsolation: boolean;
  retentionPeriod: '30d' | '90d' | '365d' | 'forever';
}

const DEFAULT_MEMORY_POLICY: MemoryPolicyPrefs = {
  enabled: true,
  referencePreviousChats: true,
  autoGenerateMemories: true,
  projectIsolation: true,
  orgIsolation: true,
  retentionPeriod: 'forever',
};

interface SavedMemory {
  id: string;
  content: string;
  createdAt: string;
  scope?: 'personal' | 'project' | 'org';
}

function readMemories(): SavedMemory[] {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEYS.memories) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedMemory[]) : [];
  } catch {
    return [];
  }
}

/* --- Privacy --- */
interface PrivacyPrefs {
  improveHanzoText: boolean;
  improveHanzoVoice: boolean;
  improveHanzoCode: boolean;
  telemetryConsent: boolean;
}

const DEFAULT_PRIVACY: PrivacyPrefs = {
  improveHanzoText: false,
  improveHanzoVoice: false,
  improveHanzoCode: false,
  telemetryConsent: false,
};

/* --- Voice --- */
interface VoicePrefs {
  holdFnPushToTalk: boolean;
  doubleTapFnHandsFree: boolean;
  holdThresholdMs: 200 | 250 | 350;
  language: 'auto' | 'en-US' | 'es-ES' | 'fr-FR' | 'ja-JP' | 'zh-CN';
  autoSubmitTranscript: boolean;
}

const DEFAULT_VOICE: VoicePrefs = {
  holdFnPushToTalk: true,
  doubleTapFnHandsFree: true,
  holdThresholdMs: 250,
  language: 'auto',
  autoSubmitTranscript: false,
};

/* --- Capabilities --- */
interface CapabilitiesPrefs {
  webSearch: boolean;
  codeExecution: boolean;
  interactiveArtifacts: boolean;
  builtInBrowser: boolean;
  computerAccess: boolean;
  scheduledTasks: boolean;
}

const DEFAULT_CAPABILITIES: CapabilitiesPrefs = {
  webSearch: true,
  codeExecution: true,
  interactiveArtifacts: true,
  builtInBrowser: true,
  computerAccess: false,
  scheduledTasks: true,
};

/* --- Browser Extension --- */
interface ExtensionPrefs {
  zapBridgeEnabled: boolean;
  cdpInspectEnabled: boolean;
  cdpPort: string;
  registerLinkedBrowser: boolean;
}

const DEFAULT_EXTENSION: ExtensionPrefs = {
  zapBridgeEnabled: true,
  cdpInspectEnabled: true,
  cdpPort: '9222',
  registerLinkedBrowser: true,
};

/* --- Linked Machines / Fleet --- */
interface LinkedMachineEntry {
  id: string;
  host: string;
  label: string;
  role: string;
  source: 'fleet' | 'hanzod' | 'custom';
}

const DEFAULT_FLEET_MACHINES: ReadonlyArray<LinkedMachineEntry> = [
  { id: 'dgx', host: 'dgx.local', label: 'DGX Spark', role: 'GPU inference & training host', source: 'fleet' },
  { id: 'evo-wsl', host: 'evo-wsl.local', label: 'Evo WSL', role: 'Linux dev & container host', source: 'fleet' },
  { id: 'evo-win', host: 'evo-win.local', label: 'Evo Windows', role: 'Windows desktop & CUDA host', source: 'fleet' },
  { id: 'isis', host: 'isis.local', label: 'Isis (macOS)', role: 'macOS build & Apple Silicon host', source: 'fleet' },
];

function readCustomMachines(): LinkedMachineEntry[] {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEYS.linkedDevices) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LinkedMachineEntry[]) : [];
  } catch {
    return [];
  }
}

/* ============================================================================
 * Small Accessible Primitives
 * ============================================================================ */

function Switch({
  checked,
  label,
  testId,
  onChange,
}: {
  checked: boolean;
  label: string;
  testId?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      className={`hz-settings-switch ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="hz-settings-switch-thumb" />
    </button>
  );
}

function Segmented<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
}: {
  ariaLabel: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string; testId?: string }>;
  onChange: (next: T) => void;
}) {
  return (
    <div className="hz-settings-segmented" role="radiogroup" aria-label={ariaLabel}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="radio"
          aria-checked={value === opt.value}
          data-testid={opt.testId}
          className={`hz-settings-seg-btn ${value === opt.value ? 'is-active' : ''}`}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/* ============================================================================
 * Unified Linear-Style Settings Popup Modal
 * ============================================================================ */

export interface DesktopSettingsProps {
  isAuthenticated: boolean;
  user?: { name?: string; email?: string; organization?: string } | null;
  siteUrl?: string;
  localEngineUrl?: string;
  barInset?: number;
  initialSection?: SettingsSectionId;
  initialLocalAiTab?: LocalAiSubTab;
  initialLocalAiQuery?: string;
  onSectionChange?: (section: SettingsSectionId) => void;
  onOpenDev?: () => void;
  onOpenDevicesPanel?: () => void;
  onSignIn: () => void;
  onSignOut?: () => void;
  onBack: () => void;
}

export function DesktopSettings({
  isAuthenticated,
  user,
  siteUrl = 'https://hanzo.ai',
  initialSection = 'general',
  initialLocalAiTab = 'models',
  initialLocalAiQuery = '',
  onSectionChange,
  onOpenDev,
  onOpenDevicesPanel,
  onSignIn,
  onSignOut,
  onBack,
}: DesktopSettingsProps) {
  const apple = /Mac|iPhone|iPad/.test(navigator.userAgent);
  const [section, setSection] = useState<SettingsSectionId>(initialSection);
  const [query, setQuery] = useState('');
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const backdropPressRef = useRef(false);

  // Sync external route section changes (e.g. /settings/local-ai -> /settings/node)
  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const flashSaved = useCallback((label = 'Saved') => {
    setSavedToast(label);
  }, []);

  useEffect(() => {
    if (!savedToast) return;
    const t = setTimeout(() => setSavedToast(null), 1600);
    return () => clearTimeout(t);
  }, [savedToast]);

  // Developer Mode (@hanzo/build `hanzo.dev_mode` + mirrored `hanzo.dev-mode`)
  const [devMode, setDevModeRaw] = useDevMode();
  const setDevMode = useCallback(
    (next: boolean) => {
      setDevModeRaw(next);
      try {
        window.localStorage.setItem(STORAGE_KEYS.devModeAlias, next ? 'true' : 'false');
      } catch {
        // ignore
      }
      flashSaved();
    },
    [setDevModeRaw, flashSaved],
  );

  // General
  const [general, setGeneral] = useState<GeneralPrefs>(() =>
    readJson(STORAGE_KEYS.general, DEFAULT_GENERAL),
  );
  const updateGeneral = (patch: Partial<GeneralPrefs>) => {
    const next = { ...general, ...patch };
    setGeneral(next);
    writeJson(STORAGE_KEYS.general, next);
    flashSaved();
  };

  // Appearance
  const [appearance, setAppearance] = useState<DesktopAppearanceState>(readAppearanceState);
  const resolvedScheme = resolveEffectiveScheme(appearance.theme, appearance.background);
  const updateAppearance = (patch: Partial<DesktopAppearanceState>) => {
    const isThemeSwitch = patch.theme !== undefined && patch.background === undefined;
    const next: DesktopAppearanceState = isThemeSwitch
      ? { ...appearance, ...patch, background: '' }
      : { ...appearance, ...patch };
    setAppearance(next);
    applyAppearanceState(next, true);
    flashSaved();
  };

  // Personalization
  const [personalization, setPersonalization] = useState<PersonalizationPrefs>(() =>
    readJson(STORAGE_KEYS.personalization, DEFAULT_PERSONALIZATION),
  );
  const updatePersonalization = (patch: Partial<PersonalizationPrefs>) => {
    const next = { ...personalization, ...patch };
    setPersonalization(next);
    writeJson(STORAGE_KEYS.personalization, next);
    flashSaved();
  };

  // Memory
  const [memoryPolicy, setMemoryPolicy] = useState<MemoryPolicyPrefs>(() =>
    readJson(STORAGE_KEYS.memoryPolicy, DEFAULT_MEMORY_POLICY),
  );
  const [memories, setMemories] = useState<SavedMemory[]>(readMemories);
  const [newMemoryText, setNewMemoryText] = useState('');
  const [confirmClearMemories, setConfirmClearMemories] = useState(false);

  const updateMemoryPolicy = (patch: Partial<MemoryPolicyPrefs>) => {
    const next = { ...memoryPolicy, ...patch };
    setMemoryPolicy(next);
    writeJson(STORAGE_KEYS.memoryPolicy, next);
    flashSaved();
  };

  const addMemory = () => {
    const text = newMemoryText.trim();
    if (!text) return;
    const entry: SavedMemory = {
      id: `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      content: text,
      createdAt: new Date().toISOString(),
      scope: 'personal',
    };
    const next = [entry, ...memories];
    setMemories(next);
    writeJson(STORAGE_KEYS.memories, next);
    setNewMemoryText('');
    flashSaved('Memory added');
  };

  const forgetMemory = (id: string) => {
    const next = memories.filter((m) => m.id !== id);
    setMemories(next);
    writeJson(STORAGE_KEYS.memories, next);
    flashSaved('Forgotten');
  };

  const clearAllMemories = () => {
    setMemories([]);
    writeJson(STORAGE_KEYS.memories, []);
    setConfirmClearMemories(false);
    flashSaved('Memories cleared');
  };

  // Privacy
  const [privacy, setPrivacy] = useState<PrivacyPrefs>(() =>
    readJson(STORAGE_KEYS.privacy, DEFAULT_PRIVACY),
  );
  const [confirmDeleteChats, setConfirmDeleteChats] = useState(false);
  const [privacyNotice, setPrivacyNotice] = useState<string | null>(null);

  const updatePrivacy = (patch: Partial<PrivacyPrefs>) => {
    const next = { ...privacy, ...patch };
    setPrivacy(next);
    writeJson(STORAGE_KEYS.privacy, next);
    flashSaved();
  };

  const exportConversationsJson = () => {
    let localThreads: unknown = [];
    let webThreads: unknown = [];
    try {
      const a = window.localStorage.getItem('hanzo:local:conversations');
      if (a) localThreads = JSON.parse(a);
    } catch {}
    try {
      const b = window.localStorage.getItem('hanzo.chat.threads');
      if (b) webThreads = JSON.parse(b);
    } catch {}
    const payload = {
      exportedAt: new Date().toISOString(),
      account: user?.email || user?.name || 'local',
      localConversations: localThreads,
      conversations: webThreads,
      privacyPreferences: privacy,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hanzo-conversations-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setPrivacyNotice('Conversations and privacy metadata exported to JSON.');
  };

  const deleteLocalTranscripts = () => {
    try {
      window.localStorage.removeItem('hanzo:local:conversations');
      window.localStorage.removeItem('hanzo.chat.threads');
    } catch {}
    setConfirmDeleteChats(false);
    setPrivacyNotice('Local conversation transcripts deleted. Saved memories were not modified.');
  };

  // Voice
  const [voice, setVoice] = useState<VoicePrefs>(() =>
    readJson(STORAGE_KEYS.voice, DEFAULT_VOICE),
  );
  const updateVoice = (patch: Partial<VoicePrefs>) => {
    const next = { ...voice, ...patch };
    setVoice(next);
    writeJson(STORAGE_KEYS.voice, next);
    flashSaved();
  };

  // Capabilities
  const [capabilities, setCapabilities] = useState<CapabilitiesPrefs>(() =>
    readJson(STORAGE_KEYS.capabilities, DEFAULT_CAPABILITIES),
  );
  const updateCapabilities = (patch: Partial<CapabilitiesPrefs>) => {
    const next = { ...capabilities, ...patch };
    setCapabilities(next);
    writeJson(STORAGE_KEYS.capabilities, next);
    writeJson(STORAGE_KEYS.aiCapabilitiesAlias, {
      webSearch: next.webSearch,
      codeExecutionSandbox: next.codeExecution,
      artifactsCanvas: next.interactiveArtifacts,
      browserAutomation: next.builtInBrowser,
      computerUse: next.computerAccess,
      scheduledTasks: next.scheduledTasks,
    });
    flashSaved();
  };

  // Browser Extension
  const [extension, setExtension] = useState<ExtensionPrefs>(() =>
    readJson(STORAGE_KEYS.extension, DEFAULT_EXTENSION),
  );
  const updateExtension = (patch: Partial<ExtensionPrefs>) => {
    const next = { ...extension, ...patch };
    setExtension(next);
    writeJson(STORAGE_KEYS.extension, next);
    flashSaved();
  };

  // Environments & Linked Devices
  const [devRuntime, setDevRuntime] = useState<{ id: string; origin: string } | null>(null);
  const [tauriMachines, setTauriMachines] = useState<Array<{ id?: string; name?: string; status?: string }>>([]);
  const [customMachines, setCustomMachines] = useState<LinkedMachineEntry[]>(readCustomMachines);
  const [newMachineHost, setNewMachineHost] = useState('');

  const refreshDevices = useCallback(() => {
    if (!isTauri()) return;
    void invoke<{ id: string; origin: string } | null>('dev_local_runtime')
      .then(setDevRuntime)
      .catch(() => setDevRuntime(null));
    void invoke<Array<{ id?: string; name?: string; status?: string }>>('machine_list')
      .then((list) => setTauriMachines(Array.isArray(list) ? list : []))
      .catch(() => setTauriMachines([]));
  }, []);

  useEffect(() => {
    if (section === 'devices') refreshDevices();
  }, [section, refreshDevices]);

  const addCustomMachine = () => {
    const host = newMachineHost.trim();
    if (!host) return;
    const entry: LinkedMachineEntry = {
      id: `custom-${Date.now().toString(36)}`,
      host,
      label: host.replace(/\.local$/i, ''),
      role: 'Custom hanzod / SSH machine',
      source: 'custom',
    };
    const next = [...customMachines, entry];
    setCustomMachines(next);
    writeJson(STORAGE_KEYS.linkedDevices, next);
    setNewMachineHost('');
    flashSaved('Machine added');
  };

  const removeCustomMachine = (id: string) => {
    const next = customMachines.filter((m) => m.id !== id);
    setCustomMachines(next);
    writeJson(STORAGE_KEYS.linkedDevices, next);
    flashSaved('Machine removed');
  };

  const selectSection = useCallback(
    (next: SettingsSectionId) => {
      setSection(next);
      onSectionChange?.(next);
    },
    [onSectionChange],
  );

  // Restore defaults (General + Appearance)
  const [confirmRestore, setConfirmRestore] = useState(false);
  const restoreDefaults = () => {
    setDevMode(false);
    setGeneral(DEFAULT_GENERAL);
    writeJson(STORAGE_KEYS.general, DEFAULT_GENERAL);
    setAppearance(DEFAULT_APPEARANCE);
    applyAppearanceState(DEFAULT_APPEARANCE, true);
    setConfirmRestore(false);
    flashSaved('Defaults restored');
  };

  // Keyboard navigation: `/` or `⌘F` focuses search; `Escape` or `⌘[` closes modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.activeElement === searchInputRef.current && query.trim()) {
          e.preventDefault();
          setQuery('');
          return;
        }
        e.preventDefault();
        onBack();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '[') {
        e.preventDefault();
        onBack();
        return;
      }
      const target = e.target as HTMLElement | null;
      const inField =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if ((e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !inField) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f')) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack, query]);

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SETTINGS_SECTIONS;
    return SETTINGS_SECTIONS.filter(
      (s) =>
        s.label.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.keywords.some((k) => k.includes(q)),
    );
  }, [query]);

  const activeMeta = SETTINGS_SECTIONS.find((s) => s.id === section) ?? SETTINGS_SECTIONS[0];

  const allShortcuts = useMemo(
    () => [
      ...DESKTOP_GLOBAL_KEYS.map((k) => ({ does: k.does, mac: k.mac, pc: k.pc, group: 'Global & Voice' })),
      { does: 'New chat window', mac: '⌘N', pc: 'Ctrl+N', group: 'Window' },
      { does: 'Toggle microphone', mac: '⌘⇧M', pc: 'Ctrl+Shift+M', group: 'Window' },
      ...KEYS.map((k) => ({ does: String(k.does), mac: k.mac, pc: k.pc, group: 'Workspace' })),
    ],
    [],
  );

  const previewFontSize =
    appearance.textSize === 'S' ? 12 : appearance.textSize === 'L' ? 15 : appearance.textSize === 'XL' ? 17 : 13.5;
  const previewPadding =
    appearance.density === 'compact' ? '10px 12px' : appearance.density === 'comfortable' ? '18px 20px' : '14px 16px';
  const previewMaxWidth =
    appearance.width === 'narrow' ? '72%' : appearance.width === 'wide' ? '100%' : '88%';

  return (
    <div
      data-slot="settings-backdrop"
      data-testid="desktop-settings-backdrop"
      className={`hz-settings-backdrop ${resolvedScheme === 'light' ? 'is-light' : 'is-dark'}`}
      onPointerDown={(e) => {
        backdropPressRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropPressRef.current && e.target === e.currentTarget) onBack();
        backdropPressRef.current = false;
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        data-app-modal=""
        data-testid="desktop-settings-page"
        className="hz-settings-modal"
      >
        {/* Left 220px Grouped Sidebar with Instant `/` Search */}
        <aside className="hz-settings-sidebar" aria-label="Settings sections">
          <div className="hz-settings-search-wrap">
            <Search size={13} className="hz-settings-search-icon" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="search"
              data-testid="settings-search-input"
              className="hz-settings-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && filteredSections.length > 0) {
                  e.preventDefault();
                  selectSection(filteredSections[0].id);
                }
              }}
              placeholder="Search settings…"
              aria-label="Search settings"
            />
            <kbd className="hz-settings-kbd-hint">/</kbd>
          </div>

          <nav className="hz-settings-nav">
            {query.trim() ? (
              filteredSections.length === 0 ? (
                <div className="hz-settings-empty-search">No matching settings.</div>
              ) : (
                <div className="hz-settings-group">
                  <div className="hz-settings-group-label">Matches</div>
                  {filteredSections.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`settings-nav-${item.id}`}
                        className={`hz-settings-nav-item ${section === item.id ? 'is-active' : ''}`}
                        onClick={() => selectSection(item.id)}
                      >
                        <Icon size={15} strokeWidth={1.75} />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              )
            ) : (
              SETTINGS_GROUPS.map((grp) => {
                const items = SETTINGS_SECTIONS.filter((s) => s.group === grp.id);
                return (
                  <div key={grp.id} className="hz-settings-group">
                    <div className="hz-settings-group-label">{grp.label}</div>
                    {items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`settings-nav-${item.id}`}
                          className={`hz-settings-nav-item ${section === item.id ? 'is-active' : ''}`}
                          onClick={() => selectSection(item.id)}
                        >
                          <Icon size={15} strokeWidth={1.75} />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })
            )}
          </nav>
        </aside>

        {/* Right Pane: Breadcrumb Header + Section Content */}
        <div className="hz-settings-main">
          <header className="hz-settings-header">
            <div className="hz-settings-breadcrumb" data-testid="settings-breadcrumb">
              <span className="hz-settings-crumb-root">Settings</span>
              <span className="hz-settings-crumb-sep">/</span>
              <span className="hz-settings-crumb-cur">{activeMeta.label}</span>
            </div>
            <div className="hz-settings-header-right">
              {savedToast ? (
                <span className="hz-settings-saved-pill" role="status">
                  <Check size={12} /> {savedToast}
                </span>
              ) : null}
              {section === 'general' || section === 'appearance' ? (
                <button
                  type="button"
                  className="hz-settings-ghost-btn"
                  onClick={() => setConfirmRestore(true)}
                  title="Restore defaults"
                >
                  <RotateCcw size={13} />
                  <span>Restore defaults</span>
                </button>
              ) : null}
              <button
                type="button"
                data-testid="desktop-settings-back"
                aria-label="Close Settings"
                title="Close (Esc)"
                className="hz-settings-close-btn"
                onClick={onBack}
              >
                <X size={16} />
              </button>
            </div>
          </header>

          <div className="hz-settings-scroll">
            <div className={`hz-settings-body ${section === 'local-ai' || section === 'research-network' ? 'is-wide' : ''}`}>
              <div className="hz-settings-section-head">
                <h2 className="hz-settings-title">{activeMeta.label}</h2>
                <p className="hz-settings-subtitle">{activeMeta.description}</p>
              </div>

              {confirmRestore ? (
                <div className="hz-settings-confirm-bar">
                  <span>Restore General and Appearance settings to their defaults?</span>
                  <div className="hz-settings-btn-row">
                    <button type="button" className="hz-settings-btn" onClick={() => setConfirmRestore(false)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      data-testid="confirm-restore-defaults"
                      className="hz-settings-btn is-danger"
                      onClick={restoreDefaults}
                    >
                      Restore defaults
                    </button>
                  </div>
                </div>
              ) : null}

              {/* ==================== 1. GENERAL ==================== */}
              {section === 'general' ? (
                <div className="hz-settings-stack">
                  <section data-testid="desktop-dev-mode" className="hz-settings-card">
                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Developer mode</div>
                        <div className="hz-settings-row-desc">{DEV_MODE_NOTE}</div>
                      </div>
                      <Switch
                        checked={devMode}
                        label="Developer mode"
                        testId="desktop-dev-mode-switch"
                        onChange={setDevMode}
                      />
                    </div>
                  </section>

                  <section className="hz-settings-card">
                    <h3 className="hz-settings-card-title">Startup &amp; Window Defaults</h3>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Default workspace on launch</div>
                        <div className="hz-settings-row-desc">Which surface opens when Hanzo Desktop starts.</div>
                      </div>
                      <Segmented
                        ariaLabel="Default workspace on launch"
                        value={general.defaultLanding}
                        onChange={(v) => updateGeneral({ defaultLanding: v })}
                        options={[
                          { value: 'chat', label: 'Chat' },
                          { value: 'dev', label: 'Dev' },
                          { value: 'design', label: 'Design' },
                          { value: 'last', label: 'Last visited' },
                        ]}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Launch at login</div>
                        <div className="hz-settings-row-desc">Start Hanzo Desktop automatically when you sign into this computer.</div>
                      </div>
                      <Switch
                        checked={general.launchAtLogin}
                        label="Launch at login"
                        onChange={(v) => updateGeneral({ launchAtLogin: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Keep running in menu bar</div>
                        <div className="hz-settings-row-desc">Keep local inference, global shortcuts (⇧⌘I / ⇧⌘J), and tray icon active when the window closes.</div>
                      </div>
                      <Switch
                        checked={general.keepInTray}
                        label="Keep running in menu bar"
                        onChange={(v) => updateGeneral({ keepInTray: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Confirm closing active terminals</div>
                        <div className="hz-settings-row-desc">Ask before closing a window with running shell sessions.</div>
                      </div>
                      <Switch
                        checked={general.confirmCloseActiveTerminals}
                        label="Confirm closing active terminals"
                        onChange={(v) => updateGeneral({ confirmCloseActiveTerminals: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Release channel</div>
                        <div className="hz-settings-row-desc">Choose between production releases and early beta builds.</div>
                      </div>
                      <Segmented
                        ariaLabel="Release channel"
                        value={general.updateChannel}
                        onChange={(v) => updateGeneral({ updateChannel: v })}
                        options={[
                          { value: 'stable', label: 'Stable' },
                          { value: 'beta', label: 'Beta' },
                        ]}
                      />
                    </div>
                  </section>

                  <section className="hz-settings-card">
                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Restore defaults</div>
                        <div className="hz-settings-row-desc">
                          Reset General and Appearance preferences back to factory defaults without deleting conversations or models.
                        </div>
                      </div>
                      <button
                        type="button"
                        data-testid="general-restore-defaults-btn"
                        className="hz-settings-btn"
                        onClick={() => setConfirmRestore(true)}
                      >
                        <RotateCcw size={13} /> Restore defaults
                      </button>
                    </div>
                  </section>
                </div>
              ) : null}

              {/* ==================== 2. APPEARANCE ==================== */}
              {section === 'appearance' ? (
                <div className="hz-settings-stack">
                  <section className="hz-settings-card">
                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Theme</div>
                        <div className="hz-settings-row-desc">Follow your operating system or lock Hanzo to Light or Dark mode.</div>
                      </div>
                      <Segmented
                        ariaLabel="Theme"
                        value={appearance.theme}
                        onChange={(v) => updateAppearance({ theme: v })}
                        options={[
                          { value: 'system', label: 'System', testId: 'desktop-theme-system' },
                          { value: 'light', label: 'Light', testId: 'desktop-theme-light' },
                          { value: 'dark', label: 'Dark', testId: 'desktop-theme-dark' },
                        ]}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Accent color</div>
                        <div className="hz-settings-row-desc">Primary highlight for active indicators and interactive controls.</div>
                      </div>
                      <div className="hz-settings-swatches" role="group" aria-label="Accent color">
                        {CURATED_ACCENTS.map((preset) => {
                          const active = appearance.accent === preset.value;
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              title={preset.label}
                              aria-label={`Accent ${preset.label}`}
                              aria-pressed={active}
                              className={`hz-settings-swatch ${active ? 'is-active' : ''}`}
                              onClick={() => updateAppearance({ accent: preset.value })}
                            >
                              <span
                                className="hz-settings-swatch-dot"
                                style={{ background: preset.swatch }}
                              />
                            </button>
                          );
                        })}
                        <label
                          className={`hz-settings-swatch hz-settings-swatch-custom ${
                            appearance.accent && !CURATED_ACCENTS.some((a) => a.value === appearance.accent)
                              ? 'is-active'
                              : ''
                          }`}
                          title="Custom accent color"
                        >
                          <Plus size={12} />
                          <input
                            type="color"
                            aria-label="Custom accent color"
                            value={/^#[0-9a-fA-F]{6}$/.test(appearance.accent) ? appearance.accent : '#3b82f6'}
                            onChange={(e) => updateAppearance({ accent: e.target.value })}
                          />
                        </label>
                      </div>
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Background surface tone</div>
                        <div className="hz-settings-row-desc">Subtle canvas tint behind workspace panels and conversations.</div>
                      </div>
                      <div className="hz-settings-swatches" role="group" aria-label="Background color">
                        {CURATED_BACKGROUNDS.map((bg) => {
                          const active = appearance.background === bg.value;
                          return (
                            <button
                              key={bg.label}
                              type="button"
                              title={bg.label}
                              aria-label={`Background ${bg.label}`}
                              aria-pressed={active}
                              className={`hz-settings-swatch ${active ? 'is-active' : ''}`}
                              onClick={() => updateAppearance({ background: bg.value })}
                            >
                              <span
                                className="hz-settings-swatch-dot"
                                style={{ background: bg.swatch }}
                              />
                            </button>
                          );
                        })}
                        <label
                          className={`hz-settings-swatch hz-settings-swatch-custom ${
                            appearance.background && !CURATED_BACKGROUNDS.some((b) => b.value === appearance.background)
                              ? 'is-active'
                              : ''
                          }`}
                          title="Custom background color"
                        >
                          <Plus size={12} />
                          <input
                            type="color"
                            aria-label="Custom background color"
                            value={/^#[0-9a-fA-F]{6}$/.test(appearance.background) ? appearance.background : '#0a0a0f'}
                            onChange={(e) => updateAppearance({ background: e.target.value })}
                          />
                        </label>
                      </div>
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Text size</div>
                        <div className="hz-settings-row-desc">Scales interface and conversation typography across the app.</div>
                      </div>
                      <Segmented
                        ariaLabel="Text size"
                        value={appearance.textSize}
                        onChange={(v) => updateAppearance({ textSize: v })}
                        options={[
                          { value: 'S', label: 'S' },
                          { value: 'M', label: 'M' },
                          { value: 'L', label: 'L' },
                          { value: 'XL', label: 'XL' },
                        ]}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">UI density</div>
                        <div className="hz-settings-row-desc">Controls vertical rhythm and padding in sidebars and lists.</div>
                      </div>
                      <Segmented
                        ariaLabel="UI density"
                        value={appearance.density}
                        onChange={(v) => updateAppearance({ density: v })}
                        options={[
                          { value: 'compact', label: 'Compact' },
                          { value: 'default', label: 'Default' },
                          { value: 'comfortable', label: 'Comfortable' },
                        ]}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Conversation width</div>
                        <div className="hz-settings-row-desc">Maximum reading measure for chat turns and code blocks.</div>
                      </div>
                      <Segmented
                        ariaLabel="Conversation width"
                        value={appearance.width}
                        onChange={(v) => updateAppearance({ width: v })}
                        options={[
                          { value: 'narrow', label: 'Narrow' },
                          { value: 'default', label: 'Default' },
                          { value: 'wide', label: 'Wide' },
                        ]}
                      />
                    </div>
                  </section>

                  {/* Live Preview Card */}
                  <section
                    data-testid="appearance-live-preview"
                    className="hz-settings-preview-card"
                    style={{
                      background:
                        appearance.background || (resolvedScheme === 'light' ? '#ffffff' : '#0b0b0d'),
                      color: resolvedScheme === 'light' ? '#09090b' : '#f4f4f5',
                      borderColor: appearance.highContrast
                        ? resolvedScheme === 'light'
                          ? '#09090b'
                          : '#ffffff'
                        : undefined,
                    }}
                  >
                    <div className="hz-settings-preview-label">Live preview</div>
                    <div
                      className="hz-settings-preview-thread"
                      style={{ maxWidth: previewMaxWidth, padding: previewPadding, fontSize: previewFontSize }}
                    >
                      <div className="hz-settings-preview-user">
                        Summarize the latest Zen 6 release benchmarks.
                      </div>
                      <div className="hz-settings-preview-ai">
                        <span
                          className="hz-settings-preview-badge"
                          style={{
                            background: appearance.accent || (resolvedScheme === 'light' ? '#18181b' : '#f4f4f5'),
                            color: appearance.accent
                              ? '#ffffff'
                              : resolvedScheme === 'light'
                                ? '#ffffff'
                                : '#09090b',
                          }}
                        >
                          {personalization.aiDisplayName || 'Hanzo'}
                        </span>
                        <span>
                          Zen 6 Flash reaches 140 tok/s locally on Apple Silicon with 128K context and native tool calling.
                        </span>
                      </div>
                    </div>
                  </section>

                  {/* Accessibility */}
                  <section className="hz-settings-card">
                    <h3 className="hz-settings-card-title">Accessibility</h3>
                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">High contrast</div>
                        <div className="hz-settings-row-desc">Strengthen borders, surfaces, and text contrast across panels.</div>
                      </div>
                      <Switch
                        checked={appearance.highContrast}
                        label="High contrast"
                        onChange={(v) => updateAppearance({ highContrast: v })}
                      />
                    </div>
                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Reduced motion</div>
                        <div className="hz-settings-row-desc">Minimize transitions and UI animations.</div>
                      </div>
                      <Switch
                        checked={appearance.reducedMotion}
                        label="Reduced motion"
                        onChange={(v) => updateAppearance({ reducedMotion: v })}
                      />
                    </div>
                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Larger controls</div>
                        <div className="hz-settings-row-desc">Increase button and input hit targets for easier selection.</div>
                      </div>
                      <Switch
                        checked={appearance.largerControls}
                        label="Larger controls"
                        onChange={(v) => updateAppearance({ largerControls: v })}
                      />
                    </div>
                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Visible keyboard focus</div>
                        <div className="hz-settings-row-desc">Always draw high-visibility focus rings during keyboard navigation.</div>
                      </div>
                      <Switch
                        checked={appearance.visibleKeyboardFocus}
                        label="Visible keyboard focus"
                        onChange={(v) => updateAppearance({ visibleKeyboardFocus: v })}
                      />
                    </div>
                  </section>
                </div>
              ) : null}

              {/* ==================== 3. PERSONALIZATION ==================== */}
              {section === 'personalization' ? (
                <div className="hz-settings-stack">
                  <section className="hz-settings-card">
                    <div className="hz-settings-field">
                      <label htmlFor="settings-ai-name" className="hz-settings-label">
                        AI display name
                      </label>
                      <input
                        id="settings-ai-name"
                        data-testid="personalization-ai-name"
                        type="text"
                        className="hz-settings-input"
                        value={personalization.aiDisplayName}
                        onChange={(e) => updatePersonalization({ aiDisplayName: e.target.value })}
                        placeholder="Hanzo"
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Persona preset</div>
                        <div className="hz-settings-row-desc">Overall communication posture across chats and Dev sessions.</div>
                      </div>
                      <Segmented
                        ariaLabel="Persona preset"
                        value={personalization.personaPreset}
                        onChange={(v) => updatePersonalization({ personaPreset: v })}
                        options={[
                          { value: 'pragmatic', label: 'Pragmatic' },
                          { value: 'researcher', label: 'Researcher' },
                          { value: 'architect', label: 'Architect' },
                          { value: 'concise', label: 'Concise' },
                          { value: 'custom', label: 'Custom' },
                        ]}
                      />
                    </div>

                    <div className="hz-settings-field">
                      <label htmlFor="settings-custom-instructions" className="hz-settings-label">
                        Custom instructions
                      </label>
                      <textarea
                        id="settings-custom-instructions"
                        data-testid="personalization-instructions"
                        className="hz-settings-textarea"
                        rows={3}
                        value={personalization.customInstructions}
                        onChange={(e) => updatePersonalization({ customInstructions: e.target.value })}
                        placeholder="How should Hanzo respond, format code, or verify answers?"
                      />
                    </div>

                    <div className="hz-settings-field">
                      <label htmlFor="settings-role-bg" className="hz-settings-label">
                        Role &amp; background
                      </label>
                      <textarea
                        id="settings-role-bg"
                        className="hz-settings-textarea"
                        rows={2}
                        value={personalization.userRoleAndBackground}
                        onChange={(e) => updatePersonalization({ userRoleAndBackground: e.target.value })}
                        placeholder="Your role, stack, or domain context."
                      />
                    </div>

                    <div className="hz-settings-field">
                      <label htmlFor="settings-active-goals" className="hz-settings-label">
                        Active goals
                      </label>
                      <textarea
                        id="settings-active-goals"
                        className="hz-settings-textarea"
                        rows={2}
                        value={personalization.activeGoals}
                        onChange={(e) => updatePersonalization({ activeGoals: e.target.value })}
                        placeholder="Current milestones or projects Hanzo should prioritize."
                      />
                    </div>
                  </section>

                  <section className="hz-settings-card">
                    <h3 className="hz-settings-card-title">Response Style</h3>

                    <div className="hz-settings-row">
                      <div className="hz-settings-row-title">Formality</div>
                      <Segmented
                        ariaLabel="Formality"
                        value={personalization.formality}
                        onChange={(v) => updatePersonalization({ formality: v })}
                        options={[
                          { value: 'casual', label: 'Casual' },
                          { value: 'balanced', label: 'Balanced' },
                          { value: 'formal', label: 'Formal' },
                        ]}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div className="hz-settings-row-title">Concision</div>
                      <Segmented
                        ariaLabel="Concision"
                        value={personalization.concision}
                        onChange={(v) => updatePersonalization({ concision: v })}
                        options={[
                          { value: 'brief', label: 'Brief' },
                          { value: 'balanced', label: 'Balanced' },
                          { value: 'thorough', label: 'Thorough' },
                        ]}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div className="hz-settings-row-title">Formatting</div>
                      <Segmented
                        ariaLabel="Formatting"
                        value={personalization.formattingPreference}
                        onChange={(v) => updatePersonalization({ formattingPreference: v })}
                        options={[
                          { value: 'prose', label: 'Prose' },
                          { value: 'structured', label: 'Structured' },
                          { value: 'tables_lists', label: 'Tables & Lists' },
                        ]}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div className="hz-settings-row-title">Directness</div>
                      <Segmented
                        ariaLabel="Directness"
                        value={personalization.directness}
                        onChange={(v) => updatePersonalization({ directness: v })}
                        options={[
                          { value: 'diplomatic', label: 'Diplomatic' },
                          { value: 'balanced', label: 'Balanced' },
                          { value: 'candid', label: 'Candid' },
                        ]}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div className="hz-settings-row-title">Emoji</div>
                      <Segmented
                        ariaLabel="Emoji"
                        value={personalization.emojiUse}
                        onChange={(v) => updatePersonalization({ emojiUse: v })}
                        options={[
                          { value: 'never', label: 'Never' },
                          { value: 'sparingly', label: 'Sparingly' },
                          { value: 'allowed', label: 'Allowed' },
                        ]}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div className="hz-settings-row-title">Citations</div>
                      <Segmented
                        ariaLabel="Citations"
                        value={personalization.citationBehavior}
                        onChange={(v) => updatePersonalization({ citationBehavior: v })}
                        options={[
                          { value: 'always', label: 'Always' },
                          { value: 'when_browsing', label: 'When browsing' },
                          { value: 'on_request', label: 'On request' },
                        ]}
                      />
                    </div>
                  </section>
                </div>
              ) : null}

              {/* ==================== 4. MEMORY ==================== */}
              {section === 'memory' ? (
                <div className="hz-settings-stack">
                  <section className="hz-settings-card">
                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Enable memory</div>
                        <div className="hz-settings-row-desc">Allow Hanzo to remember helpful facts and preferences across sessions.</div>
                      </div>
                      <Switch
                        checked={memoryPolicy.enabled}
                        label="Enable memory"
                        testId="memory-enabled-switch"
                        onChange={(v) => updateMemoryPolicy({ enabled: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Reference previous chats</div>
                        <div className="hz-settings-row-desc">Retrieve relevant context from recent conversations.</div>
                      </div>
                      <Switch
                        checked={memoryPolicy.referencePreviousChats}
                        label="Reference previous chats"
                        onChange={(v) => updateMemoryPolicy({ referencePreviousChats: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Auto-generate memories</div>
                        <div className="hz-settings-row-desc">Automatically save durable facts you mention during chats.</div>
                      </div>
                      <Switch
                        checked={memoryPolicy.autoGenerateMemories}
                        label="Auto-generate memories"
                        onChange={(v) => updateMemoryPolicy({ autoGenerateMemories: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Project isolation</div>
                        <div className="hz-settings-row-desc">Keep project-specific memories scoped to their own repository or project.</div>
                      </div>
                      <Switch
                        checked={memoryPolicy.projectIsolation}
                        label="Project isolation"
                        onChange={(v) => updateMemoryPolicy({ projectIsolation: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Organization isolation</div>
                        <div className="hz-settings-row-desc">Prevent organization memories from leaking into personal workspaces.</div>
                      </div>
                      <Switch
                        checked={memoryPolicy.orgIsolation}
                        label="Organization isolation"
                        onChange={(v) => updateMemoryPolicy({ orgIsolation: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Retention period</div>
                        <div className="hz-settings-row-desc">How long saved memories remain active before expiry.</div>
                      </div>
                      <Segmented
                        ariaLabel="Retention period"
                        value={memoryPolicy.retentionPeriod}
                        onChange={(v) => updateMemoryPolicy({ retentionPeriod: v })}
                        options={[
                          { value: '30d', label: '30d' },
                          { value: '90d', label: '90d' },
                          { value: '365d', label: '365d' },
                          { value: 'forever', label: 'Forever' },
                        ]}
                      />
                    </div>
                  </section>

                  <section className="hz-settings-card">
                    <div className="hz-settings-card-head">
                      <div>
                        <h3 className="hz-settings-card-title">Saved Memories ({memories.length})</h3>
                        <p className="hz-settings-card-desc">Add, inspect, or forget explicit facts stored locally.</p>
                      </div>
                      {memories.length > 0 ? (
                        confirmClearMemories ? (
                          <div className="hz-settings-btn-row">
                            <button type="button" className="hz-settings-btn" onClick={() => setConfirmClearMemories(false)}>
                              Cancel
                            </button>
                            <button
                              type="button"
                              data-testid="confirm-clear-memories"
                              className="hz-settings-btn is-danger"
                              onClick={clearAllMemories}
                            >
                              Confirm Clear
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            data-testid="clear-memories-btn"
                            className="hz-settings-btn is-danger"
                            onClick={() => setConfirmClearMemories(true)}
                          >
                            Clear all
                          </button>
                        )
                      ) : null}
                    </div>

                    <div className="hz-settings-inline-form">
                      <input
                        type="text"
                        data-testid="memory-add-input"
                        className="hz-settings-input"
                        value={newMemoryText}
                        onChange={(e) => setNewMemoryText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addMemory();
                          }
                        }}
                        placeholder="Add a memory (e.g. Prefer Rust and Go for backend services)…"
                      />
                      <button
                        type="button"
                        data-testid="memory-add-btn"
                        className="hz-settings-btn is-primary"
                        disabled={!newMemoryText.trim()}
                        onClick={addMemory}
                      >
                        Add
                      </button>
                    </div>

                    {memories.length === 0 ? (
                      <p className="hz-settings-row-desc">No saved memories yet.</p>
                    ) : (
                      <div className="hz-settings-list">
                        {memories.map((m) => (
                          <div key={m.id} className="hz-settings-list-row">
                            <div>
                              <div className="hz-settings-row-title">{m.content}</div>
                              <div className="hz-settings-row-desc">
                                Saved {m.createdAt.slice(0, 10)}
                              </div>
                            </div>
                            <button
                              type="button"
                              className="hz-settings-btn"
                              onClick={() => forgetMemory(m.id)}
                            >
                              <Trash2 size={12} /> Forget
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              ) : null}

              {/* ==================== 5. PRIVACY ==================== */}
              {section === 'privacy' ? (
                <div className="hz-settings-stack">
                  {privacyNotice ? <div className="hz-settings-banner">{privacyNotice}</div> : null}

                  <section className="hz-settings-card">
                    <h3 className="hz-settings-card-title">Model Training &amp; Diagnostics</h3>
                    <p className="hz-settings-card-desc">
                      Zero Data Retention is active by default — every training and telemetry option below starts off.
                    </p>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Help improve text models</div>
                        <div className="hz-settings-row-desc">Opt in to allow text chats to improve Hanzo models.</div>
                      </div>
                      <Switch
                        checked={privacy.improveHanzoText}
                        label="Help improve text models"
                        testId="privacy-train-text"
                        onChange={(v) => updatePrivacy({ improveHanzoText: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Help improve voice models</div>
                        <div className="hz-settings-row-desc">Opt in to allow voice clips to improve speech recognition.</div>
                      </div>
                      <Switch
                        checked={privacy.improveHanzoVoice}
                        label="Help improve voice models"
                        testId="privacy-train-voice"
                        onChange={(v) => updatePrivacy({ improveHanzoVoice: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Help improve coding agents</div>
                        <div className="hz-settings-row-desc">Never applies to private organization repositories.</div>
                      </div>
                      <Switch
                        checked={privacy.improveHanzoCode}
                        label="Help improve coding agents"
                        testId="privacy-train-code"
                        onChange={(v) => updatePrivacy({ improveHanzoCode: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Crash &amp; reliability telemetry</div>
                        <div className="hz-settings-row-desc">Share anonymized crash traces and latency diagnostics.</div>
                      </div>
                      <Switch
                        checked={privacy.telemetryConsent}
                        label="Crash & reliability telemetry"
                        testId="privacy-telemetry"
                        onChange={(v) => updatePrivacy({ telemetryConsent: v })}
                      />
                    </div>
                  </section>

                  <section className="hz-settings-card">
                    <h3 className="hz-settings-card-title">Conversation Data</h3>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Export conversations (JSON)</div>
                        <div className="hz-settings-row-desc">Download a portable JSON archive of local transcripts and privacy settings.</div>
                      </div>
                      <button
                        type="button"
                        data-testid="privacy-export-btn"
                        className="hz-settings-btn"
                        onClick={exportConversationsJson}
                      >
                        Export JSON
                      </button>
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Delete local transcripts</div>
                        <div className="hz-settings-row-desc">Remove locally cached chats on this device without affecting AI Memory.</div>
                      </div>
                      {confirmDeleteChats ? (
                        <div className="hz-settings-btn-row">
                          <button type="button" className="hz-settings-btn" onClick={() => setConfirmDeleteChats(false)}>
                            Cancel
                          </button>
                          <button
                            type="button"
                            data-testid="confirm-delete-transcripts"
                            className="hz-settings-btn is-danger"
                            onClick={deleteLocalTranscripts}
                          >
                            Delete permanently
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          data-testid="privacy-delete-transcripts-btn"
                          className="hz-settings-btn is-danger"
                          onClick={() => setConfirmDeleteChats(true)}
                        >
                          Delete local transcripts
                        </button>
                      )}
                    </div>
                  </section>
                </div>
              ) : null}

              {/* ==================== 6. KEYBOARD & VOICE ==================== */}
              {section === 'keyboard' ? (
                <div className="hz-settings-stack">
                  <section className="hz-settings-card">
                    <h3 className="hz-settings-card-title">Voice Dictation &amp; Fn Gestures</h3>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Hold Fn for push-to-talk</div>
                        <div className="hz-settings-row-desc">Hold the Fn key to record and release to transcribe.</div>
                      </div>
                      <Switch
                        checked={voice.holdFnPushToTalk}
                        label="Hold Fn for push-to-talk"
                        onChange={(v) => updateVoice({ holdFnPushToTalk: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Double-tap Fn for hands-free voice</div>
                        <div className="hz-settings-row-desc">Toggle continuous dictation with a quick double-tap of Fn.</div>
                      </div>
                      <Switch
                        checked={voice.doubleTapFnHandsFree}
                        label="Double-tap Fn for hands-free voice"
                        onChange={(v) => updateVoice({ doubleTapFnHandsFree: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Fn hold threshold</div>
                        <div className="hz-settings-row-desc">Minimum press duration before push-to-talk engages.</div>
                      </div>
                      <Segmented
                        ariaLabel="Fn hold threshold"
                        value={String(voice.holdThresholdMs)}
                        onChange={(v) => updateVoice({ holdThresholdMs: Number(v) as 200 | 250 | 350 })}
                        options={[
                          { value: '200', label: '200ms' },
                          { value: '250', label: '250ms' },
                          { value: '350', label: '350ms' },
                        ]}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Auto-submit after dictation</div>
                        <div className="hz-settings-row-desc">Send your spoken prompt automatically when recording stops.</div>
                      </div>
                      <Switch
                        checked={voice.autoSubmitTranscript}
                        label="Auto-submit after dictation"
                        onChange={(v) => updateVoice({ autoSubmitTranscript: v })}
                      />
                    </div>
                  </section>

                  <section className="hz-settings-card">
                    <h3 className="hz-settings-card-title">Keyboard Shortcuts</h3>
                    <div className="hz-settings-list">
                      {allShortcuts.map((item) => (
                        <div key={`${item.group}:${item.does}`} className="hz-settings-list-row">
                          <div>
                            <div className="hz-settings-row-title">{item.does}</div>
                            <div className="hz-settings-row-desc">{item.group}</div>
                          </div>
                          <kbd className="hz-settings-kbd">{apple ? item.mac : item.pc}</kbd>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              ) : null}

              {/* ==================== 7. CAPABILITIES & PROVIDERS ==================== */}
              {section === 'capabilities' ? (
                <div className="hz-settings-stack">
                  <section className="hz-settings-card">
                    <h3 className="hz-settings-card-title">AI Capabilities</h3>
                    <p className="hz-settings-card-desc">
                      Control which autonomous tools and local/cloud surfaces Hanzo can invoke during chats.
                    </p>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Web search</div>
                        <div className="hz-settings-row-desc">Search live documentation, news, and web sources with citations.</div>
                      </div>
                      <Switch
                        checked={capabilities.webSearch}
                        label="Web search"
                        testId="cap-web-search"
                        onChange={(v) => updateCapabilities({ webSearch: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Code execution</div>
                        <div className="hz-settings-row-desc">Run sandboxed Python, TypeScript, and shell snippets for verification.</div>
                      </div>
                      <Switch
                        checked={capabilities.codeExecution}
                        label="Code execution"
                        testId="cap-code-execution"
                        onChange={(v) => updateCapabilities({ codeExecution: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Interactive artifacts</div>
                        <div className="hz-settings-row-desc">Render live HTML, SVG, React, and Mermaid artifacts side-by-side.</div>
                      </div>
                      <Switch
                        checked={capabilities.interactiveArtifacts}
                        label="Interactive artifacts"
                        onChange={(v) => updateCapabilities({ interactiveArtifacts: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Built-in browser</div>
                        <div className="hz-settings-row-desc">Allow agents to inspect and preview pages in the workspace browser panel.</div>
                      </div>
                      <Switch
                        checked={capabilities.builtInBrowser}
                        label="Built-in browser"
                        onChange={(v) => updateCapabilities({ builtInBrowser: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Computer access</div>
                        <div className="hz-settings-row-desc">Enable approval-gated desktop automation and local tool orchestration.</div>
                      </div>
                      <Switch
                        checked={capabilities.computerAccess}
                        label="Computer access"
                        testId="cap-computer-access"
                        onChange={(v) => updateCapabilities({ computerAccess: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Scheduled tasks</div>
                        <div className="hz-settings-row-desc">Allow recurring background prompts and automated agent checks.</div>
                      </div>
                      <Switch
                        checked={capabilities.scheduledTasks}
                        label="Scheduled tasks"
                        onChange={(v) => updateCapabilities({ scheduledTasks: v })}
                      />
                    </div>
                  </section>

                  <section className="hz-settings-card">
                    <h3 className="hz-settings-card-title">Cloud &amp; Local Providers</h3>
                    <p className="hz-settings-card-desc">
                      Connect frontier providers directly on this machine or route through Hanzo Cloud.
                    </p>
                    <ProvidersListSection />
                  </section>
                </div>
              ) : null}

              {/* ==================== 8. LOCAL AI ==================== */}
              {section === 'local-ai' ? (
                <LocalAiSettingsPanel
                  initialSubTab={initialLocalAiTab}
                  initialQuery={initialLocalAiQuery}
                />
              ) : null}

              {/* ==================== 9. NODE ==================== */}
              {section === 'node' ? <NodeSettingsPanel /> : null}

              {/* ==================== 10. RESEARCH & NETWORK ==================== */}
              {section === 'research-network' ? (
                <ResearchOptInPanel onSaved={(label) => flashSaved(label)} />
              ) : null}

              {/* ==================== 10. BROWSER EXTENSION ==================== */}
              {section === 'extension' ? (
                <div className="hz-settings-stack">
                  <section className="hz-settings-card">
                    <h3 className="hz-settings-card-title">Hanzo Browser Extension</h3>
                    <p className="hz-settings-card-desc">
                      Connect Chrome, Firefox, or Safari via ZAP &amp; CDP so Hanzo can inspect tabs, run Zen 6 in-browser, and register this browser as a linked machine in hanzo.app.
                    </p>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">ZAP Extension Bridge</div>
                        <div className="hz-settings-row-desc">Allow the browser extension to pair with this desktop app over localhost.</div>
                      </div>
                      <Switch
                        checked={extension.zapBridgeEnabled}
                        label="ZAP Extension Bridge"
                        onChange={(v) => updateExtension({ zapBridgeEnabled: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">CDP Tab Inspection</div>
                        <div className="hz-settings-row-desc">Permit DOM, console, and network inspection on approved tabs.</div>
                      </div>
                      <Switch
                        checked={extension.cdpInspectEnabled}
                        label="CDP Tab Inspection"
                        onChange={(v) => updateExtension({ cdpInspectEnabled: v })}
                      />
                    </div>

                    <div className="hz-settings-row">
                      <div>
                        <div className="hz-settings-row-title">Register browser as linked machine</div>
                        <div className="hz-settings-row-desc">Surface active browser sessions inside hanzo.app and Environments.</div>
                      </div>
                      <Switch
                        checked={extension.registerLinkedBrowser}
                        label="Register browser as linked machine"
                        onChange={(v) => updateExtension({ registerLinkedBrowser: v })}
                      />
                    </div>

                    <div className="hz-settings-btn-row" style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className="hz-settings-btn is-primary"
                        onClick={() => void openUrl(`${siteUrl}/download`)}
                      >
                        Install Browser Extension <ExternalLink size={12} />
                      </button>
                    </div>
                  </section>
                </div>
              ) : null}

              {/* ==================== 11. ENVIRONMENTS & LINKED DEVICES ==================== */}
              {section === 'devices' ? (
                <div className="hz-settings-stack">
                  <section className="hz-settings-card">
                    <div className="hz-settings-card-head">
                      <div>
                        <h3 className="hz-settings-card-title">This Machine</h3>
                        <p className="hz-settings-card-desc">Local Hanzo Dev runtime and daemon status.</p>
                      </div>
                      <div className="hz-settings-btn-row">
                        <button type="button" className="hz-settings-btn" onClick={refreshDevices}>
                          Refresh
                        </button>
                        <button
                          type="button"
                          className="hz-settings-btn is-primary"
                          onClick={() => {
                            onBack();
                            if (onOpenDev) onOpenDev();
                            else window.history.pushState(null, '', '/dev');
                          }}
                        >
                          Open Dev Workspace
                        </button>
                        {onOpenDevicesPanel ? (
                          <button
                            type="button"
                            className="hz-settings-btn"
                            onClick={() => {
                              onBack();
                              onOpenDevicesPanel();
                            }}
                          >
                            Device Drawer
                          </button>
                        ) : null}
                      </div>
                    </div>

                    <div className="hz-settings-list">
                      <div className="hz-settings-list-row">
                        <div>
                          <div className="hz-settings-row-title">
                            <span className={`hz-settings-dot ${devRuntime ? 'is-online' : ''}`} />
                            Hanzo Dev Server
                          </div>
                          <div className="hz-settings-row-desc">
                            {devRuntime ? devRuntime.origin : 'Not running locally'}
                          </div>
                        </div>
                        <span className="hz-settings-badge">{devRuntime ? 'online' : 'standby'}</span>
                      </div>
                      {tauriMachines.map((m, idx) => (
                        <div key={m.id ?? idx} className="hz-settings-list-row">
                          <div>
                            <div className="hz-settings-row-title">
                              <span className={`hz-settings-dot ${m.status === 'online' ? 'is-online' : ''}`} />
                              {m.name ?? m.id ?? 'Linked machine'}
                            </div>
                            <div className="hz-settings-row-desc">Discovered via hanzod</div>
                          </div>
                          <span className="hz-settings-badge">{m.status ?? 'linked'}</span>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="hz-settings-card">
                    <h3 className="hz-settings-card-title">Linked Fleet &amp; hanzod Sources</h3>
                    <p className="hz-settings-card-desc">
                      Local network workstations and GPU hosts available for Dev threads and remote inference.
                    </p>
                    <div className="hz-settings-list">
                      {[...DEFAULT_FLEET_MACHINES, ...customMachines].map((m) => (
                        <div key={m.id} className="hz-settings-list-row">
                          <div>
                            <div className="hz-settings-row-title">
                              {m.label} <code className="hz-settings-code">{m.host}</code>
                            </div>
                            <div className="hz-settings-row-desc">{m.role}</div>
                          </div>
                          <div className="hz-settings-btn-row">
                            <span className="hz-settings-badge">{m.source}</span>
                            {m.source === 'custom' ? (
                              <button
                                type="button"
                                className="hz-settings-btn"
                                onClick={() => removeCustomMachine(m.id)}
                              >
                                Remove
                              </button>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="hz-settings-inline-form" style={{ marginTop: 10 }}>
                      <input
                        type="text"
                        className="hz-settings-input"
                        value={newMachineHost}
                        onChange={(e) => setNewMachineHost(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addCustomMachine();
                          }
                        }}
                        placeholder="Add hostname (e.g. studio.local or 10.0.0.24)…"
                      />
                      <button
                        type="button"
                        className="hz-settings-btn"
                        disabled={!newMachineHost.trim()}
                        onClick={addCustomMachine}
                      >
                        Add machine
                      </button>
                    </div>
                  </section>
                </div>
              ) : null}

              {/* ==================== 12. ACCOUNT & KMS ==================== */}
              {section === 'account' ? (
                <div className="hz-settings-stack">
                  <section className="hz-settings-card">
                    <h3 className="hz-settings-card-title">Account &amp; Hanzo Cloud KMS</h3>
                    <p className="hz-settings-card-desc">
                      {isAuthenticated
                        ? 'Signed in via Hanzo IAM. Secrets and provider keys sync through Hanzo Cloud KMS (never macOS Keychain).'
                        : 'Running locally without login. Sign in via Hanzo IAM to sync threads, devices, credits, and Cloud KMS secrets.'}
                    </p>

                    <div className="hz-settings-list">
                      <div className="hz-settings-list-row">
                        <div>
                          <div className="hz-settings-row-title">Identity</div>
                          <div className="hz-settings-row-desc">
                            {isAuthenticated
                              ? user?.email || user?.name || 'Authenticated Hanzo IAM session'
                              : 'Local guest session'}
                          </div>
                        </div>
                        <span className="hz-settings-badge">{isAuthenticated ? 'Signed in' : 'Local'}</span>
                      </div>

                      <div className="hz-settings-list-row">
                        <div>
                          <div className="hz-settings-row-title">Organization</div>
                          <div className="hz-settings-row-desc">
                            {user?.organization || (isAuthenticated ? 'Personal workspace' : 'Local device')}
                          </div>
                        </div>
                        <span className="hz-settings-badge">KMS-backed</span>
                      </div>
                    </div>

                    <div className="hz-settings-btn-row" style={{ marginTop: 12 }}>
                      {isAuthenticated ? (
                        <>
                          <button
                            type="button"
                            className="hz-settings-btn is-primary"
                            onClick={() => void openUrl(`${siteUrl}/settings`)}
                          >
                            Open Cloud Settings <ExternalLink size={12} />
                          </button>
                          <button
                            type="button"
                            className="hz-settings-btn"
                            onClick={() => void openUrl(`${siteUrl}/settings/usage`)}
                          >
                            Credits &amp; Usage <ExternalLink size={12} />
                          </button>
                          <button
                            type="button"
                            className="hz-settings-btn"
                            onClick={() => void openUrl(`${siteUrl}/settings/billing`)}
                          >
                            Billing Portal <ExternalLink size={12} />
                          </button>
                          {onSignOut ? (
                            <button type="button" className="hz-settings-btn is-danger" onClick={onSignOut}>
                              Sign out
                            </button>
                          ) : null}
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="hz-settings-btn is-primary"
                            onClick={onSignIn}
                          >
                            Sign in to Hanzo Cloud
                          </button>
                          <button
                            type="button"
                            className="hz-settings-btn"
                            onClick={() => void openUrl(`${siteUrl}/settings/billing`)}
                          >
                            Plans &amp; Billing <ExternalLink size={12} />
                          </button>
                        </>
                      )}
                    </div>
                  </section>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
