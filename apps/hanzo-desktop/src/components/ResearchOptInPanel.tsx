import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FlaskConical,
  PauseCircle,
  Play,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SiAtHomeSection } from './SiAtHomeSection';

export const DEFAULT_HANZOD_API_URL = 'http://127.0.0.1:3690';

export const HIP_1350_NOTICE =
  'API key / local open weights only — personal subscriptions are never pooled.';

export const CONSENT_LABEL =
  'I confirm opting this machine into selected Hanzo Network pools with local resource caps';

export type SharePoolId =
  | 'open-research'
  | 'open-source'
  | 'free-network'
  | 'idle-resale'
  | 'intelligence-resale';

export interface SharePoolMeta {
  id: SharePoolId;
  label: string;
  description: string;
  badge: string;
}

export const SHARE_POOLS: ReadonlyArray<SharePoolMeta> = [
  {
    id: 'open-research',
    label: 'Open Research',
    description:
      'Open science replication, Hanzo Science (HIP-1403), and public 1→19 harness benchmarks.',
    badge: 'Public goods',
  },
  {
    id: 'open-source',
    label: 'Open Source',
    description:
      'Sandboxed builds, tests, and evaluations for public OSS repositories (HIP-1000).',
    badge: '20% OSS Fund',
  },
  {
    id: 'free-network',
    label: 'Free Network',
    description:
      'Community capacity powering free-tier inference and sandboxes for students and builders.',
    badge: 'Community',
  },
  {
    id: 'idle-resale',
    label: 'Idle Resale',
    description:
      'Commercial overflow compute and open-weight inference routed strictly while idle (up to 20% share).',
    badge: 'Paid · Idle',
  },
  {
    id: 'intelligence-resale',
    label: 'Intelligence Resale',
    description:
      'Paid agentic execution using local open weights and verified skills with PoAI/PoUI receipts (HIP-1477).',
    badge: 'Paid · Agentic',
  },
];

export interface AgentHarnessInfo {
  id: string;
  name: string;
  kind: 'native' | 'third-party';
  credentialRule: string;
  installed: boolean;
  version?: string | null;
  path?: string | null;
}

export const CANONICAL_HARNESSES: ReadonlyArray<
  Omit<AgentHarnessInfo, 'installed' | 'version' | 'path'>
> = [
  {
    id: 'hanzo-gen',
    name: 'Hanzo Gen',
    kind: 'native',
    credentialRule: 'Native · local open weights / KMS API key',
  },
  {
    id: 'zen-7',
    name: 'Zen 7',
    kind: 'native',
    credentialRule: 'Native · Zen 7 Rust runtime',
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    kind: 'third-party',
    credentialRule: 'Third-party · API key only',
  },
  {
    id: 'codex',
    name: 'Codex',
    kind: 'third-party',
    credentialRule: 'Third-party · API key only',
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    kind: 'third-party',
    credentialRule: 'Third-party · API key only',
  },
  {
    id: 'cursor',
    name: 'Cursor',
    kind: 'third-party',
    credentialRule: 'Third-party · API key only',
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    kind: 'third-party',
    credentialRule: 'Third-party · API key / local weights',
  },
  {
    id: 'aider',
    name: 'Aider',
    kind: 'third-party',
    credentialRule: 'Third-party · API key / local weights',
  },
];

export interface SharePolicyPayload {
  enabled: boolean;
  user_confirmed: boolean;
  pools: SharePoolId[];
  max_cpu_pct: number;
  max_gpu_pct: number;
  allowed_harnesses: string[];
}

export interface SharePolicyResponse extends Partial<SharePolicyPayload> {
  state?: 'disabled' | 'active' | 'paused';
  attested_tier?: 'public' | 'confidential-tee-io';
  updated_at?: string;
  harnesses?: string[];
  quotas?: {
    max_cpu_pct?: number;
    max_gpu_pct?: number;
    max_gpu_memory_pct?: number;
  };
}

export interface BenchmarkTierResult {
  tier: number;
  label: string;
  schema_tokens: number;
  pass_rate: number;
  pareto_frontier: boolean;
  latency_ms?: number;
  harness?: string;
}

export interface ScienceReceipt {
  status: string;
  receipt_id?: string;
  digest?: string;
  endpoint?: string;
}

export interface BenchmarkRunResult {
  run_id?: string;
  tiers: BenchmarkTierResult[];
  overall_pass_rate?: number;
  science_receipt?: ScienceReceipt;
  receipt_status?: string;
  receipt_id?: string;
}

export interface ResearchOptInPanelProps {
  daemonBaseUrl?: string;
  onSaved?: (message: string) => void;
}

