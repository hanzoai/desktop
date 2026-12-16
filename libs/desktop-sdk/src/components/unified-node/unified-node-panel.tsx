// SPDX-License-Identifier: Apache-2.0
import { getBrand } from '@hanzo/desktop-brand-config';
import React, { useCallback, useEffect, useState } from 'react';

import {
  fetchUnifiedNodeSnapshot,
  readStakeRecords,
  setPluginState,
  setValidatorActivation,
  startPoaiMining,
  stopPoaiMining,
  writeStakeRecord,
  type ChainBrand,
  type ChainEnvironment,
  type ChainKey,
  type NodePlugin,
  type UnifiedNodeClientOptions,
  type UnifiedNodeSnapshot,
  type ValidatorStakeRecord,
} from '../../unified-node';
import { ChainMatrix } from './chain-matrix';
import { PluginBrowser } from './plugin-browser';
import type { StakeSubmitPayload } from './stake-delegate-dialog';
import { NODE_STYLES } from './styles';
import { ValidatorPoaiPanel } from './validator-poai-panel';

export type UnifiedNodeTab = 'validators' | 'plugins' | 'chains';

export interface UnifiedNodePanelProps {
  /** Override default active brand tab (defaults to active build brand from getBrand()). */
  initialBrand?: ChainBrand;
  /** Override default active tab. */
  initialTab?: UnifiedNodeTab;
  /** Optional connected EVM wallet address for PoAI mining & staking flows. */
  connectedAddress?: string | null;
  /** Optional daemon/RPC client options (useful for tests or custom ports). */
  clientOptions?: UnifiedNodeClientOptions;
  /** Auto-poll interval in ms (set 0 to disable polling). Default 15000ms. */
  pollIntervalMs?: number;
  /** Optional back button callback when rendered full-page in the desktop shell. */
  onBack?: () => void;
  className?: string;
}

