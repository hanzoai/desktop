import {
  Activity,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Coins,
  Cpu,
  RefreshCw,
  Server,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

export interface SiAtHomeProfile {
  hardware_class: string;
  gpu_backend: string;
  model_tier: string;
  effective_memory_mib: number;
  sandbox_mode: string;
  nvme_mmap_ple: boolean;
  ac_power_required: boolean;
  max_temp_c: number;
  preemption_target_ms: number;
  transport: {
    outbound_only: boolean;
    requires_inbound_ports: boolean;
    relay_endpoint: string;
  };
  work_classes: string[];
}

export interface IdleGpuGuardSnapshot {
  state: string;
  can_mine: boolean;
  last_preemption_ms: number | null;
  preemption_within_sla: boolean;
}

export interface WorkClassTotals {
  receipts: number;
  micro_units: number;
  verified_tokens: number;
  verified_rollouts: number;
}

export interface SiAtHomeStatusResponse {
  chain_id: number;
  profile: SiAtHomeProfile;
  guard: IdleGpuGuardSnapshot;
  node_id: string | null;
  bound_wallet: string | null;
  slashed: boolean;
  slashed_nodes: string[];
  total_receipts: number;
  total_micro_units: number;
  total_ai: number;
  pending_settlements: number;
  work_class_breakdown: Record<string, WorkClassTotals>;
}

export interface NodeWorkerStatusResponse {
  ok?: boolean;
  enabled: boolean;
  linked: boolean;
  sse_connected: boolean;
  worker_id?: string;
  hostname?: string;
  namespace?: string;
  queues: string[];
  busy: boolean;
  busy_reason?: string | null;
  when_idle_only: boolean;
  accept_org_members: boolean;
  accept_others?: boolean;
  active_dev_sessions?: number;
  active_research_runs?: number;
}

export interface BindWalletResponse {
  node_id: string;
  wallet_address: string;
  qr_uri: string;
  bound: boolean;
}

export interface SiAtHomeSectionProps {
  daemonBaseUrl: string;
  authToken?: string;
  onSaved?: (message: string) => void;
}

const WORK_CLASS_LABELS: Record<string, string> = {
  open_inference: 'Open Inference',
  rlvr_rollout_verify: 'RLVR Rollout Verify',
  blind_eval: 'SEI Blind Eval',
  nullspace_delta_step: 'Nullspace Delta Step',
};

const NODE_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const EVM_WALLET_RE = /^0x[0-9a-fA-F]{40}$/;
const BECH32_WALLET_RE = /^(hanzo1|lux1|ai1|x-lux1|p-lux1|c-lux1)[a-z0-9_-]+$/;
const FORBIDDEN_WALLET_SUBSTRINGS = [
  'sk-',
  'secret',
  'ghp_',
  'gho_',
  'nsec1',
  'xprv',
  'private',
  'bearer',
];

export function isValidNodeId(nodeId: string): boolean {
  return NODE_ID_RE.test(nodeId.trim());
}

export function isValidWalletAddress(addr: string): boolean {
  const trimmed = addr.trim();
  if (EVM_WALLET_RE.test(trimmed)) return true;
  if (trimmed.length < 20 || trimmed.length > 128) return false;
  const lower = trimmed.toLowerCase();
  if (!BECH32_WALLET_RE.test(lower)) return false;
  return !FORBIDDEN_WALLET_SUBSTRINGS.some((token) => lower.includes(token));
}

export function isNodeWorkerStatusResponse(raw: unknown): raw is NodeWorkerStatusResponse {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.when_idle_only === 'boolean' &&
    typeof obj.accept_org_members === 'boolean' &&
    Array.isArray(obj.queues)
  );
}

export async function parseDaemonError(res: Response, fallback: string): Promise<string> {
  const text = (await res.text().catch(() => '')).trim();
  if (!text) return fallback;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      const code = typeof obj.code === 'string' && obj.code.trim() ? obj.code.trim() : '';
      const error = typeof obj.error === 'string' && obj.error.trim() ? obj.error.trim() : '';
      const message = typeof obj.message === 'string' && obj.message.trim() ? obj.message.trim() : '';
      if (code && message && code !== message) return `${code}: ${message}`;
      if (message) return message;
      if (error) return error;
      if (code) return code;
    }
  } catch {
    // Plain-text response body
  }
  return text;
}

