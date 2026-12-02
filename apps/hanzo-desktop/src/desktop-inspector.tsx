import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PanelRight, X } from 'lucide-react';
import { useIam } from '@hanzo/iam/react';
import {
  contextOf,
  readTokens,
  subscribeTokens,
  type Tokens,
  type Turn,
} from '@hanzo/app/lib/tokens';
import { bearer, org, subject, ORG } from '@hanzo/app/lib/session';
import { api } from '@hanzo/app/lib/api';
import {
  machines,
  change,
  state,
  type Machine,
} from '@hanzo/build/api/machines';

// This bridge receives the current Chat's input, reduces it immediately, and
// retains counts only. It never persists conversation text or credentials.
type ContextInput = {
  model: string;
  window?: number;
  messages: readonly Turn[];
  draft?: string;
  tools?: unknown;
  key: string;
};
type Snapshot = ReturnType<typeof contextOf> & {
  model: string;
  capacity: number | null;
  key: string;
  updated: number;
};
declare global {
  interface Window {
    __HANZO_DESKTOP_CONTEXT__?: (input: ContextInput | null) => void;
  }
}
let snapshot: Snapshot | null = null;
let opened = false;
const listeners = new Set<() => void>();
const announce = () => listeners.forEach((notify) => notify());
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
};
window.__HANZO_DESKTOP_CONTEXT__ = (input) => {
  snapshot = input
    ? {
        ...contextOf(input.messages, input.draft, input.tools),
        model: input.model,
        capacity: input.window && input.window > 0 ? input.window : null,
        key: input.key,
        updated: Date.now(),
      }
    : null;
  announce();
};
function setOpen(value: boolean) {
  opened = value;
  announce();
}
const number = (value: number) =>
  value.toLocaleString(undefined, { maximumFractionDigits: 0 });
const LINK = 'hanzo auth login\nhanzo link';
const subscribeOrg = (notify: () => void) => {
  window.addEventListener(ORG, notify);
  window.addEventListener('storage', notify);
  return () => {
    window.removeEventListener(ORG, notify);
    window.removeEventListener('storage', notify);
  };
};
const readIdentity = () => `${org() ?? ''}:${subject() ?? ''}`;

export function InspectorToggle() {
  const open = useSyncExternalStore(subscribe, () => opened);
  return (
    <button
      type="button"
      className="desktop-inspector-toggle"
      aria-label="Environment and context"
      aria-expanded={open}
      aria-controls="desktop-inspector"
      title="Environment and context"
      onClick={() => setOpen(!open)}
    >
      <PanelRight size={16} aria-hidden="true" />
    </button>
  );
}

function RemoteControl({ navigate }: { navigate: (path: string) => void }) {
  const { isAuthenticated } = useIam();
  const identity = useSyncExternalStore(subscribeOrg, readIdentity);
  // A remount on identity change discards the previous organization's machines.
  return (
    <RemoteMachines
      key={identity}
      signed={isAuthenticated && !!org()}
      navigate={navigate}
    />
  );
}

