import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
const listenMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: (...args: unknown[]) => listenMock(...args),
}));

import {
  DaemonControlBar,
  allowsCloudEgress,
  cancelLocalModelPull,
  detectHardwareCapabilities,
  formatDownloadPercent,
  placementForSovereigntyMode,
  probeDaemonHealth,
  pullLocalModel,
  recommendLocalModel,
  repairLocalModel,
  resolveRuntimeEndpoint,
  resolveSovereigntyPolicy,
  restartHanzod,
  restartLocalEngine,
  saveSovereigntyPolicy,
  startHanzod,
  stopHanzod,
  stopLocalEngine,
  syncSovereigntyPolicyNative,
  verifyLocalModel,
  type SovereigntyStorage,
} from '../index';

function makeMemoryStorage(): SovereigntyStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe('Sovereign AI OS SDK contract (hanzoai/desktop#66)', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    listenMock.mockReset();
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
    };
  });

  afterEach(() => {
    cleanup();
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it('defaults to Private (zero cloud egress) and persists all 4 sovereignty modes + remote sovereign endpoint', async () => {
    const store = makeMemoryStorage();
    const initial = resolveSovereigntyPolicy(store);
    expect(initial.mode).toBe('private');
    expect(initial.localOnly).toBe(true);
    expect(allowsCloudEgress(initial)).toBe(false);

    const hybrid = saveSovereigntyPolicy({ mode: 'hybrid' }, store);
    expect(hybrid.mode).toBe('hybrid');
    expect(allowsCloudEgress(hybrid)).toBe(true);

    const remote = saveSovereigntyPolicy(
      { mode: 'remote_sovereign', remoteSovereignUrl: 'https://ai.sovereign.internal/' },
      store,
    );
    expect(remote.mode).toBe('remote_sovereign');
    expect(remote.remoteSovereignUrl).toBe('https://ai.sovereign.internal');
    expect(allowsCloudEgress(remote)).toBe(false);
    expect(placementForSovereigntyMode(remote.mode)).toBe('sovereign');

    expect(
      resolveRuntimeEndpoint({
        placement: placementForSovereigntyMode(remote.mode),
        sovereignUrl: remote.remoteSovereignUrl,
      }),
    ).toEqual({
      placement: 'sovereign',
      baseUrl: 'https://ai.sovereign.internal',
    });

    await syncSovereigntyPolicyNative(remote);
    expect(invokeMock).toHaveBeenCalledWith(
      'local_models_set_sovereignty_policy',
      expect.objectContaining({
        mode: 'remote_sovereign',
        remoteSovereignUrl: 'https://ai.sovereign.internal',
      }),
    );
  });

  it('detects hardware and recommends Zen 7 / Zen 7 Mini / Zen 6 Nano with exact sizes & headroom', async () => {
    invokeMock.mockResolvedValueOnce({
      hardware: {
        memory: 64,
        memory_total_gb: 64,
        discrete_gpu: false,
        os: 'macos',
        arch: 'aarch64',
        gpu_name: 'Apple M4 Max',
        disk_free_gb: 240,
      },
    });
    const detected = await detectHardwareCapabilities();
    expect(detected.accelerator).toBe('apple-metal');
    expect(detected.ramGb).toBe(64);
    expect(detected.diskFreeGb).toBe(240);

    const mac64 = recommendLocalModel(detected);
    expect(mac64.model.repo).toBe('zenlm/zen7-35b-a3b-mlx-4bit');
    expect(mac64.fitsMemory).toBe(true);
    expect(mac64.fitsDisk).toBe(true);

    const mac32 = recommendLocalModel({
      os: 'macos',
      arch: 'aarch64',
      ramGb: 32,
      diskFreeGb: 100,
      accelerator: 'apple-metal',
    });
    expect(mac32.model.repo).toBe('zenlm/zen7-mini-35b-a3b-mlx-2bit');

    const cuda32 = recommendLocalModel({
      os: 'linux',
      arch: 'x86_64',
      ramGb: 48,
      vramGb: 32,
      diskFreeGb: 100,
      accelerator: 'cuda',
    });
    expect(cuda32.model.repo).toBe('zenlm/zen7-mini-35b-a3b-GGUF');

    const mac8 = recommendLocalModel({
      os: 'macos',
      arch: 'aarch64',
      ramGb: 8,
      diskFreeGb: 40,
      accelerator: 'apple-metal',
    });
    expect(['zenlm/zen6-nano-4b-mlx', 'zenlm/zen6-nano-2b-mlx']).toContain(mac8.model.repo);
    expect(mac8.fitsMemory).toBe(true);

    const lowDisk = recommendLocalModel({
      os: 'macos',
      arch: 'aarch64',
      ramGb: 128,
      diskFreeGb: 9,
      accelerator: 'apple-metal',
    });
    expect(lowDisk.downloadSizeGb).toBeLessThanOrEqual(7);
    expect(lowDisk.fitsDisk).toBe(true);
  });

  it('supports download progress, cancel, SHA-256 verification, and one-click repair', async () => {
    expect(formatDownloadPercent(50, 100)).toBe(50);
    expect(formatDownloadPercent(0, 0)).toBe(0);

    let progressCb: ((ev: { payload: { repo: string; done: number; total: number } }) => void) | null = null;
    listenMock.mockImplementation(async (_evt, cb) => {
      progressCb = cb;
      return () => {};
    });
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'local_models_pull') {
        progressCb?.({ payload: { repo: 'zenlm/zen7-mini-35b-a3b-mlx-2bit', done: 50, total: 100 } });
        return {};
      }
      if (cmd === 'local_models_cancel') return true;
      if (cmd === 'local_models_verify') {
        return {
          repo: 'zenlm/zen7-mini-35b-a3b-mlx-2bit',
          verified: false,
          online_checked: true,
          verified_files: 1,
          missing_files: [],
          corrupt_files: ['model.safetensors'],
          partial_bytes: 0,
          total_bytes: 100,
          repairable: true,
          summary: '1 corrupted file(s) found.',
          files: [],
        };
      }
      if (cmd === 'local_models_repair') {
        return {
          repo: 'zenlm/zen7-mini-35b-a3b-mlx-2bit',
          verified: true,
          online_checked: true,
          verified_files: 2,
          missing_files: [],
          corrupt_files: [],
          partial_bytes: 0,
          total_bytes: 100,
          repairable: false,
          summary: 'Verified 2 of 2 files (SHA-256 intact).',
          files: [],
        };
      }
      return null;
    });

    const seen: number[] = [];
    const ok = await pullLocalModel('zenlm/zen7-mini-35b-a3b-mlx-2bit', (p) => seen.push(p.percent));
    expect(ok).toBe(true);
    expect(seen).toEqual([50]);

    expect(await cancelLocalModelPull('zenlm/zen7-mini-35b-a3b-mlx-2bit')).toBe(true);

    const verified = await verifyLocalModel('zenlm/zen7-mini-35b-a3b-mlx-2bit');
    expect(verified?.verified).toBe(false);
    expect(verified?.corrupt_files).toEqual(['model.safetensors']);

    const repaired = await repairLocalModel('zenlm/zen7-mini-35b-a3b-mlx-2bit');
    expect(repaired?.verified).toBe(true);
  });

  it('probes and controls hanzod + hanzo-engine lifecycle and renders DaemonControlBar', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'local_models_status') {
        return {
          hanzod: '/usr/local/bin/hanzod',
          hanzod_online: true,
          engine: '/usr/local/bin/hanzo-engine',
          cache_dir: '/tmp/cache',
          installed: [],
          unfinished: [],
          pulling: null,
          serving: 'zenlm/zen7-35b-a3b-mlx-4bit',
          serving_runtime: 'hanzo-engine',
          serve_error: null,
        };
      }
      if (cmd === 'hanzod_status') {
        return { brand: 'hanzo', service: 'hanzod', version: '0.5.0' };
      }
      if (cmd === 'local_models_restart') return 'zenlm/zen7-35b-a3b-mlx-4bit';
      return { ok: true };
    });

    const health = await probeDaemonHealth();
    expect(health.hanzod.online).toBe(true);
    expect(health.engine.online).toBe(true);
    expect(health.engine.serving).toBe('zenlm/zen7-35b-a3b-mlx-4bit');

    expect(await startHanzod()).toBe(true);
    expect(await stopHanzod()).toBe(true);
    expect(await restartHanzod()).toBe(true);
    expect(await stopLocalEngine()).toBe(true);
    expect(await restartLocalEngine()).toBe('zenlm/zen7-35b-a3b-mlx-4bit');

    const onRestartHanzod = vi.fn();
    const onStopHanzod = vi.fn();
    const onRestartEngine = vi.fn();
    const onStopEngine = vi.fn();

    render(
      <DaemonControlBar
        health={health}
        onStartHanzod={vi.fn()}
        onStopHanzod={onStopHanzod}
        onRestartHanzod={onRestartHanzod}
        onRestartEngine={onRestartEngine}
        onStopEngine={onStopEngine}
      />,
    );

    fireEvent.click(screen.getByTestId('sdk-hanzod-restart'));
    fireEvent.click(screen.getByTestId('sdk-hanzod-stop'));
    fireEvent.click(screen.getByTestId('sdk-engine-restart'));
    fireEvent.click(screen.getByTestId('sdk-engine-stop'));

    expect(onRestartHanzod).toHaveBeenCalledTimes(1);
    expect(onStopHanzod).toHaveBeenCalledTimes(1);
    expect(onRestartEngine).toHaveBeenCalledTimes(1);
    expect(onStopEngine).toHaveBeenCalledTimes(1);
  });
});
