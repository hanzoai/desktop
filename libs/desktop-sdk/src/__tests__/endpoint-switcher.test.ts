import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CLOUD_API_URL,
  ENDPOINT_STORAGE_KEY,
  isLocalEndpoint,
  LOCAL_CLOUD_API_URL,
  LOCAL_ENGINE_URL,
  normalizeEndpointUrl,
  probeEngineHealth,
  resetEndpoints,
  resolveCloudApi,
  resolveEndpoints,
  resolveInferenceEndpoint,
  saveEndpoints,
  sendChatCompletion,
  type EndpointStorage,
} from '../index';

function createMemoryStorage(): EndpointStorage {
  const backing = new Map<string, string>();
  return {
    getItem: (key) => backing.get(key) ?? null,
    setItem: (key, value) => {
      backing.set(key, value);
    },
    removeItem: (key) => {
      backing.delete(key);
    },
  };
}

describe('single endpoint resolver and local Cloud/Engine switcher', () => {
  let storage: EndpointStorage;

  beforeEach(() => {
    storage = createMemoryStorage();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('defaults to production endpoints and switches cleanly to local Cloud (:8080) and Engine (:1234) with persistence across restarts', () => {
    expect(resolveEndpoints({ storage, env: {} })).toEqual({
      cloudApi: DEFAULT_CLOUD_API_URL,
      inferenceEndpoint: DEFAULT_CLOUD_API_URL,
    });

    const saved = saveEndpoints(
      {
        cloudApi: `${LOCAL_CLOUD_API_URL}/`,
        inferenceEndpoint: `${LOCAL_ENGINE_URL}///`,
      },
      { storage, env: {} },
    );

    expect(saved).toEqual({
      cloudApi: 'http://127.0.0.1:8080',
      inferenceEndpoint: 'http://127.0.0.1:1234',
    });

    // Simulate an app restart by reading fresh from the same backing storage.
    expect(resolveEndpoints({ storage, env: {} })).toEqual({
      cloudApi: 'http://127.0.0.1:8080',
      inferenceEndpoint: 'http://127.0.0.1:1234',
    });
    expect(resolveCloudApi({ storage, env: {} })).toBe('http://127.0.0.1:8080');
    expect(resolveInferenceEndpoint({ storage, env: {} })).toBe('http://127.0.0.1:1234');
  });

  it('honors precedence: persisted storage > env vars > brand defaults > built-in production defaults', () => {
    const brandDefaults = {
      cloudApi: 'https://api.zoo.cloud',
      inferenceEndpoint: 'https://api.hanzo.ai',
    };

    // 1. Brand defaults apply when neither storage nor env is set.
    expect(resolveEndpoints({ storage, env: {}, defaults: brandDefaults })).toEqual(brandDefaults);

    // 2. Environment variables override brand defaults.
    const env = {
      VITE_CLOUD_API: 'http://127.0.0.1:8080/',
      HANZO_INFERENCE_ENDPOINT: 'http://127.0.0.1:1234/',
    };
    expect(resolveEndpoints({ storage, env, defaults: brandDefaults })).toEqual({
      cloudApi: 'http://127.0.0.1:8080',
      inferenceEndpoint: 'http://127.0.0.1:1234',
    });

    // 3. Persisted storage overrides environment variables.
    saveEndpoints({ cloudApi: 'http://localhost:9090' }, { storage, env, defaults: brandDefaults });
    expect(resolveEndpoints({ storage, env, defaults: brandDefaults })).toEqual({
      cloudApi: 'http://localhost:9090',
      inferenceEndpoint: 'http://127.0.0.1:1234',
    });

    // 4. Resetting clears storage overrides and falls back to env/defaults.
    expect(resetEndpoints({ storage, env, defaults: brandDefaults })).toEqual({
      cloudApi: 'http://127.0.0.1:8080',
      inferenceEndpoint: 'http://127.0.0.1:1234',
    });
  });

  it('rejects empty, malformed, or non-HTTP(S) URLs and tolerates corrupt storage', () => {
    expect(() => normalizeEndpointUrl('')).toThrow();
    expect(() => normalizeEndpointUrl('not-a-url')).toThrow();
    expect(() => normalizeEndpointUrl('javascript:alert(1)')).toThrow();
    expect(() => saveEndpoints({ cloudApi: 'ftp://example.com' }, { storage, env: {} })).toThrow();

    storage.setItem(ENDPOINT_STORAGE_KEY, '{not-valid-json');
    expect(resolveEndpoints({ storage, env: {} })).toEqual({
      cloudApi: DEFAULT_CLOUD_API_URL,
      inferenceEndpoint: DEFAULT_CLOUD_API_URL,
    });
  });

  it('identifies loopback local endpoints versus remote cloud hosts', () => {
    expect(isLocalEndpoint('http://127.0.0.1:8080')).toBe(true);
    expect(isLocalEndpoint('http://localhost:1234')).toBe(true);
    expect(isLocalEndpoint('http://[::1]:36900')).toBe(true);
    expect(isLocalEndpoint('https://api.hanzo.ai')).toBe(false);
    expect(isLocalEndpoint('not-a-url')).toBe(false);
  });

  it('routes engine health checks and chat completions exclusively to the resolved local endpoint without touching api.hanzo.ai', async () => {
    saveEndpoints(
      {
        cloudApi: LOCAL_CLOUD_API_URL,
        inferenceEndpoint: LOCAL_ENGINE_URL,
      },
      { storage, env: {} },
    );

    const calledUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url === 'http://127.0.0.1:1234/v1/models') {
        return new Response(JSON.stringify({ data: [{ id: 'zen-local' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === 'http://127.0.0.1:1234/v1/chat/completions') {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'offline reply' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('unexpected host', { status: 500 });
    });

    const endpoint = resolveInferenceEndpoint({ storage, env: {} });
    const health = await probeEngineHealth(endpoint, 1_500, 'openai');
    expect(health).toEqual({
      online: true,
      baseUrl: 'http://127.0.0.1:1234',
      models: ['zen-local'],
    });

    const reply = await sendChatCompletion({
      baseUrl: endpoint,
      protocolAdapter: 'openai',
      model: 'zen-local',
      messages: [{ role: 'user', content: 'ping' }],
    });
    expect(reply).toBe('offline reply');
    expect(calledUrls).toEqual([
      'http://127.0.0.1:1234/v1/models',
      'http://127.0.0.1:1234/v1/chat/completions',
    ]);
    expect(calledUrls.some((u) => u.includes('api.hanzo.ai'))).toBe(false);
  });
});
