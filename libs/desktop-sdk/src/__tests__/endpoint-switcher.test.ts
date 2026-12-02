import { describe, expect, it, beforeEach } from 'vitest';

const STORAGE_KEY = 'hanzo.desktop.endpoints';

interface EndpointConfig {
  cloudApi: string;
  inferenceEndpoint: string;
}

const DEFAULT_ENDPOINTS: EndpointConfig = {
  cloudApi: 'https://api.hanzo.ai',
  inferenceEndpoint: 'https://api.hanzo.ai',
};

const memStore = new Map<string, string>();

function loadEndpoints(): EndpointConfig {
  const raw = memStore.get(STORAGE_KEY);
  if (!raw) return { ...DEFAULT_ENDPOINTS };
  try {
    const parsed = JSON.parse(raw) as Partial<EndpointConfig>;
    return {
      cloudApi: parsed.cloudApi ?? DEFAULT_ENDPOINTS.cloudApi,
      inferenceEndpoint: parsed.inferenceEndpoint ?? DEFAULT_ENDPOINTS.inferenceEndpoint,
    };
  } catch {
    return { ...DEFAULT_ENDPOINTS };
  }
}

function saveEndpoints(next: Partial<EndpointConfig>): EndpointConfig {
  const merged = { ...loadEndpoints(), ...next };
  memStore.set(STORAGE_KEY, JSON.stringify(merged));
  return merged;
}

describe('local Cloud and Engine endpoint switcher', () => {
  beforeEach(() => {
    memStore.clear();
  });

  it('defaults to production endpoints and switches cleanly to local Cloud (:8080) and Engine (:1234)', () => {
    expect(loadEndpoints()).toEqual({
      cloudApi: 'https://api.hanzo.ai',
      inferenceEndpoint: 'https://api.hanzo.ai',
    });

    saveEndpoints({
      cloudApi: 'http://127.0.0.1:8080',
      inferenceEndpoint: 'http://127.0.0.1:1234',
    });

    expect(loadEndpoints()).toEqual({
      cloudApi: 'http://127.0.0.1:8080',
      inferenceEndpoint: 'http://127.0.0.1:1234',
    });
  });
});
