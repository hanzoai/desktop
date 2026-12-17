import type { DaemonHealthSnapshot } from '../daemon';

export interface DaemonControlBarProps {
  health: DaemonHealthSnapshot | null;
  busy?: boolean;
  onStartHanzod: () => void;
  onStopHanzod: () => void;
  onRestartHanzod: () => void;
  onRestartEngine: () => void;
  onStopEngine: () => void;
}

/**
 * Compact `display: grid` lifecycle control surface for `hanzod` + `hanzo-engine`
 * with live online/offline status and Start / Stop / Restart triggers.
 */
export function DaemonControlBar({
  health,
  busy = false,
  onStartHanzod,
  onStopHanzod,
  onRestartHanzod,
  onRestartEngine,
  onStopEngine,
}: DaemonControlBarProps) {
  const hzdOnline = Boolean(health?.hanzod.online);
  const engOnline = Boolean(health?.engine.online);
  const serviceName = health?.hanzod.service || 'hanzod';

  return (
    <div
      data-testid="daemon-control-bar"
      style={{
        display: 'grid',
        gap: 10,
        padding: 12,
        borderRadius: 10,
        border: '1px solid rgba(128, 128, 128, 0.25)',
      }}
    >
      <div
        data-testid="daemon-hanzod-row"
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) auto',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <div style={{ display: 'grid', gap: 2 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>
            {`${serviceName} · ${hzdOnline ? 'Online' : 'Stopped'}`}
          </span>
          <span style={{ fontSize: 11.5, opacity: 0.72 }}>
            {health?.hanzod.url ?? 'http://127.0.0.1:3690'}
          </span>
        </div>
        <div style={{ display: 'grid', gridAutoFlow: 'column', gap: 6 }}>
          {!hzdOnline ? (
            <button
              type="button"
              data-testid="sdk-hanzod-start"
              disabled={busy}
              onClick={onStartHanzod}
            >
              Start
            </button>
          ) : (
            <>
              <button
                type="button"
                data-testid="sdk-hanzod-restart"
                disabled={busy}
                onClick={onRestartHanzod}
              >
                Restart
              </button>
              <button
                type="button"
                data-testid="sdk-hanzod-stop"
                disabled={busy}
                onClick={onStopHanzod}
              >
                Stop
              </button>
            </>
          )}
        </div>
      </div>

      <div
        data-testid="daemon-engine-row"
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) auto',
          alignItems: 'center',
          gap: 10,
          paddingTop: 10,
          borderTop: '1px solid rgba(128, 128, 128, 0.18)',
        }}
      >
        <div style={{ display: 'grid', gap: 2 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>
            {`hanzo-engine · ${engOnline ? 'Running' : 'Idle'}`}
          </span>
          <span style={{ fontSize: 11.5, opacity: 0.72 }}>
            {health?.engine.serving
              ? `Serving ${health.engine.serving}`
              : health?.engine.url ?? 'http://127.0.0.1:36900'}
          </span>
        </div>
        <div style={{ display: 'grid', gridAutoFlow: 'column', gap: 6 }}>
          <button
            type="button"
            data-testid="sdk-engine-restart"
            disabled={busy}
            onClick={onRestartEngine}
          >
            Restart Engine
          </button>
          {engOnline ? (
            <button
              type="button"
              data-testid="sdk-engine-stop"
              disabled={busy}
              onClick={onStopEngine}
            >
              Stop Engine
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