function RemoteMachines({
  signed,
  navigate,
}: {
  signed: boolean;
  navigate: (path: string) => void;
}) {
  const [list, setList] = useState<Machine[]>([]);
  const [selected, select] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [revision, refresh] = useState(0);
  const live = useRef(true);
  const identity = `${org() ?? ''}:${subject() ?? ''}`;
  const current = useRef(identity);
  current.current = identity;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (!signed) return;
    let active = true;
    let pending = false;
    const target = { api: api(), token: bearer, org: org() };
    const read = async () => {
      if (pending) return;
      pending = true;
      setLoading(true);
      try {
        const result = await machines(target);
        if (active && current.current === identity) {
          setList(result);
          setError('');
          select((id) =>
            result.some((m) => m.id === id) ? id : (result[0]?.id ?? ''),
          );
        }
      } catch (cause) {
        if (active) {
          setList([]);
          setError(
            cause instanceof Error ? cause.message : 'Could not read machines.',
          );
        }
      } finally {
        pending = false;
        if (active) setLoading(false);
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [signed, identity, revision]);
  const machine = list.find((m) => m.id === selected);
  const status = machine ? state(machine) : null;
  const accepting = status === 'online';
  async function toggle() {
    if (!machine || busy) return;
    setBusy(true);
    setError('');
    try {
      await change({ api: api(), token: bearer, org: org() }, machine.id, {
        status: accepting ? 'draining' : 'online',
      });
      if (live.current && current.current === identity) refresh((n) => n + 1);
    } catch (cause) {
      if (live.current)
        setError(
          cause instanceof Error
            ? cause.message
            : 'Could not update the machine.',
        );
    } finally {
      if (live.current) setBusy(false);
    }
  }
  return (
    <section aria-label="Remote control">
      <h3>Remote control</h3>
      <p className="muted">
        With the Hanzo CLI installed, run these commands on the computer you
        want to control. Sign in to the same organization and keep the command
        running.
      </p>
      <pre aria-label="Remote control setup commands">{LINK}</pre>
      <div className="actions">
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(LINK).then(
              () => setCopied(true),
              () =>
                setError(
                  'Clipboard unavailable. Select and copy the commands above.',
                ),
            );
          }}
        >
          {copied ? 'Copied' : 'Copy commands'}
        </button>
        <button type="button" onClick={() => navigate('/dev/machines')}>
          Manage machines
        </button>
      </div>
      {!signed ? (
        <>
          <p className="muted">
            Sign in to see linked machines and their live status.
          </p>
          <button type="button" onClick={() => navigate('/login')}>
            Sign in
          </button>
        </>
      ) : (
        <>
          <div className="metric">
            <span>Linked machines</span>
            <button
              type="button"
              disabled={loading || busy}
              onClick={() => refresh((n) => n + 1)}
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          {list.length > 0 ? (
            <select
              aria-label="Linked machine"
              value={selected}
              disabled={busy}
              onChange={(e) => select(e.target.value)}
            >
              {list.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label || m.host || m.id}
                </option>
              ))}
            </select>
          ) : !loading && !error ? (
            <p className="muted">
              No linked machines yet. Keep hanzo link running, then refresh.
            </p>
          ) : null}
          {machine && (
            <>
              <div className="metric">
                <span>Status</span>
                <span>{status}</span>
              </div>
              {machine.spec?.os && (
                <div className="metric">
                  <span>Environment</span>
                  <span>{machine.spec.os}</span>
                </div>
              )}
              {machine.seen && (
                <p className="muted">
                  Last heartbeat: {new Date(machine.seen).toLocaleString()}
                </p>
              )}
              <div className="metric">
                <span>Accept new runs</span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Accept new remote runs"
                  aria-checked={accepting}
                  disabled={
                    busy ||
                    loading ||
                    !['online', 'draining'].includes(status ?? '')
                  }
                  onClick={() => void toggle()}
                >
                  {busy ? 'Updating…' : accepting ? 'On' : 'Off'}
                </button>
              </div>
              <p className="muted">
                Turning this off pauses new runs. Existing runs and terminal
                sessions continue. Stop hanzo link on the computer to disconnect
                it.
              </p>
              <button type="button" onClick={() => navigate('/tabs')}>
                Open terminals
              </button>
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function DesktopInspector({
  navigate,
  path,
}: {
  navigate: (path: string) => void;
  path: string;
}) {
  const open = useSyncExternalStore(subscribe, () => opened);
  const context = useSyncExternalStore(subscribe, () => snapshot);
  const tokens: Tokens | null = useSyncExternalStore(subscribeTokens, () =>
    context?.key ? readTokens(context.key) : null,
  );
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    close.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      setOpen(false);
      document
        .querySelector<HTMLButtonElement>('.desktop-inspector-toggle')
        ?.focus();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [open]);
  if (!open) return null;
  const chat = path === '/chat' || path.startsWith('/chat/');
  const data = chat ? context : null;
  const percent = data?.capacity ? (data.total / data.capacity) * 100 : null;
  return (
    <aside
      id="desktop-inspector"
      className="desktop-inspector"
      aria-label="Environment and context inspector"
    >
      <header>
        <h2>Environment & context</h2>
        <button
          ref={close}
          type="button"
          aria-label="Close inspector"
          onClick={() => {
            setOpen(false);
            document
              .querySelector<HTMLButtonElement>('.desktop-inspector-toggle')
              ?.focus();
          }}
        >
          <X size={14} />
        </button>
      </header>
      <section>
        <h3>Environment</h3>
        <div className="metric">
          <span>Desktop</span>
          <span>
            {/Windows/.test(navigator.userAgent)
              ? 'Windows'
              : /Mac/.test(navigator.userAgent)
                ? 'macOS'
                : 'Linux'}
          </span>
        </div>
        <div className="metric">
          <span>Workspace</span>
          <span>
            {path.startsWith('/dev')
              ? 'Dev'
              : path.startsWith('/tabs')
                ? 'Terminals'
                : chat
                  ? 'Chat'
                  : 'Hanzo'}
          </span>
        </div>
        {data && (
          <div className="metric">
            <span>Requested model</span>
            <span style={{ maxWidth: 160, overflowWrap: 'anywhere' }}>
              {data.model}
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent('hanzo:open-local-ai', {
                detail: { tab: 'models' },
              }),
            )
          }
        >
          Local AI & node
        </button>
      </section>
      <section aria-label="Context breakdown">
        <h3>Context</h3>
        {data ? (
          <>
            <div className="metric">
              <span>
                {percent === null
                  ? 'Estimated tokens'
                  : `${percent.toFixed(1)}% used · estimated`}
              </span>
              <span>
                {number(data.total)}
                {data.capacity ? ` / ${number(data.capacity)}` : ''}
              </span>
            </div>
            {percent !== null && (
              <progress
                aria-label="Estimated context used"
                max={100}
                value={Math.min(100, percent)}
              />
            )}
            {data.rows.map((row) => (
              <div className="metric" key={row.name}>
                <span>{row.name}</span>
                <span>{number(row.tokens)}</span>
              </div>
            ))}
            {data.capacity && (
              <div className="metric">
                <span>Remaining · estimated</span>
                <span>{number(Math.max(0, data.capacity - data.total))}</span>
              </div>
            )}
            <p className="muted">
              Text estimates from the current conversation and draft.
              Server-added instructions, deferred tools, skills, and compaction
              reserves are not reported.
            </p>
            {!data.capacity && (
              <p className="muted">
                This model does not report its context capacity.
              </p>
            )}
            {data.images && (
              <p className="muted">Attachment token costs are not included.</p>
            )}
            <details>
              <summary>Last response · reported tokens</summary>
              {tokens ? (
                Object.entries({
                  Input: tokens.input,
                  Output: tokens.output,
                  'Cached input': tokens.cached,
                  Reasoning: tokens.reasoning,
                  Total: tokens.total,
                })
                  .filter(([, value]) => value !== undefined)
                  .map(([label, value]) => (
                    <div className="metric" key={label}>
                      <span>{label}</span>
                      <span>{number(value!)}</span>
                    </div>
                  ))
              ) : (
                <p className="muted">
                  The provider has not reported token usage for this turn.
                </p>
              )}
            </details>
          </>
        ) : (
          <p className="muted">
            {chat
              ? 'Waiting for conversation context…'
              : 'Open a chat to inspect its context. Dev run usage remains available in the run’s usage control.'}
          </p>
        )}
      </section>
      <RemoteControl navigate={navigate} />
    </aside>
  );
}
