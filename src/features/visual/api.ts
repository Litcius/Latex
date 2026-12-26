/** What block components may do. Every change is a list of text edits on the shared buffer. */
import type { TextEdit } from '@litcius/latex-model';
import { createContext, useContext } from 'react';
import type { InsertKind } from './insert';

/** Where the caret should go after a change: a source offset, or the end of what starts there. */
export interface FocusRequest { at: number; end?: boolean; /** the new paragraph that is not in the source yet */ draft?: boolean }

export interface VisualApi {
  source: () => string;
  /** `claim` hands the block then found at an offset a chosen key, keeping its components alive. */
  apply: (edits: TextEdit[], options?: { group?: string; focus?: FocusRequest; claim?: { at: number; key: number } }) => void;
  undo: () => void;
  /** input that could not be written because the text was replaced from outside */
  conflict: (mine: string) => void;
  redo: () => void;
  commit: () => void;
  focusRequest: () => FocusRequest | null;
  focused: () => void;
  /** the caret is at this source offset */
  caret: (offset: number) => void;
  /** text selected within a block, as source offsets */
  selected: (range: { from: number; to: number } | null) => void;
  openBuilder: (offset: number) => void;
  /** the block at this offset as plain text */
  editSource: (offset: number) => void;
  openFile: (path: string) => void;
  /** a click on a reference, citation or link: go to its target, or offer the address */
  follow: (src: string) => void;
  moveSelection: (by: 1 | -1) => void;
  moveBlock: (by: 1 | -1) => void;
  selectBlock: () => void;
  slash: (anchor: DOMRect) => void;
  /** inserts after the selected block */
  insert: (kind: InsertKind) => void;
  /** starts a new, still empty paragraph after the current block */
  draft: () => void;
  /** writes the first text of that paragraph; returns where it starts */
  createDraft: (text: string) => number | null;
}

export const ApiContext = createContext<VisualApi | null>(null);
/** The text the blocks on screen were derived from. */
export const SourceContext = createContext('');

export const useApi = (): VisualApi => useContext(ApiContext)!;
