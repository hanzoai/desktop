// SPDX-License-Identifier: Apache-2.0
import { CANONICAL_9_CHAINS, FALLBACK_PLUGIN_CATALOG } from './catalog';
import type {
  ChainBrand,
  ChainEnvironment,
  ChainKey,
  ChainRuntimeStatus,
  HardwareReadiness,
  NodePlugin,
  PoaiMineStatus,
  StewardChainStatus,
  UnifiedNodeSnapshot,
  ValidatorStakeRecord,
} from './types';

export const DEFAULT_DAEMON_URL = 'http://127.0.0.1:3690';
export const DEFAULT_RPC_URL = 'http://127.0.0.1:19630';

const PLUGIN_STORAGE_KEY = 'hanzo.node.plugins.v1';
const STAKE_STORAGE_KEY = 'hanzo.node.stakes.v1';
const MINE_STORAGE_KEY = 'hanzo.node.mine.v1';

export interface UnifiedNodeClientOptions {
  daemonUrl?: string;
  rpcUrl?: string;
  bearerToken?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface StoredPluginOverride {
  installed: boolean;
  enabled: boolean;
}

function safeStorageGet(key: string): string | null {
  try {
    return typeof window !== 'undefined' && window.localStorage
      ? window.localStorage.getItem(key)
      : null;
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota or restricted webview errors
  }
}

export function readStoredPluginOverrides(): Record<string, StoredPluginOverride> {
  const raw = safeStorageGet(PLUGIN_STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeStoredPluginOverride(
  pluginId: string,
  override: StoredPluginOverride,
): void {
  const current = readStoredPluginOverrides();
  current[pluginId] = override;
  safeStorageSet(PLUGIN_STORAGE_KEY, JSON.stringify(current));
}

export function readStakeRecords(): Record<ChainKey, ValidatorStakeRecord> {
  const raw = safeStorageGet(STAKE_STORAGE_KEY);
  if (!raw) return {} as Record<ChainKey, ValidatorStakeRecord>;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<ChainKey, ValidatorStakeRecord>)
      : ({} as Record<ChainKey, ValidatorStakeRecord>);
  } catch {
    return {} as Record<ChainKey, ValidatorStakeRecord>;
  }
}

export function writeStakeRecord(record: ValidatorStakeRecord): Record<ChainKey, ValidatorStakeRecord> {
  const current = readStakeRecords();
  const key: ChainKey = `${record.brand}-${record.environment}`;
  current[key] = record;
  safeStorageSet(STAKE_STORAGE_KEY, JSON.stringify(current));
  return current;
}

function readStoredMineState(): Partial<PoaiMineStatus> | null {
  const raw = safeStorageGet(MINE_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredMineState(state: Partial<PoaiMineStatus>): void {
  safeStorageSet(MINE_STORAGE_KEY, JSON.stringify(state));
}

function resolveBearerToken(explicit?: string | null): string | null {
  if (explicit !== undefined) return explicit;
  return (
    safeStorageGet('hanzo_iam_access_token') ||
    safeStorageGet('hanzo.node.token') ||
    null
  );
}

async function fetchJson<T>(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; data: T | null; latencyMs: number }> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      ...init,
      signal: init.signal ?? controller.signal,
    });
    const latencyMs = Date.now() - started;
    let data: T | null = null;
    try {
      data = (await res.json()) as T;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data, latencyMs };
  } catch {
    return { ok: false, status: 0, data: null, latencyMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

function authHeaders(token: string | null, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

function parseHexNumber(hex: unknown): number | null {
  if (typeof hex !== 'string') return null;
  const cleaned = hex.startsWith('0x') || hex.startsWith('0X') ? hex.slice(2) : hex;
  if (!cleaned) return null;
  const n = Number.parseInt(cleaned, 16);
  return Number.isFinite(n) ? n : null;
}

export async function probeNineChains(
  opts: UnifiedNodeClientOptions = {},
): Promise<{
  rpcOnline: boolean;
  rpcVersion: string | null;
  rpcMode: string | null;
  chains: ChainRuntimeStatus[];
}> {
  const rpcUrl = (opts.rpcUrl ?? DEFAULT_RPC_URL).replace(/\/+$/, '');
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = opts.timeoutMs ?? 2500;
  const stakes = readStakeRecords();

  const rootRes = await fetchJson<{
    ready?: boolean;
    mode?: string;
    version?: string;
    chains?: Record<string, string>;
  }>(`${rpcUrl}/`, { method: 'GET' }, fetchImpl, timeoutMs);

  const rpcOnline = rootRes.ok && Boolean(rootRes.data);
  const rpcVersion = rootRes.data?.version ?? null;
  const rpcMode = rootRes.data?.mode ?? null;
  const advertisedChains = rootRes.data?.chains ?? {};

  const chains = await Promise.all(
    CANONICAL_9_CHAINS.map(async (spec): Promise<ChainRuntimeStatus> => {
      const stakeRec = stakes[spec.key];
      const validatorActive = Boolean(stakeRec?.validatorActive);
      const path = advertisedChains[spec.rpcAlias] ?? spec.rpcPath;

      if (!rpcOnline) {
        return {
          spec,
          online: false,
          blockHeight: null,
          reportedChainId: null,
          version: null,
          latencyMs: null,
          validatorActive,
          error: 'Unified :19630 RPC offline',
        };
      }

      const [blockRes, chainIdRes] = await Promise.all([
        fetchJson<{ result?: string; error?: { message?: string } }>(
          `${rpcUrl}${path}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'eth_blockNumber',
              params: [],
            }),
          },
          fetchImpl,
          timeoutMs,
        ),
        fetchJson<{ result?: string }>(
          `${rpcUrl}${path}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 2,
              method: 'eth_chainId',
              params: [],
            }),
          },
          fetchImpl,
          timeoutMs,
        ),
      ]);

      const blockHeight = parseHexNumber(blockRes.data?.result);
      const reportedChainId = parseHexNumber(chainIdRes.data?.result);
      const online = blockRes.ok && blockHeight !== null;

      return {
        spec,
        online,
        blockHeight,
        reportedChainId,
        version: rpcVersion,
        latencyMs: blockRes.latencyMs,
        validatorActive,
        error: online
          ? null
          : blockRes.data?.error?.message ?? `RPC unavailable (${blockRes.status || 'unreachable'})`,
      };
    }),
  );

  return { rpcOnline, rpcVersion, rpcMode, chains };
}

