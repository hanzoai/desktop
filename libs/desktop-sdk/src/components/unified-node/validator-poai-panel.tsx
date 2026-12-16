// SPDX-License-Identifier: Apache-2.0
import React, { useState } from 'react';

import {
  getChainSpec,
  type ChainBrand,
  type ChainEnvironment,
  type ChainKey,
  type ChainRuntimeStatus,
  type HardwareReadiness,
  type PoaiMineStatus,
  type StewardChainStatus,
  type ValidatorStakeRecord,
} from '../../unified-node';
import {
  StakeDelegateDialog,
  type StakeSubmitPayload,
} from './stake-delegate-dialog';
import { NODE_STYLES } from './styles';

export interface ValidatorPoaiPanelProps {
  selectedBrand: ChainBrand;
  selectedEnv: ChainEnvironment;
  onSelectBrand: (brand: ChainBrand) => void;
  onSelectEnv: (env: ChainEnvironment) => void;
  hardware: HardwareReadiness;
  mine: PoaiMineStatus;
  steward: StewardChainStatus;
  chains: ChainRuntimeStatus[];
  stakes: Record<ChainKey, ValidatorStakeRecord>;
  connectedAddress: string | null;
  busyPoai: boolean;
  busyValidator: boolean;
  actionFeedback: string | null;
  onTogglePoai: (enable: boolean, network: ChainEnvironment) => void;
  onToggleValidator: (
    brand: ChainBrand,
    env: ChainEnvironment,
    enable: boolean,
  ) => void;
  onRecordStake: (
    brand: ChainBrand,
    env: ChainEnvironment,
    payload: StakeSubmitPayload,
  ) => void;
}

const BRANDS: readonly { id: ChainBrand; label: string; tagline: string }[] = [
  { id: 'hanzo', label: 'Hanzo', tagline: 'PoAI Compute (0 Stake) + Optional $AI Stake' },
  { id: 'lux', label: 'Lux', tagline: 'Stake-Gated Mainnet Validator · Instant Testnet' },
  { id: 'zoo', label: 'Zoo', tagline: 'DeSci Stake-Gated Mainnet · Instant Testnet' },
];

const ENVIRONMENTS: readonly { id: ChainEnvironment; label: string }[] = [
  { id: 'mainnet', label: 'Mainnet' },
  { id: 'testnet', label: 'Testnet' },
  { id: 'devnet', label: 'Devnet' },
];

