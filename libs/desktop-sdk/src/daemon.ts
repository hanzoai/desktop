import { DEFAULT_HANZOD_URL, DEFAULT_LOCAL_ENGINE_URL } from './local-engine';
import { getLocalModelsStatus } from './local-models';
import { isTauriAvailable, safeInvoke } from './runtime';

/**
 * Unified `hanzod` + `hanzo-engine` daemon lifecycle & live health contract
 * for `@hanzo/desktop-sdk` (`hanzoai/desktop#66`).
 */

export interface HanzodDaemonHealth {
  online: boolean;
  url: string;
  installed: boolean;
  brand?: string | null;
  service?: string | null;
  version?: string | null;
}

export interface LocalEngineDaemonHealth {
  online: boolean;
  url: string;
  installed: boolean;
  serving: string | null;
  servingModels: string[];
  runtime: string | null;
  error: string | null;
}

export interface DaemonHealthSnapshot {
  hanzod: HanzodDaemonHealth;
  engine: LocalEngineDaemonHealth;
  checkedAt: number;
}

async function httpOk(url: string, timeoutMs: number): Promise<boolean> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Probes live health of both `hanzod` (`127.0.0.1:3690`) and `hanzo-engine` (`127.0.0.1:36900`).
 * Uses native Tauri IPC when inside a desktop webview, with loopback HTTP probe fallback.
 */
export async function probeDaemonHealth(opts: {
  hanzodUrl?: string;
  engineUrl?: string;
  timeoutMs?: number;
} = {}): Promise<DaemonHealthSnapshot> {
  const hanzodUrl = (opts.hanzodUrl || DEFAULT_HANZOD_URL).replace(/\/+$/, '');
  const engineUrl = (opts.engineUrl || DEFAULT_LOCAL_ENGINE_URL).replace(/\/+$/, '');
  const timeoutMs = opts.timeoutMs ?? 1_500;

  if (isTauriAvailable()) {
    const [status, hzd] = await Promise.all([
      getLocalModelsStatus(),
      safeInvoke<{ brand?: string; service?: string; version?: string }>('hanzod_status'),
    ]);
    const hanzodOnline = Boolean(hzd || status?.hanzod_online);
    const engineOnline = Boolean(status?.serving);
    return {
      hanzod: {
        online: hanzodOnline,
        url: hanzodUrl,
        installed: Boolean(status?.hanzod || hanzodOnline),
        brand: hzd?.brand ?? null,
        service: hzd?.service ?? 'hanzod',
        version: hzd?.version ?? null,
      },
      engine: {
        online: engineOnline,
        url: engineUrl,
        installed: Boolean(status?.engine || status?.mlx_runtime || engineOnline),
        serving: status?.serving ?? null,
        servingModels: status?.serving_models ?? (status?.serving ? [status.serving] : []),
        runtime: status?.serving_runtime ?? null,
        error: status?.serve_error ?? null,
      },
      checkedAt: Date.now(),
    };
  }

  const [hzdOk, engOk] = await Promise.all([
    httpOk(`${hanzodUrl}/health`, timeoutMs).then((ok) =>
      ok ? true : httpOk(`${hanzodUrl}/v1/dev/health`, timeoutMs),
    ),
    httpOk(`${engineUrl}/health`, timeoutMs),
  ]);

  return {
    hanzod: {
      online: hzdOk,
      url: hanzodUrl,
      installed: hzdOk,
      service: 'hanzod',
    },
    engine: {
      online: engOk,
      url: engineUrl,
      installed: engOk,
      serving: null,
      servingModels: [],
      runtime: engOk ? 'hanzo-engine' : null,
      error: null,
    },
    checkedAt: Date.now(),
  };
}

export async function startHanzod(): Promise<boolean> {
  const res = await safeInvoke<unknown>('hanzod_start');
  return res !== null;
}

export async function stopHanzod(): Promise<boolean> {
  const res = await safeInvoke<unknown>('hanzod_stop');
  return res !== null;
}

export async function restartHanzod(): Promise<boolean> {
  const res = await safeInvoke<unknown>('hanzod_restart');
  return res !== null;
}

export async function startLocalEngine(
  repo: string,
  opts?: { port?: number; contextLength?: number },
): Promise<boolean> {
  const payload = opts
    ? {
        repo,
        opts: {
          ...(opts.port ? { port: opts.port } : {}),
          ...(opts.contextLength ? { context_length: opts.contextLength } : {}),
        },
      }
    : { repo };
  const res = await safeInvoke<unknown>('local_models_serve', payload);
  return res !== null;
}

export async function stopLocalEngine(): Promise<boolean> {
  const res = await safeInvoke<unknown>('local_models_stop');
  return res !== null;
}

export async function restartLocalEngine(): Promise<string | null> {
  return safeInvoke<string | null>('local_models_restart');
}
