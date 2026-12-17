import { isTauriAvailable, safeInvoke } from './runtime';
import type { PlacementPolicy } from './local-engine';

/**
 * Sovereign AI OS 4-mode privacy/execution policy and hardware-aware
 * local model auto-selection contract (`hanzoai/desktop#66`).
 */

export type SovereigntyMode = 'private' | 'hybrid' | 'cloud' | 'remote_sovereign';

export interface SovereigntyPolicy {
  mode: SovereigntyMode;
  localOnly: boolean;
  disableTelemetry: boolean;
  researchOptIn: boolean;
  remoteSovereignUrl?: string;
  explicitOptIn: boolean;
}

export interface SovereigntyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const SOVEREIGNTY_STORAGE_KEY = 'hanzo.privacy.sovereigntyPolicy.v1';

export const DEFAULT_SOVEREIGNTY_POLICY: SovereigntyPolicy = {
  mode: 'private',
  localOnly: true,
  disableTelemetry: true,
  researchOptIn: false,
  explicitOptIn: false,
};

export interface SovereigntyModeDescription {
  mode: SovereigntyMode;
  placement: PlacementPolicy;
  label: string;
  requiresSignIn: boolean;
  allowsCloudEgress: boolean;
  summary: string;
}

export const SOVEREIGNTY_MODE_DESCRIPTIONS: readonly SovereigntyModeDescription[] = [
  {
    mode: 'private',
    placement: 'private',
    label: 'Private (Local Only)',
    requiresSignIn: false,
    allowsCloudEgress: false,
    summary: 'Default without cloud sign-in. Inference and history stay strictly on this computer.',
  },
  {
    mode: 'hybrid',
    placement: 'hybrid',
    label: 'Hybrid',
    requiresSignIn: false,
    allowsCloudEgress: true,
    summary: 'Local models first with explicit opt-in to Hanzo Cloud models.',
  },
  {
    mode: 'cloud',
    placement: 'cloud',
    label: 'Cloud',
    requiresSignIn: true,
    allowsCloudEgress: true,
    summary: 'Signed-in Hanzo Cloud models and synced multi-device history.',
  },
  {
    mode: 'remote_sovereign',
    placement: 'sovereign',
    label: 'Remote Sovereign',
    requiresSignIn: false,
    allowsCloudEgress: false,
    summary: 'Explicit opt-in to your self-hosted or VPC sovereign endpoint with zero Hanzo Cloud egress.',
  },
];

export function isSovereigntyMode(value: unknown): value is SovereigntyMode {
  return (
    value === 'private' ||
    value === 'hybrid' ||
    value === 'cloud' ||
    value === 'remote_sovereign'
  );
}

export function placementForSovereigntyMode(mode: SovereigntyMode): PlacementPolicy {
  if (mode === 'remote_sovereign') return 'sovereign';
  return mode;
}

export function allowsCloudEgress(policy: Pick<SovereigntyPolicy, 'mode' | 'localOnly'>): boolean {
  return (policy.mode === 'hybrid' || policy.mode === 'cloud') && !policy.localOnly;
}

export function normalizeSovereigntyPolicy(
  input?: Partial<SovereigntyPolicy> | null,
): SovereigntyPolicy {
  const mode: SovereigntyMode = isSovereigntyMode(input?.mode) ? input.mode : 'private';
  const disableTelemetry = input?.disableTelemetry ?? true;
  const cleanUrl =
    typeof input?.remoteSovereignUrl === 'string' && input.remoteSovereignUrl.trim().length > 0
      ? input.remoteSovereignUrl.trim().replace(/\/+$/, '')
      : undefined;

  if (mode === 'private') {
    return {
      mode: 'private',
      localOnly: true,
      disableTelemetry,
      researchOptIn: false,
      explicitOptIn: Boolean(input?.explicitOptIn),
    };
  }
  if (mode === 'remote_sovereign') {
    return {
      mode: 'remote_sovereign',
      localOnly: false,
      disableTelemetry,
      researchOptIn: false,
      ...(cleanUrl ? { remoteSovereignUrl: cleanUrl } : {}),
      explicitOptIn: Boolean(input?.explicitOptIn),
    };
  }
  return {
    mode,
    localOnly: false,
    disableTelemetry,
    researchOptIn: Boolean(input?.researchOptIn),
    explicitOptIn: Boolean(input?.explicitOptIn),
  };
}

