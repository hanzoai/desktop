import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clampPct,
  CONSENT_LABEL,
  DEFAULT_HANZOD_API_URL,
  extractErrorMessage,
  fetchJsonWithTimeout,
  formatPassRate,
  HIP_1350_NOTICE,
  mergeHarnesses,
  normalizeBenchmarkResult,
  normalizePools,
  normalizeStringList,
  ResearchOptInPanel,
} from '../components/ResearchOptInPanel';
import { DesktopSettings, resolveSettingsSection } from '../SettingsModal';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function textResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain' },
  });
}

function makeBenchTiers() {
  return Array.from({ length: 19 }, (_, idx) => {
    const tier = idx + 1;
    return {
      tier,
      label: `T${tier}`,
      schema_tokens: 120 * tier,
      pass_rate: Number((0.75 + tier * 0.01).toFixed(3)),
      pareto_frontier: tier === 1 || tier === 7 || tier === 19,
    };
  });
}

const DEFAULT_HARNESS_PAYLOAD = {
  harnesses: [
    {
      id: 'hanzo-gen',
      name: 'Hanzo Gen',
      installed: true,
      version: '0.9.1',
      path: '/usr/local/bin/hanzo-gen',
      kind: 'native',
    },
    { id: 'zen-7', name: 'Zen 7', installed: true, kind: 'native' },
    { id: 'claude-code', name: 'Claude Code', installed: true, version: '1.0.24', kind: 'third-party' },
    { id: 'codex', name: 'Codex', installed: true, version: '0.14.0', kind: 'third-party' },
    { id: 'gemini-cli', name: 'Gemini CLI', installed: false, kind: 'third-party' },
    { id: 'cursor', name: 'Cursor', installed: false, kind: 'third-party' },
    { id: 'opencode', name: 'OpenCode', installed: true, version: '0.3.2', kind: 'third-party' },
    { id: 'aider', name: 'Aider', installed: false, kind: 'third-party' },
  ],
};

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mockOnlineDaemon(
  overrides: {
    policy?: Record<string, unknown>;
    harnesses?: unknown;
    putPolicy?: (init?: RequestInit) => Promise<Response> | Response;
    postBench?: (init?: RequestInit) => Promise<Response> | Response;
  } = {},
) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    // Enforce canonical endpoints only (never /v1/hanzod)
    expect(url).not.toContain('/v1/hanzod');

    if (url === `${DEFAULT_HANZOD_API_URL}/v1/node/share-policy` && method === 'GET') {
      return jsonResponse(
        overrides.policy ?? {
          enabled: false,
          user_confirmed: false,
          pools: [],
          max_cpu_pct: 50,
          max_gpu_pct: 50,
          allowed_harnesses: [],
          attested_tier: 'public',
        },
      );
    }
    if (url === `${DEFAULT_HANZOD_API_URL}/v1/research/harnesses` && method === 'GET') {
      return jsonResponse(overrides.harnesses ?? DEFAULT_HARNESS_PAYLOAD);
    }
    if (url === `${DEFAULT_HANZOD_API_URL}/v1/node/share-policy` && method === 'PUT') {
      return overrides.putPolicy ? overrides.putPolicy(init) : jsonResponse({ ok: true });
    }
    if (url === `${DEFAULT_HANZOD_API_URL}/v1/research/bench` && method === 'POST') {
      return overrides.postBench ? overrides.postBench(init) : jsonResponse({ tiers: [] });
    }
    return jsonResponse({}, 404);
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe('ResearchOptInPanel helpers', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('clampPct enforces [10, 95] bounds and 50 fallback for non-finite values', () => {
    expect(clampPct(Number.NaN)).toBe(50);
    expect(clampPct(Number.POSITIVE_INFINITY)).toBe(50);
    expect(clampPct(0)).toBe(10);
    expect(clampPct(10)).toBe(10);
    expect(clampPct(50.4)).toBe(50);
    expect(clampPct(95)).toBe(95);
    expect(clampPct(120)).toBe(95);
  });

  it('normalizePools and normalizeStringList filter invalid items and deduplicate', () => {
    expect(normalizePools(null)).toEqual([]);
    expect(
      normalizePools(['open-research', 'unknown-pool', 42, 'open-research', 'idle-resale']),
    ).toEqual(['open-research', 'idle-resale']);

    expect(normalizeStringList('not-an-array')).toEqual([]);
    expect(normalizeStringList(['  hanzo-gen ', '', '   ', 123, 'hanzo-gen', 'zen-7'])).toEqual([
      'hanzo-gen',
      'zen-7',
    ]);
  });

  it('mergeHarnesses handles array/object/invalid payloads, binary_path, and extra harnesses', () => {
    const mergedFromArray = mergeHarnesses([
      { id: 'hanzo-gen', installed: true, binary_path: '/opt/bin/hanzo-gen', version: '1.0.0' },
      { id: '   ', installed: true },
      { id: 42, installed: true },
      { id: 'custom-native', name: 'Custom Native', kind: 'native', installed: true, version: '2.1', path: '/bin/cn' },
      { id: 'custom-third', installed: false },
    ]);
    const hanzoGen = mergedFromArray.find((h) => h.id === 'hanzo-gen');
    expect(hanzoGen?.path).toBe('/opt/bin/hanzo-gen');
    expect(hanzoGen?.installed).toBe(true);

    const customNative = mergedFromArray.find((h) => h.id === 'custom-native');
    expect(customNative).toMatchObject({
      name: 'Custom Native',
      kind: 'native',
      installed: true,
      version: '2.1',
      path: '/bin/cn',
    });
    expect(customNative?.credentialRule).toContain('Native');

    const customThird = mergedFromArray.find((h) => h.id === 'custom-third');
    expect(customThird).toMatchObject({
      name: 'custom-third',
      kind: 'third-party',
      installed: false,
      version: null,
      path: null,
    });
    expect(customThird?.credentialRule).toContain('API key only');

    // Invalid payload falls back cleanly to canonical list
    const mergedInvalid = mergeHarnesses('invalid');
    expect(mergedInvalid.length).toBeGreaterThanOrEqual(8);
    expect(mergedInvalid.every((h) => !h.installed)).toBe(true);
  });

  it('formatPassRate handles non-finite, fractional, and percentage values', () => {
    expect(formatPassRate(Number.NaN)).toBe('0.0%');
    expect(formatPassRate(0.875)).toBe('87.5%');
    expect(formatPassRate(92.34)).toBe('92.3%');
  });

  it('normalizeBenchmarkResult handles alternate shapes, pareto sets, and receipt formats', () => {
    expect(normalizeBenchmarkResult(null)).toEqual({
      run_id: undefined,
      tiers: [],
      overall_pass_rate: undefined,
      science_receipt: undefined,
    });

    const normalized = normalizeBenchmarkResult({
      results: [
        null,
        {
          tier: 'invalid',
          label: '  ',
        },
        {
          tier: 'T3',
          schemaTokens: 360,
          passRate: 0.9,
          pareto: true,
          latency_ms: 42,
          harness: 'zen-7',
        },
        {
          tier: 1,
          label: 'Tier One',
          schema_tokens: 100,
          pass_rate: 0.8,
        },
      ],
      pareto_frontier: [1, 'T2', 'not-a-number', null],
      receipt_status: 'pending',
      receipt_id: 'rcpt_flat_1',
    });

    expect(normalized.tiers).toHaveLength(3);
    expect(normalized.tiers[0]).toMatchObject({
      tier: 1,
      label: 'Tier One',
      schema_tokens: 100,
      pass_rate: 0.8,
      pareto_frontier: true,
    });
    expect(normalized.tiers[1]).toMatchObject({
      tier: 2,
      label: 'T2',
      schema_tokens: 0,
      pass_rate: 0,
      pareto_frontier: true,
    });
    expect(normalized.tiers[2]).toMatchObject({
      tier: 3,
      label: 'T3',
      schema_tokens: 360,
      pass_rate: 0.9,
      pareto_frontier: true,
      latency_ms: 42,
      harness: 'zen-7',
    });
    expect(normalized.science_receipt).toEqual({
      status: 'pending',
      receipt_id: 'rcpt_flat_1',
    });

    const withReceiptDefaults = normalizeBenchmarkResult({
      tiers: [{ schema_tokens: 50, pass_rate: 0.5 }],
      science_receipt: { endpoint: 'https://science.hanzo.ai' },
    });
    expect(withReceiptDefaults.science_receipt).toEqual({
      status: 'recorded',
      receipt_id: undefined,
      digest: undefined,
      endpoint: 'https://science.hanzo.ai',
    });

    const withFlatReceiptNoId = normalizeBenchmarkResult({
      tiers: [],
      receipt_status: 'queued',
    });
    expect(withFlatReceiptNoId.science_receipt).toEqual({
      status: 'queued',
      receipt_id: undefined,
    });
  });

  it('extractErrorMessage parses JSON code/error/message, plain text, and fallback cleanly', async () => {
    expect(
      await extractErrorMessage(
        jsonResponse({ code: 'CONSENT_REQUIRED', message: 'User confirmation needed' }, 400),
        'fallback',
      ),
    ).toBe('CONSENT_REQUIRED: User confirmation needed');
    expect(
      await extractErrorMessage(
        jsonResponse({ error: 'HARNESS_NOT_OPTED_IN', message: 'HARNESS_NOT_OPTED_IN' }, 403),
        'fallback',
      ),
    ).toBe('HARNESS_NOT_OPTED_IN');
    expect(
      await extractErrorMessage(jsonResponse({ error: 'Unauthorized' }, 401), 'fallback'),
    ).toBe('Unauthorized');
    expect(
      await extractErrorMessage(jsonResponse({ message: 'Server busy' }, 503), 'fallback'),
    ).toBe('Server busy');
    expect(await extractErrorMessage(jsonResponse({}, 500), 'fallback')).toBe('{}');
    expect(await extractErrorMessage(textResponse('Gateway timeout', 504), 'fallback')).toBe(
      'Gateway timeout',
    );
    expect(await extractErrorMessage(textResponse('   ', 500), 'fallback')).toBe('fallback');

    const brokenRes = {
      text: vi.fn(async () => {
        throw new Error('stream closed');
      }),
    } as unknown as Response;
    expect(await extractErrorMessage(brokenRes, 'fallback')).toBe('fallback');
  });

  it('fetchJsonWithTimeout aborts on timeout, pre-aborted signal, and live external abort', async () => {
    vi.useFakeTimers();

    // Pre-aborted external signal
    const preAborted = new AbortController();
    preAborted.abort();
    let seenPreSignal: AbortSignal | undefined;
    globalThis.fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      seenPreSignal = init?.signal ?? undefined;
      return jsonResponse({ ok: true });
    }) as unknown as typeof fetch;
    await fetchJsonWithTimeout('http://127.0.0.1:3690/v1/node/share-policy', {
      signal: preAborted.signal,
    });
    expect(seenPreSignal?.aborted).toBe(true);

    // Timeout abort
    let seenTimeoutSignal: AbortSignal | undefined;
    globalThis.fetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      seenTimeoutSignal = init?.signal ?? undefined;
      return new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')));
      });
    }) as unknown as typeof fetch;
    const timeoutPromise = fetchJsonWithTimeout(
      'http://127.0.0.1:3690/v1/node/share-policy',
      undefined,
      50,
    );
    const timeoutCatch = timeoutPromise.catch((err) => err);
    await vi.advanceTimersByTimeAsync(60);
    const timeoutErr = await timeoutCatch;
    expect(seenTimeoutSignal?.aborted).toBe(true);
    expect((timeoutErr as { name?: string })?.name).toBe('AbortError');

    // Live external signal abort
    const extController = new AbortController();
    let seenExtSignal: AbortSignal | undefined;
    globalThis.fetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      seenExtSignal = init?.signal ?? undefined;
      return new Promise<Response>((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')));
      });
    }) as unknown as typeof fetch;
    const extPromise = fetchJsonWithTimeout(
      'http://127.0.0.1:3690/v1/node/share-policy',
      { signal: extController.signal },
      5000,
    );
    const extCatch = extPromise.catch((err) => err);
    extController.abort();
    await extCatch;
    expect(seenExtSignal?.aborted).toBe(true);
  });
});

