/** The block view of one document: derived from its buffer, updated around each change. */
import { blocks, type Block, updateBlocks } from '@litcius/latex-model';

export interface ViewState {
  source: string;
  blocks: Block[];
  /** stable identity of `blocks[i]` for the UI; block ids change with their content */
  keys: number[];
  /** changes only when blocks appear, disappear, move or change kind; typing keeps it */
  shape: number;
}

let nextKey = 1;
export const newKey = (): number => nextKey++;

export function initialState(source: string): ViewState {
  const list = blocks(source);
  return { source, blocks: list, keys: list.map(newKey), shape: newKey() };
}

/**
 * The state for `source`. Replaced blocks keep the key of the block with the same text, else of the
 * next unclaimed block of the same kind. `claim` gives the block at an offset a chosen key.
 */
export function advance(state: ViewState, source: string, claim?: { at: number; key: number }): ViewState {
  if (source === state.source && !claim) return state;
  const update = updateBlocks(state.blocks, state.source, source);
  const { at, removed, added } = update;
  const old = state.blocks.slice(at, at + removed).map((b, i) => ({
    kind: b.kind, text: state.source.slice(b.contentFrom, b.contentTo), key: state.keys[at + i]!, used: false,
  }));
  const fresh = update.blocks.slice(at, at + added);
  const keys: (number | undefined)[] = fresh.map(() => undefined);
  if (claim) {
    const i = fresh.findIndex((b) => b.id !== 'preamble' && claim.at >= b.contentFrom && claim.at <= b.contentTo);
    if (i >= 0) keys[i] = claim.key;
  }
  const byText = new Map<string, typeof old>();
  for (const o of old) byText.set(o.text, [...(byText.get(o.text) ?? []), o]);
  fresh.forEach((b, i) => {
    if (keys[i] !== undefined) return;
    const match = byText.get(source.slice(b.contentFrom, b.contentTo))?.find((o) => !o.used);
    if (match) {
      match.used = true;
      keys[i] = match.key;
    }
  });
  let cursor = 0;
  fresh.forEach((b, i) => {
    if (keys[i] !== undefined) return;
    while (cursor < old.length && (old[cursor]!.used || old[cursor]!.kind !== b.kind)) cursor++;
    keys[i] = cursor < old.length ? old[cursor++]!.key : newKey();
  });
  const same = removed === added && fresh.every((b, i) => {
    const was = state.blocks[at + i]!;
    return keys[i] === state.keys[at + i] && b.kind === was.kind && b.meta.level === was.meta.level
      && b.meta.env === was.meta.env && b.id === was.id;
  });
  if (same) return { source, blocks: update.blocks, keys: state.keys, shape: state.shape };
  return {
    source,
    blocks: update.blocks,
    keys: [...state.keys.slice(0, at), ...(keys as number[]), ...state.keys.slice(at + removed)],
    shape: newKey(),
  };
}
