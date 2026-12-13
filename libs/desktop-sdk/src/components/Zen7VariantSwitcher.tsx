import type { CSSProperties } from 'react';
import {
  ZEN7_VARIANTS,
  classifyZen7Variant,
  type Zen7VariantRole,
  type Zen7VariantSpec,
} from '../zen7';

export interface Zen7VariantSwitcherProps {
  /** Currently active model ID or local path. */
  activeModel: string;
  /** Models currently warm/loaded in the single unified `hanzo-engine` process. */
  warmModels?: readonly string[];
  /** Whether sub-agents automatically route to `zen7-mini` sharing PLE + KV cache. */
  subAgentMiniRouting?: boolean;
  /** Called immediately when the user switches Zen 7 variant (zero cold reload when warm). */
  onSelectVariant: (variant: Zen7VariantSpec) => void;
  /** Called when the user toggles sub-agent Mini routing. */
  onToggleSubAgentMini?: (enabled: boolean) => void;
  className?: string;
}

const WRAP_STYLE: CSSProperties = {
  display: 'grid',
  gap: 6,
  padding: 8,
  borderRadius: 8,
  border: '1px solid rgba(255,255,255,0.12)',
};

const HEADER_STYLE: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  alignItems: 'center',
  gap: 8,
  fontSize: 11,
};

const GRID_STYLE: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  gap: 4,
};

const FOOTER_STYLE: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  alignItems: 'center',
  gap: 8,
  fontSize: 10.5,
};

/**
 * Fluent 4-variant Zen 7 switcher (Flagship · Mini · Coder · Cyber) using pure
 * CSS Grid (`display: grid`) with shared PLE n-gram + unified KV status and
 * sub-agent `zen7-mini` routing toggle.
 */
export function Zen7VariantSwitcher({
  activeModel,
  warmModels = [],
  subAgentMiniRouting = true,
  onSelectVariant,
  onToggleSubAgentMini,
  className,
}: Zen7VariantSwitcherProps) {
  const activeRole = classifyZen7Variant(activeModel);
  const warmRoles = new Set<Zen7VariantRole>();
  for (const m of warmModels) {
    const role = classifyZen7Variant(m);
    if (role) warmRoles.add(role);
  }

  return (
    <div className={className} style={WRAP_STYLE} data-testid="zen7-variant-switcher">
      <div style={HEADER_STYLE}>
        <span style={{ fontWeight: 600 }}>Zen 7 Family</span>
        <span data-testid="zen7-cache-status" style={{ opacity: 0.78 }}>
          {warmRoles.size >= 2
            ? `${warmRoles.size} warm · Shared PLE · Unified KV`
            : 'Shared PLE · Unified KV'}
        </span>
      </div>

      <div style={GRID_STYLE} role="group" aria-label="Switch Zen 7 variant">
        {ZEN7_VARIANTS.map((spec) => {
          const isActive = activeRole === spec.role;
          const isWarm = warmRoles.has(spec.role);
          return (
            <button
              key={spec.id}
              type="button"
              data-testid={`zen7-variant-${spec.role}`}
              data-active={isActive ? 'true' : 'false'}
              data-warm={isWarm ? 'true' : 'false'}
              aria-pressed={isActive}
              onClick={() => onSelectVariant(spec)}
              style={{
                display: 'grid',
                justifyItems: 'start',
                gap: 1,
                padding: '5px 6px',
                borderRadius: 6,
                border: '1px solid rgba(255,255,255,0.14)',
                background: isActive ? '#fafafa' : 'transparent',
                color: isActive ? '#09090b' : 'inherit',
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <span style={{ fontSize: 11, fontWeight: 600 }}>{spec.shortLabel}</span>
              <span style={{ fontSize: 9.5, opacity: 0.75 }}>{spec.roleLabel}</span>
            </button>
          );
        })}
      </div>

      <div style={FOOTER_STYLE}>
        <span style={{ opacity: 0.72 }}>
          {subAgentMiniRouting
            ? 'Sub-agents reuse PLE + KV on Zen 7 Mini'
            : 'Sub-agents use active model'}
        </span>
        {onToggleSubAgentMini ? (
          <button
            type="button"
            data-testid="zen7-subagent-toggle"
            aria-pressed={subAgentMiniRouting}
            onClick={() => onToggleSubAgentMini(!subAgentMiniRouting)}
            style={{
              padding: '2px 8px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.18)',
              background: 'transparent',
              color: 'inherit',
              fontSize: 10,
              cursor: 'pointer',
            }}
          >
            {subAgentMiniRouting ? 'Sub-agents → Mini' : 'Sub-agents: Parent'}
          </button>
        ) : null}
      </div>
    </div>
  );
}