export function formatHardwareLabel(raw: string): string {
  return raw
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function formatMemoryGiB(mib: number): string {
  if (!Number.isFinite(mib) || mib <= 0) return '—';
  return `${Math.round(mib / 1024)} GiB`;
}

export function SiAtHomeSection({ daemonBaseUrl, authToken, onSaved }: SiAtHomeSectionProps) {
  const baseUrl = daemonBaseUrl.replace(/\/+$/, '');
  const [status, setStatus] = useState<SiAtHomeStatusResponse | null>(null);
  const [worker, setWorker] = useState<NodeWorkerStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState<string | null>(null);

  const [nodeIdInput, setNodeIdInput] = useState('');
  const [walletInput, setWalletInput] = useState('');
  const [binding, setBinding] = useState(false);
  const [bindError, setBindError] = useState<string | null>(null);
  const [bindSuccess, setBindSuccess] = useState<BindWalletResponse | null>(null);

  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadStatus = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setUnavailable(null);
    try {
      const [statusResult, workerResult] = await Promise.allSettled([
        fetch(`${baseUrl}/v1/si-at-home/status`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        }),
        fetch(`${baseUrl}/v1/node/worker`, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        }),
      ]);

      if (!mountedRef.current || loadSeqRef.current !== seq) return;

      if (workerResult.status === 'fulfilled' && workerResult.value.ok) {
        try {
          const workerData: unknown = await workerResult.value.json();
          if (mountedRef.current && loadSeqRef.current === seq) {
            setWorker(isNodeWorkerStatusResponse(workerData) ? workerData : null);
          }
        } catch {
          if (mountedRef.current && loadSeqRef.current === seq) {
            setWorker(null);
          }
        }
      } else {
        setWorker(null);
      }

      if (statusResult.status !== 'fulfilled') {
        setStatus(null);
        setUnavailable('Local hanzod daemon is unreachable on /v1/si-at-home/status.');
        return;
      }

      const res = statusResult.value;
      if (res.status === 404) {
        setStatus(null);
        setUnavailable('Upgrade hanzod to 0.6.22+ to enable live HIP-0310 SI @ Home telemetry.');
        return;
      }
      if (!res.ok) {
        const detail = await parseDaemonError(
          res,
          `hanzod returned HTTP ${res.status} for /v1/si-at-home/status.`,
        );
        if (!mountedRef.current || loadSeqRef.current !== seq) return;
        setStatus(null);
        setUnavailable(detail);
        return;
      }
      const data = (await res.json()) as SiAtHomeStatusResponse;
      if (!mountedRef.current || loadSeqRef.current !== seq) return;
      if (!data || typeof data !== 'object' || !data.profile || !data.guard) {
        setStatus(null);
        setUnavailable('hanzod returned an unexpected /v1/si-at-home/status payload.');
        return;
      }
      setStatus(data);
      if (data.node_id) setNodeIdInput((prev) => prev || data.node_id || '');
      if (data.bound_wallet) setWalletInput((prev) => prev || data.bound_wallet || '');
    } catch {
      if (!mountedRef.current || loadSeqRef.current !== seq) return;
      setStatus(null);
      setUnavailable('Local hanzod daemon is unreachable on /v1/si-at-home/status.');
    } finally {
      if (mountedRef.current && loadSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [baseUrl]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleBind = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      setBindError(null);
      setBindSuccess(null);

      const nodeId = nodeIdInput.trim();
      const walletAddress = walletInput.trim();
      if (!nodeId) {
        setBindError('Enter a node identifier (for example, ra or your machine hostname).');
        return;
      }
      if (!isValidNodeId(nodeId)) {
        setBindError('Node ID must be 1–128 characters of letters, digits, ".", "_", or "-".');
        return;
      }
      if (!isValidWalletAddress(walletAddress)) {
        setBindError(
          'Enter a valid 0x-prefixed 40-hex Hanzo L1 (chainID 36963) or hanzo1/lux1/ai1 public wallet address.',
        );
        return;
      }

      setBinding(true);
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        };
        const bearer = authToken?.trim();
        if (bearer) {
          headers.Authorization = `Bearer ${bearer}`;
        }
        const res = await fetch(`${baseUrl}/v1/si-at-home/bind`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ node_id: nodeId, wallet_address: walletAddress }),
        });
        if (!mountedRef.current) return;
        if (!res.ok) {
          const detail = await parseDaemonError(res, `Wallet binding failed (HTTP ${res.status}).`);
          if (!mountedRef.current) return;
          if (res.status === 401) {
            setBindError(
              `Authorization required (HTTP 401): ${detail}. Sign in or provide a local hanzod bearer token for POST /v1/si-at-home/bind.`,
            );
          } else {
            setBindError(detail);
          }
          return;
        }
        const bound = (await res.json()) as BindWalletResponse;
        if (!mountedRef.current) return;
        setBindSuccess(bound);
        onSaved?.(`Bound ${bound.node_id} to ${bound.wallet_address} on Hanzo L1 (36963).`);
        await loadStatus();
      } catch {
        if (mountedRef.current) {
          setBindError('Failed to reach hanzod /v1/si-at-home/bind.');
        }
      } finally {
        if (mountedRef.current) {
          setBinding(false);
        }
      }
    },
    [authToken, baseUrl, loadStatus, nodeIdInput, onSaved, walletInput],
  );

  const workEntries = status ? Object.entries(status.work_class_breakdown ?? {}) : [];
  const queueCount = worker ? worker.queues.length : 0;

  return (
    <section data-testid="si-at-home-card" className="hz-settings-card">
      <div className="hz-settings-card-head">
        <div>
          <h3 className="hz-settings-card-title">
            <Coins size={15} />
            HIP-0310 SI @ Home, Free Plan Credits &amp; Expert Contributions
          </h3>
          <p className="hz-settings-card-desc">
            Contribute idle compute for open-source commons (
            <code className="hz-settings-code">zenlm</code>,{' '}
            <code className="hz-settings-code">zoo-labs</code>,{' '}
            <code className="hz-settings-code">hanzo-oss</code>), earn Free Plan credits or{' '}
            <code className="hz-settings-code">$AI → $SI</code> PoUI rewards on Hanzo Mainnet L1 (
            <code className="hz-settings-code">36963</code>), and submit verified{' '}
            <code className="hz-settings-code">.plebank</code> /{' '}
            <code className="hz-settings-code">BitDelta</code> expert knowledge packs.
          </p>
        </div>
        <button
          type="button"
          data-testid="si-at-home-refresh-btn"
          className="hz-settings-btn"
          disabled={loading}
          onClick={() => void loadStatus()}
        >
          <RefreshCw size={12} />
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {worker ? (
        <div data-testid="si-at-home-worker-status" className="hz-settings-banner">
          <div className="hz-settings-banner-row">
            <span className="hz-settings-row-title">
              <Server size={13} /> hanzod Worker
              {worker.worker_id || worker.hostname ? (
                <>
                  {' '}
                  <code className="hz-settings-code">{worker.worker_id ?? worker.hostname}</code>
                </>
              ) : null}
            </span>
            <span
              data-testid="si-at-home-worker-badge"
              className={`hz-settings-badge ${worker.enabled && worker.linked ? 'is-installed' : ''}`}
            >
              {worker.when_idle_only ? 'Idle-only' : 'Always-on'} ·{' '}
              {worker.accept_org_members ? 'Org members' : 'Owner-only'} · {queueCount}{' '}
              {queueCount === 1 ? 'queue' : 'queues'}
            </span>
          </div>
          <div className="hz-settings-row-desc">
            {worker.sse_connected ? 'SSE connected' : 'SSE disconnected'}
            {worker.busy
              ? ` · Busy${worker.busy_reason ? ` (${worker.busy_reason})` : ''}`
              : ' · Ready'}
            {worker.namespace ? (
              <>
                {' '}
                · Namespace <code className="hz-settings-code">{worker.namespace}</code>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      {unavailable ? (
        <div data-testid="si-at-home-unavailable" className="hz-settings-banner">
          <span className="hz-settings-muted">{unavailable}</span>
        </div>
      ) : null}

      {status ? (
        <div className="hz-settings-stack">
          {status.slashed ? (
            <div data-testid="si-at-home-slashed" role="alert" className="hz-settings-banner is-error">
              <AlertTriangle size={14} />
              <span>
                Node is locally slashed by MugenEvolutionGuard ({status.slashed_nodes.join(', ')}).
                PoUI settlement is paused until cleared.
              </span>
            </div>
          ) : null}

          <div data-testid="si-at-home-profile" className="hz-settings-banner">
            <div className="hz-settings-banner-row">
              <span className="hz-settings-row-title">
                <Cpu size={13} /> {formatHardwareLabel(status.profile.hardware_class)} ·{' '}
                {status.profile.gpu_backend.toUpperCase()} ·{' '}
                {formatMemoryGiB(status.profile.effective_memory_mib)} · Tier{' '}
                <code className="hz-settings-code">{status.profile.model_tier}</code>
              </span>
              <span
                data-testid="si-at-home-guard-badge"
                className={`hz-settings-badge ${status.guard.can_mine ? 'is-installed' : ''}`}
              >
                <Activity size={11} /> {status.guard.state}
              </span>
            </div>
            <div className="hz-settings-row-desc">
              <ShieldCheck size={12} />{' '}
              {status.profile.transport.outbound_only
                ? 'Outbound-only relay (0 inbound ports)'
                : 'Direct relay'}{' '}
              · Preemption SLA &lt;{status.profile.preemption_target_ms} ms (
              {status.guard.preemption_within_sla ? 'within SLA' : 'degraded'}) · Max temp{' '}
              {status.profile.max_temp_c}°C · Chain{' '}
              <code className="hz-settings-code">{status.chain_id}</code>
            </div>
          </div>

          <div data-testid="si-at-home-totals" className="hz-settings-banner">
            <div className="hz-settings-banner-row">
              <span className="hz-settings-row-title">
                PoUI Ledger: <strong>{status.total_ai.toFixed(4)} $AI</strong> ·{' '}
                {status.total_receipts} receipts · {status.pending_settlements} pending L1 settlement
              </span>
              {status.bound_wallet ? (
                <span data-testid="si-at-home-bound-badge" className="hz-settings-badge is-installed">
                  <CheckCircle2 size={11} /> Bound
                </span>
              ) : (
                <span className="hz-settings-muted">Unbound (Axis 2 credits only)</span>
              )}
            </div>
            {workEntries.length > 0 ? (
              <div className="hz-settings-table-wrap">
                <table className="hz-settings-table" aria-label="SI at Home PoUI work classes">
                  <thead>
                    <tr>
                      <th>Work Class</th>
                      <th>Receipts</th>
                      <th>Verified Tokens</th>
                      <th>Rollouts Passed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workEntries.map(([key, row]) => (
                      <tr key={key} data-testid={`si-work-class-${key}`}>
                        <td>{WORK_CLASS_LABELS[key] ?? key}</td>
                        <td>{row.receipts.toLocaleString()}</td>
                        <td>{row.verified_tokens.toLocaleString()}</td>
                        <td>{row.verified_rollouts.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>

          <form data-testid="si-at-home-bind-form" className="hz-settings-stack" onSubmit={(e) => void handleBind(e)}>
            <div className="hz-settings-row-title">
              <Wallet size={13} /> Axis 3 Wallet Binding (Optional · Hanzo L1{' '}
              <code className="hz-settings-code">{status.chain_id}</code>)
            </div>
            <p className="hz-settings-row-desc">
              Optional: Axis 1 (anonymous coaching) and Axis 2 (Free Plan credits) require no wallet.
              Bind a public Hanzo L1 address to receive on-chain PoUI <code className="hz-settings-code">$AI</code>{' '}
              payouts and daily <code className="hz-settings-code">AI → $SI</code> auto-staking.
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                type="text"
                data-testid="si-bind-node-input"
                aria-label="Node ID"
                placeholder="Node ID (e.g. ra)"
                value={nodeIdInput}
                onChange={(e) => setNodeIdInput(e.target.value)}
                className="hz-settings-input"
                style={{ flex: '1 1 140px' }}
              />
              <input
                type="text"
                data-testid="si-bind-wallet-input"
                aria-label="Hanzo L1 Wallet Address"
                placeholder="0x... Hanzo L1 public wallet"
                value={walletInput}
                onChange={(e) => setWalletInput(e.target.value)}
                className="hz-settings-input"
                style={{ flex: '2 1 280px' }}
              />
              <button
                type="submit"
                data-testid="si-bind-submit-btn"
                className="hz-settings-btn is-primary"
                disabled={binding}
              >
                {binding ? 'Binding…' : 'Bind Wallet'}
              </button>
            </div>
            {bindError ? (
              <div data-testid="si-bind-error" role="alert" className="hz-settings-banner is-error">
                {bindError}
              </div>
            ) : null}
            {bindSuccess ? (
              <div data-testid="si-bind-success" className="hz-settings-banner">
                <CheckCircle2 size={13} /> Bound{' '}
                <code className="hz-settings-code">{bindSuccess.node_id}</code> →{' '}
                <code className="hz-settings-code">{bindSuccess.wallet_address}</code>
              </div>
            ) : null}
          </form>
        </div>
      ) : null}

      <div data-testid="si-expert-contrib-guide" className="hz-settings-banner" style={{ marginTop: 12 }}>
        <div className="hz-settings-row-title">
          <BookOpen size={13} /> Domain Expert &amp; Agent Coaching Pathways (HIP-0310 / HIP-0311)
        </div>
        <div className="hz-settings-row-desc">
          <strong>1. Anonymous Trajectory Coaching (Axis 1):</strong>{' '}
          <code className="hz-settings-code">hanzo-evo ingest --anonymous --input traces.jsonl</code>{' '}
          (local PII/secret strip + 6-gram eval decontamination + DP aggregation).
          <br />
          <strong>2. Zero-VRAM Domain Knowledge Packs:</strong>{' '}
          <code className="hz-settings-code">hanzo-evo ple-bank build</code> /{' '}
          <code className="hz-settings-code">hanzo-evo compress --mode bitdelta</code> (ML-DSA-65
          signed, gated by <code className="hz-settings-code">hanzo-evo index sei-compare</code>).
        </div>
      </div>
    </section>
  );
}