function defaultStorage(): SovereigntyStorage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
  } catch {
    // restricted storage
  }
  return null;
}

export function resolveSovereigntyPolicy(
  storage: SovereigntyStorage | null = defaultStorage(),
): SovereigntyPolicy {
  if (!storage) return { ...DEFAULT_SOVEREIGNTY_POLICY };
  try {
    const raw = storage.getItem(SOVEREIGNTY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SOVEREIGNTY_POLICY };
    const parsed = JSON.parse(raw) as Partial<SovereigntyPolicy>;
    return normalizeSovereigntyPolicy(parsed);
  } catch {
    return { ...DEFAULT_SOVEREIGNTY_POLICY };
  }
}

export function saveSovereigntyPolicy(
  patch: Partial<SovereigntyPolicy>,
  storage: SovereigntyStorage | null = defaultStorage(),
): SovereigntyPolicy {
  const current = resolveSovereigntyPolicy(storage);
  const next = normalizeSovereigntyPolicy({
    ...current,
    ...patch,
    explicitOptIn: patch.explicitOptIn ?? true,
  });
  if (storage) {
    storage.setItem(SOVEREIGNTY_STORAGE_KEY, JSON.stringify(next));
    storage.setItem('hanzo.privacy.mode', next.mode);
    storage.setItem('hanzo.privacy.localOnly', String(next.localOnly));
  }
  return next;
}

/**
 * Syncs the sovereignty policy to native Rust (`~/.hanzo/sovereignty-policy.json` +
 * `~/.hanzo/privacy-policy.json`) when running inside a Tauri webview.
 */
export async function syncSovereigntyPolicyNative(
  policy: SovereigntyPolicy,
): Promise<SovereigntyPolicy> {
  const clean = normalizeSovereigntyPolicy(policy);
  if (isTauriAvailable()) {
    await safeInvoke('local_models_set_sovereignty_policy', {
      mode: clean.mode,
      disableTelemetry: clean.disableTelemetry,
      researchOptIn: clean.researchOptIn,
      remoteSovereignUrl: clean.remoteSovereignUrl ?? null,
      explicitOptIn: clean.explicitOptIn,
    });
  }
  return clean;
}

export type AcceleratorType = 'apple-metal' | 'cuda' | 'rocm' | 'cpu';

export interface HardwareCapabilities {
  os: string;
  arch: string;
  ramGb: number;
  vramGb?: number;
  diskFreeGb?: number;
  accelerator: AcceleratorType;
  gpuName?: string;
}

export interface LocalModelCandidate {
  id: string;
  title: string;
  repo: string;
  format: 'mlx' | 'gguf';
  quant: string;
  downloadBytes: number;
  runtimeMemoryGb: number;
  minRamGb: number;
  rank: number;
}

