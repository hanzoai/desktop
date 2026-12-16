// SPDX-License-Identifier: Apache-2.0
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CANONICAL_9_CHAINS,
  FALLBACK_PLUGIN_CATALOG,
  fetchUnifiedNodeSnapshot,
  filterPlugins,
  setPluginState,
  setValidatorActivation,
  startPoaiMining,
  stopPoaiMining,
  type NodePlugin,
} from '../index';

function makeResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('unified-node catalog & client', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('defines all 9 canonical chains with exact chain IDs and stake rules', () => {
    expect(CANONICAL_9_CHAINS).toHaveLength(9);

    const byKey = Object.fromEntries(CANONICAL_9_CHAINS.map((c) => [c.key, c]));
    expect(byKey['hanzo-mainnet'].chainId).toBe(36963);
    expect(byKey['hanzo-mainnet'].poaiSupported).toBe(true);
    expect(byKey['hanzo-mainnet'].stakingOptional).toBe(true);
    expect(byKey['hanzo-testnet'].chainId).toBe(36962);
    expect(byKey['hanzo-devnet'].chainId).toBe(36964);

    expect(byKey['lux-mainnet'].chainId).toBe(96369);
    expect(byKey['lux-mainnet'].rpcAlias).toBe('c-mainnet');
    expect(byKey['lux-mainnet'].minValidatorStake).toBe(2000);
    expect(byKey['lux-testnet'].minValidatorStake).toBe(0);
    expect(byKey['lux-devnet'].minValidatorStake).toBe(0);

    expect(byKey['zoo-mainnet'].chainId).toBe(200200);
    expect(byKey['zoo-mainnet'].minValidatorStake).toBe(10000);
    expect(byKey['zoo-testnet'].chainId).toBe(200201);
    expect(byKey['zoo-devnet'].chainId).toBe(200202);
    expect(byKey['zoo-testnet'].minValidatorStake).toBe(0);
  });

  it('filters ZAP & HVM1 plugins by category, language, and search query', () => {
    const plugins: NodePlugin[] = FALLBACK_PLUGIN_CATALOG.map((p) => ({
      ...p,
      installed: Boolean(p.defaultInstalled),
      enabled: Boolean(p.defaultEnabled),
      running: false,
      source: 'catalog',
      syncState: 'offline',
    }));

    expect(filterPlugins(plugins, { category: 'chains-validators' }).length).toBeGreaterThanOrEqual(5);
    expect(filterPlugins(plugins, { category: 'ai-engines' }).length).toBeGreaterThanOrEqual(3);
    expect(filterPlugins(plugins, { category: 'mcp-tools' }).length).toBeGreaterThanOrEqual(4);
    expect(filterPlugins(plugins, { category: 'storage-mesh' }).length).toBeGreaterThanOrEqual(4);

    for (const lang of ['Rust', 'Go', 'C++', 'WASM'] as const) {
      const matches = filterPlugins(plugins, { language: lang });
      expect(matches.length).toBeGreaterThan(0);
      expect(matches.every((p) => p.language === lang)).toBe(true);
    }

    const wasmSearch = filterPlugins(plugins, { query: 'hvm1' });
    expect(wasmSearch.length).toBeGreaterThan(0);
    expect(wasmSearch.some((p) => p.id === 'hvm1-code-sandbox')).toBe(true);
  });

  it('fetches live daemon (:3690) and 9-chain RPC (:19630) snapshot and discovers apps', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/node')) {
        return makeResponse({
          version: '0.6.3',
          capabilities: { chain: 'steward', ai: 'managed', mesh: 'p2p-gossip-fabric', zap: true },
          routes: [
            { prefix: '/v1/chain', name: 'chain', running: true },
            { prefix: '/v1/mesh', name: 'mesh', running: true },
          ],
          confidential_compute: { tier: 'confidential', attestation_ready: true },
        });
      }
      if (url.endsWith('/v1/node/worker')) {
        return makeResponse({
          cpu_model: 'AMD RYZEN AI MAX+ 395',
          cpus: 16,
          gpus: [{ name: 'Radeon 8060S Graphics', arch: 'gfx1151', memoryTotal: '125127 MiB' }],
          backends: ['CPU', 'ROCM', 'VULKAN'],
          gpu_util_pct: 12,
          engine: { active_model: 'zen7', port: 36900, running: true },
        });
      }
      if (url.endsWith('/v1/node/tee')) {
        return makeResponse({ tier: 'confidential', attestation_ready: true });
      }
      if (url.endsWith('/v1/apps')) {
        return makeResponse({
          apps: [{ id: 'custom-crm-mcp', name: 'CRM MCP Plugin', version: '1.2.0' }],
        });
      }
      if (url.endsWith('/v1/plugins')) {
        return makeResponse({ error: 'not found' }, 404);
      }
      if (url.endsWith('/v1/node/mine')) {
        return makeResponse({
          active: true,
          node_id: 'evo-node',
          network: 'mainnet',
          attested: false,
          max_concurrency: 8,
          since: 1700000000,
        });
      }
      if (url.endsWith('/v1/chain')) {
        return makeResponse({
          enabled: true,
          running: true,
          network: 'mainnet',
          version: '0.2.12',
          embedded: true,
          height: 420,
        });
      }
      if (url === 'http://127.0.0.1:19630/') {
        return makeResponse({
          networkId: 1,
          ready: true,
          mode: 'light',
          version: 'lux-node/v0.2.12',
          chains: {
            'hanzo-mainnet': '/v1/chain/hanzo-mainnet',
            'c-mainnet': '/v1/chain/c-mainnet',
            'zoo-mainnet': '/v1/chain/zoo-mainnet',
          },
        });
      }
      if (url.startsWith('http://127.0.0.1:19630/v1/chain/')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (body.method === 'eth_blockNumber') {
          return makeResponse({ jsonrpc: '2.0', id: 1, result: '0x2a' });
        }
        if (body.method === 'eth_chainId') {
          return makeResponse({ jsonrpc: '2.0', id: 2, result: '0x9063' });
        }
      }
      return makeResponse({ error: 'unexpected' }, 404);
    });

    const snap = await fetchUnifiedNodeSnapshot({
      fetchImpl: fetchMock as unknown as typeof fetch,
      bearerToken: 'test-token',
    });

    expect(snap.daemonOnline).toBe(true);
    expect(snap.daemonVersion).toBe('0.6.3');
    expect(snap.rpcOnline).toBe(true);
    expect(snap.rpcVersion).toBe('lux-node/v0.2.12');
    expect(snap.hardware.gpus[0]?.name).toBe('Radeon 8060S Graphics');
    expect(snap.hardware.engineRunning).toBe(true);
    expect(snap.hardware.teeTier).toBe('confidential');
    expect(snap.mine.active).toBe(true);
    expect(snap.mine.network).toBe('mainnet');
    expect(snap.steward.running).toBe(true);
    expect(snap.chains).toHaveLength(9);
    expect(snap.chains.every((c) => c.online && c.blockHeight === 42)).toBe(true);
    expect(snap.plugins.some((p) => p.id === 'custom-crm-mcp')).toBe(true);
  });

  it('gracefully falls back to offline catalog when daemon and RPC are unreachable', async () => {
    const failingFetch = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const snap = await fetchUnifiedNodeSnapshot({
      fetchImpl: failingFetch as unknown as typeof fetch,
    });

    expect(snap.daemonOnline).toBe(false);
    expect(snap.rpcOnline).toBe(false);
    expect(snap.plugins.length).toBe(FALLBACK_PLUGIN_CATALOG.length);
    expect(snap.chains).toHaveLength(9);
    expect(snap.chains.every((c) => !c.online)).toBe(true);
  });

  it('starts and stops PoAI mining via /v1/node/mine and persists plugin/validator actions', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? String(init.body) : undefined });

      if (url.endsWith('/v1/node/mine') && method === 'PUT') {
        return makeResponse({
          active: true,
          node_id: 'node-hanzo-1',
          network: 'mainnet',
          attested: false,
          since: 1700000123,
        });
      }
      if (url.endsWith('/v1/node/mine') && method === 'DELETE') {
        return makeResponse({ active: false, node_id: null, network: null, attested: false });
      }
      if (url.includes('/v1/plugins/') && method === 'PUT') {
        return makeResponse({ ok: true });
      }
      if (url.endsWith('/v1/chain') && method === 'PUT') {
        return makeResponse({ enabled: true, running: true, network: 'testnet' });
      }
      return makeResponse({}, 200);
    });

    const opts = {
      fetchImpl: fetchMock as unknown as typeof fetch,
      bearerToken: 'tok-123',
    };

    const started = await startPoaiMining(
      {
        nodeId: 'node-hanzo-1',
        network: 'mainnet',
        publicKey: '0xabc123',
        maxConcurrency: 4,
        model: 'zen7',
      },
      opts,
    );
    expect(started.active).toBe(true);
    expect(started.syncState).toBe('daemon');

    const stopped = await stopPoaiMining(opts);
    expect(stopped.active).toBe(false);

    const pluginRes = await setPluginState(
      'lux-go-subnet-evm',
      { installed: true, enabled: true },
      opts,
    );
    expect(pluginRes.syncState).toBe('synced');

    const valRes = await setValidatorActivation('lux', 'testnet', true, opts);
    expect(valRes.active).toBe(true);
    expect(valRes.syncState).toBe('daemon');

    expect(calls.some((c) => c.url.endsWith('/v1/node/mine') && c.method === 'PUT')).toBe(true);
    expect(calls.some((c) => c.url.endsWith('/v1/node/mine') && c.method === 'DELETE')).toBe(true);
    expect(calls.some((c) => c.url.endsWith('/v1/chain') && c.method === 'PUT')).toBe(true);
  });
});
