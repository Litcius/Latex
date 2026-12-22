import type { Backend } from './backend';
import type { Dialogs } from './dialogs';

export interface Platform {
  backend: Backend;
  dialogs: Dialogs;
  kind: 'tauri' | 'http' | 'memory';
  /** Calls `handler` before the window closes; the window closes if it resolves true. */
  onCloseRequested(handler: () => Promise<boolean>): () => void;
  /** Opens a web link outside the app; absent when the platform cannot. */
  openExternal?: (url: string) => void;
}

let current: Platform | null = null;

export function setPlatform(p: Platform): void {
  current = p;
}

export function platform(): Platform {
  if (!current) throw new Error('Platform not initialised');
  return current;
}

export function backend(): Backend {
  return platform().backend;
}