export async function fetchUnifiedNodeSnapshot(
  opts: UnifiedNodeClientOptions = {},
): Promise<UnifiedNodeSnapshot> {
  const daemonUrl = (opts.daemonUrl ?? DEFAULT_DAEMON_URL).replace(/\/+$/, '');
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = opts.timeoutMs ?? 2500;
  const token = resolveBearerToken(opts.bearerToken);

  const [
    nodeRes,
    workerRes,
    teeRes,
    appsRes,
    pluginsRes,
    mineRes,
    chainRes,
    nineChains,
  ] = await Promise.all([
    fetchJson<{
      version?: string;
      capabilities?: Record<string, unknown>;
      routes?: Array<{ prefix: string; name: string; running: boolean }>;
      confidential_compute?: { tier?: string; attestation_ready?: boolean };
    }>(`${daemonUrl}/v1/node`, { method: 'GET' }, fetchImpl, timeoutMs),
    fetchJson<{
      cpu_model?: string;
      cpus?: number;
      gpus?: Array<{ name?: string; arch?: string; memoryTotal?: string }>;
      backends?: string[];
      gpu_util_pct?: number;
      engine?: { active_model?: string | null; port?: number | null; running?: boolean };
    }>(`${daemonUrl}/v1/node/worker`, { method: 'GET' }, fetchImpl, timeoutMs),
    fetchJson<{
      tier?: string;
      attestation_ready?: boolean;
    }>(`${daemonUrl}/v1/node/tee`, { method: 'GET' }, fetchImpl, timeoutMs),
    fetchJson<{
      apps?: Array<{
        id: string;
        name?: string;
        description?: string;
        version?: string;
      }>;
    }>(`${daemonUrl}/v1/apps`, { method: 'GET' }, fetchImpl, timeoutMs),
    fetchJson<{
      plugins?: Array<{
        id: string;
        name?: string;
        description?: string;
        version?: string;
        installed?: boolean;
        enabled?: boolean;
        running?: boolean;
      }>;
    }>(`${daemonUrl}/v1/plugins`, { method: 'GET', headers: authHeaders(token) }, fetchImpl, timeoutMs),
    fetchJson<{
      active?: boolean;
      node_id?: string | null;
      network?: ChainEnvironment | null;
      attested?: boolean;
      public_key?: string | null;
      model?: string | null;
      max_concurrency?: number;
      since?: number | null;
      error?: string;
    }>(`${daemonUrl}/v1/node/mine`, { method: 'GET', headers: authHeaders(token) }, fetchImpl, timeoutMs),
    fetchJson<{
      enabled?: boolean;
      running?: boolean;
      network?: ChainEnvironment | null;
      version?: string | null;
      embedded?: boolean;
      height?: number | null;
      error?: string;
    }>(`${daemonUrl}/v1/chain`, { method: 'GET', headers: authHeaders(token) }, fetchImpl, timeoutMs),
    probeNineChains(opts),
  ]);

  const daemonOnline = nodeRes.ok && Boolean(nodeRes.data);
  const daemonRoutes = new Map<string, boolean>(
    (nodeRes.data?.routes ?? []).map((r) => [r.prefix, Boolean(r.running)]),
  );
  const daemonCapabilities = nodeRes.data?.capabilities ?? {};

  const hardware: HardwareReadiness = {
    cpuModel: workerRes.data?.cpu_model ?? null,
    cpus: workerRes.data?.cpus ?? 0,
    gpus: (workerRes.data?.gpus ?? []).map((g) => ({
      name: g.name ?? 'Local GPU',
      arch: g.arch,
      memoryTotal: g.memoryTotal,
    })),
    backends: workerRes.data?.backends ?? ['CPU'],
    gpuUtilPct:
      typeof workerRes.data?.gpu_util_pct === 'number'
        ? workerRes.data.gpu_util_pct
        : null,
    activeModel: workerRes.data?.engine?.active_model ?? null,
    engineRunning: Boolean(workerRes.data?.engine?.running),
    enginePort: workerRes.data?.engine?.port ?? null,
    teeTier:
      teeRes.data?.tier ??
      nodeRes.data?.confidential_compute?.tier ??
      'public',
    attestationReady: Boolean(
      teeRes.data?.attestation_ready ??
        nodeRes.data?.confidential_compute?.attestation_ready,
    ),
  };

  // Reconcile plugin catalog with live daemon routes, optional /v1/plugins, /v1/apps, and local overrides
  const overrides = readStoredPluginOverrides();
  const remotePluginMap = new Map(
    (pluginsRes.data?.plugins ?? []).map((p) => [p.id, p]),
  );

  const plugins: NodePlugin[] = FALLBACK_PLUGIN_CATALOG.map((entry) => {
    const remote = remotePluginMap.get(entry.id);
    const override = overrides[entry.id];
    const routeRunning = entry.daemonRoute
      ? daemonRoutes.get(entry.daemonRoute) === true
      : false;
    const capPresent = entry.daemonCapability
      ? Boolean(daemonCapabilities[entry.daemonCapability])
      : false;

    const daemonObserved = Boolean(remote) || (daemonOnline && (routeRunning || capPresent));
    const installed =
      override?.installed ??
      remote?.installed ??
      (daemonObserved || Boolean(entry.defaultInstalled));
    const enabled =
      override?.enabled ??
      remote?.enabled ??
      (daemonObserved ? true : Boolean(entry.defaultEnabled));
    const running =
      enabled &&
      (remote?.running ??
        (entry.id === 'hanzo-engine-native'
          ? hardware.engineRunning
          : routeRunning || (daemonObserved && installed)));

    return {
      ...entry,
      installed,
      enabled,
      running,
      source: daemonObserved ? 'daemon' : 'catalog',
      syncState: !daemonOnline
        ? 'offline'
        : override
          ? 'local-staged'
          : daemonObserved
            ? 'synced'
            : 'local-staged',
    };
  });

  // Append any custom apps discovered by GET /v1/apps not already in the catalog
  for (const app of appsRes.data?.apps ?? []) {
    if (!plugins.some((p) => p.id === app.id)) {
      const override = overrides[app.id];
      plugins.push({
        id: app.id,
        name: app.name ?? app.id,
        description: app.description ?? 'Discovered local hanzod app & MCP tool plugin.',
        version: app.version ?? '1.0.0',
        category: 'mcp-tools',
        language: 'WASM',
        protocol: 'MCP',
        runtimeArtifact: `/v1/apps/${app.id}/mcp`,
        daemonRoute: `/v1/apps/${app.id}`,
        brands: ['hanzo', 'lux', 'zoo'],
        capabilities: ['local-app', 'mcp-jsonrpc'],
        installed: override?.installed ?? true,
        enabled: override?.enabled ?? true,
        running: override ? override.enabled : true,
        source: 'daemon',
        syncState: override ? 'local-staged' : 'synced',
      });
    }
  }

  // Reconcile PoAI mining status (/v1/node/mine)
  const storedMine = readStoredMineState();
  let mine: PoaiMineStatus;
  if (mineRes.ok && mineRes.data) {
    mine = {
      active: Boolean(mineRes.data.active),
      node_id: mineRes.data.node_id ?? null,
      network: mineRes.data.network ?? null,
      attested: Boolean(mineRes.data.attested),
      public_key: mineRes.data.public_key ?? null,
      model: mineRes.data.model ?? hardware.activeModel,
      max_concurrency: mineRes.data.max_concurrency ?? 4,
      since: mineRes.data.since ?? null,
      receiptsCount: storedMine?.receiptsCount ?? 0,
      estimatedEarningsAi: storedMine?.estimatedEarningsAi ?? 0,
      syncState: 'daemon',
      error: null,
    };
  } else if (mineRes.status === 401) {
    mine = {
      active: Boolean(storedMine?.active),
      node_id: storedMine?.node_id ?? null,
      network: storedMine?.network ?? 'mainnet',
      attested: false,
      public_key: storedMine?.public_key ?? null,
      model: storedMine?.model ?? hardware.activeModel,
      max_concurrency: storedMine?.max_concurrency ?? 4,
      since: storedMine?.since ?? null,
      receiptsCount: storedMine?.receiptsCount ?? 0,
      estimatedEarningsAi: storedMine?.estimatedEarningsAi ?? 0,
      syncState: 'auth-required',
      error: 'Daemon requires IAM bearer token for /v1/node/mine; local toggle staged.',
    };
  } else {
    mine = {
      active: Boolean(storedMine?.active),
      node_id: storedMine?.node_id ?? null,
      network: storedMine?.network ?? 'mainnet',
      attested: false,
      public_key: storedMine?.public_key ?? null,
      model: storedMine?.model ?? hardware.activeModel,
      max_concurrency: storedMine?.max_concurrency ?? 4,
      since: storedMine?.since ?? null,
      receiptsCount: storedMine?.receiptsCount ?? 0,
      estimatedEarningsAi: storedMine?.estimatedEarningsAi ?? 0,
      syncState: daemonOnline ? 'local-staged' : 'offline',
      error: null,
    };
  }

  const steward: StewardChainStatus =
    chainRes.ok && chainRes.data
      ? {
          enabled: Boolean(chainRes.data.enabled),
          running: Boolean(chainRes.data.running),
          network: chainRes.data.network ?? null,
          version: chainRes.data.version ?? null,
          embedded: Boolean(chainRes.data.embedded),
          height: typeof chainRes.data.height === 'number' ? chainRes.data.height : null,
          syncState: 'daemon',
        }
      : {
          enabled: false,
          running: false,
          network: null,
          version: null,
          embedded: daemonCapabilities['chain'] === 'embedded',
          height: null,
          syncState:
            chainRes.status === 401
              ? 'auth-required'
              : daemonOnline
                ? 'local-staged'
                : 'offline',
        };

  return {
    daemonOnline,
    daemonVersion: nodeRes.data?.version ?? null,
    daemonCapabilities,
    rpcOnline: nineChains.rpcOnline,
    rpcVersion: nineChains.rpcVersion,
    rpcMode: nineChains.rpcMode,
    hardware,
    chains: nineChains.chains,
    mine,
    steward,
    plugins,
    lastUpdated: Date.now(),
  };
}

