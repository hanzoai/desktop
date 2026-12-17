import { resolveZen7SubAgentModel } from './zen7';

/**
 * Canonical client for connecting desktop apps to the unified `/v1/*` Hanzo
 * runtime (`hanzod`, local `cloud`, or explicitly authorized Hanzo Cloud)
 * under HIP-0119 and HIP-0510 placement policy.
 */

export type PlacementPolicy = 'private' | 'sovereign' | 'hybrid' | 'cloud';

export const DEFAULT_LOCAL_ENGINE_URL = 'http://127.0.0.1:36900';
export const DEFAULT_HANZOD_URL = 'http://127.0.0.1:3690';
export const DEFAULT_HANZOD_ENGINE_URL = 'http://127.0.0.1:3690/v1/engine';
export const DEFAULT_CLOUD_API_URL = 'https://api.hanzo.ai';
export const DEFAULT_LOCAL_MODEL = 'zen7';

export interface EngineHealth {
  online: boolean;
  baseUrl: string;
  models: string[];
}

export interface CapabilityEntry {
  available: boolean;
  streaming?: boolean;
  reason?: string;
}

export interface CapabilitiesResponse {
  api_version: '1';
  placement: PlacementPolicy;
  capabilities: Record<string, CapabilityEntry>;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Single endpoint resolver (HIP-0119 §3a / HIP-0510).
 * Authentication/bearer presence NEVER upgrades `private` or `sovereign` to
 * remote cloud execution.
 */
export function resolveRuntimeEndpoint(opts: {
  placement?: PlacementPolicy;
  localUrl?: string;
  cloudUrl?: string;
  sovereignUrl?: string;
} = {}): { placement: PlacementPolicy; baseUrl: string } {
  const placement: PlacementPolicy = opts.placement ?? 'private';
  const localUrl = (opts.localUrl || DEFAULT_HANZOD_URL).trim().replace(/\/+$/, '');
  const cloudUrl = (opts.cloudUrl || DEFAULT_CLOUD_API_URL).trim().replace(/\/+$/, '');
  const sovereignUrl = (opts.sovereignUrl || '').trim().replace(/\/+$/, '');
  if (placement === 'cloud') {
    return { placement, baseUrl: cloudUrl };
  }
  if (placement === 'sovereign' && sovereignUrl) {
    return { placement, baseUrl: sovereignUrl };
  }
  return { placement, baseUrl: localUrl };
}

/**
 * Discovers runtime capabilities via canonical `GET /v1/capabilities`.
 */
export async function fetchCapabilities(opts: {
  baseUrl?: string;
  placement?: PlacementPolicy;
  timeoutMs?: number;
} = {}): Promise<CapabilitiesResponse> {
  const placement: PlacementPolicy = opts.placement ?? 'private';
  const clean = (opts.baseUrl || resolveRuntimeEndpoint({ placement }).baseUrl).replace(/\/+$/, '');
  const timeoutMs = opts.timeoutMs ?? 1_500;
  try {
    const res = await fetch(`${clean}/v1/platform/capabilities`, {
      headers: { 'X-Hanzo-Placement': placement },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      const data = (await res.json()) as Partial<CapabilitiesResponse>;
      if (data?.api_version === '1' && data.capabilities) {
        return {
          api_version: '1',
          placement: data.placement ?? placement,
          capabilities: data.capabilities,
        };
      }
    }
  } catch {
    // fall through to offline capability state
  }
  return {
    api_version: '1',
    placement,
    capabilities: {
      chat: { available: false, streaming: true, reason: 'runtime_unreachable' },
      embeddings: { available: false, reason: 'runtime_unreachable' },
    },
  };
}

/**
 * Estimates runtime memory (in GB) needed to load model weights plus KV/runtime overhead.
 */
export function memoryNeededGb(weightBytes: number): number {
  return Math.ceil(weightBytes / 1e9 + 1);
}

/**
 * Checks whether a model fits comfortably within half of total system memory.
 */
export function fitsSystemRam(weightBytes: number, totalRamGb: number): boolean {
  return memoryNeededGb(weightBytes) <= totalRamGb / 2;
}

/**
 * Formats byte counts into human-readable MB or GB strings.
 */
export function formatBytes(bytes: number): string {
  return bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(1)} GB`
    : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/**
 * Fetches model identifiers exposed by an OpenAI-compatible `/v1/models` endpoint.
 */
export async function fetchEngineModels(
  baseUrl = DEFAULT_LOCAL_ENGINE_URL,
  timeoutMs = 2_000,
  protocolAdapter: 'canonical' | 'openai' = 'canonical',
): Promise<string[]> {
  const clean = baseUrl.replace(/\/+$/, '');
  const path = protocolAdapter === 'openai' ? '/v1/models' : '/v1/ai/models';
  const res = await fetch(`${clean}${path}`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Engine models check returned HTTP ${res.status}`);
  }
  const payload = (await res.json()) as {
    data?: Array<{ id?: string }>;
  };
  return (payload.data ?? [])
    .map((entry) => entry.id)
    .filter((id): id is string => Boolean(id));
}

