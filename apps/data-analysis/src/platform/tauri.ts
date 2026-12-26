import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open } from '@tauri-apps/plugin-dialog';
import { checkUpdate, installUpdate } from '../../../../src/update/tauri';
import { type Platform, type Progress, toBackendError } from './backend';
import type { OpArgs, OpName, OpResult } from './types';

export function createTauriPlatform(): Platform {
  return {
    kind: 'tauri',
    backend: {
      async call<N extends OpName>(name: N, args: OpArgs<N>): Promise<OpResult<N>> {
        try {
          // The id lets the backend run a request Tauri sends again only once.
          return await invoke<OpResult<N>>('rpc', { name, args, requestId: crypto.randomUUID() });
        } catch (e) {
          throw toBackendError(e);
        }
      },
      onProgress(handler) {
        const pending = listen<Progress>('analysisProgress', (e) => handler(e.payload));
        return () => void pending.then((off) => off());
      },
    },
    pickDirectory: async (title) => (await open({ title, directory: true })) as string | null,
    pickFile: async (title) => (await open({ title, multiple: false })) as string | null,
    openExternal: (url) => void invoke('open_external', { url }).catch(() => undefined),
    checkUpdate,
    installUpdate,
    onCloseRequested(handler) {
      const pending = getCurrentWindow().onCloseRequested(async (event) => {
        if (!(await handler())) event.preventDefault();
      });
      return () => void pending.then((off) => off());
    },
  };
}