export const UnifiedNodePanel: React.FC<UnifiedNodePanelProps> = ({
  initialBrand,
  initialTab = 'validators',
  connectedAddress = null,
  clientOptions,
  pollIntervalMs = 15000,
  onBack,
  className,
}) => {
  const brandCfg = getBrand();
  const [selectedBrand, setSelectedBrand] = useState<ChainBrand>(
    initialBrand ?? brandCfg.brand,
  );
  const [selectedEnv, setSelectedEnv] = useState<ChainEnvironment>('mainnet');
  const [activeTab, setActiveTab] = useState<UnifiedNodeTab>(initialTab);
  const [snapshot, setSnapshot] = useState<UnifiedNodeSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [stakes, setStakes] = useState<Record<ChainKey, ValidatorStakeRecord>>(
    () => readStakeRecords(),
  );
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);
  const [pluginStatusMessage, setPluginStatusMessage] = useState<string | null>(
    null,
  );
  const [busyPoai, setBusyPoai] = useState(false);
  const [busyValidator, setBusyValidator] = useState(false);
  const [validatorFeedback, setValidatorFeedback] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const next = await fetchUnifiedNodeSnapshot(clientOptions);
      setSnapshot(next);
      setStakes(readStakeRecords());
    } finally {
      setLoading(false);
    }
  }, [clientOptions]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!pollIntervalMs || pollIntervalMs <= 0) return;
    const id = window.setInterval(() => {
      void refresh();
    }, pollIntervalMs);
    return () => window.clearInterval(id);
  }, [pollIntervalMs, refresh]);

  const handlePluginAction = async (
    plugin: NodePlugin,
    next: { installed: boolean; enabled: boolean },
  ) => {
    setBusyPluginId(plugin.id);
    try {
      const res = await setPluginState(plugin.id, next, clientOptions);
      setPluginStatusMessage(res.message);
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              plugins: prev.plugins.map((p) =>
                p.id === plugin.id
                  ? {
                      ...p,
                      installed: next.installed,
                      enabled: next.enabled,
                      running: next.enabled && res.syncState === 'synced',
                      syncState: res.syncState,
                    }
                  : p,
              ),
            }
          : prev,
      );
    } finally {
      setBusyPluginId(null);
    }
  };

  const handleTogglePoai = async (
    enable: boolean,
    network: ChainEnvironment,
  ) => {
    setBusyPoai(true);
    try {
      const nodeId =
        snapshot?.mine.node_id ??
        `${brandCfg.brand}-node-${(connectedAddress ?? 'local').slice(0, 8).replace(/[^A-Za-z0-9._-]/g, '')}`;
      const publicKey =
        connectedAddress ??
        snapshot?.mine.public_key ??
        'hanzo-local-poai-ed25519-key';

      const nextMine = enable
        ? await startPoaiMining(
            {
              nodeId,
              network,
              publicKey,
              maxConcurrency: snapshot?.mine.max_concurrency ?? 4,
              model: snapshot?.hardware.activeModel ?? 'zen7',
              executionClasses: [snapshot?.hardware.teeTier ?? 'public'],
            },
            clientOptions,
          )
        : await stopPoaiMining(clientOptions);

      setSnapshot((prev) => (prev ? { ...prev, mine: nextMine } : prev));
      setValidatorFeedback(
        enable
          ? `PoAI AI mining enabled on Hanzo ${network} (${nextMine.syncState === 'daemon' ? 'synced with hanzod' : 'local staged'}).`
          : 'PoAI AI mining stopped.',
      );
    } finally {
      setBusyPoai(false);
    }
  };

  const handleRecordStake = (
    brand: ChainBrand,
    env: ChainEnvironment,
    payload: StakeSubmitPayload,
  ) => {
    const key: ChainKey = `${brand}-${env}`;
    const prev = stakes[key];
    const nextMap = writeStakeRecord({
      brand,
      environment: env,
      walletAddress: payload.walletAddress,
      mode: payload.mode,
      validatorNodeId: payload.validatorNodeId,
      stakedAmount: (prev?.stakedAmount ?? 0) + payload.amount,
      validatorActive: Boolean(prev?.validatorActive),
      updatedAt: Date.now(),
    });
    setStakes(nextMap);
    setValidatorFeedback(
      `Staked ${payload.amount.toLocaleString()} for ${brand.toUpperCase()} ${env} (${payload.mode}).`,
    );
  };

  const handleToggleValidator = async (
    brand: ChainBrand,
    env: ChainEnvironment,
    enable: boolean,
  ) => {
    setBusyValidator(true);
    try {
      const res = await setValidatorActivation(brand, env, enable, clientOptions);
      setStakes(readStakeRecords());
      setValidatorFeedback(res.message);
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              chains: prev.chains.map((c) =>
                c.spec.brand === brand && c.spec.environment === env
                  ? { ...c, validatorActive: enable }
                  : c,
              ),
            }
          : prev,
      );
    } finally {
      setBusyValidator(false);
    }
  };

  const onlineChains = snapshot?.chains.filter((c) => c.online).length ?? 0;
  const enabledPlugins = snapshot?.plugins.filter((p) => p.enabled).length ?? 0;

  return (
    <div
      className={className}
      style={NODE_STYLES.panel}
      data-testid="unified-node-panel"
    >
      {/* Unified Brand Header */}
      <div style={NODE_STYLES.rowBetween}>
        <div style={{ ...NODE_STYLES.col, gap: 4 }}>
          <div style={NODE_STYLES.row}>
            <span style={{ fontSize: 18, fontWeight: 700 }}>
              {brandCfg.name} Unified Node Panel
            </span>
            <span style={NODE_STYLES.badge}>Hanzo · Lux · Zoo</span>
          </div>
          <div style={{ fontSize: 12, ...NODE_STYLES.muted }}>
            Single node control plane for ZAP/HVM1 plugins, PoAI compute mining,
            stake-gated validators, and live 9-chain RPC.
          </div>
        </div>

        <div style={NODE_STYLES.row}>
          <span
            style={{
              ...NODE_STYLES.badge,
              color: snapshot?.daemonOnline ? NODE_STYLES.good : undefined,
            }}
            data-testid="daemon-status-badge"
          >
            {snapshot?.daemonOnline
              ? `hanzod ${snapshot.daemonVersion ?? ''} :3690`
              : 'hanzod :3690 offline'}
          </span>

          <span
            style={{
              ...NODE_STYLES.badge,
              color: snapshot?.rpcOnline ? NODE_STYLES.good : undefined,
            }}
            data-testid="rpc-summary-badge"
          >
            {snapshot?.rpcOnline
              ? `${onlineChains}/9 chains :19630`
              : '9-chain RPC :19630 offline'}
          </span>

          <button
            type="button"
            data-testid="node-panel-refresh"
            disabled={loading}
            style={NODE_STYLES.button('outline', loading)}
            onClick={() => void refresh()}
          >
            {loading ? 'Syncing…' : 'Refresh'}
          </button>

          {onBack ? (
            <button
              type="button"
              style={NODE_STYLES.button('outline')}
              onClick={onBack}
            >
              Back to Workspace
            </button>
          ) : null}
        </div>
      </div>

      <hr style={NODE_STYLES.divider} />

      {/* Main Panel Tabs */}
      <div role="tablist" aria-label="Unified Node Panel sections" style={NODE_STYLES.row}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'validators'}
          data-testid="tab-validators"
          style={NODE_STYLES.button(
            activeTab === 'validators' ? 'default' : 'outline',
          )}
          onClick={() => setActiveTab('validators')}
        >
          Validators &amp; PoAI
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'plugins'}
          data-testid="tab-plugins"
          style={NODE_STYLES.button(
            activeTab === 'plugins' ? 'default' : 'outline',
          )}
          onClick={() => setActiveTab('plugins')}
        >
          Plugins ({enabledPlugins}/{snapshot?.plugins.length ?? 0})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'chains'}
          data-testid="tab-chains"
          style={NODE_STYLES.button(
            activeTab === 'chains' ? 'default' : 'outline',
          )}
          onClick={() => setActiveTab('chains')}
        >
          9-Chain Status ({onlineChains}/9)
        </button>
      </div>

      <div style={{ minHeight: 0, flex: 1, overflow: 'auto' }}>
        {activeTab === 'validators' ? (
          snapshot ? (
            <ValidatorPoaiPanel
              selectedBrand={selectedBrand}
              selectedEnv={selectedEnv}
              onSelectBrand={setSelectedBrand}
              onSelectEnv={setSelectedEnv}
              hardware={snapshot.hardware}
              mine={snapshot.mine}
              steward={snapshot.steward}
              chains={snapshot.chains}
              stakes={stakes}
              connectedAddress={connectedAddress}
              busyPoai={busyPoai}
              busyValidator={busyValidator}
              actionFeedback={validatorFeedback}
              onTogglePoai={(enable, network) =>
                void handleTogglePoai(enable, network)
              }
              onToggleValidator={(brand, env, enable) =>
                void handleToggleValidator(brand, env, enable)
              }
              onRecordStake={handleRecordStake}
            />
          ) : (
            <div style={{ fontSize: 12, ...NODE_STYLES.muted }}>
              Loading node state…
            </div>
          )
        ) : null}

        {activeTab === 'plugins' ? (
          snapshot ? (
            <PluginBrowser
              plugins={snapshot.plugins}
              daemonOnline={snapshot.daemonOnline}
              busyPluginId={busyPluginId}
              statusMessage={pluginStatusMessage}
              onPluginAction={(plugin, next) =>
                void handlePluginAction(plugin, next)
              }
            />
          ) : (
            <div style={{ fontSize: 12, ...NODE_STYLES.muted }}>
              Loading plugin catalog…
            </div>
          )
        ) : null}

        {activeTab === 'chains' ? (
          snapshot ? (
            <ChainMatrix
              chains={snapshot.chains}
              rpcOnline={snapshot.rpcOnline}
              rpcVersion={snapshot.rpcVersion}
              rpcMode={snapshot.rpcMode}
              selectedBrand={selectedBrand}
              selectedEnv={selectedEnv}
              onSelectChain={(brand, env) => {
                setSelectedBrand(brand);
                setSelectedEnv(env);
                setActiveTab('validators');
              }}
            />
          ) : (
            <div style={{ fontSize: 12, ...NODE_STYLES.muted }}>
              Probing 9 chains on :19630…
            </div>
          )
        ) : null}
      </div>
    </div>
  );
};
