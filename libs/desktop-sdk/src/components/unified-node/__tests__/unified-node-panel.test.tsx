// SPDX-License-Identifier: Apache-2.0
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { UnifiedNodePanel } from '../unified-node-panel';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function buildMockFetch() {
  let mineActive = false;

  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();

    if (url.endsWith('/v1/node')) {
      return makeJsonResponse({
        version: '0.6.3',
        capabilities: { ai: 'managed', chain: 'steward', mesh: 'p2p-gossip-fabric' },
        routes: [{ prefix: '/v1/chain', name: 'chain', running: true }],
        confidential_compute: { tier: 'public', attestation_ready: false },
      });
    }
    if (url.endsWith('/v1/node/worker')) {
      return makeJsonResponse({
        cpu_model: 'AMD RYZEN AI MAX+ 395',
        cpus: 16,
        gpus: [{ name: 'Radeon 8060S Graphics', memoryTotal: '125127 MiB' }],
        backends: ['CPU', 'ROCM', 'VULKAN'],
        engine: { active_model: 'zen7', port: 36900, running: true },
      });
    }
    if (url.endsWith('/v1/node/tee')) {
      return makeJsonResponse({ tier: 'public', attestation_ready: false });
    }
    if (url.endsWith('/v1/apps')) {
      return makeJsonResponse({ apps: [] });
    }
    if (url.endsWith('/v1/plugins')) {
      return makeJsonResponse({ error: 'not found' }, 404);
    }
    if (url.includes('/v1/plugins/')) {
      return makeJsonResponse({ ok: true });
    }
    if (url.endsWith('/v1/node/mine')) {
      if (method === 'PUT') {
        mineActive = true;
        const payload = JSON.parse(String(init?.body ?? '{}'));
        return makeJsonResponse({
          active: true,
          node_id: payload.node_id,
          network: payload.network,
          attested: false,
          since: 1700000000,
        });
      }
      if (method === 'DELETE') {
        mineActive = false;
        return makeJsonResponse({ active: false, node_id: null, network: null, attested: false });
      }
      return makeJsonResponse({
        active: mineActive,
        node_id: mineActive ? 'hanzo-local' : null,
        network: mineActive ? 'mainnet' : null,
        attested: false,
      });
    }
    if (url.endsWith('/v1/chain')) {
      if (method === 'PUT') {
        const payload = JSON.parse(String(init?.body ?? '{}'));
        return makeJsonResponse({ enabled: true, running: true, network: payload.network });
      }
      if (method === 'DELETE') {
        return makeJsonResponse({ enabled: false, running: false, network: null });
      }
      return makeJsonResponse({ enabled: false, running: false, network: null });
    }
    if (url === 'http://127.0.0.1:19630/') {
      return makeJsonResponse({
        networkId: 1,
        ready: true,
        mode: 'light',
        version: 'lux-node/v0.2.12',
        chains: {
          'hanzo-mainnet': '/v1/chain/hanzo-mainnet',
          'hanzo-testnet': '/v1/chain/hanzo-testnet',
          'hanzo-devnet': '/v1/chain/hanzo-devnet',
          'c-mainnet': '/v1/chain/c-mainnet',
          'c-testnet': '/v1/chain/c-testnet',
          'c-devnet': '/v1/chain/c-devnet',
          'zoo-mainnet': '/v1/chain/zoo-mainnet',
          'zoo-testnet': '/v1/chain/zoo-testnet',
          'zoo-devnet': '/v1/chain/zoo-devnet',
        },
      });
    }
    if (url.startsWith('http://127.0.0.1:19630/v1/chain/')) {
      const req = JSON.parse(String(init?.body ?? '{}'));
      if (req.method === 'eth_blockNumber') {
        return makeJsonResponse({ jsonrpc: '2.0', id: 1, result: '0x64' });
      }
      return makeJsonResponse({ jsonrpc: '2.0', id: 2, result: '0x9063' });
    }

    return makeJsonResponse({}, 404);
  });
}

function renderPanel(props: Partial<React.ComponentProps<typeof UnifiedNodePanel>> = {}) {
  const fetchMock = buildMockFetch();
  const result = render(
    <UnifiedNodePanel
      pollIntervalMs={0}
      connectedAddress="0x9999888877776666555544443333222211110000"
      clientOptions={{ fetchImpl: fetchMock as unknown as typeof fetch }}
      {...props}
    />,
  );
  return { ...result, fetchMock };
}

