// SPDX-License-Identifier: Apache-2.0
import React, { useEffect, useState } from 'react';

import type { ChainSpec } from '../../unified-node';
import { NODE_STYLES } from './styles';

export interface StakeSubmitPayload {
  walletAddress: string;
  mode: 'validator' | 'delegate';
  validatorNodeId: string;
  amount: number;
}

export interface StakeDelegateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  spec: ChainSpec;
  connectedAddress: string | null;
  currentStaked: number;
  onConfirmStake: (payload: StakeSubmitPayload) => void;
}

const DEMO_WALLET_PREFIX: Record<ChainSpec['brand'], string> = {
  hanzo: '0x369630000000000000000000000000000000AI01',
  lux: '0x9636900000000000000000000000000000001001',
  zoo: '0x2002000000000000000000000000000000002001',
};

export const StakeDelegateDialog: React.FC<StakeDelegateDialogProps> = ({
  open,
  onOpenChange,
  spec,
  connectedAddress,
  currentStaked,
  onConfirmStake,
}) => {
  const remainingMin = Math.max(0, spec.minValidatorStake - currentStaked);
  const defaultAmount =
    remainingMin > 0
      ? remainingMin
      : spec.minValidatorStake > 0
        ? spec.minValidatorStake
        : 500;

  const [walletAddress, setWalletAddress] = useState(connectedAddress ?? '');
  const [mode, setMode] = useState<'validator' | 'delegate'>('validator');
  const [validatorNodeId, setValidatorNodeId] = useState(
    `NodeID-${spec.brand}-${spec.environment}-primary`,
  );
  const [amountText, setAmountText] = useState(String(defaultAmount));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setWalletAddress((prev) => connectedAddress ?? prev);
      setValidatorNodeId(`NodeID-${spec.brand}-${spec.environment}-primary`);
      setAmountText(String(defaultAmount));
      setError(null);
    }
  }, [open, spec.key, spec.brand, spec.environment, connectedAddress, defaultAmount]);

  if (!open) return null;

  const parsedAmount = Number(amountText);
  const projectedTotal =
    currentStaked +
    (Number.isFinite(parsedAmount) && parsedAmount > 0 ? parsedAmount : 0);
  const unlocksMainnet =
    spec.minValidatorStake === 0 || projectedTotal >= spec.minValidatorStake;

  const handleConnectLocalWallet = () => {
    setWalletAddress(connectedAddress || DEMO_WALLET_PREFIX[spec.brand]);
    setError(null);
  };

  const handleConfirm = () => {
    const trimmedWallet = walletAddress.trim();
    if (!trimmedWallet || trimmedWallet.length < 10) {
      setError('Connect a wallet or enter a valid 0x EVM address first.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError(`Enter a positive ${spec.token} stake amount.`);
      return;
    }
    onConfirmStake({
      walletAddress: trimmedWallet,
      mode,
      validatorNodeId: validatorNodeId.trim() || `NodeID-${spec.brand}-local`,
      amount: parsedAmount,
    });
    onOpenChange(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Stake / Delegate ${spec.token} on ${spec.label}`}
      data-testid="stake-delegate-dialog"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'rgba(0,0,0,0.72)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        style={{
          ...NODE_STYLES.card,
          width: '100%',
          maxWidth: 520,
          background: '#09090b',
          border: '1px solid rgba(255,255,255,0.18)',
          gap: 14,
        }}
      >
        <div style={{ ...NODE_STYLES.col, gap: 4 }}>
          <div style={{ fontSize: 16, fontWeight: 600 }}>
            Stake / Delegate {spec.token} on {spec.label}
          </div>
          <div style={{ fontSize: 12, ...NODE_STYLES.muted }}>
            {spec.stakingOptional
              ? `Optional staking boosts your Hanzo validator weight. PoAI compute mining remains available with 0 ${spec.token} staked.`
              : spec.minValidatorStake > 0
                ? `Mainnet validator activation requires at least ${spec.minValidatorStake.toLocaleString()} ${spec.token} staked.`
                : `Testnet and devnet validators require 0 ${spec.token} minimum stake; you can still test delegation flows here.`}
          </div>
        </div>

        {/* Mode Toggle */}
        <div style={{ ...NODE_STYLES.col, gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 600 }}>Staking Mode</span>
          <div style={NODE_STYLES.row}>
            <button
              type="button"
              data-testid="stake-mode-validator"
              style={NODE_STYLES.button(mode === 'validator' ? 'default' : 'outline')}
              onClick={() => setMode('validator')}
            >
              Self-Stake Validator
            </button>
            <button
              type="button"
              data-testid="stake-mode-delegate"
              style={NODE_STYLES.button(mode === 'delegate' ? 'default' : 'outline')}
              onClick={() => setMode('delegate')}
            >
              Delegate to Validator
            </button>
          </div>
        </div>

        {/* Wallet Connection */}
        <div style={{ ...NODE_STYLES.col, gap: 6 }}>
          <div style={NODE_STYLES.rowBetween}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>Wallet Address</span>
            <button
              type="button"
              data-testid="stake-connect-wallet"
              style={NODE_STYLES.button('outline')}
              onClick={handleConnectLocalWallet}
            >
              {connectedAddress ? 'Use Connected Wallet' : 'Connect Wallet'}
            </button>
          </div>
          <input
            aria-label="Wallet address"
            data-testid="stake-wallet-input"
            placeholder="0x..."
            value={walletAddress}
            onChange={(e) => {
              setWalletAddress(e.target.value);
              setError(null);
            }}
            style={NODE_STYLES.input}
          />
        </div>

        {mode === 'delegate' ? (
          <div style={{ ...NODE_STYLES.col, gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>
              Target Validator Node ID
            </span>
            <input
              aria-label="Validator Node ID"
              data-testid="stake-validator-node-input"
              value={validatorNodeId}
              onChange={(e) => setValidatorNodeId(e.target.value)}
              style={NODE_STYLES.input}
            />
          </div>
        ) : null}

        {/* Stake Amount */}
        <div style={{ ...NODE_STYLES.col, gap: 6 }}>
          <div style={NODE_STYLES.rowBetween}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>
              Amount ({spec.token})
            </span>
            <span style={{ fontSize: 11, ...NODE_STYLES.mono, ...NODE_STYLES.muted }}>
              Current: {currentStaked.toLocaleString()} {spec.token}
            </span>
          </div>

          <input
            aria-label="Stake amount"
            data-testid="stake-amount-input"
            type="number"
            min="1"
            step="100"
            value={amountText}
            onChange={(e) => {
              setAmountText(e.target.value);
              setError(null);
            }}
            style={NODE_STYLES.input}
          />

          <div style={NODE_STYLES.row}>
            {[
              spec.minValidatorStake || 500,
              (spec.minValidatorStake || 500) * 2,
              (spec.minValidatorStake || 500) * 5,
            ].map((preset) => (
              <button
                key={preset}
                type="button"
                style={NODE_STYLES.button('outline')}
                onClick={() => setAmountText(String(preset))}
              >
                {preset.toLocaleString()} {spec.token}
              </button>
            ))}
          </div>
        </div>

        <hr style={NODE_STYLES.divider} />

        {/* Summary Box */}
        <div style={{ ...NODE_STYLES.sunken, ...NODE_STYLES.rowBetween }}>
          <div style={{ ...NODE_STYLES.col, gap: 4 }}>
            <span style={{ fontSize: 12, fontWeight: 600 }}>
              Projected Staked Balance
            </span>
            <span style={{ fontSize: 11, ...NODE_STYLES.mono, ...NODE_STYLES.muted }}>
              {projectedTotal.toLocaleString()} {spec.token}
              {spec.minValidatorStake > 0
                ? ` / ${spec.minValidatorStake.toLocaleString()} ${spec.token} min`
                : ''}
            </span>
          </div>
          <span
            style={{
              ...NODE_STYLES.badge,
              color: unlocksMainnet ? NODE_STYLES.good : undefined,
            }}
          >
            {unlocksMainnet ? 'Unlocks Validator' : 'Below Minimum'}
          </span>
        </div>

        {error ? (
          <div
            style={{ fontSize: 12, color: NODE_STYLES.bad }}
            data-testid="stake-error"
          >
            {error}
          </div>
        ) : null}

        <div style={{ ...NODE_STYLES.row, justifyContent: 'flex-end' }}>
          <button
            type="button"
            style={NODE_STYLES.button('outline')}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="stake-confirm-button"
            style={NODE_STYLES.button('default')}
            onClick={handleConfirm}
          >
            Confirm Stake (
            {Number.isFinite(parsedAmount) && parsedAmount > 0
              ? parsedAmount.toLocaleString()
              : 0}{' '}
            {spec.token})
          </button>
        </div>
      </div>
    </div>
  );
};
