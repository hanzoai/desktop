// SPDX-License-Identifier: Apache-2.0
import type {
  ChainBrand,
  ChainEnvironment,
  ChainKey,
  ChainSpec,
  NodePlugin,
  NodePluginCatalogEntry,
  PluginCategory,
  PluginLanguage,
} from './types';

/**
 * All 9 canonical ecosystem chains ({hanzo, lux, zoo} x {mainnet, testnet, devnet}).
 * Chain IDs, network IDs, and RPC aliases match lux-node/src/spec.rs and the
 * live unified :19630 RPC multiplexer.
 */
export const CANONICAL_9_CHAINS: readonly ChainSpec[] = [
  // Hanzo Sovereign AI Chain ($AI) — PoAI zero-stake mining + optional AI/HANZO staking
  {
    key: 'hanzo-mainnet',
    brand: 'hanzo',
    environment: 'mainnet',
    brandName: 'Hanzo',
    label: 'Hanzo Mainnet',
    token: 'AI',
    chainId: 36963,
    networkId: 1,
    rpcAlias: 'hanzo-mainnet',
    rpcPath: '/v1/chain/hanzo-mainnet',
    minValidatorStake: 1000,
    stakingOptional: true,
    poaiSupported: true,
    rewardLabel: 'PoAI compute + optional stake boost',
  },
  {
    key: 'hanzo-testnet',
    brand: 'hanzo',
    environment: 'testnet',
    brandName: 'Hanzo',
    label: 'Hanzo Testnet',
    token: 'AI',
    chainId: 36962,
    networkId: 2,
    rpcAlias: 'hanzo-testnet',
    rpcPath: '/v1/chain/hanzo-testnet',
    minValidatorStake: 0,
    stakingOptional: true,
    poaiSupported: true,
    rewardLabel: 'Instant PoAI + testnet validation',
  },
  {
    key: 'hanzo-devnet',
    brand: 'hanzo',
    environment: 'devnet',
    brandName: 'Hanzo',
    label: 'Hanzo Devnet',
    token: 'AI',
    chainId: 36964,
    networkId: 3,
    rpcAlias: 'hanzo-devnet',
    rpcPath: '/v1/chain/hanzo-devnet',
    minValidatorStake: 0,
    stakingOptional: true,
    poaiSupported: true,
    rewardLabel: 'Instant local & devnet PoAI',
  },

  // Lux Primary C-Chain ($LUX) — stake-gated mainnet validator, instant testnet/devnet
  {
    key: 'lux-mainnet',
    brand: 'lux',
    environment: 'mainnet',
    brandName: 'Lux',
    label: 'Lux Mainnet',
    token: 'LUX',
    chainId: 96369,
    networkId: 1,
    rpcAlias: 'c-mainnet',
    rpcPath: '/v1/chain/c-mainnet',
    minValidatorStake: 2000,
    stakingOptional: false,
    poaiSupported: false,
    rewardLabel: 'Stake-gated post-quantum validator',
  },
  {
    key: 'lux-testnet',
    brand: 'lux',
    environment: 'testnet',
    brandName: 'Lux',
    label: 'Lux Testnet',
    token: 'LUX',
    chainId: 96368,
    networkId: 2,
    rpcAlias: 'c-testnet',
    rpcPath: '/v1/chain/c-testnet',
    minValidatorStake: 0,
    stakingOptional: false,
    poaiSupported: false,
    rewardLabel: 'Instant testnet validator',
  },
  {
    key: 'lux-devnet',
    brand: 'lux',
    environment: 'devnet',
    brandName: 'Lux',
    label: 'Lux Devnet',
    token: 'LUX',
    chainId: 96367,
    networkId: 3,
    rpcAlias: 'c-devnet',
    rpcPath: '/v1/chain/c-devnet',
    minValidatorStake: 0,
    stakingOptional: false,
    poaiSupported: false,
    rewardLabel: 'Instant devnet validator',
  },

  // Zoo Research Chain ($ZOO) — stake-gated mainnet validator, instant testnet/devnet
  {
    key: 'zoo-mainnet',
    brand: 'zoo',
    environment: 'mainnet',
    brandName: 'Zoo',
    label: 'Zoo Mainnet',
    token: 'ZOO',
    chainId: 200200,
    networkId: 1,
    rpcAlias: 'zoo-mainnet',
    rpcPath: '/v1/chain/zoo-mainnet',
    minValidatorStake: 10000,
    stakingOptional: false,
    poaiSupported: false,
    rewardLabel: 'Stake-gated DeSci validator',
  },
  {
    key: 'zoo-testnet',
    brand: 'zoo',
    environment: 'testnet',
    brandName: 'Zoo',
    label: 'Zoo Testnet',
    token: 'ZOO',
    chainId: 200201,
    networkId: 2,
    rpcAlias: 'zoo-testnet',
    rpcPath: '/v1/chain/zoo-testnet',
    minValidatorStake: 0,
    stakingOptional: false,
    poaiSupported: false,
    rewardLabel: 'Instant testnet validator',
  },
  {
    key: 'zoo-devnet',
    brand: 'zoo',
    environment: 'devnet',
    brandName: 'Zoo',
    label: 'Zoo Devnet',
    token: 'ZOO',
    chainId: 200202,
    networkId: 3,
    rpcAlias: 'zoo-devnet',
    rpcPath: '/v1/chain/zoo-devnet',
    minValidatorStake: 0,
    stakingOptional: false,
    poaiSupported: false,
    rewardLabel: 'Instant devnet validator',
  },
] as const;