export async function setPluginState(
  pluginId: string,
  next: { installed: boolean; enabled: boolean },
  opts: UnifiedNodeClientOptions = {},
): Promise<{ ok: boolean; syncState: 'synced' | 'local-staged' | 'offline'; message: string }> {
  const daemonUrl = (opts.daemonUrl ?? DEFAULT_DAEMON_URL).replace(/\/+$/, '');
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = opts.timeoutMs ?? 2500;
  const token = resolveBearerToken(opts.bearerToken);

  writeStoredPluginOverride(pluginId, next);

  const method = !next.installed ? 'DELETE' : 'PUT';
  const res = await fetchJson<{ ok?: boolean; error?: string }>(
    `${daemonUrl}/v1/plugins/${encodeURIComponent(pluginId)}`,
    {
      method,
      headers: authHeaders(token, { 'Content-Type': 'application/json' }),
      body: method === 'PUT' ? JSON.stringify(next) : undefined,
    },
    fetchImpl,
    timeoutMs,
  );

  if (res.ok) {
    return {
      ok: true,
      syncState: 'synced',
      message: `${pluginId} ${next.enabled ? 'enabled' : next.installed ? 'installed' : 'removed'} on hanzod.`,
    };
  }
  if (res.status === 0) {
    return {
      ok: true,
      syncState: 'offline',
      message: `Daemon offline — staged ${pluginId} state locally.`,
    };
  }
  return {
    ok: true,
    syncState: 'local-staged',
    message:
      res.status === 401
        ? `Sign in to sync ${pluginId} with hanzod; staged locally.`
        : `Staged ${pluginId} locally (hanzod plugin registry returned ${res.status}).`,
  };
}

