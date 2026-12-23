import { execFileSync } from 'node:child_process';
import { ANALYSIS_DIST, E2E_DIST, ROOT } from './fixtures';

export default function setup(): void {
  const run = (command: string, args: string[], env: Record<string, string> = {}) =>
    execFileSync(command, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } });
  // Set when the binary is already built (e.g. while the Rust workspace is being edited).
  if (!process.env.LITCIUS_E2E_SKIP_CARGO) run('cargo', ['build', '-p', 'litcius-devserver']);
  if (!process.env.LITCIUS_E2E_SKIP_BUILD) {
    run('npx', ['vite', 'build', '--outDir', E2E_DIST, '--emptyOutDir'], { VITE_LITCIUS_HTTP: '1' });
    // the test across both applications needs Data Analysis too, and Python for its worker
    if (process.env.LITCIUS_PYTHON) {
      run('npx', ['vite', 'build', '--config', 'apps/data-analysis/vite.config.ts', '--outDir', ANALYSIS_DIST, '--emptyOutDir'], { VITE_LITCIUS_HTTP: '1' });
    }
  }
}