export const STARTER_LOCAL_MODELS: readonly LocalModelCandidate[] = [
  {
    id: 'zen7',
    title: 'Zen 7 35B A3B (MLX 4-bit)',
    repo: 'zenlm/zen7-35b-a3b-mlx-4bit',
    format: 'mlx',
    quant: '4-bit',
    downloadBytes: 31_501_844_786,
    runtimeMemoryGb: 36.5,
    minRamGb: 64,
    rank: 100,
  },
  {
    id: 'zen7',
    title: 'Zen 7 35B A3B (GGUF Q4_K_M)',
    repo: 'zenlm/zen7-35b-a3b-GGUF',
    format: 'gguf',
    quant: 'Q4_K_M',
    downloadBytes: 43_744_850_432,
    runtimeMemoryGb: 48.0,
    minRamGb: 64,
    rank: 98,
  },
  {
    id: 'zen7-mini',
    title: 'Zen 7 Mini 35B A3B (MLX 2-bit)',
    repo: 'zenlm/zen7-mini-35b-a3b-mlx-2bit',
    format: 'mlx',
    quant: '2-bit',
    downloadBytes: 17_725_554_139,
    runtimeMemoryGb: 21.5,
    minRamGb: 24,
    rank: 88,
  },
  {
    id: 'zen7-mini',
    title: 'Zen 7 Mini 35B A3B (GGUF PQ2_0)',
    repo: 'zenlm/zen7-mini-35b-a3b-GGUF',
    format: 'gguf',
    quant: 'PQ2_0',
    downloadBytes: 26_500_000_000,
    runtimeMemoryGb: 29.0,
    minRamGb: 32,
    rank: 85,
  },
  {
    id: 'zen6-nano-9b',
    title: 'Zen 6 Nano 9B (MLX 4-bit)',
    repo: 'zenlm/zen6-nano-9b-mlx',
    format: 'mlx',
    quant: '4-bit',
    downloadBytes: 5_600_000_000,
    runtimeMemoryGb: 7.5,
    minRamGb: 16,
    rank: 72,
  },
  {
    id: 'zen6-nano-4b',
    title: 'Zen 6 Nano 4B (MLX 4-bit)',
    repo: 'zenlm/zen6-nano-4b-mlx',
    format: 'mlx',
    quant: '4-bit',
    downloadBytes: 2_800_000_000,
    runtimeMemoryGb: 4.0,
    minRamGb: 8,
    rank: 62,
  },
  {
    id: 'zen6-flash',
    title: 'Zen 6 Flash (GGUF Q4_K_M)',
    repo: 'zenlm/zen6-gguf',
    format: 'gguf',
    quant: 'Q4_K_M',
    downloadBytes: 2_800_000_000,
    runtimeMemoryGb: 4.2,
    minRamGb: 8,
    rank: 60,
  },
  {
    id: 'zen6-nano-2b',
    title: 'Zen 6 Nano 2B (MLX 4-bit)',
    repo: 'zenlm/zen6-nano-2b-mlx',
    format: 'mlx',
    quant: '4-bit',
    downloadBytes: 1_600_000_000,
    runtimeMemoryGb: 2.5,
    minRamGb: 8,
    rank: 50,
  },
];

export interface HardwareModelRecommendation {
  hardware: HardwareCapabilities;
  model: LocalModelCandidate;
  downloadSizeGb: number;
  runtimeMemoryGb: number;
  memoryHeadroomGb: number;
  diskHeadroomGb: number | null;
  fitsMemory: boolean;
  fitsDisk: boolean;
  reason: string;
}

const DISK_OS_RESERVE_GB = 2.0;

function osHeadroomGb(ramGb: number): number {
  if (ramGb >= 32) return Math.max(6, Number((ramGb * 0.2).toFixed(1)));
  if (ramGb >= 16) return Math.max(3.5, Number((ramGb * 0.22).toFixed(1)));
  return Math.max(2.0, Number((ramGb * 0.25).toFixed(1)));
}

/**
 * Queries native Tauri hardware summary when available, or infers safe defaults.
 */
export async function detectHardwareCapabilities(): Promise<HardwareCapabilities> {
  if (isTauriAvailable()) {
    const res = await safeInvoke<{
      hardware?: {
        memory?: number;
        memory_total_gb?: number;
        discrete_gpu?: boolean;
        os?: string;
        arch?: string;
        gpu_name?: string | null;
        disk_free_gb?: number | null;
      };
    }>('hardware_get_summary');
    const h = res?.hardware;
    if (h) {
      const os = (h.os || 'darwin').toLowerCase();
      const arch = (h.arch || 'aarch64').toLowerCase();
      const gpu = (h.gpu_name || '').toLowerCase();
      const accelerator: AcceleratorType =
        (os.includes('mac') || os.includes('darwin')) && !arch.includes('x86')
          ? 'apple-metal'
          : gpu.includes('nvidia') || gpu.includes('cuda') || gpu.includes('gb10')
            ? 'cuda'
            : gpu.includes('amd') || gpu.includes('radeon')
              ? 'rocm'
              : 'cpu';
      return {
        os,
        arch,
        ramGb: Math.max(8, Math.round(h.memory_total_gb || h.memory || 16)),
        ...(h.discrete_gpu && h.memory ? { vramGb: h.memory } : {}),
        ...(typeof h.disk_free_gb === 'number' ? { diskFreeGb: h.disk_free_gb } : {}),
        accelerator,
        ...(h.gpu_name ? { gpuName: h.gpu_name } : {}),
      };
    }
  }
  const platform =
    typeof navigator !== 'undefined' ? (navigator.platform || 'darwin').toLowerCase() : 'darwin';
  const isMac = platform.includes('mac') || platform.includes('darwin');
  return {
    os: isMac ? 'macos' : platform,
    arch: isMac ? 'aarch64' : 'x86_64',
    ramGb: 16,
    accelerator: isMac ? 'apple-metal' : 'cpu',
  };
}

