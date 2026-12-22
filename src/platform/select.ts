import { promptText } from '../state/ui';
import type { Dialogs } from './dialogs';
import type { Platform } from './platform';

const pathPrompt = (title: string, value = '') =>
  promptText(title, 'Full path on the computer running the server', value);

const promptDialogs: Dialogs = {
  pickDirectory: (title) => pathPrompt(title),
  pickFile: (title) => pathPrompt(title),
  saveFile: (title, name) => pathPrompt(title, name),
};

export async function createPlatform(): Promise<Platform> {
  // Dead-code eliminated unless the build opts in to the development transport.
  if (import.meta.env.VITE_LITCIUS_HTTP === '1') {
    const query = new URLSearchParams(location.search);
    if (query.get('backend') === 'http') {
      const { createHttpPlatform } = await import('./http');
      return createHttpPlatform(query.get('url') ?? location.origin, query.get('token') ?? '', promptDialogs);
    }
  }
  if (!('__TAURI_INTERNALS__' in window)) {
    throw new Error('Litcius TeX runs as a desktop application. Start it with “npm run tauri dev”.');
  }
  return (await import('./tauri')).createTauriPlatform();
}