export const ValidatorPoaiPanel: React.FC<ValidatorPoaiPanelProps> = ({
  selectedBrand,
  selectedEnv,
  onSelectBrand,
  onSelectEnv,
  hardware,
  mine,
  steward,
  chains,
  stakes,
  connectedAddress,
  busyPoai,
  busyValidator,
  actionFeedback,
  onTogglePoai,
  onToggleValidator,
  onRecordStake,
}) => {
  const [stakeModalOpen, setStakeModalOpen] = useState(false);

  const spec = getChainSpec(selectedBrand, selectedEnv);
  const chainStatus = chains.find((c) => c.spec.key === spec.key);
  const stakeRecord = stakes[spec.key];
  const currentStaked = stakeRecord?.stakedAmount ?? 0;

  const isMainnetStakeGated =
    !spec.stakingOptional &&
    spec.environment === 'mainnet' &&
    spec.minValidatorStake > 0;
  const stakeSatisfied =
    !isMainnetStakeGated || currentStaked >= spec.minValidatorStake;
  const stakeProgressPct =
    spec.minValidatorStake > 0
      ? Math.min(100, Math.round((currentStaked / spec.minValidatorStake) * 100))
      : 100;

  const isValidatorActive =
    Boolean(stakeRecord?.validatorActive) ||
    (selectedBrand === 'hanzo' &&
      steward.running &&
      steward.network === selectedEnv);

  const gpuPrimary = hardware.gpus[0];
  const computeReady = hardware.gpus.length > 0 || hardware.cpus > 0;

  return (
    <div style={{ ...NODE_STYLES.col, gap: 14 }} data-testid="validator-poai-panel">
      {/* Network Brand + Environment Selectors */}
      <div style={NODE_STYLES.rowBetween}>
        <div style={NODE_STYLES.row} data-testid="network-brand-selector">
          {BRANDS.map((b) => {
            const active = selectedBrand === b.id;
            return (
              <button
                key={b.id}
                type="button"
                data-testid={`select-brand-${b.id}`}
                style={NODE_STYLES.button(active ? 'default' : 'outline')}
                onClick={() => onSelectBrand(b.id)}
              >
                {b.label}
              </button>
            );
          })}
        </div>

        <div style={NODE_STYLES.row} data-testid="network-env-selector">
          {ENVIRONMENTS.map((env) => {
            const active = selectedEnv === env.id;
            return (
              <button
                key={env.id}
                type="button"
                data-testid={`select-env-${env.id}`}
                style={NODE_STYLES.button(active ? 'default' : 'outline')}
                onClick={() => onSelectEnv(env.id)}
              >
                {env.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Network Summary Strip */}
      <div style={{ ...NODE_STYLES.sunken, ...NODE_STYLES.rowBetween }}>
        <div style={{ ...NODE_STYLES.col, gap: 4 }}>
          <div style={NODE_STYLES.row}>
            <span style={{ fontSize: 15, fontWeight: 600 }}>{spec.label}</span>
            <span style={NODE_STYLES.badge}>Chain ID {spec.chainId}</span>
            <span style={NODE_STYLES.badge}>${spec.token}</span>
          </div>
          <div style={{ fontSize: 12, ...NODE_STYLES.muted }}>
            {spec.rewardLabel} · RPC{' '}
            <span style={NODE_STYLES.mono}>{spec.rpcPath}</span>
          </div>
        </div>

        <span
          style={{
            ...NODE_STYLES.badge,
            color: chainStatus?.online ? NODE_STYLES.good : undefined,
          }}
        >
          {chainStatus?.online
            ? `SYNCED #${(chainStatus.blockHeight ?? 0).toLocaleString()}`
            : 'RPC STANDBY'}
        </span>
      </div>

      {actionFeedback ? (
        <div
          style={{ ...NODE_STYLES.sunken, fontSize: 12, ...NODE_STYLES.muted }}
          data-testid="validator-feedback-banner"
        >
          {actionFeedback}
        </div>
      ) : null}

      {/* HANZO: PoAI AI Mining (Zero Stake Required) */}
      {selectedBrand === 'hanzo' ? (
        <div style={NODE_STYLES.card} data-testid="hanzo-poai-card">
          <div style={NODE_STYLES.rowBetween}>
            <div style={{ ...NODE_STYLES.col, gap: 4, flex: 1, minWidth: 240 }}>
              <div style={NODE_STYLES.row}>
                <span style={{ fontSize: 15, fontWeight: 600 }}>
                  AI Mining (PoAI — Provide Compute)
                </span>
                <span
                  style={{ ...NODE_STYLES.badge, color: NODE_STYLES.good }}
                  data-testid="poai-zero-stake-badge"
                >
                  ZERO STAKE REQUIRED
                </span>
              </div>
              <div style={{ fontSize: 12, ...NODE_STYLES.muted }}>
                Serve local Zen &amp; inference workloads on Hanzo {selectedEnv}{' '}
                and earn verified Proof-of-AI receipts via{' '}
                <span style={NODE_STYLES.mono}>/v1/node/mine</span>.
              </div>
            </div>

            <div style={NODE_STYLES.row}>
              <input
                type="checkbox"
                role="switch"
                aria-label="Toggle PoAI AI Mining"
                data-testid="poai-mine-switch"
                checked={mine.active}
                disabled={busyPoai}
                onChange={(e) => onTogglePoai(e.target.checked, selectedEnv)}
              />
              <button
                type="button"
                data-testid="poai-mine-button"
                disabled={busyPoai}
                style={NODE_STYLES.button(
                  mine.active ? 'outline' : 'default',
                  busyPoai,
                )}
                onClick={() => onTogglePoai(!mine.active, selectedEnv)}
              >
                {busyPoai
                  ? 'Updating…'
                  : mine.active
                    ? 'Stop PoAI Mining'
                    : 'Start PoAI Mining'}
              </button>
            </div>
          </div>

          {/* GPU / Compute Readiness Strip */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 10,
            }}
            data-testid="poai-hardware-readiness"
          >
            <div style={{ ...NODE_STYLES.sunken, ...NODE_STYLES.col, gap: 4 }}>
              <span style={{ fontSize: 11, ...NODE_STYLES.quiet }}>
                GPU / Compute Readiness
              </span>
              <span style={{ fontSize: 13, fontWeight: 600 }}>
                {gpuPrimary
                  ? `${gpuPrimary.name}${gpuPrimary.memoryTotal ? ` (${gpuPrimary.memoryTotal})` : ''}`
                  : hardware.cpuModel ?? 'Local Compute Ready'}
              </span>
              <span style={{ fontSize: 11, ...NODE_STYLES.mono, ...NODE_STYLES.muted }}>
                {computeReady ? 'READY' : 'DETECTING'} · Backends:{' '}
                {hardware.backends.join(', ')}
              </span>
            </div>

            <div style={{ ...NODE_STYLES.sunken, ...NODE_STYLES.col, gap: 4 }}>
              <span style={{ fontSize: 11, ...NODE_STYLES.quiet }}>
                Active Engine &amp; TEE Tier
              </span>
              <span style={{ fontSize: 13, fontWeight: 600 }}>
                {hardware.activeModel ?? 'hanzo-engine'}
              </span>
              <span style={{ fontSize: 11, ...NODE_STYLES.mono, ...NODE_STYLES.muted }}>
                {hardware.engineRunning
                  ? `PORT :${hardware.enginePort ?? 36900}`
                  : 'ENGINE STANDBY'}{' '}
                · TEE: {hardware.teeTier}
              </span>
            </div>

            <div style={{ ...NODE_STYLES.sunken, ...NODE_STYLES.col, gap: 4 }}>
              <span style={{ fontSize: 11, ...NODE_STYLES.quiet }}>
                Receipts &amp; Attestation
              </span>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: mine.active ? NODE_STYLES.good : undefined,
                }}
                data-testid="poai-mine-status-text"
              >
                {mine.active
                  ? `Mining on ${mine.network ?? selectedEnv}`
                  : 'Idle — Ready to Start'}
              </span>
              <span style={{ fontSize: 11, ...NODE_STYLES.mono, ...NODE_STYLES.muted }}>
                {mine.receiptsCount} receipts ·{' '}
                {mine.attested
                  ? 'A-Chain Attested'
                  : 'Awaiting A-Chain Attestation'}
              </span>
            </div>
          </div>

          {mine.error ? (
            <div style={{ fontSize: 11, ...NODE_STYLES.quiet }}>{mine.error}</div>
          ) : null}
        </div>
      ) : null}

      {/* VALIDATOR & STAKING CARD */}
      <div style={NODE_STYLES.card} data-testid="validator-staking-card">
        <div style={NODE_STYLES.rowBetween}>
          <div style={{ ...NODE_STYLES.col, gap: 4, flex: 1, minWidth: 240 }}>
            <div style={NODE_STYLES.row}>
              <span style={{ fontSize: 15, fontWeight: 600 }}>
                {selectedBrand === 'hanzo'
                  ? 'Optional Staking ($AI / $HANZO) & Validator'
                  : `${spec.brandName} ${selectedEnv.charAt(0).toUpperCase() + selectedEnv.slice(1)} Validator`}
              </span>

              {selectedBrand === 'hanzo' ? (
                <span style={NODE_STYLES.badge}>OPTIONAL WEIGHT BOOST</span>
              ) : isMainnetStakeGated ? (
                <span
                  style={{
                    ...NODE_STYLES.badge,
                    color: stakeSatisfied ? NODE_STYLES.good : undefined,
                  }}
                  data-testid="stake-gate-badge"
                >
                  {stakeSatisfied
                    ? 'STAKE REQUIREMENT MET'
                    : `MIN STAKE: ${spec.minValidatorStake.toLocaleString()} $${spec.token}`}
                </span>
              ) : (
                <span
                  style={{ ...NODE_STYLES.badge, color: NODE_STYLES.good }}
                  data-testid="instant-testnet-badge"
                >
                  INSTANT ENABLE · 0 STAKE REQUIRED
                </span>
              )}
            </div>

            <div style={{ fontSize: 12, ...NODE_STYLES.muted }}>
              {selectedBrand === 'hanzo'
                ? 'Stake $AI / $HANZO to boost validator consensus weight and earn block validation rewards alongside PoAI compute.'
                : isMainnetStakeGated
                  ? `Mainnet validation on ${spec.brandName} requires staking at least ${spec.minValidatorStake.toLocaleString()} $${spec.token}. Stake or delegate below to unlock one-click activation.`
                  : `${spec.label} validators activate immediately with zero stake so you can test ZAP consensus, VMs, and precompiles right away.`}
            </div>
          </div>

          <span
            style={{
              ...NODE_STYLES.badge,
              color: isValidatorActive ? NODE_STYLES.good : undefined,
            }}
            data-testid="validator-active-badge"
          >
            {isValidatorActive
              ? 'VALIDATING'
              : stakeSatisfied
                ? 'READY TO ACTIVATE'
                : 'STAKE REQUIRED'}
          </span>
        </div>

        {/* Stake Balance & Progress */}
        <div style={{ ...NODE_STYLES.col, gap: 6 }}>
          <div style={NODE_STYLES.rowBetween}>
            <span style={{ fontSize: 12, ...NODE_STYLES.muted }}>
              Current Staked Balance
            </span>
            <span
              style={{ fontSize: 13, fontWeight: 600, ...NODE_STYLES.mono }}
              data-testid="current-staked-balance"
            >
              {currentStaked.toLocaleString()} ${spec.token}
              {spec.minValidatorStake > 0
                ? ` / ${spec.minValidatorStake.toLocaleString()} $${spec.token}`
                : ''}
            </span>
          </div>

          {spec.minValidatorStake > 0 ? (
            <div
              role="progressbar"
              aria-valuenow={stakeProgressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              style={{
                height: 6,
                width: '100%',
                borderRadius: 999,
                background: 'rgba(255,255,255,0.1)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  height: '100%',
                  width: `${stakeProgressPct}%`,
                  background: stakeSatisfied ? NODE_STYLES.good : '#fafafa',
                  transition: 'width 150ms ease',
                }}
              />
            </div>
          ) : null}

          {stakeRecord?.walletAddress ? (
            <span style={{ fontSize: 11, ...NODE_STYLES.mono, ...NODE_STYLES.quiet }}>
              Wallet: {stakeRecord.walletAddress} · Mode: {stakeRecord.mode}
            </span>
          ) : null}
        </div>

        <hr style={NODE_STYLES.divider} />

        {/* Action Buttons */}
        <div style={NODE_STYLES.rowBetween}>
          <button
            type="button"
            data-testid="open-stake-dialog-button"
            style={NODE_STYLES.button('outline')}
            onClick={() => setStakeModalOpen(true)}
          >
            {currentStaked > 0
              ? `Add Stake / Delegate ($${spec.token})`
              : `Stake / Delegate ($${spec.token})`}
          </button>

          <button
            type="button"
            data-testid="activate-validator-button"
            disabled={busyValidator || (!isValidatorActive && !stakeSatisfied)}
            style={NODE_STYLES.button(
              isValidatorActive ? 'outline' : 'default',
              busyValidator || (!isValidatorActive && !stakeSatisfied),
            )}
            onClick={() =>
              onToggleValidator(selectedBrand, selectedEnv, !isValidatorActive)
            }
          >
            {busyValidator
              ? 'Updating…'
              : isValidatorActive
                ? `Stop ${spec.label} Validator`
                : stakeSatisfied
                  ? `Activate ${spec.label} Validator`
                  : `Stake ${spec.minValidatorStake.toLocaleString()} $${spec.token} to Unlock`}
          </button>
        </div>
      </div>

      <StakeDelegateDialog
        open={stakeModalOpen}
        onOpenChange={setStakeModalOpen}
        spec={spec}
        connectedAddress={connectedAddress}
        currentStaked={currentStaked}
        onConfirmStake={(payload) =>
          onRecordStake(selectedBrand, selectedEnv, payload)
        }
      />
    </div>
  );
};
