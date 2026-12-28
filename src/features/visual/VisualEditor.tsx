/** The block editor: another view of the same buffer the source editor owns. */
import { claimRanges, isMarkerOnly } from '../../lib/claimMarkers';
import { selectionOf, setSelection } from '../../lib/selection';
import { showClaims, startLink } from '../../state/claims';
import { allowArtifact, takeArtifact } from '../research/drop';
import { offerLink } from '../../lib/externalLink';
import { provenanceInRange } from '../../state/provenance';
import {
  type Block, deleteBlock, duplicateBlock, insertBlock, moveBlockRange, numberDocument, sectionEnd, sectionNumbers, type TextEdit,
} from '@litcius/latex-model';
import { type DragEvent, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { openNewBuilder, openVisualEditor } from '../../state/builder';
import { type Doc, getBuffer, openDocument, raiseConflict } from '../../state/documents';
import { revealSource, useEditor } from '../../state/editor';
import { useProject } from '../../state/project';
import { syncForward } from '../../state/synctex';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Icon } from '../../ui/icons';
import { Menu } from '../../ui/Menu';
import { ApiContext, SourceContext, type FocusRequest, type VisualApi } from './api';
import { BlockContent } from './Blocks';
import { keysOf, linkOf } from './chips';
import { INSERTABLE, type InsertKind } from './insert';
import { RefContext, useOtherSources, useRefs } from './refs';
import { Inspector } from './Inspector';
import { advance, initialState, newKey, type ViewState } from './state';
import { PICTURE, TexPreview } from './TexPreview';
import { useVirtual } from './virtual';
import './visual.css';
import { t } from '../../i18n';

const position = (text: string, offset: number) => {
  let line = 1;
  let start = 0;
  for (let at = text.indexOf('\n'); at >= 0 && at < offset; at = text.indexOf('\n', at + 1)) {
    line++;
    start = at + 1;
  }
  return { line, column: offset - start + 1 };
};
const offsetOf = (text: string, line: number, column: number) => {
  let at = 0;
  for (let i = 1; i < line; i++) {
    const next = text.indexOf('\n', at);
    if (next < 0) return text.length;
    at = next + 1;
  }
  return Math.min(text.length, at + column - 1);
};
const blockAt = (list: readonly Block[], offset: number) => {
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]!.to <= offset) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

const HEIGHTS: Partial<Record<Block['kind'], number>> = { section: 52, equation: 90, table: 160, figure: 280, preamble: 56 };

export default function VisualEditor({ doc }: { doc: Doc }) {
  const buffer = getBuffer(doc.id)!;
  if (!/\.(tex|ltx)$/i.test(doc.path)) {
    return (
      <div className="visual-fallback">
        <p>{t('Visual mode works with')}{' '}<code>.tex</code> {t('files. {path} is edited as source so that nothing in it can be lost.', { path: doc.path })}</p>
        <Button onClick={() => useUi.getState().setLayout({ editor: 'source', ...(useUi.getState().mode === 'visual' && { mode: 'source' }) })}>{t('Edit source')}</Button>
      </div>
    );
  }
  return <Document doc={doc} buffer={buffer} />;
}

/** The raw text of a block in a plain text area, written back as it is typed. */
function SourceEditor({ api, anchor, group, onClose }: {
  api: VisualApi; anchor: { from: number; text: string }; group: string; onClose: () => void;
}) {
  const known = useRef(anchor);
  /** the document `known` was last seen in */
  const base = useRef(api.source());
  const [text, setText] = useState(anchor.text);
  const source = api.source();
  // edits elsewhere move the block; a change inside it ends this editor
  if (!source.startsWith(known.current.text, known.current.from)) {
    const found = source.indexOf(known.current.text);
    if (found >= 0 && found === source.lastIndexOf(known.current.text)) known.current = { from: found, text: known.current.text };
  }
  const stale = !source.startsWith(known.current.text, known.current.from);
  if (!stale) base.current = source;
  useEffect(() => {
    if (stale) onClose();
  }, [stale, onClose]);
  return (
    <div className="source-block">
      <textarea
        autoFocus aria-label={t('Block source')} spellCheck={false} value={text} rows={Math.min(30, text.split('\n').length + 1)}
        onChange={(e) => {
          const next = e.target.value;
          const { from, text: old } = known.current;
          const eol = old.includes('\r\n') || api.source().includes('\r\n') ? '\r\n' : '\n';
          const value = next.replace(/\r?\n/g, eol);
          // replaced from outside and not yet redrawn: keep what was typed as the other side of a conflict
          if (!api.source().startsWith(old, from)) {
            api.conflict(base.current.slice(0, from) + value + base.current.slice(from + old.length));
            return onClose();
          }
          let a = 0;
          while (a < old.length && a < value.length && old[a] === value[a]) a++;
          let b = 0;
          while (b < old.length - a && b < value.length - a && old[old.length - 1 - b] === value[value.length - 1 - b]) b++;
          known.current = { from, text: value };
          setText(next);
          api.apply([{ from: from + a, to: from + old.length - b, insert: value.slice(a, value.length - b) }], { group });
          base.current = api.source();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) onClose();
        }}
      />
      <Button onClick={onClose}>{t('Done')}</Button>
    </div>
  );
}

