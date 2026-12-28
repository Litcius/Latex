import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open, save } from '@tauri-apps/plugin-dialog';
import { useUi } from '../state/ui';
import { type Backend, errorMessage, toBackendError } from './backend';
import type { Platform } from './platform';
import { checkUpdate, installUpdate } from '../update/tauri';
import type { EventName, Events, OpArgs, OpName, OpResult } from './types';

class TauriBackend implements Backend {
  async call<N extends OpName>(name: N, args: OpArgs<N>): Promise<OpResult<N>> {
    try {
      // Tauri sends a request again when its answer does not arrive (for one,
      // as the page reloads). The id lets the backend run it only once.
      return await invoke<OpResult<N>>('rpc', { name, args, requestId: crypto.randomUUID() });
    } catch (e) {
      throw toBackendError(e);
    }
  }

  on<E extends EventName>(event: E, handler: (payload: Events[E]) => void): () => void {
    const pending = listen<Events[E]>(event, (e) => handler(e.payload));
    return () => void pending.then((off) => off());
  }
}

export function createTauriPlatform(): Platform {
  return {
    kind: 'tauri',
    backend: new TauriBackend(),
    dialogs: {
      pickDirectory: async (title) => (await open({ title, directory: true })) as string | null,
      pickFile: async (title, filters) => (await open({ title, filters, multiple: false })) as string | null,
      saveFile: (title, defaultPath, filters) => save({ title, defaultPath, filters }),
    },
    openExternal: (url) => {
      invoke('open_external', { url }).catch((e: unknown) =>
        useUi.getState().notify(`Cannot open ${url}: ${errorMessage(e)}`, 'error'));
    },
    checkUpdate,
    installUpdate,
    qa: {
      write: (status) => invoke<void>('qa_write', { status }),
      clear: () => invoke<void>('qa_clear'),
    },
    onCloseRequested(handler) {
      const pending = getCurrentWindow().onCloseRequested(async (event) => {
        if (!(await handler())) event.preventDefault();
      });
      return () => void pending.then((off) => off());
    },
  };
}
