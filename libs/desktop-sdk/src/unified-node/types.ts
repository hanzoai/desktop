// SPDX-License-Identifier: Apache-2.0
import type { Brand } from '@hanzo/desktop-brand-config';

export type ChainBrand = Brand; // 'hanzo' | 'lux' | 'zoo'
export type ChainEnvironment = 'mainnet' | 'testnet' | 'devnet';
export type ChainKey = `${ChainBrand}-${ChainEnvironment}`;

export interface ChainSpec {
  key: ChainKey;
  brand: ChainBrand;
  environment: ChainEnvironment;
  brandName: string;
  label: string;
  token: string;
  chainId: number;
  networkId: number;
  rpcAlias: string;
  rpcPath: string;
  /** Minimum native token stake required to activate validator on this network (0 = free / instant). */
  minValidatorStake: number;
  /** True for Hanzo where staking is optional and PoAI mining works with 0 stake. */
  stakingOptional: boolean;
  /** True when Proof-of-AI compute mining is supported on this chain. */
  poaiSupported: boolean;
  /** Estimated annual validator / staking reward APR display label. */
  rewardLabel: string;
}

export interface ChainRuntimeStatus {
  spec: ChainSpec;
  online: boolean;
  blockHeight: number | null;
  reportedChainId: number | null;
  version: string | null;
  latencyMs: number | null;
  validatorActive: boolean;
  error: string | null;
}

export type PluginCategory =
  | 'chains-validators'
  | 'ai-engines'
  | 'mcp-tools'
  | 'storage-mesh';

export type PluginLanguage = 'Rust' | 'Go' | 'C++' | 'WASM';
export type PluginProtocol = 'ZAP' | 'HVM1' | 'MCP';

export interface NodePluginCatalogEntry {
  id: string;
  name: string;
  description: string;
  version: string;
  category: PluginCategory;
  language: PluginLanguage;
  protocol: PluginProtocol;
  runtimeArtifact: string;
  daemonRoute?: string;
  daemonCapability?: string;
  brands: ChainBrand[];
  capabilities: string[];
  defaultInstalled?: boolean;
  defaultEnabled?: boolean;
}

export interface NodePlugin extends NodePluginCatalogEntry {
  installed: boolean;
  enabled: boolean;
  running: boolean;
  source: 'daemon' | 'catalog';
  syncState: 'synced' | 'local-staged' | 'offline';
}

export interface GpuDeviceInfo {
  name: string;
  arch?: string;
  memoryTotal?: string;
}

export interface HardwareReadiness {
  cpuModel: string | null;
  cpus: number;
  gpus: GpuDeviceInfo[];
  backends: string[];
  gpuUtilPct: number | null;
  activeModel: string | null;
  engineRunning: boolean;
  enginePort: number | null;
  teeTier: string;
  attestationReady: boolean;
}

export interface PoaiMineStatus {
  active: boolean;
  node_id: string | null;
  network: ChainEnvironment | null;
  attested: boolean;
  public_key: string | null;
  model: string | null;
  max_concurrency: number;
  since: number | null;
  receiptsCount: number;
  estimatedEarningsAi: number;
  syncState: 'daemon' | 'local-staged' | 'auth-required' | 'offline';
  error: string | null;
}

export interface StewardChainStatus {
  enabled: boolean;
  running: boolean;
  network: ChainEnvironment | null;
  version: string | null;
  embedded: boolean;
  height: number | null;
  syncState: 'daemon' | 'local-staged' | 'auth-required' | 'offline';
}

export interface ValidatorStakeRecord {
  brand: ChainBrand;
  environment: ChainEnvironment;
  walletAddress: string;
  mode: 'validator' | 'delegate';
  validatorNodeId: string;
  stakedAmount: number;
  validatorActive: boolean;
  updatedAt: number;
}

export interface UnifiedNodeSnapshot {
  daemonOnline: boolean;
  daemonVersion: string | null;
  daemonCapabilities: Record<string, unknown>;
  rpcOnline: boolean;
  rpcVersion: string | null;
  rpcMode: string | null;
  hardware: HardwareReadiness;
  chains: ChainRuntimeStatus[];
  mine: PoaiMineStatus;
  steward: StewardChainStatus;
  plugins: NodePlugin[];
  lastUpdated: number;
}
