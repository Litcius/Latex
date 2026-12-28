/** What Visual mode has on screen as a drawing or has left as source, for the QA status. Read only. */

export interface RenderState {
  kind: 'equation' | 'picture' | 'inlinePicture' | 'table';
  /** 1-based, in the current file */
  line: number;
  source: string;
  state: 'pending' | 'rendered' | 'source';
  reason: null | 'untrusted' | 'disabled' | 'noTex' | 'failed' | 'unsupported';
  message?: string;
}

const SHOWN = 120;
const states = new Map<string, RenderState>();
const listeners = new Set<() => void>();

const same = (a: RenderState, b: RenderState) =>
  a.kind === b.kind && a.state === b.state && a.reason === b.reason && a.message === b.message && a.source === b.source;

/**
 * Records one item; null removes it. The object is kept as given and read only in `renderStates`,
 * so `line` may be a getter that is worked out when asked for.
 */
export function reportRender(key: string, state: RenderState | null): void {
  const old = states.get(key);
  if (state) states.set(key, state);
  else states.delete(key);
  if (state ? old && same(old, state) : !old) return;
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // whoever listens must not break what is being drawn
    }
  }
}

export function renderStates(): RenderState[] {
  const out: RenderState[] = [];
  for (const s of states.values()) {
    let line = 1;
    try {
      line = s.line;
    } catch {
      // the place it stood in is just going away
    }
    out.push({
      kind: s.kind, line, source: s.source.slice(0, SHOWN), state: s.state, reason: s.reason,
      ...(s.message === undefined ? {} : { message: s.message }),
    });
  }
  return out.sort((a, b) => a.line - b.line);
}

export function onRenders(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
