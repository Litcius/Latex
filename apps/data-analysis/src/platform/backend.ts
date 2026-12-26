/** The transport of the analysis operations; see docs/architecture/analysis.md. */
export { BackendError, errorMessage, toBackendError } from '../../../../src/platform/backend';

import type { Installer, Update } from '../../../../src/update/store';
import type { Events, OpArgs, OpName, OpResult } from './types';

export type Progress = Events['analysisProgress'];

export interface Backend {
  call<N extends OpName>(name: N, args: OpArgs<N>): Promise<OpResult<N>>;
  onProgress(handler: (progress: Progress) => void): () => void;
}

export interface Platform {
  kind: 'tauri' | 'http';
  backend: Backend;
  pickDirectory(title: string): Promise<string | null>;
  pickFile(title: string): Promise<string | null>;
  /** The handler answers whether the window may close. */
  onCloseRequested(handler: () => Promise<boolean>): () => void;
  openExternal(url: string): void;
  /** A newer release, or null. */
  checkUpdate(): Promise<Update | null>;
  installUpdate?: Installer;
}

let current: Platform | null = null;
export const setPlatform = (p: Platform) => { current = p; };
export function platform(): Platform {
  if (!current) throw new Error('platform not set');
  return current;
}