/** The text selected inside the block, if any. */
function selectionWithin(docId: number, block: Block) {
  const chosen = selectionOf(docId);
  return chosen && chosen.from >= block.contentFrom && chosen.to <= block.contentTo ? chosen : null;
}

function Document({ doc, buffer }: { doc: Doc; buffer: NonNullable<ReturnType<typeof getBuffer>> }) {
  const [state, setState] = useState<ViewState>(() => initialState(buffer.getText()));
  const latest = useRef(state);
  const [selected, setSelected] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  const [draft, setDraft] = useState<{ after: number | null; key: number } | null>(null);
  const [editing, setEditing] = useState<{ from: number; text: string; key: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; after: number | null } | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [drop, setDrop] = useState<{ index: number; below: boolean } | null>(null);
  const [, setFocusTick] = useState(0);
  const writing = useRef(false);
  const dragged = useRef<number | null>(null);
  const focus = useRef<FocusRequest | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const caretAt = useRef<number | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const sync = useCallback((claim?: { at: number; key: number }) => {
    const next = advance(latest.current, buffer.getText(), claim);
    if (next !== latest.current) {
      latest.current = next;
      setState(next);
    }
  }, [buffer]);

  // changes made elsewhere (undo, the source editor, another program) arrive here
  useEffect(() => {
    // at once: block positions must never describe an older text than the one editors read
    const off = buffer.onChange(() => {
      if (!writing.current) sync();
    });
    sync();
    return off;
  }, [buffer, sync]);

  const indexOfKey = (key: number | null) => (key === null ? -1 : latest.current.keys.indexOf(key));
  const setCursor = useCallback((offset: number) => {
    caretAt.current = offset;
    useEditor.setState({ cursor: position(latest.current.source, offset) });
  }, []);

  const select = useCallback((index: number) => {
    const block = latest.current.blocks[index];
    if (!block) return;
    setSelected(latest.current.keys[index]!);
    setCursor(block.contentFrom);
  }, [setCursor]);

  const focusBlock = useCallback((index: number, end = false) => {
    const block = latest.current.blocks[index];
    if (!block) return;
    select(index);
    focus.current = { at: end ? block.contentTo : block.contentFrom, end };
    setFocusTick((n) => n + 1);
    requestAnimationFrame(() => {
      // blocks without a text editor take the focus themselves
      if (!focus.current) return;
      focus.current = null;
      scroller.current?.querySelector<HTMLElement>(`[data-key="${latest.current.keys[index]}"]`)?.focus();
    });
  }, [select]);

  /* ---------- operations ---------- */

  const apply = useCallback((edits: TextEdit[], options: Parameters<VisualApi['apply']>[1] = {}) => {
    if (!edits.length) return;
    writing.current = true;
    try {
      buffer.applyEdits(edits, options.group);
    } finally {
      writing.current = false;
    }
    if (options.focus) focus.current = options.focus;
    // rendered at once when the caret moves, so that the next keystroke lands there
    if (options.focus) flushSync(() => { sync(options.claim); setFocusTick((n) => n + 1); });
    else sync(options.claim);
    // a block that changed kind has a new identity; it stays the selected one
    const { blocks, keys } = latest.current;
    if (selectedRef.current !== null && !keys.includes(selectedRef.current) && !options.claim) {
      const next = keys[blockAt(blocks, edits[0]!.from + (edits[0]!.insert.length - edits[0]!.insert.trimStart().length))];
      if (next !== undefined) setSelected(next);
    }
  }, [buffer, sync]);

  const move = useCallback((index: number, to: number) => {
    const { blocks, source } = latest.current;
    const block = blocks[index];
    if (!block || block.id === 'preamble' || block.id === 'end') return;
    const last = sectionEnd(blocks, index);
    if (to >= index && to <= last + 1) return;
    const target = to < index ? to : to - (last - index + 1);
    const key = latest.current.keys[index]!;
    apply(moveBlockRange(source, index, last, target));
    // the block keeps being the selected one in its new place
    const moved = latest.current;
    const chunk = source.slice(block.contentFrom, block.contentTo);
    const at = moved.blocks.findIndex((b) => moved.source.slice(b.contentFrom, b.contentTo) === chunk);
    if (at >= 0) setSelected(moved.keys[at]!);
    else setSelected(key);
  }, [apply]);

  const moveBy = useCallback((index: number, by: 1 | -1) => {
    const { blocks } = latest.current;
    const block = blocks[index];
    if (!block) return;
    const first = blocks[0]?.id === 'preamble' ? 1 : 0;
    const bodyEnd = blocks[blocks.length - 1]?.id === 'end' ? blocks.length - 1 : blocks.length;
    const last = sectionEnd(blocks, index);
    if (by > 0) {
      const next = last + 1;
      if (next >= bodyEnd) return;
      move(index, block.kind === 'section' ? sectionEnd(blocks, next) + 1 : next + 1);
      return;
    }
    let previous = index - 1;
    if (block.kind === 'section') {
      while (previous >= first && !(blocks[previous]!.kind === 'section' && blocks[previous]!.meta.level! <= block.meta.level!)) previous--;
      if (previous < first) previous = first;
    }
    if (previous >= first) move(index, previous);
  }, [move]);

  const remove = useCallback((index: number) => {
    const { source } = latest.current;
    apply(deleteBlock(source, index));
    focusBlock(Math.min(index, latest.current.blocks.length - 1));
  }, [apply, focusBlock]);

  // a draft that never got text disappears once something else is selected
  const draftFocused = useRef(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const draftAfter = useCallback((key: number | null, fromMenu = false) => {
    const next = { after: key, key: newKey() };
    draftFocused.current = false;
    draftRef.current = next;
    const show = () => flushSync(() => {
      focus.current = { at: 0, draft: true };
      setDraft(next);
      setSelected(next.key);
      setFocusTick((n) => n + 1);
    });
    // a closing menu gives the focus back first
    if (fromMenu) window.setTimeout(show, 0);
    else show();
  }, []);

  const createDraft = useCallback((text: string) => {
    const current = draftRef.current;
    const { blocks, source, keys } = latest.current;
    const after = current?.after != null ? keys.indexOf(current.after) : -1;
    const index = after >= 0 ? after + 1 : blocks[0]?.id === 'preamble' ? 1 : 0;
    const edits = insertBlock(source, index, text);
    const at = edits[0]!.from + edits[0]!.insert.indexOf(text);
    const key = current?.key ?? newKey();
    apply(edits, { group: `draft:${key}`, claim: { at, key } });
    setDraft(null);
    setSelected(key);
    return at;
  }, [apply]);

  const insert = useCallback((kind: InsertKind, after: number | null) => {
    setMenu(null);
    // asked from an empty new paragraph: insert where it stands
    const target = after !== null && after === draftRef.current?.key ? draftRef.current.after : after;
    const index = target === null ? latest.current.blocks.length - 1 : indexOfKey(target);
    const item = INSERTABLE.find((x) => x.id === kind)!;
    if (kind === 'paragraph') {
      draftAfter(index >= 0 ? latest.current.keys[index]! : null, true);
      return;
    }
    setDraft(null);
    const { blocks, source } = latest.current;
    const block = blocks[index];
    if (item.builder) {
      setCursor(block ? (block.id === 'preamble' ? block.contentTo : block.contentTo) : source.length);
      openNewBuilder(item.builder);
      return;
    }
    const edits = insertBlock(source, index + 1, item.source!);
    apply(edits);
    const at = edits[0]!.from + edits[0]!.insert.indexOf('\\');
    const found = blockAt(latest.current.blocks, at);
    select(found);
    const text = latest.current.source;
    const item0 = kind === 'itemize' || kind === 'enumerate' ? text.indexOf('\\item ', at) + 6 : null;
    focus.current = { at: item0 ?? latest.current.blocks[found]!.contentFrom + (kind.endsWith('section') ? item.source!.indexOf('{') + 1 : 0), end: kind.endsWith('section') };
    setFocusTick((n) => n + 1);
  }, [apply, select, setCursor, draftAfter]);

  const others = useOtherSources(doc.path);
  const othersRef = useRef(others);
  othersRef.current = others;
  const showRef = useRef<(offset: number) => void>(() => undefined);

  /** Goes to what a reference or citation names, or offers to open a link. */
  const follow = useCallback((src: string) => {
    const url = linkOf(src);
    if (url) return void offerLink(url);
    const found = keysOf(src);
    const key = found?.keys[0];
    if (!key) return;
    const name = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const target = new RegExp(found.type === 'label'
      ? `\\\\label\\s*\\{\\s*${name}\\s*\\}|\\blabel\\s*=\\s*\\{?${name}(?![\\w:.-])`
      : `\\\\bibitem\\s*(?:\\[[^\\]]*\\])?\\s*\\{\\s*${name}\\s*\\}|@\\w+\\s*\\{\\s*${name}\\s*,`);
    const here = target.exec(latest.current.source);
    if (here) {
      showRef.current(here.index);
      return;
    }
    for (const [path, text] of othersRef.current ?? []) {
      const at = target.exec(text);
      if (!at) continue;
      const { line, column } = position(text, at.index);
      void revealSource(path, line, column);
      return;
    }
    useUi.getState().notify(t('Not found in the project: {key}', { key }));
  }, []);

  const api = useMemo<VisualApi>(() => ({
    follow,
    source: () => buffer.getText(),
    apply,
    conflict: (mine) => void raiseConflict(doc.id, mine),
    undo: () => { buffer.undo(); sync(); },
    redo: () => { buffer.redo(); sync(); },
    commit: () => buffer.applyEdits([{ from: 0, to: 0, insert: '' }]),
    focusRequest: () => focus.current,
    focused: () => { focus.current = null; },
    caret: setCursor,
    selected: (range) => setSelection(range && { docId: doc.id, ...range }),
    openBuilder: (offset) => openVisualEditor(offset),
    editSource: (offset) => {
      const { blocks, keys, source } = latest.current;
      const index = blockAt(blocks, offset);
      const block = blocks[index];
      if (block) setEditing({ key: keys[index]!, from: block.contentFrom, text: source.slice(block.contentFrom, block.contentTo) });
    },
    openFile: (path) => void openDocument(path).catch(() => useUi.getState().notify(t('{path} was not found in the project.', { path }), 'error')),
    moveSelection: (by) => {
      let next = indexOfKey(selectedRef.current) + by;
      while (latest.current.blocks[next]?.id === 'end') next += by;
      focusBlock(next, by < 0);
    },
    moveBlock: (by) => moveBy(indexOfKey(selectedRef.current), by),
    selectBlock: () => scroller.current?.querySelector<HTMLElement>(`[data-key="${selectedRef.current}"]`)?.focus(),
    slash: (anchor) => setMenu({ x: anchor.x, y: anchor.bottom, after: selectedRef.current }),
    draft: () => draftAfter(selectedRef.current),
    createDraft,
    insert: (kind) => insert(kind, selectedRef.current),
  }), [buffer, doc.id, apply, sync, setCursor, focusBlock, moveBy, draftAfter, createDraft, insert, follow]);

  /* ---------- the list on screen ---------- */

  // derived from the order and kind of blocks only, so that typing does not recompute them
  const structure = useMemo(() => state.blocks, [state.shape]); // eslint-disable-line react-hooks/exhaustive-deps
  const numbers = useMemo(() => sectionNumbers(structure), [structure]);
  // each block is read once and remembered by its text, so this stays cheap while typing
  const numbering = useMemo(() => numberDocument(state.source, state.blocks, (name) => {
    const file = /\.[a-z]+$/i.test(name) ? name : `${name}.tex`;
    const root = useProject.getState().info?.config.rootDocument ?? doc.path;
    return others?.get(`${root.slice(0, root.lastIndexOf('/') + 1)}${file.replace(/^\.\//, '')}`);
  }), [state.source, state.blocks, others, doc.path]);
  const refs = useRefs(state.source, numbering, others);

  /** what is listed; `index` is -1 for the new paragraph that is not in the source */
  const items = useMemo(() => {
    const out: { key: number; index: number; after: number }[] = [];
    let hiddenUntil = -1;
    structure.forEach((block, index) => {
      if (index <= hiddenUntil) return;
      if (collapsed.has(state.keys[index]!)) hiddenUntil = sectionEnd(structure, index);
      if (block.id !== 'end' && block.id !== 'blank' && !(block.kind === 'comment' && isMarkerOnly(latest.current.source.slice(block.contentFrom, block.contentTo)))) out.push({ key: state.keys[index]!, index, after: index });
      if (draft && draft.after === state.keys[index] && !state.keys.includes(draft.key)) out.push({ key: draft.key, index: -1, after: index });
    });
    // an empty document body: offer a place to type
    if (!out.some((i) => i.index < 0 || structure[i.index]!.id !== 'preamble')) {
      out.push({ key: draft?.key ?? 0, index: -1, after: structure.findIndex((b) => b.id === 'preamble') });
    }
    return out;
  }, [structure, state.keys, collapsed, draft]);
  const blockOf = (item: { index: number; after: number }): Block => {
    if (item.index >= 0) return state.blocks[item.index]!;
    const at = item.after >= 0 ? state.blocks[item.after]!.contentTo : state.source.length;
    return { id: 'draft', kind: 'paragraph', from: at, to: at, contentFrom: at, contentTo: at, meta: {}, editable: true };
  };

  const itemKeys = useMemo(() => items.map((i) => String(i.key)), [items]);
  const estimate = useCallback((i: number) => {
    const b = latest.current.blocks[items[i]!.index];
    return b ? HEIGHTS[b.kind] ?? 34 + Math.floor((b.contentTo - b.contentFrom) / 80) * 22 : 34;
  }, [items]);
  const virtual = useVirtual(scroller, itemKeys, estimate);
  const revealRef = useRef(virtual.reveal);
  revealRef.current = virtual.reveal;
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const show = useCallback((offset: number) => {
    const { blocks, keys } = latest.current;
    const index = blockAt(blocks, offset);
    if (!blocks[index]) return;
    setCollapsed(new Set());
    setSelected(keys[index]!);
    requestAnimationFrame(() => revealRef.current(Math.max(0, itemsRef.current.findIndex((i) => i.key === keys[index]))));
  }, []);
  showRef.current = (offset) => {
    show(offset);
    // the focus goes along, so that typing does not continue where the click was
    const key = latest.current.keys[blockAt(latest.current.blocks, offset)];
    setTimeout(() => scroller.current?.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus(), 60);
  };

  // the cursor of the source editor picks the block, and the block the cursor
  useEffect(() => {
    const { cursor } = useEditor.getState();
    const offset = offsetOf(latest.current.source, cursor.line, cursor.column);
    show(offset);
    caretAt.current = offset;
    const off = useEditor.subscribe((next, previous) => {
      const reveal = next.reveal;
      if (reveal && reveal !== previous.reveal && reveal.docId === doc.id) {
        window.setTimeout(() => {
          sync();
          show(offsetOf(latest.current.source, reveal.line, reveal.column));
        }, 0);
      }
    });
    const run = useEditor.getState().run;
    useEditor.setState({
      run: (action) => {
        const key = { bold: 'b', italic: 'i' }[action as 'bold'];
        if (key) document.activeElement?.dispatchEvent(new window.KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true }));
        else useUi.getState().notify(t('Switch to Source mode for this command.'));
      },
    });
    return () => {
      off();
      useEditor.setState({ run });
      // leaving visual mode: the source editor opens where the selection was
      const at = caretAt.current;
      if (at !== null) {
        const { line, column } = position(buffer.getText(), at);
        window.setTimeout(() => {
          if (useUi.getState().mode === 'source' || useUi.getState().editor === 'source') void revealSource(doc.path, line, column);
        }, 30);
      }
    };
  }, [doc.id, doc.path, buffer, show, sync]);

  /* ---------- keys and drag ---------- */

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y') && !target.closest('input, select, .ProseMirror')) {
      e.preventDefault();
      if (e.key.toLowerCase() === 'y' || e.shiftKey) api.redo();
      else api.undo();
      return;
    }
    if (!target.matches('.block')) return;
    const index = indexOfKey(selected);
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && (e.altKey || e.shiftKey)) moveBy(index, e.key === 'ArrowUp' ? -1 : 1);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const at = items.findIndex((i) => i.key === selected) + (e.key === 'ArrowUp' ? -1 : 1);
      const item = items[at];
      if (item) {
        if (item.index >= 0) select(item.index);
        scroller.current?.querySelector<HTMLElement>(`[data-key="${item.key}"]`)?.focus();
      }
    } else if (e.key === 'Enter') focusBlock(index);
    else if (e.key === 'Delete' || e.key === 'Backspace') remove(index);
    else if (e.key === '/') {
      const box = target.getBoundingClientRect();
      setMenu({ x: box.left, y: box.top + 24, after: selected });
    } else return;
    e.preventDefault();
  };

  const over = (index: number) => (e: DragEvent) => {
    if (dragged.current === null) return;
    e.preventDefault();
    const box = e.currentTarget.getBoundingClientRect();
    const below = e.clientY > box.top + box.height / 2;
    if (drop?.index !== index || drop.below !== below) setDrop({ index, below });
  };

  const claims = claimRanges(state.source);
  const linkedIn = (block: Block) => claims.find((c) => c.from < block.contentTo && c.to > block.contentFrom);

  const selectedIndex = selected === null ? -1 : state.keys.indexOf(selected);
  const selectedBlock = state.blocks[selectedIndex];
  const showInPdf = () => void syncForward();
  /** the line of each block, counted once on the way down the list */
  let counted = 0;
  let line = 1;
  const lineOf = (offset: number): number => {
    if (offset < counted) [counted, line] = [0, 1];
    for (let i = state.source.indexOf('\n', counted); i >= 0 && i < offset; i = state.source.indexOf('\n', i + 1)) line++;
    counted = offset;
    return line;
  };

  return (
    <ApiContext.Provider value={api}>
      <SourceContext.Provider value={state.source}>
      <RefContext.Provider value={refs}>
      <div className={`visual${inspecting ? ' inspecting' : ''}`} id="visual-editor" data-testid="visual-editor">
        <Button id="visual-properties" className="inspector-toggle" aria-pressed={inspecting} onClick={() => setInspecting((v) => !v)}>{t('Properties')}</Button>
        <div
          className="visual-scroll" ref={scroller} onKeyDown={onKeyDown} onDragOver={(e) => allowArtifact(e)}
          onDrop={(e) => takeArtifact(e, () => {
            const key = Number((e.target as Element).closest('[data-key]')?.getAttribute('data-key'));
            return { docId: doc.id, offset: state.blocks[state.keys.indexOf(key)]?.to ?? buffer.getText().length };
          })}
        >
          <div className="visual-page" role="list" aria-label={t('Document blocks')}>
            <div style={{ height: virtual.before }} />
            {items.slice(virtual.start, virtual.end).map((item) => {
              const { key, index } = item;
              const block = blockOf(item);
              const movable = index >= 0 && block.id !== 'preamble';
              const isEditing = editing?.key === key;
              const linked = index >= 0 ? linkedIn(block) : undefined;
              return (
                <div
                  key={key} data-key={key} ref={virtual.measure} role="listitem" tabIndex={-1}
                  data-block-kind={block.kind} data-line={lineOf(block.contentFrom)}
                  aria-current={selected === key || undefined}
                  className={['block', `block-${block.kind}`, selected === key ? 'is-selected' : '', linked ? 'is-linked' : '', drop?.index === index ? (drop.below ? 'drop-below' : 'drop-above') : ''].join(' ')}
                  onFocusCapture={() => {
                    if (index >= 0) {
                      if (selectedRef.current !== key) select(index);
                      if (draftFocused.current && draftRef.current && draftRef.current.key !== key) setDraft(null);
                    } else {
                      draftFocused.current = true;
                      setSelected(key);
                    }
                  }}
                  onMouseDown={(e) => {
                    if (e.target === e.currentTarget && index >= 0) select(index);
                  }}
                  onDragOver={movable ? over(index) : undefined}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragged.current !== null && drop) move(dragged.current, drop.index + (drop.below ? sectionEnd(state.blocks, drop.index) - drop.index + 1 : 0));
                    dragged.current = null;
                    setDrop(null);
                  }}
                >
                  {movable && (
                    <div className="block-gutter">
                      <span
                        className="block-handle" draggable role="button" aria-label={t('Drag to move block')} title={t('Drag to move (Alt+Shift+Up/Down)')}
                        onDragStart={(e) => {
                          dragged.current = index;
                          e.dataTransfer.setData('text/plain', 'block');
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setDragImage(e.currentTarget.closest('.block')!, 0, 0);
                        }}
                        onDragEnd={() => {
                          dragged.current = null;
                          setDrop(null);
                        }}
                        onClick={() => select(index)}
                      >
                        <Icon name="dot" size={12} />
                      </span>
                      {block.kind === 'section' && (
                        <button
                          type="button" className="block-collapse" aria-expanded={!collapsed.has(key)}
                          aria-label={collapsed.has(key) ? t('Expand section') : t('Collapse section')}
                          onClick={() => setCollapsed((c) => {
                            const next = new Set(c);
                            if (!next.delete(key)) next.add(key);
                            return next;
                          })}
                        >
                          <Icon name={collapsed.has(key) ? 'chevronRight' : 'chevronDown'} size={12} />
                        </button>
                      )}
                    </div>
                  )}
                  {linked && (
                    <button type="button" className="block-claim" aria-label={t('Linked to evidence. Show the claim.')} title={t('Linked to evidence')} onClick={() => showClaims(linked.claimId)}>
                      <Icon name="link" size={12} />
                    </button>
                  )}
                  {isEditing ? (
                    <>
                      <SourceEditor api={api} anchor={editing} group={`source:${key}`} onClose={() => setEditing(null)} />
                      {/* a picture being edited keeps showing what it draws */}
                      <TexPreview
                        text={state.source.slice(block.contentFrom, block.contentTo)} from={block.contentFrom}
                        kind={block.kind === 'equation' ? 'equation' : 'picture'} slot={String(key)} what={PICTURE.diagram} source={null} fallback={null}
                      />
                    </>
                  ) : (
                    <BlockContent
                      block={block} blocks={state.blocks} index={index >= 0 ? index : undefined} source={state.source} keyPath={String(key)}
                      number={numbers.get(index)} depth={0}
                    />
                  )}
                  {block.id !== 'draft' && (
                    <button
                      type="button" className="block-add" aria-label={t('Insert block below')} aria-haspopup="menu"
                      onClick={(e) => {
                        const box = e.currentTarget.getBoundingClientRect();
                        setMenu({ x: box.left, y: box.bottom, after: key });
                      }}
                    >
                      +
                    </button>
                  )}
                </div>
              );
            })}
            <div style={{ height: virtual.after }} />
          </div>
        </div>
        <Inspector
          block={selectedBlock} blockId={`${doc.id}:${selected}`} source={state.source} apply={(edits) => apply(edits)}
          actions={{
            link: () => selectedBlock && startLink(selectionWithin(doc.id, selectedBlock) ?? { from: selectedBlock.contentFrom, to: selectedBlock.contentTo }),
            provenance: () => selectedBlock && void provenanceInRange(doc.path, state.source, selectedBlock.from, selectedBlock.to),
            editSource: () => selectedBlock && (setInspecting(false), setEditing({
              key: selected!, from: selectedBlock.contentFrom, text: state.source.slice(selectedBlock.contentFrom, selectedBlock.contentTo),
            })),
            duplicate: () => apply(duplicateBlock(state.source, selectedIndex)),
            remove: () => remove(selectedIndex),
            move: (by) => moveBy(selectedIndex, by),
            showInPdf,
            openBuilder: () => selectedBlock && openVisualEditor(selectedBlock.contentFrom),
          }}
        />
        {menu && (
          <Menu
            x={menu.x} y={menu.y} label={t('Insert block')} onClose={() => setMenu(null)}
            items={INSERTABLE.map((item) => ({
              label: t(item.label),
              run: () => insert(item.id, menu.after),
            }))}
          />
        )}
      </div>
      </RefContext.Provider>
      </SourceContext.Provider>
    </ApiContext.Provider>
  );
}
