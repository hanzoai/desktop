import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  formatHardwareLabel,
  formatMemoryGiB,
  isValidNodeId,
  isValidWalletAddress,
  SiAtHomeSection,
  type NodeWorkerStatusResponse,
  type SiAtHomeStatusResponse,
} from '../components/SiAtHomeSection';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SAMPLE_STATUS: SiAtHomeStatusResponse = {
  chain_id: 36963,
  profile: {
    hardware_class: 'apple_silicon_unified',
    gpu_backend: 'metal',
    model_tier: 'zen8',
    effective_memory_mib: 65536,
    sandbox_mode: 'unrestricted',
    nvme_mmap_ple: false,
    ac_power_required: false,
    max_temp_c: 85,
    preemption_target_ms: 500,
    transport: {
      outbound_only: true,
      requires_inbound_ports: false,
      relay_endpoint: 'https://relay.mainnet.hanzo.ai/v1/si-at-home',
    },
    work_classes: [
      'open_inference',
      'rlvr_rollout_verify',
      'blind_eval',
      'nullspace_delta_step',
    ],
  },
  guard: {
    state: 'idle_mining',
    can_mine: true,
    last_preemption_ms: null,
    preemption_within_sla: true,
  },
  node_id: null,
  bound_wallet: null,
  slashed: false,
  slashed_nodes: [],
  total_receipts: 12,
  total_micro_units: 450000,
  total_ai: 0.45,
  pending_settlements: 2,
  work_class_breakdown: {
    open_inference: { receipts: 5, micro_units: 100000, verified_tokens: 42000, verified_rollouts: 0 },
    rlvr_rollout_verify: { receipts: 3, micro_units: 150000, verified_tokens: 18000, verified_rollouts: 9 },
    blind_eval: { receipts: 2, micro_units: 100000, verified_tokens: 12000, verified_rollouts: 4 },
    nullspace_delta_step: { receipts: 2, micro_units: 100000, verified_tokens: 0, verified_rollouts: 0 },
  },
};

const SAMPLE_WORKER: NodeWorkerStatusResponse = {
  ok: true,
  enabled: true,
  linked: true,
  sse_connected: true,
  worker_id: 'ra',
  hostname: 'ra',
  namespace: 'gpu',
  queues: [
    'queue:any.p1',
    'queue:any.p2',
    'gpu.high',
    'gpu',
    'gpu.low',
  ],
  busy: true,
  busy_reason: 'local_gpu_lock_held',
  when_idle_only: true,
  accept_org_members: true,
  accept_others: false,
  active_dev_sessions: 0,
  active_research_runs: 1,
};

