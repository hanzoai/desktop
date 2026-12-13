/**
 * Canonical 4-variant Zen 7 family primitives for `@hanzo/desktop-sdk`:
 *  - Fluent zero-restart switching across Flagship, Mini, Coder, and Cyber
 *    served from ONE `hanzo-engine` instance sharing a single mmap'd PLE n-gram
 *    shard (`Zen7-35B-A3B-PLE-Q8_0.gguf`) and unified paged KV / prefix cache.
 *  - Automatic sub-agent `zen7-mini` routing on the exact same local/cloud endpoint.
 */

export type Zen7VariantRole = 'flagship' | 'mini' | 'coder' | 'cyber';

export interface Zen7VariantSpec {
  role: Zen7VariantRole;
  id: 'zen7' | 'zen7-mini' | 'zen7-coder' | 'zen7-cyber';
  label: string;
  shortLabel: string;
  roleLabel: string;
  mlxRepo: string;
  ggufRepo: string;
  sharedPleFile: string;
}

export const ZEN7_SHARED_PLE_FILE = 'Zen7-35B-A3B-PLE-Q8_0.gguf';

export const ZEN7_VARIANTS: readonly Zen7VariantSpec[] = [
  {
    role: 'flagship',
    id: 'zen7',
    label: 'Zen 7',
    shortLabel: 'Zen 7',
    roleLabel: 'Flagship',
    mlxRepo: 'zenlm/zen7-35b-a3b-mlx-4bit',
    ggufRepo: 'zenlm/zen7-35b-a3b-GGUF',
    sharedPleFile: ZEN7_SHARED_PLE_FILE,
  },
  {
    role: 'mini',
    id: 'zen7-mini',
    label: 'Zen 7 Mini',
    shortLabel: 'Mini',
    roleLabel: 'Fast · Sub-Agents',
    mlxRepo: 'zenlm/zen7-mini-35b-a3b-mlx-2bit',
    ggufRepo: 'zenlm/zen7-mini-35b-a3b-GGUF',
    sharedPleFile: ZEN7_SHARED_PLE_FILE,
  },
  {
    role: 'coder',
    id: 'zen7-coder',
    label: 'Zen 7 Coder',
    shortLabel: 'Coder',
    roleLabel: 'Coding',
    mlxRepo: 'zenlm/zen7-coder-35b-a3b-mlx-4bit',
    ggufRepo: 'zenlm/zen7-coder-35b-a3b-GGUF',
    sharedPleFile: ZEN7_SHARED_PLE_FILE,
  },
  {
    role: 'cyber',
    id: 'zen7-cyber',
    label: 'Zen 7 Cyber',
    shortLabel: 'Cyber',
    roleLabel: 'Security',
    mlxRepo: 'zenlm/zen7-cyber-35b-a3b-mlx-4bit',
    ggufRepo: 'zenlm/zen7-cyber-35b-a3b-GGUF',
    sharedPleFile: ZEN7_SHARED_PLE_FILE,
  },
];

const ZEN7_RE = /(?:^|\/|:|-|_)zen-?7(?:$|\/|:|-|_|\.)/i;

export function classifyZen7Variant(idOrPath?: string | null): Zen7VariantRole | null {
  const clean = (idOrPath ?? '').trim().replace(/^local:/i, '').toLowerCase();
  if (!clean || !ZEN7_RE.test(clean)) return null;
  if (/zen-?7[-_./:]mini\b/i.test(clean)) return 'mini';
  if (/zen-?7[-_./:]code(?:r)?\b/i.test(clean)) return 'coder';
  if (/zen-?7[-_./:]cyber\b/i.test(clean)) return 'cyber';
  return 'flagship';
}

export interface Zen7SubAgentRoute {
  model: string;
  routedToMini: boolean;
  sharedPleNgram: boolean;
  unifiedKvCache: boolean;
}

