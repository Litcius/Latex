/** The desktop applications' side of checking and installing (crates/shell). */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { toBackendError } from '../platform/backend';
import type { Installer, Progress, Update } from './store';

async function command<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(name, args);
  } catch (e) {
    throw toBackendError(e);
  }
}

export const checkUpdate = () => command<Update | null>('update_check');

export const installUpdate: Installer = {
  available: () => command<boolean>('update_installable'),
  async download(version, progress) {
    const off = await listen<Progress>('updateProgress', (e) => progress(e.payload));
    try {
      await command('update_download', { version });
    } finally {
      off();
    }
  },
  cancel: () => command('update_cancel'),
  apply: () => command('update_apply'),
};
