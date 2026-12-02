import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tauriDir = join(root, 'src-tauri');
const script = join(tauriDir, 'download-binaries.sh');

function resolveBash() {
  if (process.platform !== 'win32') return 'bash';
  const candidates = [
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe'),
    process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], 'Git', 'bin', 'bash.exe'),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'),
    'C:\\Program Files\\Git\\bin\\bash.exe',
  ].filter(Boolean);
  for (const cand of candidates) {
    if (existsSync(cand)) return cand;
  }
  return 'bash';
}

const bash = resolveBash();
const res = spawnSync(bash, [script], {
  cwd: tauriDir,
  stdio: 'inherit',
});

if (res.error) {
  console.error(`Failed to run ${script} via ${bash}: ${res.error.message}`);
  process.exit(1);
}
process.exit(res.status ?? 0);