export function getChainSpec(
  brand: ChainBrand,
  environment: ChainEnvironment,
): ChainSpec {
  const key: ChainKey = `${brand}-${environment}`;
  const found = CANONICAL_9_CHAINS.find((c) => c.key === key);
  if (!found) {
    throw new Error(`Unknown chain spec: ${key}`);
  }
  return found;
}

export const PLUGIN_CATEGORIES: ReadonlyArray<{
  id: 'all' | PluginCategory;
  label: string;
}> = [
  { id: 'all', label: 'All Plugins' },
  { id: 'chains-validators', label: 'Chains / Validators' },
  { id: 'ai-engines', label: 'AI Engines' },
  { id: 'mcp-tools', label: 'MCP & Tools' },
  { id: 'storage-mesh', label: 'Storage & Mesh' },
];

export const PLUGIN_LANGUAGES: ReadonlyArray<'all' | PluginLanguage> = [
  'all',
  'Rust',
  'Go',
  'C++',
  'WASM',
];

/**
 * Curated ZAP-native & HVM1 plugin catalog.
 * When hanzod (:3690) is reachable, live routes, capabilities, and /v1/apps
 * reconcile against this catalog so running subsystems light up automatically.
 */
export const FALLBACK_PLUGIN_CATALOG: readonly NodePluginCatalogEntry[] = [
  // Chains / Validators
  {
    id: 'hanzo-chain-vm',
    name: 'Hanzo Sovereign AI Chain',
    description:
      'Embedded Rust EVM validator with PoAI v2 precompile and post-quantum ML-DSA verification for Hanzo mainnet, testnet, and devnet.',
    version: '0.6.3',
    category: 'chains-validators',
    language: 'Rust',
    protocol: 'ZAP',
    runtimeArtifact: 'hanzod::hanzo-chain',
    daemonRoute: '/v1/chain',
    daemonCapability: 'chain',
    brands: ['hanzo', 'lux', 'zoo'],
    capabilities: ['poai-v2', 'ml-dsa', 'evm-36963', 'validator'],
    defaultInstalled: true,
    defaultEnabled: true,
  },
  {
    id: 'lux-c-chain-vm',
    name: 'Lux C-Chain Validator',
    description:
      'Post-quantum Quasar consensus and C-Chain EVM runtime speaking sealed ZAP transport across Lux mainnet, testnet, and devnet.',
    version: '0.2.12',
    category: 'chains-validators',
    language: 'Rust',
    protocol: 'ZAP',
    runtimeArtifact: 'lux-node::c-chain',
    daemonRoute: '/v1/chain',
    brands: ['lux', 'hanzo', 'zoo'],
    capabilities: ['quasar-pq', 'evm-96369', 'stake-gated', 'warp'],
    defaultInstalled: true,
    defaultEnabled: true,
  },
  {
    id: 'zoo-research-vm',
    name: 'Zoo DeSci Chain VM',
    description:
      'Sovereign research chain validator verifying federated science proofs and open-research pools across Zoo mainnet, testnet, and devnet.',
    version: '0.2.12',
    category: 'chains-validators',
    language: 'Rust',
    protocol: 'HVM1',
    runtimeArtifact: 'zood::zoo-chain',
    daemonRoute: '/v1/chain',
    brands: ['zoo', 'hanzo', 'lux'],
    capabilities: ['desci-proofs', 'evm-200200', 'stake-gated', 'research'],
    defaultInstalled: true,
    defaultEnabled: false,
  },
  {
    id: 'lux-go-subnet-evm',
    name: 'Lux Go Subnet-EVM Plugin',
    description:
      'Out-of-process Go chain plugin over luxfi/api/zap wire protocol for legacy custom subnets, precompiles, and archive replay.',
    version: '1.14.2',
    category: 'chains-validators',
    language: 'Go',
    protocol: 'ZAP',
    runtimeArtifact: 'lux-subnet-evm.zap',
    brands: ['lux', 'hanzo', 'zoo'],
    capabilities: ['zap-wire-v1', 'subnet-evm', 'archive-replay'],
    defaultInstalled: false,
    defaultEnabled: false,
  },
  {
    id: 'lux-p-chain-staking',
    name: 'Lux P/X-Chain Staking Bridge',
    description:
      'Go staking & delegation coordinator handling P-Chain validator registration, delegation proofs, and cross-chain Warp messaging.',
    version: '1.12.0',
    category: 'chains-validators',
    language: 'Go',
    protocol: 'ZAP',
    runtimeArtifact: 'lux-staking-bridge.zap',
    brands: ['lux', 'zoo', 'hanzo'],
    capabilities: ['p-chain', 'delegation', 'warp-messenger'],
    defaultInstalled: false,
    defaultEnabled: false,
  },

  // AI Engines
  {
    id: 'hanzo-engine-native',
    name: 'Hanzo Native AI Engine',
    description:
      'High-throughput C++ CUDA, ROCm, Metal, and Vulkan inference runtime with Latent Sparse Attention (D-LSA) on port 36900.',
    version: '1.4.0',
    category: 'ai-engines',
    language: 'C++',
    protocol: 'ZAP',
    runtimeArtifact: 'hanzo-engine',
    daemonRoute: '/v1/ai',
    daemonCapability: 'ai',
    brands: ['hanzo', 'lux', 'zoo'],
    capabilities: ['cuda', 'rocm', 'vulkan', 'd-lsa', 'openai-compat'],
    defaultInstalled: true,
    defaultEnabled: true,
  },
  {
    id: 'zen7-moe-runtime',
    name: 'Zen7 MoE Serving Plugin',
    description:
      'Rust orchestrator plugin for Zen7 35B-A3B and Zen7 Coder mixture-of-experts inference with PoAI receipt signing.',
    version: '0.7.1',
    category: 'ai-engines',
    language: 'Rust',
    protocol: 'ZAP',
    runtimeArtifact: 'libzen7_serve.so',
    daemonRoute: '/v1/node/worker',
    brands: ['hanzo', 'zoo', 'lux'],
    capabilities: ['zen7-35b-a3b', 'poai-receipts', 'kv-admission'],
    defaultInstalled: true,
    defaultEnabled: true,
  },
  {
    id: 'hanzo-embed-hvm1',
    name: 'HVM1 Edge Embeddings Kernel',
    description:
      'Deterministic WASM vector embedding and HNSW cosine similarity kernel executing inside HVM1 with zero host memory exposure.',
    version: '0.4.2',
    category: 'ai-engines',
    language: 'WASM',
    protocol: 'HVM1',
    runtimeArtifact: 'hanzo-embed.hvm1.wasm',
    brands: ['hanzo', 'lux', 'zoo'],
    capabilities: ['embeddings', 'hnsw', 'sandboxed', 'deterministic'],
    defaultInstalled: false,
    defaultEnabled: false,
  },

  // MCP & Tools
  {
    id: 'hanzo-mcp-native',
    name: 'Hanzo Native MCP & Computer',
    description:
      'Built-in Rust Model Context Protocol server exposing apps_list, apps_invoke, filesystem, and computer-use tools over /v1/mcp.',
    version: '0.6.3',
    category: 'mcp-tools',
    language: 'Rust',
    protocol: 'MCP',
    runtimeArtifact: 'hanzod::mcp',
    daemonRoute: '/v1/mcp',
    daemonCapability: 'computer',
    brands: ['hanzo', 'lux', 'zoo'],
    capabilities: ['mcp-jsonrpc', 'computer-use', 'apps-invoke'],
    defaultInstalled: true,
    defaultEnabled: true,
  },
  {
    id: 'hvm1-code-sandbox',
    name: 'HVM1 Zero-Trust Code Sandbox',
    description:
      'WebAssembly micro-sandbox for deterministic tool execution, agent scripts, and verifiable compute receipts under HVM1.',
    version: '1.0.3',
    category: 'mcp-tools',
    language: 'WASM',
    protocol: 'HVM1',
    runtimeArtifact: 'code-sandbox.hvm1.wasm',
    brands: ['hanzo', 'lux', 'zoo'],
    capabilities: ['wasi-preview2', 'fuel-metered', 'verifiable-exec'],
    defaultInstalled: true,
    defaultEnabled: false,
  },
  {
    id: 'browser-cdp-mcp',
    name: 'Headless Browser & DOM MCP',
    description:
      'Sandboxed WASM browser automation plugin providing structured page snapshots, network inspection, and authenticated tool calls.',
    version: '0.9.0',
    category: 'mcp-tools',
    language: 'WASM',
    protocol: 'HVM1',
    runtimeArtifact: 'browser-mcp.hvm1.wasm',
    brands: ['hanzo', 'lux', 'zoo'],
    capabilities: ['browser', 'dom-snapshot', 'mcp-tools'],
    defaultInstalled: false,
    defaultEnabled: false,
  },
  {
    id: 'sql-knowledge-mcp',
    name: 'Local Knowledge & SQL Graph MCP',
    description:
      'Go MCP plugin indexing local markdown, repositories, and SQLite knowledge graphs for offline agent retrieval.',
    version: '0.8.4',
    category: 'mcp-tools',
    language: 'Go',
    protocol: 'ZAP',
    runtimeArtifact: 'sql-graph-mcp.zap',
    brands: ['hanzo', 'zoo', 'lux'],
    capabilities: ['sqlite-vec', 'fts5', 'mcp-resources'],
    defaultInstalled: false,
    defaultEnabled: false,
  },

  // Storage & Mesh
  {
    id: 'hanzo-mesh-fabric',
    name: 'Hanzo P2P Gossip Mesh Fabric',
    description:
      'Rust zero-trust overlay networking plugin connecting personal GPUs, validators, and sovereign peers with ChaCha20-Poly1305.',
    version: '0.6.3',
    category: 'storage-mesh',
    language: 'Rust',
    protocol: 'ZAP',
    runtimeArtifact: 'hanzod::mesh',
    daemonRoute: '/v1/mesh',
    daemonCapability: 'mesh',
    brands: ['hanzo', 'lux', 'zoo'],
    capabilities: ['p2p-gossip', 'chacha20-poly1305', 'nat-traversal'],
    defaultInstalled: true,
    defaultEnabled: true,
  },
  {
    id: 's3-redundant-mesh',
    name: 'Erasure-Coded S3 Mesh Store',
    description:
      'Go distributed object storage plugin providing S3-compatible erasure-coded replication across mesh nodes and model caches.',
    version: '1.2.1',
    category: 'storage-mesh',
    language: 'Go',
    protocol: 'ZAP',
    runtimeArtifact: 's3-mesh-store.zap',
    daemonRoute: '/v1/storage',
    daemonCapability: 'storage',
    brands: ['hanzo', 'lux', 'zoo'],
    capabilities: ['s3-api', 'erasure-coding', 'model-weights'],
    defaultInstalled: true,
    defaultEnabled: true,
  },
  {
    id: 'kv-nvme-cache-cpp',
    name: 'NVMe & RDMA KV-Cache Accelerator',
    description:
      'Low-latency C++ paged KV-cache tiering plugin offloading cold attention blocks to NVMe and mesh RDMA peers.',
    version: '0.5.0',
    category: 'storage-mesh',
    language: 'C++',
    protocol: 'ZAP',
    runtimeArtifact: 'libkv_tier_nvme.so',
    brands: ['hanzo', 'lux', 'zoo'],
    capabilities: ['paged-kv', 'nvme-direct', 'rdma'],
    defaultInstalled: false,
    defaultEnabled: false,
  },
  {
    id: 'cid-artifact-router',
    name: 'Content-Addressed Artifact Sync',
    description:
      'WASM HVM1 plugin verifying BLAKE3/SHA-256 content-addressed model shards, datasets, and plugin packages across peers.',
    version: '0.3.5',
    category: 'storage-mesh',
    language: 'WASM',
    protocol: 'HVM1',
    runtimeArtifact: 'cid-sync.hvm1.wasm',
    daemonRoute: '/v1/sync',
    daemonCapability: 'sync',
    brands: ['hanzo', 'zoo', 'lux'],
    capabilities: ['blake3-cid', 'verified-sync', 'ipfs-compat'],
    defaultInstalled: false,
    defaultEnabled: false,
  },
];

export interface PluginFilterCriteria {
  query?: string;
  category?: 'all' | PluginCategory;
  language?: 'all' | PluginLanguage;
}

/**
 * Pure filter for browsing/searching ZAP-native & HVM1 plugins by category,
 * language (Go/Rust/C++/WASM), name, description, protocol, or capability.
 */
export function filterPlugins(
  plugins: readonly NodePlugin[],
  criteria: PluginFilterCriteria,
): NodePlugin[] {
  const q = (criteria.query ?? '').trim().toLowerCase();
  const cat = criteria.category ?? 'all';
  const lang = criteria.language ?? 'all';

  return plugins.filter((plugin) => {
    if (cat !== 'all' && plugin.category !== cat) return false;
    if (lang !== 'all' && plugin.language !== lang) return false;
    if (!q) return true;
    const haystack = [
      plugin.id,
      plugin.name,
      plugin.description,
      plugin.language,
      plugin.protocol,
      plugin.runtimeArtifact,
      ...plugin.capabilities,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}
