// SPDX-License-Identifier: Apache-2.0
import React from 'react';

import type {
  ChainBrand,
  ChainEnvironment,
  ChainRuntimeStatus,
} from '../../unified-node';
import { NODE_STYLES } from './styles';

export interface ChainMatrixProps {
  chains: ChainRuntimeStatus[];
  rpcOnline: boolean;
  rpcVersion: string | null;
  rpcMode: string | null;
  selectedBrand: ChainBrand;
  selectedEnv: ChainEnvironment;
  onSelectChain?: (brand: ChainBrand, env: ChainEnvironment) => void;
}

const BRAND_ORDER: readonly { id: ChainBrand; label: string; token: string }[] = [
  { id: 'hanzo', label: 'Hanzo', token: '$AI' },
  { id: 'lux', label: 'Lux', token: '$LUX' },
  { id: 'zoo', label: 'Zoo', token: '$ZOO' },
];

export const ChainMatrix: React.FC<ChainMatrixProps> = ({
  chains,
  rpcOnline,
  rpcVersion,
  rpcMode,
  selectedBrand,
  selectedEnv,
  onSelectChain,
}) => {
  const onlineCount = chains.filter((c) => c.online).length;

  return (
    <div style={{ ...NODE_STYLES.col, gap: 16 }} data-testid="nine-chain-matrix">
      <div style={NODE_STYLES.rowBetween}>
        <div style={{ ...NODE_STYLES.col, gap: 4 }}>
          <div style={{ fontSize: 15, fontWeight: 600 }}>
            Unified 9-Chain Network Status
          </div>
          <div style={{ fontSize: 12, ...NODE_STYLES.muted }}>
            Live RPC multiplexer on{' '}
            <span style={NODE_STYLES.mono}>:19630</span> serving Hanzo, Lux, and
            Zoo across Mainnet, Testnet, and Devnet.
          </div>
        </div>

        <span
          style={{
            ...NODE_STYLES.badge,
            color: rpcOnline ? NODE_STYLES.good : NODE_STYLES.bad,
          }}
          data-testid="rpc-health-badge"
        >
          {rpcOnline
            ? `ONLINE · ${onlineCount}/9 · ${rpcVersion ?? 'lux-node'}${rpcMode ? ` (${rpcMode})` : ''}`
            : 'RPC :19630 OFFLINE'}
        </span>
      </div>

      <div style={{ ...NODE_STYLES.col, gap: 14 }}>
        {BRAND_ORDER.map((group) => {
          const groupChains = chains.filter((c) => c.spec.brand === group.id);
          return (
            <div
              key={group.id}
              style={{ ...NODE_STYLES.col, gap: 8 }}
              data-testid={`chain-row-${group.id}`}
            >
              <div style={NODE_STYLES.row}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{group.label}</span>
                <span style={{ fontSize: 11, ...NODE_STYLES.mono, ...NODE_STYLES.quiet }}>
                  {group.token}
                </span>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: 10,
                }}
              >
                {groupChains.map((entry) => {
                  const isSelected =
                    entry.spec.brand === selectedBrand &&
                    entry.spec.environment === selectedEnv;
                  return (
                    <div
                      key={entry.spec.key}
                      data-testid={`chain-card-${entry.spec.key}`}
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        onSelectChain?.(entry.spec.brand, entry.spec.environment)
                      }
                      onKeyDown={(e: React.KeyboardEvent) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectChain?.(entry.spec.brand, entry.spec.environment);
                        }
                      }}
                      style={{
                        ...NODE_STYLES.card,
                        padding: 14,
                        gap: 8,
                        cursor: 'pointer',
                        borderColor: isSelected
                          ? 'rgba(255,255,255,0.65)'
                          : 'rgba(255,255,255,0.12)',
                      }}
                    >
                      <div style={NODE_STYLES.rowBetween}>
                        <div style={NODE_STYLES.row}>
                          <span style={{ fontSize: 13, fontWeight: 600 }}>
                            {entry.spec.environment.charAt(0).toUpperCase() +
                              entry.spec.environment.slice(1)}
                          </span>
                          {entry.validatorActive ? (
                            <span
                              style={{ ...NODE_STYLES.badge, color: NODE_STYLES.good }}
                            >
                              Validating
                            </span>
                          ) : null}
                        </div>
                        <span
                          style={{
                            fontSize: 11,
                            ...NODE_STYLES.mono,
                            color: entry.online ? NODE_STYLES.good : undefined,
                            opacity: entry.online ? 1 : 0.56,
                          }}
                          data-testid={`chain-status-${entry.spec.key}`}
                        >
                          {entry.online ? 'LIVE' : 'OFFLINE'}
                        </span>
                      </div>

                      <div style={NODE_STYLES.rowBetween}>
                        <span
                          style={{
                            fontSize: 11,
                            ...NODE_STYLES.mono,
                            ...NODE_STYLES.muted,
                          }}
                        >
                          Chain ID {entry.reportedChainId ?? entry.spec.chainId}
                        </span>
                        <span
                          style={{ fontSize: 11, ...NODE_STYLES.mono }}
                          data-testid={`chain-height-${entry.spec.key}`}
                        >
                          {entry.blockHeight !== null
                            ? `#${entry.blockHeight.toLocaleString()}`
                            : '—'}
                        </span>
                      </div>

                      <div style={NODE_STYLES.rowBetween}>
                        <span
                          style={{
                            fontSize: 11,
                            ...NODE_STYLES.mono,
                            ...NODE_STYLES.quiet,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {entry.spec.rpcPath}
                        </span>
                        {entry.latencyMs !== null && entry.online ? (
                          <span
                            style={{
                              fontSize: 11,
                              ...NODE_STYLES.mono,
                              ...NODE_STYLES.quiet,
                            }}
                          >
                            {entry.latencyMs}ms
                          </span>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
