/**
 * Single endpoint resolver for Hanzo Desktop SDK consumers.
 *
 * Precedence (highest to lowest):
 *   1. Persisted user override in storage (`hanzo.desktop.endpoints`)
 *   2. Environment variables (`VITE_CLOUD_API` / `HANZO_CLOUD_API`,
 *      `VITE_INFERENCE_ENDPOINT` / `HANZO_INFERENCE_ENDPOINT`)
 *   3. Brand / caller defaults (e.g. `getBrand()` from `@hanzo/desktop-brand-config`)
 *   4. Built-in production defaults (`https://api.hanzo.ai`)
 */

export const ENDPOINT_STORAGE_KEY = 'hanzo.desktop.endpoints';

export const DEFAULT_CLOUD_API_URL = 'https://api.hanzo.ai';
export const LOCAL_CLOUD_API_URL = 'http://127.0.0.1:8080';
export const LOCAL_ENGINE_URL = 'http://127.0.0.1:1234';

export interface EndpointConfig {
  cloudApi: string;
  inferenceEndpoint: string;
}

export interface EndpointStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ResolveEndpointOptions {
  /** Backing persistence store. Defaults to `globalThis.localStorage` when available. */
  storage?: EndpointStorage | null;
  /** Optional environment map override (primarily for tests / non-Vite runtimes). */
  env?: Record<string, string | undefined>;
  /** Brand or caller-level defaults (structurally compatible with `BrandConfig`). */
  defaults?: Partial<EndpointConfig>;
}

/**
 * Validates and normalizes an HTTP(S) base URL by trimming whitespace and
 * stripping trailing slashes. Throws on empty, malformed, or non-HTTP(S) URLs.
 */
export function normalizeEndpointUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Endpoint URL cannot be empty.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid endpoint URL: "${raw}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported endpoint protocol "${parsed.protocol}"; expected http: or https:`);
  }
  return trimmed.replace(/\/+$/, '');
}

/**
 * Returns true when the endpoint targets loopback (`127.0.0.0/8`, `localhost`, or `::1`).
 */
export function isLocalEndpoint(raw: string): boolean {
  try {
    const { hostname } = new URL(raw.trim());
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return (
      host === 'localhost' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host === '127.0.0.1' ||
      host.startsWith('127.')
    );
  } catch {
    return false;
  }
}

function tryNormalize(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    return normalizeEndpointUrl(raw);
  } catch {
    return undefined;
  }
}

function isStorageLike(candidate: unknown): candidate is EndpointStorage {
  if (!candidate || typeof candidate !== 'object') return false;
  const s = candidate as Partial<EndpointStorage>;
  return (
    typeof s.getItem === 'function' &&
    typeof s.setItem === 'function' &&
    typeof s.removeItem === 'function'
  );
}

function defaultStorage(): EndpointStorage | null {
  try {
    if (typeof window !== 'undefined' && isStorageLike(window.localStorage)) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && isStorageLike(globalThis.localStorage)) {
      return globalThis.localStorage;
    }
  } catch {
    // Storage access can throw in restricted contexts; fall through to null.
  }
  return null;
}

function readEnv(override?: Record<string, string | undefined>): Record<string, string | undefined> {
  if (override) return override;
  const out: Record<string, string | undefined> = {};
  if (typeof process !== 'undefined' && process.env) {
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) out[k] = v;
    }
  }
  const metaEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
      : undefined;
  if (metaEnv) {
    for (const [k, v] of Object.entries(metaEnv)) {
      if (v !== undefined) out[k] = v;
    }
  }
  return out;
}

function readStoredOverrides(storage: EndpointStorage | null): Partial<EndpointConfig> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(ENDPOINT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Partial<EndpointConfig> = {};
    if (typeof parsed.cloudApi === 'string') {
      const clean = tryNormalize(parsed.cloudApi);
      if (clean) out.cloudApi = clean;
    }
    if (typeof parsed.inferenceEndpoint === 'string') {
      const clean = tryNormalize(parsed.inferenceEndpoint);
      if (clean) out.inferenceEndpoint = clean;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Resolves the active Cloud API and inference endpoints using the single
 * canonical precedence chain: storage override -> env -> brand defaults -> production.
 */
export function resolveEndpoints(opts: ResolveEndpointOptions = {}): EndpointConfig {
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const stored = readStoredOverrides(storage);
  const env = readEnv(opts.env);

  const envCloud = tryNormalize(env.VITE_CLOUD_API ?? env.HANZO_CLOUD_API);
  const envInference = tryNormalize(env.VITE_INFERENCE_ENDPOINT ?? env.HANZO_INFERENCE_ENDPOINT);

  const defaultCloud = tryNormalize(opts.defaults?.cloudApi) ?? DEFAULT_CLOUD_API_URL;
  const defaultInference = tryNormalize(opts.defaults?.inferenceEndpoint) ?? DEFAULT_CLOUD_API_URL;

  return {
    cloudApi: stored.cloudApi ?? envCloud ?? defaultCloud,
    inferenceEndpoint: stored.inferenceEndpoint ?? envInference ?? defaultInference,
  };
}

/**
 * Persists one or both endpoint overrides after validating and normalizing them,
 * returning the newly resolved `EndpointConfig`.
 */
export function saveEndpoints(
  next: Partial<EndpointConfig>,
  opts: ResolveEndpointOptions = {},
): EndpointConfig {
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const current = readStoredOverrides(storage);
  const updated: Partial<EndpointConfig> = { ...current };

  if (next.cloudApi !== undefined) {
    updated.cloudApi = normalizeEndpointUrl(next.cloudApi);
  }
  if (next.inferenceEndpoint !== undefined) {
    updated.inferenceEndpoint = normalizeEndpointUrl(next.inferenceEndpoint);
  }

  if (storage) {
    storage.setItem(ENDPOINT_STORAGE_KEY, JSON.stringify(updated));
  }

  return resolveEndpoints({ ...opts, storage });
}

/**
 * Clears all persisted endpoint overrides and returns the fallback endpoints.
 */
export function resetEndpoints(opts: ResolveEndpointOptions = {}): EndpointConfig {
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  if (storage) {
    storage.removeItem(ENDPOINT_STORAGE_KEY);
  }
  return resolveEndpoints({ ...opts, storage });
}

export function resolveCloudApi(opts?: ResolveEndpointOptions): string {
  return resolveEndpoints(opts).cloudApi;
}

export function resolveInferenceEndpoint(opts?: ResolveEndpointOptions): string {
  return resolveEndpoints(opts).inferenceEndpoint;
}
