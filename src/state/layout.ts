/** The Layout Edit mode of the PDF pane: what was found on the pages and what is selected. */
import { create } from 'zustand';
import type { Target } from '../features/layout/anchors';
import { type FigureElement, figureElements } from '../features/layout/model';
import { errorMessage } from '../platform/backend';
import { backend } from '../platform/platform';
import type { LayoutReason } from '../platform/types';
import { useBuild } from './build';
import { findDoc, getBuffer } from './documents';
import { projectId } from './project';

interface LayoutState {
  project: string;
  mode: 'view' | 'edit';
  loading: boolean;
  /** why there are no usable positions */
  reason: LayoutReason | 'error' | null;
  error: string | null;
  elements: FigureElement[];
  /** compiled revision of each source file */
  revs: Record<string, string>;
  selected: string | null;
  reveal: { page: number; y: number; nonce: number } | null;
  /** an edit is being written and compiled */
  busy: boolean;
  keepRatio: boolean;
  /** what LaTeX made of the last edit */
  notice: string[];
  /** the compile after the last edit failed; it can be reverted */
  failed: boolean;
  past: Change[];
  future: Change[];
  /** where the selected figure can be moved; null until known */
  moves: { own: number; targets: Target[] } | null;
  /** how far the selected figure is dragged, in pixels, and the place under it */
  drag: { dx: number; dy: number; gap: number | null } | null;
  /** stronger placements offered after LaTeX put a moved figure elsewhere */
  offers: Offer[];
  /** the picture of the selected figure last pointed at */
  picture: number | null;
}

export type Offer = 'h!' | 'H' | 'barrier';

/** One layout edit: the files it changed, so that it can be taken back. */
export type Change = { path: string; before: string; after: string }[];

const empty: LayoutState = {
  project: '', mode: 'view', loading: false, reason: null, error: null, elements: [], revs: {}, selected: null, reveal: null,
  busy: false, keepRatio: true, notice: [], failed: false, past: [], future: [],
  moves: null, drag: null, offers: [], picture: null,
};

export const useLayout = create<LayoutState>()(() => ({ ...empty }));

export function setLayoutMode(mode: 'view' | 'edit'): void {
  // history belongs to the files of one project
  const project = projectId();
  useLayout.setState(useLayout.getState().project === project ? { mode } : { ...empty, mode, project });
}

let latest = 0;
let pending: { key: string; done: Promise<void> } | null = null;

/** Finds the figures of the compiled PDF; callers for the same PDF share one run. */
export function loadLayout(): Promise<void> {
  const key = `${projectId()}\n${useBuild.getState().pdf?.rev}`;
  if (pending?.key === key) return pending.done;
  const run = { key, done: Promise.resolve() };
  pending = run;
  run.done = load().finally(() => {
    if (pending === run) pending = null;
  });
  return run.done;
}

async function load(): Promise<void> {
  const id = projectId();
  const run = ++latest;
  const done = (changes: Partial<LayoutState>) => {
    if (run !== latest || id !== projectId()) return;
    const elements = changes.elements ?? [];
    const { selected } = useLayout.getState();
    useLayout.setState({
      loading: false, error: null, revs: {}, ...changes, elements,
      selected: elements.some((e) => e.id === selected) ? selected : null,
    });
  };
  useLayout.setState({ loading: true, project: id });
  try {
    const map = await backend().call('layoutMap', { projectId: id });
    if (map.reason) return done({ reason: map.reason });
    const texts = new Map<string, string>();
    for (const file of new Set(map.floats.map((f) => f.file))) {
      const doc = findDoc(file);
      const open = doc && getBuffer(doc.id)?.getText();
      // only the text that was compiled may be matched with the positions
      if (doc && (doc.dirty || doc.rev !== map.files[file])) return done({ reason: 'stale' });
      if (open !== undefined) texts.set(file, open);
      else if (map.files[file]) {
        const read = await backend().call('fsReadText', { projectId: id, path: file });
        if (read.rev !== map.files[file]) return done({ reason: 'stale' });
        texts.set(file, read.text);
      }
    }
    done({ reason: null, elements: figureElements(map.floats, texts), revs: map.files });
  } catch (e) {
    done({ reason: 'error', error: errorMessage(e) });
  }
}

let nonce = 0;

/** Selects an element; `scroll` also brings it into view. */
export function selectElement(id: string | null, scroll = false): void {
  const box = scroll ? useLayout.getState().elements.find((e) => e.id === id)?.boxes[0] : undefined;
  useLayout.setState({ selected: id, ...(box && { reveal: { page: box.page, y: box.y, nonce: ++nonce } }) });
}