const VALID_POOL_IDS = new Set<string>(SHARE_POOLS.map((p) => p.id));

export function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.min(95, Math.max(10, Math.round(value)));
}

export function normalizePools(raw: unknown): SharePoolId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<SharePoolId>();
  for (const item of raw) {
    if (typeof item === 'string' && VALID_POOL_IDS.has(item)) {
      seen.add(item as SharePoolId);
    }
  }
  return [...seen];
}

export function normalizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      seen.add(item.trim());
    }
  }
  return [...seen];
}

export function mergeHarnesses(raw: unknown): AgentHarnessInfo[] {
  const list: Array<Record<string, unknown>> = Array.isArray(raw)
    ? (raw as Array<Record<string, unknown>>)
    : raw && typeof raw === 'object' && Array.isArray((raw as { harnesses?: unknown }).harnesses)
      ? ((raw as { harnesses: Array<Record<string, unknown>> }).harnesses)
      : [];

  const byId = new Map<string, Record<string, unknown>>();
  for (const item of list) {
    const id = typeof item.id === 'string' ? item.id.trim().toLowerCase() : '';
    if (id) byId.set(id, item);
  }

  const merged: AgentHarnessInfo[] = CANONICAL_HARNESSES.map((base) => {
    const detected = byId.get(base.id);
    return {
      ...base,
      installed: Boolean(detected?.installed),
      version: typeof detected?.version === 'string' ? detected.version : null,
      path:
        typeof detected?.path === 'string'
          ? detected.path
          : typeof detected?.binary_path === 'string'
            ? detected.binary_path
            : null,
    };
  });

  const canonicalIds = new Set(CANONICAL_HARNESSES.map((h) => h.id));
  for (const [id, extra] of byId.entries()) {
    if (canonicalIds.has(id)) continue;
    merged.push({
      id,
      name: typeof extra.name === 'string' && extra.name.trim() ? extra.name : id,
      kind: extra.kind === 'native' ? 'native' : 'third-party',
      credentialRule:
        extra.kind === 'native'
          ? 'Native · local open weights / KMS API key'
          : 'Third-party · API key only',
      installed: Boolean(extra.installed),
      version: typeof extra.version === 'string' ? extra.version : null,
      path: typeof extra.path === 'string' ? extra.path : null,
    });
  }

  return merged;
}

export function formatPassRate(rate: number): string {
  if (!Number.isFinite(rate)) return '0.0%';
  const pct = rate <= 1 ? rate * 100 : rate;
  return `${pct.toFixed(1)}%`;
}

export function normalizeBenchmarkResult(raw: unknown): BenchmarkRunResult {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawTiers = Array.isArray(obj.tiers)
    ? obj.tiers
    : Array.isArray(obj.results)
      ? obj.results
      : [];

  const paretoSet = new Set<number>();
  if (Array.isArray(obj.pareto_frontier)) {
    for (const entry of obj.pareto_frontier) {
      if (typeof entry === 'number') paretoSet.add(entry);
      if (typeof entry === 'string') {
        const parsed = Number.parseInt(entry.replace(/^T/i, ''), 10);
        if (Number.isFinite(parsed)) paretoSet.add(parsed);
      }
    }
  }

  const tiers: BenchmarkTierResult[] = rawTiers
    .map((entry, idx): BenchmarkTierResult | null => {
      if (!entry || typeof entry !== 'object') return null;
      const r = entry as Record<string, unknown>;
      const tierNum =
        typeof r.tier === 'number'
          ? r.tier
          : typeof r.tier === 'string'
            ? Number.parseInt(r.tier.replace(/^T/i, ''), 10) || idx + 1
            : idx + 1;
      const schemaTokens =
        typeof r.schema_tokens === 'number'
          ? r.schema_tokens
          : typeof r.schemaTokens === 'number'
            ? r.schemaTokens
            : 0;
      const passRate =
        typeof r.pass_rate === 'number'
          ? r.pass_rate
          : typeof r.passRate === 'number'
            ? r.passRate
            : 0;
      const pareto =
        typeof r.pareto_frontier === 'boolean'
          ? r.pareto_frontier
          : typeof r.pareto === 'boolean'
            ? r.pareto
            : paretoSet.has(tierNum);

      return {
        tier: tierNum,
        label: typeof r.label === 'string' && r.label.trim() ? r.label : `T${tierNum}`,
        schema_tokens: schemaTokens,
        pass_rate: passRate,
        pareto_frontier: pareto,
        latency_ms: typeof r.latency_ms === 'number' ? r.latency_ms : undefined,
        harness: typeof r.harness === 'string' ? r.harness : undefined,
      };
    })
    .filter((t): t is BenchmarkTierResult => t !== null)
    .sort((a, b) => a.tier - b.tier);

  const rawReceipt = obj.science_receipt as Record<string, unknown> | undefined;
  const scienceReceipt: ScienceReceipt | undefined =
    rawReceipt && typeof rawReceipt === 'object'
      ? {
          status: typeof rawReceipt.status === 'string' ? rawReceipt.status : 'recorded',
          receipt_id:
            typeof rawReceipt.receipt_id === 'string' ? rawReceipt.receipt_id : undefined,
          digest: typeof rawReceipt.digest === 'string' ? rawReceipt.digest : undefined,
          endpoint: typeof rawReceipt.endpoint === 'string' ? rawReceipt.endpoint : undefined,
        }
      : typeof obj.receipt_status === 'string'
        ? {
            status: obj.receipt_status,
            receipt_id: typeof obj.receipt_id === 'string' ? obj.receipt_id : undefined,
          }
        : undefined;

  return {
    run_id: typeof obj.run_id === 'string' ? obj.run_id : undefined,
    tiers,
    overall_pass_rate:
      typeof obj.overall_pass_rate === 'number' ? obj.overall_pass_rate : undefined,
    science_receipt: scienceReceipt,
  };
}

