/** Talks to crates/devserver. Only reachable in builds made with VITE_LITCIUS_HTTP=1. */
import { promptText } from '../../../../src/state/ui';
import { BackendError, type Platform, type Progress, toBackendError } from './backend';
import type { OpArgs, OpName, OpResult } from './types';

declare global {
  interface Window { litciusHasUnsaved?: () => boolean }
}

export function createHttpPlatform(url: string, token: string): Platform {
  const base = url.replace(/\/$/, '');
  const ask = (title: string) => promptText(title, 'Full path on the computer running the server', '');
  let source: EventSource | null = null;
  return {
    kind: 'http',
    pickDirectory: ask,
    pickFile: ask,
    openExternal: (href) => void window.open(href, '_blank', 'noopener,noreferrer'),
    async checkUpdate() {
      const response = await fetch(`${base}/rpc/updateCheck`, { method: 'POST', headers: { 'X-Litcius-Token': token } });
      const body = (await response.json()) as never;
      if (!response.ok) throw toBackendError(body);
      return body;
    },
    onCloseRequested(handler) {
      // A browser cannot await on close: it can only warn.
      const listener = (event: BeforeUnloadEvent) => {
        if (window.litciusHasUnsaved?.()) event.preventDefault();
        else void handler();
      };
      window.addEventListener('beforeunload', listener);
      return () => window.removeEventListener('beforeunload', listener);
    },
    backend: {
      async call<N extends OpName>(name: N, args: OpArgs<N>): Promise<OpResult<N>> {
        let response: Response;
        let body: unknown;
        try {
          response = await fetch(`${base}/rpc/${name}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Litcius-Token': token }, body: JSON.stringify(args),
          });
          const text = await response.text();
          body = text ? JSON.parse(text) : null;
        } catch (e) {
          throw new BackendError('io', `The development server is unreachable: ${String(e)}`);
        }
        if (!response.ok) throw toBackendError(body ?? `HTTP ${response.status}`);
        return body as OpResult<N>;
      },
      onProgress(handler) {
        source ??= new EventSource(`${base}/events?token=${encodeURIComponent(token)}`);
        const listener = (e: MessageEvent<string>) => handler(JSON.parse(e.data) as Progress);
        source.addEventListener('analysisProgress', listener as EventListener);
        return () => source?.removeEventListener('analysisProgress', listener as EventListener);
      },
    },
  };
}