/**
 * Probes a Hanzo `/v1/<svc>` runtime (or explicit external OpenAI-compatible
 * engine) and returns its online status alongside discovered model IDs.
 */
export async function probeEngineHealth(
  baseUrl = DEFAULT_LOCAL_ENGINE_URL,
  timeoutMs = 1_500,
  protocolAdapter: 'canonical' | 'openai' = 'canonical',
): Promise<EngineHealth> {
  const clean = baseUrl.replace(/\/+$/, '');
  try {
    const models = await fetchEngineModels(clean, timeoutMs, protocolAdapter);
    return { online: true, baseUrl: clean, models };
  } catch {
    for (const path of ['/v1/platform/health', '/v1/platform/capabilities', '/healthz']) {
      try {
        const health = await fetch(`${clean}${path}`, {
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (health.ok) {
          return { online: true, baseUrl: clean, models: [] };
        }
      } catch {
        // try next health probe path
      }
    }
    return { online: false, baseUrl: clean, models: [] };
  }
}

/**
 * Probes the single local runtime (`hanzod` / configured native runtime) for
 * Open Source Edition with local private Zen 7 AI — zero cloud account or API
 * key required.
 */
export async function probeLocalPrivateAI(
  timeoutMs = 1_500,
  baseUrl = DEFAULT_HANZOD_URL,
): Promise<EngineHealth> {
  const resolved = resolveRuntimeEndpoint({ placement: 'private', localUrl: baseUrl });
  const primary = await probeEngineHealth(resolved.baseUrl, timeoutMs);
  if (primary.online) return primary;
  if (baseUrl === DEFAULT_HANZOD_URL) {
    return probeEngineHealth(DEFAULT_LOCAL_ENGINE_URL, timeoutMs);
  }
  return primary;
}

/**
 * Sends a chat completion request to canonical `POST /v1/chat/completions`.
 * Supports both SSE streaming (`stream: true` + `onDelta`) and JSON responses
 * under the exact same contract.
 */
export async function sendChatCompletion({
  baseUrl,
  placement = 'private',
  protocolAdapter = 'canonical',
  apiKey,
  model = DEFAULT_LOCAL_MODEL,
  agentRole = 'primary',
  routeSubAgentsToMini = true,
  availableModels,
  messages,
  stream,
  onDelta,
  signal,
}: {
  baseUrl?: string;
  placement?: PlacementPolicy;
  protocolAdapter?: 'canonical' | 'openai';
  apiKey?: string;
  model?: string;
  agentRole?: 'primary' | 'subagent';
  routeSubAgentsToMini?: boolean;
  availableModels?: readonly string[];
  messages: ChatMessage[];
  stream?: boolean;
  onDelta?: (delta: string) => void;
  signal?: AbortSignal;
}): Promise<string> {
  const clean = (baseUrl || resolveRuntimeEndpoint({ placement }).baseUrl).replace(/\/+$/, '');
  const chatPath = protocolAdapter === 'openai' ? '/v1/chat/completions' : '/v1/ai/chat/completions';
  const wantStream = stream ?? Boolean(onDelta);
  const resolvedSubAgent =
    agentRole === 'subagent'
      ? resolveZen7SubAgentModel({
          parentModel: model,
          availableModels,
          routeSubAgentsToMini,
        })
      : null;
  const effectiveModel = resolvedSubAgent?.model || model;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: wantStream ? 'text/event-stream, application/json' : 'application/json',
    'X-Hanzo-Placement': placement,
  };
  if (agentRole === 'subagent') {
    headers['X-Hanzo-Agent-Role'] = 'subagent';
  }
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const res = await fetch(`${clean}${chatPath}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: effectiveModel, messages, stream: wantStream }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`Chat request failed with HTTP ${res.status}`);
  }
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const chunk = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
          };
          const delta = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content ?? '';
          if (delta) {
            full += delta;
            onDelta?.(delta);
          }
        } catch {
          // ignore non-JSON keepalive lines
        }
      }
    }
    return full;
  }
  const body = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return body.choices?.[0]?.message?.content ?? '';
}
