import { execFileSync } from 'node:child_process';
import { E2E_DIST, ROOT } from './fixtures';

export default function setup(): void {
  const run = (command: string, args: string[], env: Record<string, string> = {}) =>
    execFileSync(command, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } });
  run('cargo', ['build', '-p', 'litcius-devserver']);
  run('npx', ['vite', 'build', '--outDir', E2E_DIST, '--emptyOutDir'], { VITE_LITCIUS_HTTP: '1' });
}