describe('SiAtHomeSection', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('validates node IDs, wallet addresses (EVM + Bech32, rejecting secrets), and formats hardware metadata', () => {
    expect(isValidNodeId('ra')).toBe(true);
    expect(isValidNodeId('dgx.node_01-a')).toBe(true);
    expect(isValidNodeId('bad node/id')).toBe(false);
    expect(isValidWalletAddress('0xc591B82e48bFeCC1c649925FCD11ae90018fd66F')).toBe(true);
    expect(isValidWalletAddress('hanzo1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq2abcde')).toBe(true);
    expect(isValidWalletAddress('hanzo1sk-secretkey1234567890')).toBe(false);
    expect(isValidWalletAddress('0x1234')).toBe(false);
    expect(isValidWalletAddress('not-a-wallet')).toBe(false);
    expect(formatHardwareLabel('apple_silicon_unified')).toBe('Apple Silicon Unified');
    expect(formatMemoryGiB(65536)).toBe('64 GiB');
  });

  it('renders live /v1/si-at-home/status profile, IdleGpuGuard SLA, work classes, and /v1/node/worker badge', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'http://127.0.0.1:3690/v1/si-at-home/status') {
        return jsonResponse(SAMPLE_STATUS);
      }
      if (url === 'http://127.0.0.1:3690/v1/node/worker') {
        return jsonResponse(SAMPLE_WORKER);
      }
      return jsonResponse({}, 404);
    }) as unknown as typeof fetch;

    render(<SiAtHomeSection daemonBaseUrl="http://127.0.0.1:3690" />);

    await waitFor(() => {
      expect(screen.getByTestId('si-at-home-profile')).toBeTruthy();
    });
    expect(screen.getByTestId('si-at-home-profile').textContent).toContain('Apple Silicon Unified');
    expect(screen.getByTestId('si-at-home-profile').textContent).toContain('64 GiB');
    expect(screen.getByTestId('si-at-home-guard-badge').textContent).toContain('idle_mining');
    expect(screen.getByTestId('si-at-home-totals').textContent).toContain('0.4500 $AI');
    expect(screen.getByTestId('si-work-class-blind_eval').textContent).toContain('SEI Blind Eval');
    expect(screen.getByTestId('si-at-home-worker-badge').textContent).toBe(
      'Idle-only · Org members · 5 queues',
    );
    expect(screen.getByTestId('si-at-home-worker-status').textContent).toContain(
      'local_gpu_lock_held',
    );
  });

  it('renders alternate worker flags (Always-on, Owner-only, 1 queue) cleanly', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/v1/si-at-home/status')) return jsonResponse(SAMPLE_STATUS);
      if (url.endsWith('/v1/node/worker')) {
        return jsonResponse({
          ...SAMPLE_WORKER,
          when_idle_only: false,
          accept_org_members: false,
          queues: ['gpu'],
          busy: false,
          busy_reason: null,
        });
      }
      return jsonResponse({}, 404);
    }) as unknown as typeof fetch;

    render(<SiAtHomeSection daemonBaseUrl="http://127.0.0.1:3690" />);

    await waitFor(() => {
      expect(screen.getByTestId('si-at-home-worker-badge').textContent).toBe(
        'Always-on · Owner-only · 1 queue',
      );
    });
  });

  it('validates wallet input and binds via POST /v1/si-at-home/bind with optional Bearer token', async () => {
    const onSaved = vi.fn();
    let statusCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/si-at-home/status')) {
        statusCalls += 1;
        return jsonResponse(
          statusCalls === 1
            ? SAMPLE_STATUS
            : {
                ...SAMPLE_STATUS,
                node_id: 'ra',
                bound_wallet: '0xc591B82e48bFeCC1c649925FCD11ae90018fd66F',
              },
        );
      }
      if (url.endsWith('/v1/node/worker')) {
        return jsonResponse(SAMPLE_WORKER);
      }
      if (url.endsWith('/v1/si-at-home/bind') && init?.method === 'POST') {
        const headers = init.headers as Record<string, string>;
        expect(headers.Authorization).toBe('Bearer test-local-bearer');
        const body = JSON.parse(String(init.body));
        expect(body).toEqual({
          node_id: 'ra',
          wallet_address: '0xc591B82e48bFeCC1c649925FCD11ae90018fd66F',
        });
        return jsonResponse({
          node_id: 'ra',
          wallet_address: '0xc591B82e48bFeCC1c649925FCD11ae90018fd66F',
          qr_uri: 'hanzo://si-at-home/bind?node=ra',
          bound: true,
        });
      }
      return jsonResponse({}, 404);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(
      <SiAtHomeSection
        daemonBaseUrl="http://127.0.0.1:3690"
        authToken="test-local-bearer"
        onSaved={onSaved}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('si-bind-submit-btn')).toBeTruthy());

    // Invalid node ID rejected client-side
    fireEvent.change(screen.getByTestId('si-bind-node-input'), { target: { value: 'bad node' } });
    fireEvent.change(screen.getByTestId('si-bind-wallet-input'), {
      target: { value: '0xc591B82e48bFeCC1c649925FCD11ae90018fd66F' },
    });
    fireEvent.click(screen.getByTestId('si-bind-submit-btn'));
    expect(screen.getByTestId('si-bind-error').textContent).toContain('Node ID');

    // Invalid wallet rejected client-side
    fireEvent.change(screen.getByTestId('si-bind-node-input'), { target: { value: 'ra' } });
    fireEvent.change(screen.getByTestId('si-bind-wallet-input'), { target: { value: '0xbad' } });
    fireEvent.click(screen.getByTestId('si-bind-submit-btn'));
    expect(screen.getByTestId('si-bind-error').textContent).toContain('40-hex');

    // Valid wallet binds cleanly
    fireEvent.change(screen.getByTestId('si-bind-wallet-input'), {
      target: { value: '0xc591B82e48bFeCC1c649925FCD11ae90018fd66F' },
    });
    fireEvent.click(screen.getByTestId('si-bind-submit-btn'));

    await waitFor(() => expect(screen.getByTestId('si-bind-success')).toBeTruthy());
    expect(onSaved).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('si-at-home-bound-badge')).toBeTruthy());
  });

  it('extracts JSON error from 401/403 on POST /v1/si-at-home/bind instead of showing raw JSON', async () => {
    let bindCalls = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/si-at-home/status')) return jsonResponse(SAMPLE_STATUS);
      if (url.endsWith('/v1/si-at-home/bind') && init?.method === 'POST') {
        bindCalls += 1;
        if (bindCalls === 1) {
          return jsonResponse({ error: 'a bearer is required' }, 401);
        }
        return jsonResponse({ error: 'node is slashed and cannot bind a wallet' }, 403);
      }
      return jsonResponse({}, 404);
    }) as unknown as typeof fetch;

    render(<SiAtHomeSection daemonBaseUrl="http://127.0.0.1:3690" />);
    await waitFor(() => expect(screen.getByTestId('si-bind-submit-btn')).toBeTruthy());

    fireEvent.change(screen.getByTestId('si-bind-node-input'), { target: { value: 'ra' } });
    fireEvent.change(screen.getByTestId('si-bind-wallet-input'), {
      target: { value: '0xc591B82e48bFeCC1c649925FCD11ae90018fd66F' },
    });
    fireEvent.click(screen.getByTestId('si-bind-submit-btn'));

    await waitFor(() => {
      const err = screen.getByTestId('si-bind-error').textContent ?? '';
      expect(err).toContain('HTTP 401');
      expect(err).toContain('a bearer is required');
      expect(err).not.toContain('{"error"');
    });

    fireEvent.click(screen.getByTestId('si-bind-submit-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('si-bind-error').textContent).toBe(
        'node is slashed and cannot bind a wallet',
      );
    });
  });

  it('handles 404 gracefully without throwing and omits worker badge when unavailable', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({}, 404)) as unknown as typeof fetch;
    render(<SiAtHomeSection daemonBaseUrl="http://127.0.0.1:3690" />);
    await waitFor(() => {
      expect(screen.getByTestId('si-at-home-unavailable').textContent).toContain('0.6.22+');
    });
    expect(screen.queryByTestId('si-at-home-worker-status')).toBeNull();
  });
});
