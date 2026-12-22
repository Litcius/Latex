import type { Platform } from './backend';

export async function createPlatform(): Promise<Platform> {
  // Dead-code eliminated unless the build opts in to the development transport.
  if (import.meta.env.VITE_LITCIUS_HTTP === '1') {
    const query = new URLSearchParams(location.search);
    if (query.get('backend') === 'http') {
      const { createHttpPlatform } = await import('./http');
      return createHttpPlatform(query.get('url') ?? location.origin, query.get('token') ?? '');
    }
  }
  if (!('__TAURI_INTERNALS__' in window)) {
    throw new Error('Litcius Data Analysis runs as a desktop application.');
  }
  return (await import('./tauri')).createTauriPlatform();
}
