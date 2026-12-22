import { execFileSync } from 'node:child_process';
import { E2E_DIST, ROOT } from './fixtures';

export default function setup(): void {
  if (!process.env.LITCIUS_PYTHON) throw new Error('Set LITCIUS_PYTHON to an interpreter with worker/requirements.txt installed.');
  const run = (command: string, args: string[], env: Record<string, string> = {}) =>
    execFileSync(command, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } });
  if (!process.env.LITCIUS_E2E_SKIP_CARGO) run('cargo', ['build', '-p', 'litcius-devserver']);
  if (!process.env.LITCIUS_E2E_SKIP_BUILD) {
    run('npx', ['vite', 'build', '--config', 'apps/data-analysis/vite.config.ts', '--outDir', E2E_DIST, '--emptyOutDir'], { VITE_LITCIUS_HTTP: '1' });
  }
}