describe('UnifiedNodePanel', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('enables Hanzo PoAI AI Mining immediately with zero stake required', async () => {
    renderPanel({ initialBrand: 'hanzo' });

    await waitFor(() => {
      expect(screen.getByTestId('hanzo-poai-card')).toBeInTheDocument();
    });

    expect(screen.getByTestId('poai-zero-stake-badge')).toHaveTextContent(
      /ZERO STAKE REQUIRED/i,
    );
    expect(screen.getByTestId('poai-hardware-readiness')).toHaveTextContent(
      /Radeon 8060S Graphics/i,
    );

    const startBtn = screen.getByTestId('poai-mine-button');
    expect(startBtn).not.toBeDisabled();
    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(screen.getByTestId('poai-mine-status-text')).toHaveTextContent(
        /Mining on mainnet/i,
      );
    });
  });

  it('gates Lux Mainnet validator behind 2,000 LUX stake, unlocks via Stake modal, and allows instant Testnet enable', async () => {
    renderPanel({ initialBrand: 'lux' });

    await waitFor(() => {
      expect(screen.getByTestId('validator-staking-card')).toBeInTheDocument();
    });

    expect(screen.getByTestId('stake-gate-badge')).toHaveTextContent(/2,000 \$LUX/i);
    expect(screen.getByTestId('activate-validator-button')).toBeDisabled();

    fireEvent.click(screen.getByTestId('select-env-testnet'));
    expect(screen.getByTestId('instant-testnet-badge')).toHaveTextContent(/0 STAKE REQUIRED/i);
    expect(screen.getByTestId('activate-validator-button')).not.toBeDisabled();

    fireEvent.click(screen.getByTestId('select-env-mainnet'));
    expect(screen.getByTestId('activate-validator-button')).toBeDisabled();

    fireEvent.click(screen.getByTestId('open-stake-dialog-button'));
    await waitFor(() => {
      expect(screen.getByTestId('stake-delegate-dialog')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('stake-confirm-button'));

    await waitFor(() => {
      expect(screen.getByTestId('current-staked-balance')).toHaveTextContent(/2,000 \$LUX/i);
      expect(screen.getByTestId('activate-validator-button')).not.toBeDisabled();
    });

    fireEvent.click(screen.getByTestId('activate-validator-button'));
    await waitFor(() => {
      expect(screen.getByTestId('validator-active-badge')).toHaveTextContent(/VALIDATING/i);
    });
  });

  it('enforces Zoo Mainnet 10,000 ZOO stake gate and supports instant Zoo Devnet activation', async () => {
    renderPanel({ initialBrand: 'zoo' });

    await waitFor(() => {
      expect(screen.getByTestId('stake-gate-badge')).toHaveTextContent(/10,000 \$ZOO/i);
    });
    expect(screen.getByTestId('activate-validator-button')).toBeDisabled();

    fireEvent.click(screen.getByTestId('select-env-devnet'));
    expect(screen.getByTestId('instant-testnet-badge')).toBeInTheDocument();
    expect(screen.getByTestId('activate-validator-button')).not.toBeDisabled();
  });

  it('filters 16 plugins by category & language and installs/toggles plugins in one click', async () => {
    renderPanel({ initialTab: 'plugins' });

    await waitFor(() => {
      expect(screen.getByTestId('plugin-browser')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('plugin-lang-go'));
    expect(screen.getByTestId('plugin-card-lux-go-subnet-evm')).toBeInTheDocument();
    expect(screen.queryByTestId('plugin-card-hanzo-engine-native')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('plugin-install-lux-go-subnet-evm'));
    await waitFor(() => {
      expect(screen.getByTestId('plugin-state-lux-go-subnet-evm')).toHaveTextContent(
        /RUNNING|ENABLED/i,
      );
    });

    fireEvent.click(screen.getByTestId('plugin-lang-all'));
    const search = screen.getByTestId('plugin-search-input');
    fireEvent.change(search, { target: { value: 'sandbox' } });
    expect(screen.getByTestId('plugin-card-hvm1-code-sandbox')).toBeInTheDocument();
  });

  it('displays all 9 live chains from :19630 and navigates to selected chain on click', async () => {
    renderPanel({ initialTab: 'chains' });

    await waitFor(() => {
      expect(screen.getByTestId('nine-chain-matrix')).toBeInTheDocument();
    });

    expect(screen.getByTestId('rpc-health-badge')).toHaveTextContent(/9\/9/i);
    for (const key of [
      'hanzo-mainnet',
      'hanzo-testnet',
      'hanzo-devnet',
      'lux-mainnet',
      'lux-testnet',
      'lux-devnet',
      'zoo-mainnet',
      'zoo-testnet',
      'zoo-devnet',
    ]) {
      expect(screen.getByTestId(`chain-card-${key}`)).toBeInTheDocument();
      expect(screen.getByTestId(`chain-height-${key}`)).toHaveTextContent('#100');
    }

    fireEvent.click(screen.getByTestId('chain-card-zoo-mainnet'));
    await waitFor(() => {
      expect(screen.getByTestId('validator-poai-panel')).toBeInTheDocument();
      expect(screen.getByTestId('stake-gate-badge')).toHaveTextContent(/10,000 \$ZOO/i);
    });
  });
});