describe('ResearchOptInPanel (HIP-1475 / HIP-1477 / HIP-1350)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('transitions from loading state to resolved default-off state and supports Refresh + confidential-tee-io tier', async () => {
    const policyDeferred = createDeferred<Response>();
    const harnessesDeferred = createDeferred<Response>();
    let policyCallCount = 0;

    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).not.toContain('/v1/hanzod');
      if (url === `${DEFAULT_HANZOD_API_URL}/v1/node/share-policy`) {
        policyCallCount += 1;
        if (policyCallCount === 1) return policyDeferred.promise;
        return Promise.resolve(
          jsonResponse({
            enabled: false,
            user_confirmed: false,
            pools: ['open-research'],
            quotas: { max_cpu_pct: 60, max_gpu_memory_pct: 75 },
            harnesses: ['zen-7'],
            attested_tier: 'confidential-tee-io',
          }),
        );
      }
      if (url === `${DEFAULT_HANZOD_API_URL}/v1/research/harnesses`) {
        if (policyCallCount === 1) return harnessesDeferred.promise;
        return Promise.resolve(jsonResponse(DEFAULT_HARNESS_PAYLOAD));
      }
      return Promise.resolve(jsonResponse({}, 404));
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<ResearchOptInPanel />);

    // Loading state visible before fetch resolves
    expect(screen.getByTestId('research-daemon-status').textContent).toContain('Checking hanzod');
    expect(screen.getByTestId('research-refresh-btn')).toBeDisabled();
    expect(screen.getByTestId('research-refresh-btn')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('research-master-switch')).toHaveAttribute('aria-checked', 'false');

    // Resolve initial load
    await act(async () => {
      policyDeferred.resolve(
        jsonResponse({
          enabled: false,
          user_confirmed: false,
          pools: [],
          quotas: { max_gpu_pct: 40 },
          allowed_harnesses: [],
          attested_tier: 'public',
        }),
      );
      harnessesDeferred.resolve(jsonResponse(DEFAULT_HARNESS_PAYLOAD));
    });

    await waitFor(() => {
      expect(screen.getByTestId('research-daemon-status').textContent).toContain(
        'hanzod online · public',
      );
    });
    expect(screen.getByTestId('research-refresh-btn')).not.toBeDisabled();
    expect((screen.getByTestId('research-max-gpu-input') as HTMLInputElement).value).toBe('40');
    // Installed without version renders plain "Installed", and path is rendered in row description
    expect(screen.getByTestId('research-harness-status-zen-7').textContent).toBe('Installed');
    expect(screen.getByTestId('research-harness-row-hanzo-gen').textContent).toContain(
      '/usr/local/bin/hanzo-gen',
    );

    // Click Refresh to load confidential-tee-io + quotas.max_gpu_memory_pct + harnesses fallback
    fireEvent.click(screen.getByTestId('research-refresh-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('research-daemon-status').textContent).toContain(
        'hanzod online · confidential-tee-io',
      );
    });
    expect((screen.getByTestId('research-max-cpu-input') as HTMLInputElement).value).toBe('60');
    expect((screen.getByTestId('research-max-gpu-input') as HTMLInputElement).value).toBe('75');
    expect(screen.getByTestId('research-harness-toggle-zen-7')).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('renders default-off with HIP-1350 notice and blocks saving enabled: true until explicit user confirmation', async () => {
    const fetchMock = mockOnlineDaemon();

    render(<ResearchOptInPanel />);

    // Default-off invariant
    const masterSwitch = screen.getByTestId('research-master-switch');
    expect(masterSwitch).toHaveAttribute('aria-checked', 'false');

    // Clear HIP-1350 notice (zero credential pooling copy)
    expect(screen.getByTestId('research-hip-1350-notice').textContent).toContain(HIP_1350_NOTICE);

    // Wait for harness detection badges to load
    await waitFor(() => {
      expect(screen.getByTestId('research-harness-status-claude-code').textContent).toContain(
        'Installed',
      );
    });
    expect(screen.getByTestId('research-harness-status-gemini-cli').textContent).toBe('Not Found');
    expect(screen.getByTestId('research-harness-status-aider').textContent).toBe('Not Found');

    // Resource cap defaults (50 / 50)
    expect((screen.getByTestId('research-max-cpu-input') as HTMLInputElement).value).toBe('50');
    expect((screen.getByTestId('research-max-gpu-input') as HTMLInputElement).value).toBe('50');

    // Toggling master switch ON without consent disables Save Policy and never sends PUT
    fireEvent.click(masterSwitch);
    expect(masterSwitch).toHaveAttribute('aria-checked', 'true');

    const saveBtn = screen.getByTestId('research-save-policy-btn') as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    expect(screen.getByTestId('research-consent-row').textContent).toContain(CONSENT_LABEL);
    expect(screen.getByTestId('research-consent-hint').textContent).toContain(
      'Check the confirmation box above',
    );

    fireEvent.click(saveBtn);
    // Submitting the form while unconfirmed surfaces explicit consent error feedback and sends no PUT
    fireEvent.submit(screen.getByTestId('research-policy-form'));
    expect(screen.getByTestId('research-error-banner')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('research-error-banner').textContent).toContain(
      'Explicit confirmation is required',
    );

    const putCalls = fetchMock.mock.calls.filter(
      ([, init]) => (init?.method ?? 'GET').toUpperCase() === 'PUT',
    );
    expect(putCalls).toHaveLength(0);

    // Checking consent then toggling master switch OFF resets consent checkbox
    const consentCheckbox = screen.getByTestId('research-consent-checkbox') as HTMLInputElement;
    fireEvent.click(consentCheckbox);
    expect(consentCheckbox.checked).toBe(true);
    fireEvent.click(masterSwitch);
    expect(masterSwitch).toHaveAttribute('aria-checked', 'false');
    expect(consentCheckbox.checked).toBe(false);

    // Saving disabled policy succeeds with user_confirmed: false
    const onSaved = vi.fn();
    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(screen.getByTestId('research-status-banner').textContent).toContain(
        'Sharing policy saved (disabled).',
      );
    });
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('sends PUT /v1/node/share-policy with user_confirmed: true, selected pools, caps, and third-party harnesses (and toggles off)', async () => {
    const fetchMock = mockOnlineDaemon();
    const onSaved = vi.fn();
    render(<ResearchOptInPanel onSaved={onSaved} />);

    await waitFor(() => {
      expect(screen.getByTestId('research-harness-status-claude-code').textContent).toContain(
        'Installed',
      );
    });

    // Enable master switch and check explicit confirmation box
    fireEvent.click(screen.getByTestId('research-master-switch'));
    fireEvent.click(screen.getByTestId('research-consent-checkbox'));

    // Select pools and verify toggling a pool off works
    fireEvent.click(screen.getByTestId('research-pool-open-research'));
    fireEvent.click(screen.getByTestId('research-pool-open-source'));
    fireEvent.click(screen.getByTestId('research-pool-free-network'));
    fireEvent.click(screen.getByTestId('research-pool-free-network')); // deselect
    fireEvent.click(screen.getByTestId('research-pool-intelligence-resale'));

    // Adjust CPU & GPU caps
    fireEvent.change(screen.getByTestId('research-max-cpu-input'), { target: { value: '70' } });
    fireEvent.change(screen.getByTestId('research-max-gpu-input'), { target: { value: '65' } });

    // Opt into native + third-party harnesses and verify deselect works
    fireEvent.click(screen.getByTestId('research-harness-toggle-hanzo-gen'));
    fireEvent.click(screen.getByTestId('research-harness-toggle-claude-code'));
    fireEvent.click(screen.getByTestId('research-harness-toggle-aider'));
    fireEvent.click(screen.getByTestId('research-harness-toggle-aider')); // deselect
    fireEvent.click(screen.getByTestId('research-harness-toggle-codex'));

    // Save policy
    const saveBtn = screen.getByTestId('research-save-policy-btn') as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByTestId('research-status-banner').textContent).toContain(
        'Sharing policy active (3 pools, 3 harnesses).',
      );
    });

    const putCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url) === `${DEFAULT_HANZOD_API_URL}/v1/node/share-policy` &&
        (init?.method ?? '').toUpperCase() === 'PUT',
    );
    expect(putCall).toBeTruthy();

    const sentBody = JSON.parse(String(putCall?.[1]?.body ?? '{}'));
    expect(sentBody).toEqual({
      enabled: true,
      user_confirmed: true,
      pools: ['open-research', 'open-source', 'intelligence-resale'],
      max_cpu_pct: 70,
      max_gpu_pct: 65,
      allowed_harnesses: ['hanzo-gen', 'claude-code', 'codex'],
    });
    expect(onSaved).toHaveBeenCalledWith('Sharing enabled');

    // Singular pool/harness wording check (1 pool, 1 harness)
    fireEvent.click(screen.getByTestId('research-pool-open-source'));
    fireEvent.click(screen.getByTestId('research-pool-intelligence-resale'));
    fireEvent.click(screen.getByTestId('research-harness-toggle-claude-code'));
    fireEvent.click(screen.getByTestId('research-harness-toggle-codex'));
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByTestId('research-status-banner').textContent).toContain(
        'Sharing policy active (1 pool, 1 harness).',
      );
    });

    // Save disabled policy calls onSaved('Sharing disabled')
    fireEvent.click(screen.getByTestId('research-master-switch'));
    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith('Sharing disabled');
    });
  });

  it('handles PUT /v1/node/share-policy errors (400 CONSENT_REQUIRED, 401 Unauthorized, 500, and network) while retaining safe state', async () => {
    const responses: Array<() => Promise<Response>> = [
      async () =>
        jsonResponse(
          { code: 'CONSENT_REQUIRED', message: 'Explicit user confirmation required' },
          400,
        ),
      async () => jsonResponse({ error: 'Unauthorized' }, 401),
      async () => textResponse('', 500),
      async () => {
        throw new TypeError('Network lost');
      },
    ];
    let idx = 0;
    const onSaved = vi.fn();

    mockOnlineDaemon({
      putPolicy: () => {
        const fn = responses[idx];
        idx += 1;
        return fn();
      },
    });

    render(<ResearchOptInPanel onSaved={onSaved} />);

    await waitFor(() => {
      expect(screen.getByTestId('research-daemon-status').textContent).toContain('hanzod online');
    });

    const attemptEnableAndSave = () => {
      fireEvent.click(screen.getByTestId('research-master-switch'));
      fireEvent.click(screen.getByTestId('research-consent-checkbox'));
      fireEvent.click(screen.getByTestId('research-save-policy-btn'));
    };

    // 1. 400 CONSENT_REQUIRED
    attemptEnableAndSave();
    await waitFor(() => {
      expect(screen.getByTestId('research-error-banner').textContent).toContain('CONSENT_REQUIRED');
    });
    expect(screen.getByTestId('research-master-switch')).toHaveAttribute('aria-checked', 'false');
    expect((screen.getByTestId('research-consent-checkbox') as HTMLInputElement).checked).toBe(
      false,
    );
    expect(screen.queryByTestId('research-status-banner')).toBeNull();

    // 2. 401 Unauthorized
    attemptEnableAndSave();
    await waitFor(() => {
      expect(screen.getByTestId('research-error-banner').textContent).toContain('Unauthorized');
    });
    expect(screen.getByTestId('research-master-switch')).toHaveAttribute('aria-checked', 'false');

    // 3. 500 server error (empty body uses fallback)
    attemptEnableAndSave();
    await waitFor(() => {
      expect(screen.getByTestId('research-error-banner').textContent).toContain('HTTP 500');
    });
    expect(screen.getByTestId('research-master-switch')).toHaveAttribute('aria-checked', 'false');

    // Network error during save
    attemptEnableAndSave();
    await waitFor(() => {
      expect(screen.getByTestId('research-error-banner').textContent).toContain(
        'Unable to reach native hanzod',
      );
    });
    expect(screen.getByTestId('research-daemon-offline')).toBeTruthy();
    expect(screen.getByTestId('research-master-switch')).toHaveAttribute('aria-checked', 'false');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('retains previously enabled state when a subsequent PUT update fails on an already-active policy', async () => {
    mockOnlineDaemon({
      policy: {
        enabled: true,
        user_confirmed: true,
        pools: ['open-research'],
        max_cpu_pct: 50,
        max_gpu_pct: 50,
        allowed_harnesses: ['hanzo-gen'],
      },
      putPolicy: () => textResponse('Internal error', 500),
    });

    render(<ResearchOptInPanel />);
    await waitFor(() => {
      expect(screen.getByTestId('research-master-switch')).toHaveAttribute('aria-checked', 'true');
    });

    fireEvent.change(screen.getByTestId('research-max-cpu-input'), { target: { value: '80' } });
    fireEvent.click(screen.getByTestId('research-save-policy-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('research-error-banner').textContent).toContain('Internal error');
    });
    expect(screen.getByTestId('research-master-switch')).toHaveAttribute('aria-checked', 'true');
  });

  it('prevents double-submit race condition on Save Policy while PUT is in flight', async () => {
    const putDeferred = createDeferred<Response>();
    let putCount = 0;

    mockOnlineDaemon({
      putPolicy: () => {
        putCount += 1;
        return putDeferred.promise;
      },
    });

    render(<ResearchOptInPanel />);
    await waitFor(() => {
      expect(screen.getByTestId('research-daemon-status').textContent).toContain('hanzod online');
    });

    fireEvent.click(screen.getByTestId('research-master-switch'));
    fireEvent.click(screen.getByTestId('research-consent-checkbox'));

    const saveBtn = screen.getByTestId('research-save-policy-btn') as HTMLButtonElement;
    fireEvent.click(saveBtn);

    expect(saveBtn.disabled).toBe(true);
    expect(saveBtn).toHaveAttribute('aria-busy', 'true');
    expect(saveBtn.textContent).toContain('Saving');

    // Rapid second click + form submit while pending must be ignored
    fireEvent.click(saveBtn);
    fireEvent.submit(screen.getByTestId('research-policy-form'));
    expect(putCount).toBe(1);

    await act(async () => {
      putDeferred.resolve(jsonResponse({ ok: true }));
    });

    await waitFor(() => {
      expect(saveBtn.disabled).toBe(false);
    });
    expect(screen.getByTestId('research-status-banner').textContent).toContain(
      'Sharing policy active',
    );
  });

  it('enforces CPU/GPU cap slider and input boundary clamping (10%..95%)', async () => {
    const fetchMock = mockOnlineDaemon();
    render(<ResearchOptInPanel />);

    await waitFor(() => {
      expect(screen.getByTestId('research-daemon-status').textContent).toContain('hanzod online');
    });

    const cpuSlider = screen.getByTestId('research-max-cpu-slider') as HTMLInputElement;
    const cpuInput = screen.getByTestId('research-max-cpu-input') as HTMLInputElement;
    const gpuSlider = screen.getByTestId('research-max-gpu-slider') as HTMLInputElement;
    const gpuInput = screen.getByTestId('research-max-gpu-input') as HTMLInputElement;

    // Upper clamp <= 95%
    fireEvent.change(cpuInput, { target: { value: '120' } });
    expect(cpuInput.value).toBe('95');
    expect(cpuSlider.value).toBe('95');

    fireEvent.change(gpuInput, { target: { value: '100' } });
    expect(gpuInput.value).toBe('95');
    expect(gpuSlider.value).toBe('95');

    // Lower clamp >= 10%
    fireEvent.change(cpuSlider, { target: { value: '5' } });
    expect(cpuInput.value).toBe('10');
    fireEvent.change(gpuSlider, { target: { value: '1' } });
    expect(gpuInput.value).toBe('10');

    // Valid slider values persisted in PUT payload
    fireEvent.change(cpuSlider, { target: { value: '85' } });
    fireEvent.change(gpuSlider, { target: { value: '95' } });
    fireEvent.click(screen.getByTestId('research-save-policy-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('research-status-banner')).toBeTruthy();
    });

    const putCall = fetchMock.mock.calls.find(
      ([, init]) => (init?.method ?? 'GET').toUpperCase() === 'PUT',
    );
    const body = JSON.parse(String(putCall?.[1]?.body ?? '{}'));
    expect(body.max_cpu_pct).toBe(85);
    expect(body.max_gpu_pct).toBe(95);
    expect(body.max_cpu_pct).toBeLessThanOrEqual(95);
    expect(body.max_gpu_pct).toBeLessThanOrEqual(95);
  });

  it('clicking Pause All immediately sends PUT enabled: false, guards double-click, and handles HTTP/network errors', async () => {
    const pauseDeferred = createDeferred<Response>();
    let putCount = 0;

    const fetchMock = mockOnlineDaemon({
      policy: {
        enabled: true,
        user_confirmed: true,
        pools: ['open-research', 'free-network'],
        max_cpu_pct: 60,
        max_gpu_pct: 40,
        allowed_harnesses: ['zen-7', 'claude-code'],
      },
      putPolicy: () => {
        putCount += 1;
        if (putCount === 1) return pauseDeferred.promise;
        if (putCount === 2) return textResponse('', 500);
        throw new TypeError('daemon crashed');
      },
    });

    const onSaved = vi.fn();
    render(<ResearchOptInPanel onSaved={onSaved} />);

    await waitFor(() => {
      expect(screen.getByTestId('research-master-switch')).toHaveAttribute('aria-checked', 'true');
    });

    const pauseBtn = screen.getByTestId('research-pause-all-btn') as HTMLButtonElement;
    fireEvent.click(pauseBtn);

    // Immediately flips master switch off and guards against double-click
    expect(screen.getByTestId('research-master-switch')).toHaveAttribute('aria-checked', 'false');
    expect(pauseBtn.disabled).toBe(true);
    expect(pauseBtn).toHaveAttribute('aria-busy', 'true');
    expect(pauseBtn.textContent).toContain('Pausing');
    fireEvent.click(pauseBtn);
    expect(putCount).toBe(1);

    await act(async () => {
      pauseDeferred.resolve(jsonResponse({ ok: true, enabled: false }));
    });

    await waitFor(() => {
      expect(screen.getByTestId('research-status-banner').textContent).toContain('enabled: false');
    });
    expect(onSaved).toHaveBeenCalledWith('Sharing paused');

    const putCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url) === `${DEFAULT_HANZOD_API_URL}/v1/node/share-policy` &&
        (init?.method ?? '').toUpperCase() === 'PUT',
    );
    const sentBody = JSON.parse(String(putCall?.[1]?.body ?? '{}'));
    expect(sentBody.enabled).toBe(false);
    expect(sentBody.user_confirmed).toBe(false);
    expect(sentBody.pools).toEqual(['open-research', 'free-network']);
    expect(sentBody.allowed_harnesses).toEqual(['zen-7', 'claude-code']);

    // HTTP 500 while pausing
    fireEvent.click(pauseBtn);
    await waitFor(() => {
      expect(screen.getByTestId('research-error-banner').textContent).toContain(
        'hanzod returned HTTP 500 while pausing sharing.',
      );
    });

    // Network error while pausing
    fireEvent.click(pauseBtn);
    await waitFor(() => {
      expect(screen.getByTestId('research-error-banner').textContent).toContain(
        'Local state paused, but hanzod',
      );
    });
  });

  it('clicking Run 1→19 Native Benchmark renders T1..T19 results, guards double-click, and handles 403/500/network/empty tiers', async () => {
    const benchDeferred = createDeferred<Response>();
    let benchCount = 0;

    const fetchMock = mockOnlineDaemon({
      policy: {
        enabled: false,
        user_confirmed: false,
        pools: ['open-research'],
        max_cpu_pct: 50,
        max_gpu_pct: 50,
        allowed_harnesses: ['hanzo-gen', 'zen-7'],
      },
      postBench: () => {
        benchCount += 1;
        if (benchCount === 1) return benchDeferred.promise;
        if (benchCount === 2) {
          return jsonResponse(
            { code: 'HARNESS_NOT_OPTED_IN', message: 'Harness codex is not opted in' },
            403,
          );
        }
        if (benchCount === 3) {
          return textResponse('', 500);
        }
        if (benchCount === 4) {
          return jsonResponse({
            run_id: 'run_only_id',
            tiers: [],
          });
        }
        if (benchCount === 5) {
          return jsonResponse({
            tiers: [],
            receipt_status: 'recorded',
            receipt_id: 'rcpt_only_id',
          });
        }
        throw new TypeError('bench offline');
      },
    });

    render(<ResearchOptInPanel />);

    await waitFor(() => {
      expect(screen.getByTestId('research-daemon-status').textContent).toContain('hanzod online');
    });

    const benchBtn = screen.getByTestId('research-run-bench-btn') as HTMLButtonElement;
    fireEvent.click(benchBtn);

    // Double-click guard while bench is in flight
    expect(benchBtn.disabled).toBe(true);
    expect(benchBtn).toHaveAttribute('aria-busy', 'true');
    expect(benchBtn.textContent).toContain('Running 1→19');
    fireEvent.click(benchBtn);
    expect(benchCount).toBe(1);

    await act(async () => {
      benchDeferred.resolve(
        jsonResponse({
          run_id: 'bench_2026_19t',
          overall_pass_rate: 0.895,
          tiers: makeBenchTiers(),
          science_receipt: {
            status: 'verified',
            receipt_id: 'rcpt_sci_01JXYZ',
            digest: 'sha256:abcdef123456',
          },
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('research-bench-results')).toBeTruthy();
    });

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url) === `${DEFAULT_HANZOD_API_URL}/v1/research/bench` &&
        (init?.method ?? '').toUpperCase() === 'POST',
    );
    expect(postCall).toBeTruthy();

    for (let t = 1; t <= 19; t += 1) {
      const row = screen.getByTestId(`research-bench-tier-${t}`);
      expect(row.textContent).toContain(`T${t}`);
    }
    expect(screen.getByTestId('research-bench-tier-1').textContent).toContain('120');
    expect(screen.getByTestId('research-bench-tier-1').textContent).toContain('Pareto');
    expect(screen.getByTestId('research-bench-tier-19').textContent).toContain('2,280');
    expect(screen.getByTestId('research-bench-tier-19').textContent).toContain('94.0%');
    expect(screen.getByTestId('research-receipt-status').textContent).toBe('verified');
    expect(screen.getByTestId('research-bench-results').textContent).toContain('rcpt_sci_01JXYZ');
    expect(screen.getByTestId('research-bench-results').textContent).toContain('sha256:abcdef123456');

    // 403 HARNESS_NOT_OPTED_IN
    fireEvent.click(benchBtn);
    await waitFor(() => {
      expect(screen.getByTestId('research-bench-error')).toHaveAttribute('role', 'alert');
      expect(screen.getByTestId('research-bench-error').textContent).toContain(
        'HARNESS_NOT_OPTED_IN',
      );
    });

    // 500 fallback
    fireEvent.click(benchBtn);
    await waitFor(() => {
      expect(screen.getByTestId('research-bench-error').textContent).toContain('HTTP 500');
    });

    // Empty tiers with run_id only renders fallback copy and recorded receipt status
    fireEvent.click(benchBtn);
    await waitFor(() => {
      expect(screen.getByTestId('research-bench-results').textContent).toContain(
        'Benchmark returned no tier rows.',
      );
    });
    expect(screen.getByTestId('research-bench-results').textContent).toContain('run_only_id');
    expect(screen.getByTestId('research-receipt-status').textContent).toBe('recorded');

    // Empty tiers with receipt_id only (no run_id, no digest)
    fireEvent.click(benchBtn);
    await waitFor(() => {
      expect(screen.getByTestId('research-bench-results').textContent).toContain('rcpt_only_id');
    });

    // Network error on bench
    fireEvent.click(benchBtn);
    await waitFor(() => {
      expect(screen.getByTestId('research-bench-error').textContent).toContain(
        'Unable to reach hanzod',
      );
    });
    expect(screen.getByTestId('research-daemon-offline')).toBeTruthy();
  });

  it('handles unreachable hanzod, Retry recovery, and malformed JSON payloads gracefully', async () => {
    let phase: 'offline' | 'malformed' | 'online' = 'offline';
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (phase === 'offline') {
        throw new TypeError('Failed to fetch');
      }
      if (phase === 'malformed') {
        return textResponse('{not-valid-json', 200);
      }
      if (url.endsWith('/v1/node/share-policy')) {
        return jsonResponse({ enabled: false, user_confirmed: false });
      }
      return jsonResponse(DEFAULT_HARNESS_PAYLOAD);
    }) as unknown as typeof fetch;

    render(<ResearchOptInPanel />);

    await waitFor(() => {
      expect(screen.getByTestId('research-daemon-offline')).toBeTruthy();
    });
    expect(screen.getByTestId('research-master-switch')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('research-harness-row-hanzo-gen')).toBeTruthy();
    expect(screen.getByTestId('research-harness-row-aider')).toBeTruthy();

    // Retry when daemon returns malformed JSON
    phase = 'malformed';
    fireEvent.click(screen.getByTestId('research-retry-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('research-error-banner').textContent).toContain(
        'malformed share-policy payload',
      );
    });

    // Refresh when daemon recovers
    phase = 'online';
    fireEvent.click(screen.getByTestId('research-refresh-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('research-daemon-status').textContent).toContain('hanzod online');
    });
    expect(screen.queryByTestId('research-daemon-offline')).toBeNull();
    expect(screen.queryByTestId('research-error-banner')).toBeNull();
  });

  it('aborts in-flight GET, PUT, Pause, and POST fetches cleanly on unmount with zero warnings', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. Re-loading when daemonBaseUrl changes aborts prior in-flight GET; unmount aborts replacement GET
    const getSignals: AbortSignal[] = [];
    const getDeferreds: Array<ReturnType<typeof createDeferred<Response>>> = [];
    globalThis.fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal) getSignals.push(init.signal);
      const d = createDeferred<Response>();
      getDeferreds.push(d);
      return d.promise;
    }) as unknown as typeof fetch;

    const first = render(<ResearchOptInPanel daemonBaseUrl="http://127.0.0.1:3690" />);
    expect(getSignals).toHaveLength(2);
    expect(getSignals.every((s) => !s.aborted)).toBe(true);

    // Rerendering with a new baseUrl aborts the initial in-flight load before starting the next
    first.rerender(<ResearchOptInPanel daemonBaseUrl="http://127.0.0.1:3691" />);
    expect(getSignals[0].aborted).toBe(true);
    expect(getSignals[1].aborted).toBe(true);
    expect(getSignals).toHaveLength(4);
    expect(getSignals[2].aborted).toBe(false);

    first.unmount();
    expect(getSignals.every((s) => s.aborted)).toBe(true);

    await act(async () => {
      for (const d of getDeferreds) {
        d.reject(new DOMException('Aborted', 'AbortError'));
      }
    });

    // 2. Unmount while PUT save and POST bench resolve (post-response abort guards)
    const inFlightSignals: AbortSignal[] = [];
    const putDeferred = createDeferred<Response>();
    const benchDeferred = createDeferred<Response>();
    mockOnlineDaemon({
      putPolicy: (init) => {
        if (init?.signal) inFlightSignals.push(init.signal);
        return putDeferred.promise;
      },
      postBench: (init) => {
        if (init?.signal) inFlightSignals.push(init.signal);
        return benchDeferred.promise;
      },
    });

    const second = render(<ResearchOptInPanel />);
    await waitFor(() => {
      expect(screen.getByTestId('research-daemon-status').textContent).toContain('hanzod online');
    });

    fireEvent.click(screen.getByTestId('research-save-policy-btn'));
    fireEvent.click(screen.getByTestId('research-run-bench-btn'));
    expect(inFlightSignals).toHaveLength(2);
    expect(inFlightSignals.every((s) => !s.aborted)).toBe(true);

    second.unmount();
    expect(inFlightSignals.every((s) => s.aborted)).toBe(true);

    await act(async () => {
      putDeferred.resolve(jsonResponse({ ok: true }));
      benchDeferred.resolve(jsonResponse({ tiers: [] }));
    });

    // 3. Unmount while PUT save, Pause All, and POST bench reject (catch-path abort guards)
    const errSignals: AbortSignal[] = [];
    const putErrDeferred = createDeferred<Response>();
    const pauseErrDeferred = createDeferred<Response>();
    const benchErrDeferred = createDeferred<Response>();
    let putSeq = 0;
    mockOnlineDaemon({
      putPolicy: (init) => {
        if (init?.signal) errSignals.push(init.signal);
        putSeq += 1;
        return putSeq === 1 ? putErrDeferred.promise : pauseErrDeferred.promise;
      },
      postBench: (init) => {
        if (init?.signal) errSignals.push(init.signal);
        return benchErrDeferred.promise;
      },
    });

    const third = render(<ResearchOptInPanel />);
    await waitFor(() => {
      expect(screen.getByTestId('research-daemon-status').textContent).toContain('hanzod online');
    });
    fireEvent.click(screen.getByTestId('research-save-policy-btn'));
    fireEvent.click(screen.getByTestId('research-pause-all-btn'));
    fireEvent.click(screen.getByTestId('research-run-bench-btn'));
    expect(errSignals).toHaveLength(3);

    third.unmount();
    expect(errSignals.every((s) => s.aborted)).toBe(true);
    await act(async () => {
      putErrDeferred.reject(new DOMException('Aborted', 'AbortError'));
      pauseErrDeferred.reject(new DOMException('Aborted', 'AbortError'));
      benchErrDeferred.reject(new DOMException('Aborted', 'AbortError'));
    });

    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it('satisfies keyboard and ARIA accessibility contracts across controls', async () => {
    mockOnlineDaemon();
    render(<ResearchOptInPanel />);

    await waitFor(() => {
      expect(screen.getByTestId('research-daemon-status').textContent).toContain('hanzod online');
    });

    // Accessible switches have role="switch", aria-checked, and descriptive aria-label
    const masterSwitch = screen.getByRole('switch', { name: 'Opt-In Sharing' });
    expect(masterSwitch).toHaveAttribute('aria-checked', 'false');
    masterSwitch.focus();
    expect(document.activeElement).toBe(masterSwitch);
    fireEvent.click(masterSwitch);
    expect(masterSwitch).toHaveAttribute('aria-checked', 'true');

    // Pool switches and harness switches have accessible roles & labels
    const openResearchSwitch = screen.getByRole('switch', { name: 'Open Research' });
    expect(openResearchSwitch).toHaveAttribute('aria-checked', 'false');
    const claudeSwitch = screen.getByRole('switch', { name: 'Allow Claude Code' });
    expect(claudeSwitch).toHaveAttribute('aria-checked', 'false');

    // Sliders and numeric inputs have accessible labels and [10, 95] min/max attributes
    const cpuSlider = screen.getByRole('slider', { name: 'Max CPU %' });
    const gpuSlider = screen.getByRole('slider', { name: 'Max GPU %' });
    expect(cpuSlider).toHaveAttribute('min', '10');
    expect(cpuSlider).toHaveAttribute('max', '95');
    expect(gpuSlider).toHaveAttribute('min', '10');
    expect(gpuSlider).toHaveAttribute('max', '95');

    const cpuSpin = screen.getByRole('spinbutton', { name: 'Max CPU percentage' });
    const gpuSpin = screen.getByRole('spinbutton', { name: 'Max GPU percentage' });
    expect(cpuSpin).toHaveAttribute('max', '95');
    expect(gpuSpin).toHaveAttribute('max', '95');

    // Consent checkbox is accessible by label text and unlocks Save Policy button
    const saveBtn = screen.getByRole('button', { name: 'Save Policy' });
    expect(saveBtn).toBeDisabled();
    const consentCheckbox = screen.getByRole('checkbox');
    fireEvent.click(consentCheckbox);
    expect(saveBtn).not.toBeDisabled();
  });

  it('mounts cleanly inside SettingsModal under Research & Network tab and resolves /settings/research-network', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('offline');
    }) as unknown as typeof fetch;

    expect(resolveSettingsSection('/settings/research-network')).toBe('research-network');
    expect(resolveSettingsSection('/settings/research')).toBe('research-network');

    render(
      <DesktopSettings
        isAuthenticated
        initialSection="research-network"
        onSignIn={vi.fn()}
        onBack={vi.fn()}
      />,
    );

    expect(screen.getByTestId('settings-nav-research-network')).toBeTruthy();
    expect(screen.getByTestId('settings-breadcrumb').textContent).toContain('Research & Network');
    expect(screen.getByTestId('research-opt-in-panel')).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByTestId('research-daemon-offline')).toBeTruthy();
    });
  });
});
