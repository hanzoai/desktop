import { isTauriAvailable, safeInvoke, safeListen } from './runtime';

/**
 * Local model download lifecycle contract: progress %, cancel, resume,
 * SHA-256 verification, and one-click repair (`hanzoai/desktop#66`).
 */

export const LOCAL_MODELS_PROGRESS_EVENT = 'local-models-progress';
export const DOWNLOAD_CANCELLED_REASON = 'Download cancelled.';

export interface LocalModelDownloadProgress {
  repo: string;
  done: number;
  total: number;
  percent: number;
}

export interface CachedModelEntry {
  repo: string;
  bytes: number;
  folder_bytes?: number;
}

export interface FileVerificationEntry {
  file: string;
  expected_bytes: number;
  actual_bytes: number;
  status: 'ok' | 'missing' | 'corrupt' | 'partial' | string;
  expected_sha256?: string | null;
}

export interface RepoVerificationReport {
  repo: string;
  revision?: string | null;
  verified: boolean;
  online_checked: boolean;
  verified_files: number;
  missing_files: string[];
  corrupt_files: string[];
  partial_bytes: number;
  total_bytes: number;
  repairable: boolean;
  summary: string;
  files: FileVerificationEntry[];
}

export interface LocalModelsStatus {
  hanzod?: string | null;
  hanzod_online?: boolean;
  total_memory_gb?: number;
  free_disk_bytes?: number | null;
  engine: string | null;
  mlx_runtime?: string | null;
  cache_dir: string;
  installed: CachedModelEntry[];
  unfinished: CachedModelEntry[];
  pulling: string | null;
  serving: string | null;
  serving_models?: string[];
  serving_runtime?: string | null;
  serve_error: string | null;
}

export function formatDownloadPercent(done: number, total: number): number {
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((done / total) * 100)));
}

export async function getLocalModelsStatus(): Promise<LocalModelsStatus | null> {
  return safeInvoke<LocalModelsStatus>('local_models_status');
}

/**
 * Downloads (or resumes an interrupted download for) `repo` with live byte & percentage progress.
 */
export async function pullLocalModel(
  repo: string,
  onProgress?: (progress: LocalModelDownloadProgress) => void,
): Promise<boolean> {
  if (!isTauriAvailable()) return false;
  const unlisten = onProgress
    ? await safeListen<{ repo: string; done: number; total: number }>(
        LOCAL_MODELS_PROGRESS_EVENT,
        (event) => {
          const { repo: r, done, total } = event.payload;
          if (r === repo) {
            onProgress({ repo: r, done, total, percent: formatDownloadPercent(done, total) });
          }
        },
      )
    : null;
  try {
    const res = await safeInvoke<unknown>('local_models_pull', { repo });
    return res !== null;
  } finally {
    unlisten?.();
  }
}

export async function cancelLocalModelPull(repo?: string): Promise<boolean> {
  const res = await safeInvoke<boolean>('local_models_cancel', repo ? { repo } : {});
  return Boolean(res);
}

/**
 * Verifies every cached file for `repo` against published SHA-256 / Git-blob checksums
 * (with automatic offline local cache inspection when unreachable).
 */
export async function verifyLocalModel(repo: string): Promise<RepoVerificationReport | null> {
  return safeInvoke<RepoVerificationReport>('local_models_verify', { repo });
}

/**
 * One-click repair for damaged or partial model downloads: cleans corrupt files,
 * re-fetches only missing/damaged files with SHA-256 verification, and returns the report.
 */
export async function repairLocalModel(
  repo: string,
  onProgress?: (progress: LocalModelDownloadProgress) => void,
): Promise<RepoVerificationReport | null> {
  if (!isTauriAvailable()) return null;
  const unlisten = onProgress
    ? await safeListen<{ repo: string; done: number; total: number }>(
        LOCAL_MODELS_PROGRESS_EVENT,
        (event) => {
          const { repo: r, done, total } = event.payload;
          if (r === repo) {
            onProgress({ repo: r, done, total, percent: formatDownloadPercent(done, total) });
          }
        },
      )
    : null;
  try {
    return await safeInvoke<RepoVerificationReport>('local_models_repair', { repo });
  } finally {
    unlisten?.();
  }
}

export async function removeLocalModel(repo: string): Promise<boolean> {
  const res = await safeInvoke<unknown>('local_models_remove', { repo });
  return res !== null;
}
