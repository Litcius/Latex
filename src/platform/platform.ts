import type { Backend } from './backend';
import type { Dialogs } from './dialogs';
import type { Installer, Update } from '../update/store';

export interface Platform {
  backend: Backend;
  dialogs: Dialogs;
  kind: 'tauri' | 'http' | 'memory';
  /** Calls `handler` before the window closes; the window closes if it resolves true. */
  onCloseRequested(handler: () => Promise<boolean>): () => void;
  /** Opens a web link outside the app; absent when the platform cannot. */
  openExternal?: (url: string) => void;
  /** A newer release, or null; absent when the platform cannot ask. */
  checkUpdate?: () => Promise<Update | null>;
  installUpdate?: Installer;
  /** Where the QA status goes while QA mode is on. */
  qa?: { write: (status: unknown) => Promise<void>; clear: () => Promise<void> };
}

/** For tests without the desktop backend: the status is left on the page. */
export const pageQa: NonNullable<Platform['qa']> = {
  write: (status) => {
    (window as { __litciusQa?: unknown }).__litciusQa = status;
    return Promise.resolve();
  },
  clear: () => {
    delete (window as { __litciusQa?: unknown }).__litciusQa;
    return Promise.resolve();
  },
};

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