/**
 * Recommends the best-fitting local Zen model for detected hardware with
 * exact download size, runtime memory, and remaining memory/disk headroom.
 */
export function recommendLocalModel(hardware: HardwareCapabilities): HardwareModelRecommendation {
  const usableRamGb =
    hardware.accelerator === 'apple-metal'
      ? Math.max(1, hardware.ramGb - osHeadroomGb(hardware.ramGb))
      : hardware.vramGb && hardware.vramGb > 0
        ? Math.max(hardware.vramGb * 0.9, hardware.ramGb - osHeadroomGb(hardware.ramGb))
        : Math.max(1, hardware.ramGb - osHeadroomGb(hardware.ramGb));

  const scored = STARTER_LOCAL_MODELS.filter(
    (m) => m.format !== 'mlx' || hardware.accelerator === 'apple-metal',
  ).map((model) => {
    const downloadSizeGb = Number((model.downloadBytes / 1e9).toFixed(1));
    const memoryHeadroomGb = Number((usableRamGb - model.runtimeMemoryGb).toFixed(1));
    const diskHeadroomGb =
      typeof hardware.diskFreeGb === 'number' && Number.isFinite(hardware.diskFreeGb)
        ? Number((hardware.diskFreeGb - downloadSizeGb - DISK_OS_RESERVE_GB).toFixed(1))
        : null;
    const fitsMemory = memoryHeadroomGb >= 0 && hardware.ramGb >= model.minRamGb;
    const fitsDisk = diskHeadroomGb === null || diskHeadroomGb >= 0;
    const formatBonus =
      hardware.accelerator === 'apple-metal'
        ? model.format === 'mlx'
          ? 12
          : 4
        : model.format === 'gguf'
          ? 12
          : 0;
    const score = (fitsMemory ? 500 : -500) + (fitsDisk ? 300 : -400) + model.rank + formatBonus;
    return {
      model,
      downloadSizeGb,
      memoryHeadroomGb,
      diskHeadroomGb,
      fitsMemory,
      fitsDisk,
      score,
    };
  });

  scored.sort((a, b) => b.score - a.score || a.downloadSizeGb - b.downloadSizeGb);
  const best = scored[0]!;
  const reason =
    best.fitsMemory && best.fitsDisk
      ? `${best.model.title} (${best.downloadSizeGb.toFixed(1)} GB download) fits ${hardware.ramGb} GB RAM with ~${Math.max(0, best.memoryHeadroomGb).toFixed(1)} GB headroom.`
      : !best.fitsDisk
        ? `Free disk space is tight (${hardware.diskFreeGb?.toFixed(1)} GB free); needs ${best.downloadSizeGb.toFixed(1)} GB plus ${DISK_OS_RESERVE_GB.toFixed(0)} GB OS reserve.`
        : `Lightest compatible model for ${hardware.ramGb} GB system (${best.downloadSizeGb.toFixed(1)} GB).`;

  return {
    hardware,
    model: best.model,
    downloadSizeGb: best.downloadSizeGb,
    runtimeMemoryGb: best.model.runtimeMemoryGb,
    memoryHeadroomGb: best.memoryHeadroomGb,
    diskHeadroomGb: best.diskHeadroomGb,
    fitsMemory: best.fitsMemory,
    fitsDisk: best.fitsDisk,
    reason,
  };
}