/**
 * Resolve the model for a sub-agent spawned under a Zen 7 parent model.
 * Routes Flagship/Coder/Cyber sub-agents to `zen7-mini` on the same endpoint
 * (reusing the shared mmap'd PLE n-gram table + unified paged KV cache).
 */
export function resolveZen7SubAgentModel(opts: {
  parentModel: string;
  availableModels?: readonly string[];
  routeSubAgentsToMini?: boolean;
}): Zen7SubAgentRoute {
  const raw = opts.parentModel.trim();
  const role = classifyZen7Variant(raw);
  if (opts.routeSubAgentsToMini === false || !role || role === 'mini') {
    return {
      model: raw,
      routedToMini: false,
      sharedPleNgram: role !== null,
      unifiedKvCache: role !== null,
    };
  }
  const hasLocalPrefix = raw.startsWith('local:');
  if (opts.availableModels && opts.availableModels.length > 0) {
    const miniCandidates = opts.availableModels.filter((m) => classifyZen7Variant(m) === 'mini');
    if (miniCandidates.length > 0) {
      const wantGguf = raw.toLowerCase().includes('gguf');
      const wantMlx = raw.toLowerCase().includes('mlx');
      const picked =
        miniCandidates.find(
          (m) => (wantGguf && m.toLowerCase().includes('gguf')) || (wantMlx && m.toLowerCase().includes('mlx')),
        ) ?? miniCandidates[0]!;
      const clean = picked.replace(/^local:/i, '');
      return {
        model: hasLocalPrefix ? `local:${clean}` : clean,
        routedToMini: true,
        sharedPleNgram: true,
        unifiedKvCache: true,
      };
    }
    if (hasLocalPrefix || raw.startsWith('/')) {
      return { model: raw, routedToMini: false, sharedPleNgram: true, unifiedKvCache: true };
    }
  }
  return {
    model: hasLocalPrefix ? 'local:zen7-mini' : 'zen7-mini',
    routedToMini: true,
    sharedPleNgram: true,
    unifiedKvCache: true,
  };
}

export interface UnifiedZen7ServeModelEntry {
  modelId: string;
  ggufFile?: string;
  sharedPlePath?: string;
}

/**
 * Generates a valid `hanzo-engine from-config -f <path.toml>` configuration
 * serving all selected Zen 7 variants inside ONE process with shared mmap'd PLE
 * and unified paged KV / prefix cache.
 */
export function buildUnifiedZen7ServeToml(opts: {
  models: readonly UnifiedZen7ServeModelEntry[];
  defaultModelId?: string;
  port?: number;
  host?: string;
  prefixCacheN?: number;
  maxSeqs?: number;
}): string {
  const port = opts.port ?? 36900;
  const host = opts.host ?? '127.0.0.1';
  const prefixCacheN = opts.prefixCacheN ?? 16;
  const maxSeqs = opts.maxSeqs ?? 32;
  const defaultId = opts.defaultModelId ?? opts.models[0]?.modelId ?? '';

  const lines: string[] = [
    'command = "serve"',
    ...(defaultId ? [`default_model_id = ${JSON.stringify(defaultId)}`] : []),
    '',
    '[server]',
    `host = ${JSON.stringify(host)}`,
    `port = ${port}`,
    'no_ui = true',
    '',
    '[runtime]',
    `max_seqs = ${maxSeqs}`,
    `prefix_cache_n = ${prefixCacheN}`,
    '',
    '[paged_attn]',
    'mode = "auto"',
  ];

  for (const m of opts.models) {
    lines.push('', '[[models]]');
    if (m.ggufFile) {
      const qf = m.sharedPlePath ? `${m.ggufFile};${m.sharedPlePath}` : m.ggufFile;
      lines.push(
        'kind = "text"',
        `model_id = ${JSON.stringify(m.modelId)}`,
        '',
        '[models.format]',
        'format = "gguf"',
        `quantized_file = ${JSON.stringify(qf)}`,
      );
    } else {
      lines.push('kind = "auto"', `model_id = ${JSON.stringify(m.modelId)}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