function ToggleSwitch({
  checked,
  label,
  testId,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  testId?: string;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      disabled={disabled}
      className={`hz-settings-switch ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="hz-settings-switch-thumb" />
    </button>
  );
}

export async function extractErrorMessage(res: Response, fallback: string): Promise<string> {
  const text = (await res.text().catch(() => '')).trim();
  if (!text) return fallback;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      const code =
        typeof obj.code === 'string' && obj.code.trim()
          ? obj.code.trim()
          : typeof obj.error === 'string' && obj.error.trim()
            ? obj.error.trim()
            : '';
      const message =
        typeof obj.message === 'string' && obj.message.trim() ? obj.message.trim() : '';
      if (code && message && code !== message) return `${code}: ${message}`;
      if (message) return message;
      if (code) return code;
    }
  } catch {
    // Plain-text error payload
  }
  return text;
}

export async function fetchJsonWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs = 3000,
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init?.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function ResearchOptInPanel({
  daemonBaseUrl = DEFAULT_HANZOD_API_URL,
  onSaved,
}: ResearchOptInPanelProps) {
  const baseUrl = daemonBaseUrl.replace(/\/+$/, '');

  // Strict HIP-1475/1477 default-off invariant
  const [enabled, setEnabled] = useState(false);
  const [userConfirmed, setUserConfirmed] = useState(false);
  const [pools, setPools] = useState<SharePoolId[]>([]);
  const [maxCpuPct, setMaxCpuPct] = useState(50);
  const [maxGpuPct, setMaxGpuPct] = useState(50);
  const [allowedHarnesses, setAllowedHarnesses] = useState<string[]>([]);
  const [attestedTier, setAttestedTier] = useState<'public' | 'confidential-tee-io'>('public');

  const [harnesses, setHarnesses] = useState<AgentHarnessInfo[]>(() => mergeHarnesses([]));

  const [loading, setLoading] = useState(true);
  const [daemonOnline, setDaemonOnline] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [benchRunning, setBenchRunning] = useState(false);
  const [benchResult, setBenchResult] = useState<BenchmarkRunResult | null>(null);
  const [benchError, setBenchError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const controllersRef = useRef<Set<AbortController>>(new Set());
  const loadControllerRef = useRef<AbortController | null>(null);
  const savingRef = useRef(false);
  const pausingRef = useRef(false);
  const benchRunningRef = useRef(false);
  const lastPersistedEnabledRef = useRef(false);

  const beginRequest = useCallback(() => {
    const controller = new AbortController();
    controllersRef.current.add(controller);
    const release = () => {
      controllersRef.current.delete(controller);
    };
    return { controller, release };
  }, []);

  const isAbortedOrUnmounted = useCallback(
    (controller: AbortController) => controller.signal.aborted || !mountedRef.current,
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    const controllers = controllersRef.current;
    return () => {
      mountedRef.current = false;
      for (const controller of controllers) {
        controller.abort();
      }
      controllers.clear();
      loadControllerRef.current = null;
    };
  }, []);

  const loadState = useCallback(async () => {
    if (loadControllerRef.current) {
      loadControllerRef.current.abort();
    }
    const { controller, release } = beginRequest();
    loadControllerRef.current = controller;

    setLoading(true);
    setErrorMessage(null);

    try {
      const [policyRes, harnessesRes] = await Promise.allSettled([
        fetchJsonWithTimeout(`${baseUrl}/v1/node/share-policy`, {
          method: 'GET',
          signal: controller.signal,
        }),
        fetchJsonWithTimeout(`${baseUrl}/v1/research/harnesses`, {
          method: 'GET',
          signal: controller.signal,
        }),
      ]);

      if (isAbortedOrUnmounted(controller)) return;

      let anyOnline = false;

      if (policyRes.status === 'fulfilled' && policyRes.value.ok) {
        anyOnline = true;
        try {
          const data = (await policyRes.value.json()) as SharePolicyResponse;
          if (isAbortedOrUnmounted(controller)) return;
          const remoteEnabled = Boolean(data.enabled);
          lastPersistedEnabledRef.current = remoteEnabled;
          setEnabled(remoteEnabled);
          setUserConfirmed(remoteEnabled && Boolean(data.user_confirmed));
          setPools(normalizePools(data.pools));
          setMaxCpuPct(clampPct(data.max_cpu_pct ?? data.quotas?.max_cpu_pct ?? 50));
          setMaxGpuPct(
            clampPct(
              data.max_gpu_pct ?? data.quotas?.max_gpu_pct ?? data.quotas?.max_gpu_memory_pct ?? 50,
            ),
          );
          setAllowedHarnesses(normalizeStringList(data.allowed_harnesses ?? data.harnesses));
          setAttestedTier(
            data.attested_tier === 'confidential-tee-io' ? 'confidential-tee-io' : 'public',
          );
        } catch {
          if (isAbortedOrUnmounted(controller)) return;
          setErrorMessage('Received malformed share-policy payload from hanzod.');
        }
      }

      if (harnessesRes.status === 'fulfilled' && harnessesRes.value.ok) {
        anyOnline = true;
        try {
          const data: unknown = await harnessesRes.value.json();
          if (isAbortedOrUnmounted(controller)) return;
          setHarnesses(mergeHarnesses(data));
        } catch {
          if (isAbortedOrUnmounted(controller)) return;
          setHarnesses(mergeHarnesses([]));
        }
      }

      setDaemonOnline(anyOnline);
      setLoading(false);
    } finally {
      release();
      if (loadControllerRef.current === controller) {
        loadControllerRef.current = null;
      }
    }
  }, [baseUrl, beginRequest, isAbortedOrUnmounted]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const togglePool = (poolId: SharePoolId) => {
    setPools((prev) =>
      prev.includes(poolId) ? prev.filter((id) => id !== poolId) : [...prev, poolId],
    );
  };

  const toggleHarness = (harnessId: string) => {
    setAllowedHarnesses((prev) =>
      prev.includes(harnessId) ? prev.filter((id) => id !== harnessId) : [...prev, harnessId],
    );
  };

  const handleMasterToggle = (next: boolean) => {
    setEnabled(next);
    if (!next) {
      setUserConfirmed(false);
    }
    setErrorMessage(null);
    setStatusMessage(null);
  };

  const consentBlocked = enabled && !userConfirmed;

  const restoreSafeEnabledState = () => {
    const safeEnabled = lastPersistedEnabledRef.current;
    setEnabled(safeEnabled);
    if (!safeEnabled) {
      setUserConfirmed(false);
    }
  };

  const handleSavePolicy = async () => {
    if (savingRef.current || pausingRef.current) return;

    if (enabled && !userConfirmed) {
      setErrorMessage(
        'Explicit confirmation is required before enabling Hanzo Network compute sharing (HIP-1475/1477).',
      );
      return;
    }

    const { controller, release } = beginRequest();
    savingRef.current = true;
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);

    const payload: SharePolicyPayload = {
      enabled,
      user_confirmed: enabled ? userConfirmed : false,
      pools,
      max_cpu_pct: clampPct(maxCpuPct),
      max_gpu_pct: clampPct(maxGpuPct),
      allowed_harnesses: allowedHarnesses,
    };

    try {
      const res = await fetchJsonWithTimeout(`${baseUrl}/v1/node/share-policy`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (isAbortedOrUnmounted(controller)) return;

      if (!res.ok) {
        const msg = await extractErrorMessage(
          res,
          `hanzod rejected share-policy update (HTTP ${res.status}).`,
        );
        if (isAbortedOrUnmounted(controller)) return;
        restoreSafeEnabledState();
        setErrorMessage(msg);
        return;
      }

      lastPersistedEnabledRef.current = enabled;
      setDaemonOnline(true);
      const msg = enabled
        ? `Sharing policy active (${pools.length} pool${pools.length === 1 ? '' : 's'}, ${allowedHarnesses.length} harness${allowedHarnesses.length === 1 ? '' : 'es'}).`
        : 'Sharing policy saved (disabled).';
      setStatusMessage(msg);
      onSaved?.(enabled ? 'Sharing enabled' : 'Sharing disabled');
    } catch {
      if (isAbortedOrUnmounted(controller)) return;
      restoreSafeEnabledState();
      setDaemonOnline(false);
      setErrorMessage(
        `Unable to reach native hanzod at ${baseUrl}. Start hanzod to persist compute sharing policy.`,
      );
    } finally {
      savingRef.current = false;
      release();
      if (mountedRef.current) {
        setSaving(false);
      }
    }
  };

  const handlePauseAll = async () => {
    if (pausingRef.current) return;

    const { controller, release } = beginRequest();
    pausingRef.current = true;
    setPausing(true);
    setErrorMessage(null);
    setStatusMessage(null);

    // Local authority: immediately flip UI state off before network round-trip
    setEnabled(false);
    setUserConfirmed(false);

    const payload: SharePolicyPayload = {
      enabled: false,
      user_confirmed: false,
      pools,
      max_cpu_pct: clampPct(maxCpuPct),
      max_gpu_pct: clampPct(maxGpuPct),
      allowed_harnesses: allowedHarnesses,
    };

    try {
      const res = await fetchJsonWithTimeout(`${baseUrl}/v1/node/share-policy`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (isAbortedOrUnmounted(controller)) return;

      if (!res.ok) {
        const msg = await extractErrorMessage(
          res,
          `hanzod returned HTTP ${res.status} while pausing sharing.`,
        );
        if (isAbortedOrUnmounted(controller)) return;
        setErrorMessage(msg);
        return;
      }

      lastPersistedEnabledRef.current = false;
      setDaemonOnline(true);
      setStatusMessage('All shared pools paused immediately (enabled: false).');
      onSaved?.('Sharing paused');
    } catch {
      if (isAbortedOrUnmounted(controller)) return;
      setDaemonOnline(false);
      setErrorMessage(
        `Local state paused, but hanzod at ${baseUrl} is unreachable. Retry when daemon is online.`,
      );
    } finally {
      pausingRef.current = false;
      release();
      if (mountedRef.current) {
        setPausing(false);
      }
    }
  };

  const handleRunBenchmark = async () => {
    if (benchRunningRef.current) return;

    const { controller, release } = beginRequest();
    benchRunningRef.current = true;
    setBenchRunning(true);
    setBenchError(null);

    try {
      const res = await fetchJsonWithTimeout(
        `${baseUrl}/v1/research/bench`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tiers: '1..19',
            harnesses: allowedHarnesses,
            pools,
          }),
          signal: controller.signal,
        },
        30000,
      );

      if (isAbortedOrUnmounted(controller)) return;

      if (!res.ok) {
        const msg = await extractErrorMessage(
          res,
          `Native 1→19 benchmark failed (HTTP ${res.status}).`,
        );
        if (isAbortedOrUnmounted(controller)) return;
        setBenchError(msg);
        return;
      }

      const raw: unknown = await res.json();
      if (isAbortedOrUnmounted(controller)) return;
      setDaemonOnline(true);
      setBenchResult(normalizeBenchmarkResult(raw));
    } catch {
      if (isAbortedOrUnmounted(controller)) return;
      setDaemonOnline(false);
      setBenchError(
        `Unable to reach hanzod at ${baseUrl}/v1/research/bench. Start hanzod and try again.`,
      );
    } finally {
      benchRunningRef.current = false;
      release();
      if (mountedRef.current) {
        setBenchRunning(false);
      }
    }
  };

  const installedCount = useMemo(
    () => harnesses.filter((h) => h.installed).length,
    [harnesses],
  );

  const paretoCount = useMemo(
    () => benchResult?.tiers.filter((t) => t.pareto_frontier).length ?? 0,
    [benchResult],
  );

  return (
    <div data-testid="research-opt-in-panel" className="hz-settings-stack">
      {/* Status / Offline / Error banners */}
      {daemonOnline === false ? (
        <div
          data-testid="research-daemon-offline"
          role="status"
          aria-live="polite"
          className="hz-settings-banner"
        >
          <div className="hz-settings-banner-row">
            <span className="hz-settings-row-title">
              <AlertTriangle size={14} />
              hanzod unreachable at <code className="hz-settings-code">{baseUrl}</code>
            </span>
            <button
              type="button"
              data-testid="research-retry-btn"
              className="hz-settings-mini-btn"
              disabled={loading}
              onClick={() => void loadState()}
            >
              Retry
            </button>
          </div>
          <span className="hz-settings-muted">
            Sharing remains disabled by default (HIP-1475/1477). Start your local hanzod daemon to
            apply policies, detect local harnesses, and run native 1→19 benchmarks.
          </span>
        </div>
      ) : null}

      {errorMessage ? (
        <div
          data-testid="research-error-banner"
          role="alert"
          className="hz-settings-banner is-error"
        >
          {errorMessage}
        </div>
      ) : null}

      {statusMessage ? (
        <div
          data-testid="research-status-banner"
          role="status"
          aria-live="polite"
          className="hz-settings-banner"
        >
          {statusMessage}
        </div>
      ) : null}

      {/* HIP-1350 Credential Boundary Notice */}
      <form
        data-testid="research-policy-form"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSavePolicy();
        }}
      >
      <section data-testid="research-hip-1350-notice" className="hz-settings-card">
        <div className="hz-settings-card-head">
          <div>
            <h3 className="hz-settings-card-title">
              <ShieldCheck size={15} />
              Opt-In Compute &amp; Research Policy (HIP-1475 / HIP-1477)
            </h3>
            <p className="hz-settings-card-desc">{HIP_1350_NOTICE}</p>
          </div>
          <div className="hz-settings-btn-row">
            <span
              data-testid="research-daemon-status"
              className="hz-settings-badge"
            >
              <span
                className={`hz-settings-dot ${daemonOnline ? 'is-online' : ''}`}
                style={{ marginRight: 5 }}
              />
              {loading
                ? 'Checking hanzod…'
                : daemonOnline
                  ? `hanzod online · ${attestedTier}`
                  : 'hanzod offline'}
            </span>
            <button
              type="button"
              data-testid="research-pause-all-btn"
              className="hz-settings-btn is-danger"
              disabled={pausing}
              aria-busy={pausing}
              onClick={() => void handlePauseAll()}
            >
              <PauseCircle size={13} />
              {pausing ? 'Pausing…' : 'Pause All'}
            </button>
            <button
              type="button"
              data-testid="research-refresh-btn"
              className="hz-settings-btn"
              disabled={loading}
              aria-busy={loading}
              onClick={() => void loadState()}
            >
              <RefreshCw size={12} />
              Refresh
            </button>
          </div>
        </div>

        {/* Master Opt-In Switch */}
        <div className="hz-settings-row">
          <div>
            <div className="hz-settings-row-title">Opt-In Sharing</div>
            <div className="hz-settings-row-desc">
              Disabled by default on every machine. Enabling requires explicit local confirmation
              and only admits sandboxed workloads for the pools selected below.
            </div>
          </div>
          <ToggleSwitch
            checked={enabled}
            label="Opt-In Sharing"
            testId="research-master-switch"
            onChange={handleMasterToggle}
          />
        </div>

        {/* Explicit Consent Gate */}
        <label
          data-testid="research-consent-row"
          className="hz-settings-checkbox-row"
        >
          <input
            type="checkbox"
            data-testid="research-consent-checkbox"
            checked={userConfirmed}
            onChange={(e) => {
              setUserConfirmed(e.target.checked);
              setErrorMessage(null);
            }}
          />
          <span>
            <span className="hz-settings-row-title">{CONSENT_LABEL}</span>
            <span className="hz-settings-row-desc">
              Required before <code className="hz-settings-code">PUT /v1/node/share-policy</code>{' '}
              may activate sharing (<code className="hz-settings-code">user_confirmed: true</code>).
            </span>
          </span>
        </label>

        <div className="hz-settings-btn-row" style={{ justifyContent: 'space-between' }}>
          <span className="hz-settings-muted" data-testid="research-consent-hint">
            {consentBlocked
              ? 'Check the confirmation box above to enable sharing.'
              : enabled
                ? 'Ready to persist locally signed opt-in policy.'
                : 'Sharing is off. Local private AI remains unaffected.'}
          </span>
          <button
            type="button"
            data-testid="research-save-policy-btn"
            className="hz-settings-btn is-primary"
            disabled={saving || pausing || consentBlocked}
            aria-busy={saving}
            onClick={() => void handleSavePolicy()}
          >
            <CheckCircle2 size={13} />
            {saving ? 'Saving…' : 'Save Policy'}
          </button>
        </div>
      </section>
      </form>

      {/* Five Canonical Hanzo Network Pools */}
      <section className="hz-settings-card">
        <div className="hz-settings-card-head">
          <div>
            <h3 className="hz-settings-card-title">
              <Activity size={15} />
              Hanzo Network Pools
            </h3>
            <p className="hz-settings-card-desc">
              Each pool is strictly isolated — opting into one pool never enables any other pool.
            </p>
          </div>
          <span className="hz-settings-badge">{pools.length} / 5 selected</span>
        </div>

        {SHARE_POOLS.map((pool) => {
          const active = pools.includes(pool.id);
          return (
            <div key={pool.id} className="hz-settings-row">
              <div>
                <div className="hz-settings-row-title">
                  {pool.label}
                  <code className="hz-settings-code">{pool.id}</code>
                  <span className="hz-settings-badge">{pool.badge}</span>
                </div>
                <div className="hz-settings-row-desc">{pool.description}</div>
              </div>
              <ToggleSwitch
                checked={active}
                label={pool.label}
                testId={`research-pool-${pool.id}`}
                onChange={() => togglePool(pool.id)}
              />
            </div>
          );
        })}
      </section>

      {/* Local Resource Caps */}
      <section className="hz-settings-card">
        <div className="hz-settings-card-head">
          <div>
            <h3 className="hz-settings-card-title">
              <Cpu size={15} />
              Local Resource Caps
            </h3>
            <p className="hz-settings-card-desc">
              Hard ceilings enforced locally by hanzod regardless of remote scheduler demand.
            </p>
          </div>
        </div>

        <div className="hz-settings-row">
          <div style={{ flex: 1, minWidth: 200 }}>
            <label htmlFor="research-max-cpu" className="hz-settings-row-title">
              Max CPU %
            </label>
            <div className="hz-settings-row-desc">
              Upper bound for sandboxed worker CPU utilization (10–95%).
            </div>
          </div>
          <div className="hz-settings-cap-control">
            <input
              id="research-max-cpu"
              data-testid="research-max-cpu-slider"
              type="range"
              min={10}
              max={95}
              step={1}
              value={maxCpuPct}
              className="hz-settings-range"
              aria-label="Max CPU %"
              onChange={(e) => setMaxCpuPct(clampPct(Number(e.target.value)))}
            />
            <input
              data-testid="research-max-cpu-input"
              type="number"
              min={10}
              max={95}
              value={maxCpuPct}
              aria-label="Max CPU percentage"
              className="hz-settings-input hz-settings-cap-number"
              onChange={(e) => setMaxCpuPct(clampPct(Number(e.target.value)))}
            />
            <span className="hz-settings-muted">%</span>
          </div>
        </div>

        <div className="hz-settings-row">
          <div style={{ flex: 1, minWidth: 200 }}>
            <label htmlFor="research-max-gpu" className="hz-settings-row-title">
              Max GPU %
            </label>
            <div className="hz-settings-row-desc">
              Upper bound for shared VRAM / accelerator allocation (10–95%).
            </div>
          </div>
          <div className="hz-settings-cap-control">
            <input
              id="research-max-gpu"
              data-testid="research-max-gpu-slider"
              type="range"
              min={10}
              max={95}
              step={1}
              value={maxGpuPct}
              className="hz-settings-range"
              aria-label="Max GPU %"
              onChange={(e) => setMaxGpuPct(clampPct(Number(e.target.value)))}
            />
            <input
              data-testid="research-max-gpu-input"
              type="number"
              min={10}
              max={95}
              value={maxGpuPct}
              aria-label="Max GPU percentage"
              className="hz-settings-input hz-settings-cap-number"
              onChange={(e) => setMaxGpuPct(clampPct(Number(e.target.value)))}
            />
            <span className="hz-settings-muted">%</span>
          </div>
        </div>
      </section>

      {/* Orchestrated Agent Harnesses */}
      <section data-testid="research-harnesses-card" className="hz-settings-card">
        <div className="hz-settings-card-head">
          <div>
            <h3 className="hz-settings-card-title">
              <Terminal size={15} />
              Orchestrated Agent Harnesses
            </h3>
            <p className="hz-settings-card-desc">
              Select which locally detected native and third-party harnesses hanzod may automate for{' '}
              <code className="hz-settings-code">open-research</code> benchmarks. Only API keys and
              local open weights are ever invoked.
            </p>
          </div>
          <span className="hz-settings-badge">
            {installedCount} installed · {allowedHarnesses.length} opted in
          </span>
        </div>

        <div className="hz-settings-list">
          {harnesses.map((harness) => {
            const optedIn = allowedHarnesses.includes(harness.id);
            return (
              <div
                key={harness.id}
                data-testid={`research-harness-row-${harness.id}`}
                className="hz-settings-list-row"
              >
                <div>
                  <div className="hz-settings-row-title">
                    {harness.name}
                    <span
                      data-testid={`research-harness-status-${harness.id}`}
                      className={`hz-settings-badge ${harness.installed ? 'is-installed' : ''}`}
                    >
                      {harness.installed
                        ? harness.version
                          ? `Installed · ${harness.version}`
                          : 'Installed'
                        : 'Not Found'}
                    </span>
                  </div>
                  <div className="hz-settings-row-desc">
                    {harness.credentialRule}
                    {harness.path ? ` · ${harness.path}` : ''}
                  </div>
                </div>
                <ToggleSwitch
                  checked={optedIn}
                  label={`Allow ${harness.name}`}
                  testId={`research-harness-toggle-${harness.id}`}
                  onChange={() => toggleHarness(harness.id)}
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* Native 1→19 Benchmark & Hanzo Science Receipt */}
      <section data-testid="research-benchmark-card" className="hz-settings-card">
        <div className="hz-settings-card-head">
          <div>
            <h3 className="hz-settings-card-title">
              <FlaskConical size={15} />
              1→19 Native Benchmark &amp; Hanzo Science Receipts
            </h3>
            <p className="hz-settings-card-desc">
              Run deterministic native Rust tier benchmarks (<code className="hz-settings-code">T1..T19</code>)
              against <code className="hz-settings-code">POST /v1/research/bench</code> and
              inspect schema tokens, pass rate, Pareto frontier membership, and receipt verification.
            </p>
          </div>
          <button
            type="button"
            data-testid="research-run-bench-btn"
            className="hz-settings-btn is-primary"
            disabled={benchRunning}
            aria-busy={benchRunning}
            onClick={() => void handleRunBenchmark()}
          >
            <Play size={12} />
            {benchRunning ? 'Running 1→19…' : 'Run 1→19 Native Benchmark'}
          </button>
        </div>

        {benchError ? (
          <div
            data-testid="research-bench-error"
            role="alert"
            className="hz-settings-banner is-error"
          >
            {benchError}
          </div>
        ) : null}

        {benchResult ? (
          <div data-testid="research-bench-results" className="hz-settings-stack">
            <div className="hz-settings-banner">
              <div className="hz-settings-banner-row">
                <span className="hz-settings-row-title">
                  Hanzo Science Receipt:{' '}
                  <span data-testid="research-receipt-status" className="hz-settings-badge is-installed">
                    {benchResult.science_receipt?.status ?? 'recorded'}
                  </span>
                </span>
                <span className="hz-settings-muted">
                  {benchResult.tiers.length} tiers · {paretoCount} on Pareto frontier
                  {typeof benchResult.overall_pass_rate === 'number'
                    ? ` · ${formatPassRate(benchResult.overall_pass_rate)} overall`
                    : ''}
                </span>
              </div>
              {benchResult.science_receipt?.receipt_id || benchResult.run_id ? (
                <div className="hz-settings-row-desc">
                  {benchResult.run_id ? (
                    <>
                      Run <code className="hz-settings-code">{benchResult.run_id}</code>{' '}
                    </>
                  ) : null}
                  {benchResult.science_receipt?.receipt_id ? (
                    <>
                      Receipt{' '}
                      <code className="hz-settings-code">
                        {benchResult.science_receipt.receipt_id}
                      </code>
                    </>
                  ) : null}
                  {benchResult.science_receipt?.digest ? (
                    <>
                      {' '}
                      · Digest{' '}
                      <code className="hz-settings-code">
                        {benchResult.science_receipt.digest}
                      </code>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>

            {benchResult.tiers.length > 0 ? (
              <div className="hz-settings-table-wrap">
                <table className="hz-settings-table" aria-label="1 to 19 benchmark tier results">
                  <thead>
                    <tr>
                      <th>Tier</th>
                      <th>Schema Tokens</th>
                      <th>Pass Rate</th>
                      <th>Pareto Frontier</th>
                    </tr>
                  </thead>
                  <tbody>
                    {benchResult.tiers.map((row) => (
                      <tr key={row.tier} data-testid={`research-bench-tier-${row.tier}`}>
                        <td>
                          <code className="hz-settings-code">{row.label}</code>
                        </td>
                        <td>{row.schema_tokens.toLocaleString()}</td>
                        <td>{formatPassRate(row.pass_rate)}</td>
                        <td>
                          {row.pareto_frontier ? (
                            <span className="hz-settings-badge is-installed">Pareto</span>
                          ) : (
                            <span className="hz-settings-muted">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="hz-settings-row-desc">Benchmark returned no tier rows.</p>
            )}
          </div>
        ) : (
          <p className="hz-settings-row-desc">
            No benchmark results yet. Click <strong>Run 1→19 Native Benchmark</strong> to execute
            tiers T1 through T19 via hanzod.
          </p>
        )}
      </section>

      <SiAtHomeSection daemonBaseUrl={baseUrl} onSaved={onSaved} />
    </div>
  );
}