export interface StartPoaiParams {
  nodeId: string;
  network: ChainEnvironment;
  publicKey: string;
  maxConcurrency: number;
  model?: string | null;
  executionClasses?: string[];
}

export async function startPoaiMining(
  params: StartPoaiParams,
  opts: UnifiedNodeClientOptions = {},
): Promise<PoaiMineStatus> {
  const daemonUrl = (opts.daemonUrl ?? DEFAULT_DAEMON_URL).replace(/\/+$/, '');
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = opts.timeoutMs ?? 3000;
  const token = resolveBearerToken(opts.bearerToken);

  const payload = {
    node_id: params.nodeId,
    network: params.network,
    public_key: params.publicKey,
    max_concurrency: Math.max(1, Math.min(1024, params.maxConcurrency)),
    model: params.model || null,
    execution_classes: params.executionClasses ?? ['public'],
  };

  // Primary canonical route `/v1/node/mine` (routes.rs / mine.rs), with `/v1/mine` fallback
  let res = await fetchJson<Record<string, unknown>>(
    `${daemonUrl}/v1/node/mine`,
    {
      method: 'PUT',
      headers: authHeaders(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    fetchImpl,
    timeoutMs,
  );

  if (res.status === 404) {
    res = await fetchJson<Record<string, unknown>>(
      `${daemonUrl}/v1/mine`,
      {
        method: 'PUT',
        headers: authHeaders(token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      },
      fetchImpl,
      timeoutMs,
    );
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const next: PoaiMineStatus = {
    active: true,
    node_id: (res.data?.['node_id'] as string | undefined) ?? params.nodeId,
    network: (res.data?.['network'] as ChainEnvironment | undefined) ?? params.network,
    attested: Boolean(res.data?.['attested']),
    public_key: params.publicKey,
    model: params.model ?? null,
    max_concurrency: payload.max_concurrency,
    since: (res.data?.['since'] as number | undefined) ?? nowSec,
    receiptsCount: readStoredMineState()?.receiptsCount ?? 0,
    estimatedEarningsAi: readStoredMineState()?.estimatedEarningsAi ?? 0,
    syncState: res.ok
      ? 'daemon'
      : res.status === 401
        ? 'auth-required'
        : res.status === 0
          ? 'offline'
          : 'local-staged',
    error: res.ok
      ? null
      : res.status === 401
        ? 'Bearer token required on hanzod; PoAI worker staged locally.'
        : res.status === 0
          ? 'hanzod offline; PoAI worker staged locally.'
          : (res.data?.['error'] as string | undefined) ?? `Daemon returned ${res.status}`,
  };

  writeStoredMineState(next);
  return next;
}

export async function stopPoaiMining(
  opts: UnifiedNodeClientOptions = {},
): Promise<PoaiMineStatus> {
  const daemonUrl = (opts.daemonUrl ?? DEFAULT_DAEMON_URL).replace(/\/+$/, '');
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = opts.timeoutMs ?? 3000;
  const token = resolveBearerToken(opts.bearerToken);

  let res = await fetchJson<Record<string, unknown>>(
    `${daemonUrl}/v1/node/mine`,
    { method: 'DELETE', headers: authHeaders(token) },
    fetchImpl,
    timeoutMs,
  );
  if (res.status === 404) {
    res = await fetchJson<Record<string, unknown>>(
      `${daemonUrl}/v1/mine`,
      { method: 'DELETE', headers: authHeaders(token) },
      fetchImpl,
      timeoutMs,
    );
  }

  const next: PoaiMineStatus = {
    active: false,
    node_id: null,
    network: null,
    attested: false,
    public_key: null,
    model: null,
    max_concurrency: 4,
    since: null,
    receiptsCount: readStoredMineState()?.receiptsCount ?? 0,
    estimatedEarningsAi: readStoredMineState()?.estimatedEarningsAi ?? 0,
    syncState: res.ok
      ? 'daemon'
      : res.status === 401
        ? 'auth-required'
        : res.status === 0
          ? 'offline'
          : 'local-staged',
    error: null,
  };

  writeStoredMineState(next);
  return next;
}

export async function setValidatorActivation(
  brand: ChainBrand,
  environment: ChainEnvironment,
  enable: boolean,
  opts: UnifiedNodeClientOptions = {},
): Promise<{
  ok: boolean;
  active: boolean;
  syncState: 'daemon' | 'local-staged' | 'auth-required' | 'offline';
  message: string;
}> {
  const daemonUrl = (opts.daemonUrl ?? DEFAULT_DAEMON_URL).replace(/\/+$/, '');
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = opts.timeoutMs ?? 3000;
  const token = resolveBearerToken(opts.bearerToken);

  const key: ChainKey = `${brand}-${environment}`;
  const existing = readStakeRecords()[key];
  writeStakeRecord({
    brand,
    environment,
    walletAddress: existing?.walletAddress ?? '',
    mode: existing?.mode ?? 'validator',
    validatorNodeId: existing?.validatorNodeId ?? `${brand}-${environment}-node`,
    stakedAmount: existing?.stakedAmount ?? 0,
    validatorActive: enable,
    updatedAt: Date.now(),
  });

  const res = await fetchJson<{ error?: string; running?: boolean }>(
    `${daemonUrl}/v1/chain`,
    {
      method: enable ? 'PUT' : 'DELETE',
      headers: authHeaders(token, { 'Content-Type': 'application/json' }),
      body: enable ? JSON.stringify({ network: environment, brand }) : undefined,
    },
    fetchImpl,
    timeoutMs,
  );

  if (res.ok) {
    return {
      ok: true,
      active: enable,
      syncState: 'daemon',
      message: `${brand.toUpperCase()} ${environment} validator ${enable ? 'activated' : 'stopped'} via hanzod.`,
    };
  }
  if (res.status === 401) {
    return {
      ok: true,
      active: enable,
      syncState: 'auth-required',
      message: `${brand.toUpperCase()} ${environment} validator ${enable ? 'armed' : 'stopped'} locally (sign in to sync /v1/chain).`,
    };
  }
  if (res.status === 0) {
    return {
      ok: true,
      active: enable,
      syncState: 'offline',
      message: `Daemon offline — ${brand.toUpperCase()} ${environment} validator state saved locally.`,
    };
  }
  return {
    ok: true,
    active: enable,
    syncState: 'local-staged',
    message:
      res.data?.error ??
      `${brand.toUpperCase()} ${environment} validator state staged locally.`,
  };
}
