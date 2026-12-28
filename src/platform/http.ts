import { type Backend, BackendError, toBackendError } from './backend';
import type { Dialogs } from './dialogs';
import type { Update } from '../update/store';
import { pageQa, type Platform } from './platform';
import type { EventName, Events, OpArgs, OpName, OpResult } from './types';

/** Talks to crates/devserver. Only reachable in builds made with VITE_LITCIUS_HTTP=1. */
class HttpBackend implements Backend {
  private source: EventSource | null = null;

  constructor(private readonly url: string, private readonly token: string) {}

  async call<N extends OpName>(name: N, args: OpArgs<N>): Promise<OpResult<N>> {
    let response: Response;
    try {
      response = await fetch(`${this.url}/rpc/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Litcius-Token': this.token },
        body: JSON.stringify(args),
      });
    } catch (e) {
      throw new BackendError('io', `The development server is unreachable: ${String(e)}`);
    }
    const text = await response.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      throw new BackendError('io', `Unexpected response (${response.status}): ${text.slice(0, 200)}`);
    }
    if (!response.ok) throw toBackendError(body ?? `HTTP ${response.status}`);
    return body as OpResult<N>;
  }

  on<E extends EventName>(event: E, handler: (payload: Events[E]) => void): () => void {
    this.source ??= new EventSource(`${this.url}/events?token=${encodeURIComponent(this.token)}`);
    const source = this.source;
    const listener = (e: MessageEvent<string>) => handler(JSON.parse(e.data) as Events[E]);
    source.addEventListener(event, listener as EventListener);
    return () => source.removeEventListener(event, listener as EventListener);
  }
}

export function createHttpPlatform(url: string, token: string, dialogs: Dialogs): Platform {
  const server = new HttpBackend(url.replace(/\/$/, ''), token);
  return {
    kind: 'http',
    backend: server,
    checkUpdate: () => server.call('updateCheck' as OpName, {} as never) as unknown as Promise<Update | null>,
    dialogs,
    qa: pageQa,
    onCloseRequested: (handler) => browserCloseGuard(handler),
    openExternal: (href) => void window.open(href, '_blank', 'noopener,noreferrer'),
  };
}

/** A browser cannot await on close: warn and let the handler start flushing. */
export function browserCloseGuard(handler: () => Promise<boolean>): () => void {
  const listener = (event: BeforeUnloadEvent) => {
    let clean = false;
    const probe = handler();
    void probe.then((ok) => (clean = ok));
    if (!clean && window.litciusHasUnsaved?.()) event.preventDefault();
  };
  window.addEventListener('beforeunload', listener);
  return () => window.removeEventListener('beforeunload', listener);
}

declare global {
  interface Window { litciusHasUnsaved?: () => boolean }
}
