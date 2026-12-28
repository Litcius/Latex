/**
 * Inline text of one block in ProseMirror. ProseMirror only holds what is on screen: after every
 * change the difference is written to the LaTeX source, which stays the document.
 */
import { applyEdits, type InlineToken, type InlineUnit, type MarkType, parseInline, resolveColor, writeInline } from '@litcius/latex-model';
import { toggleMark } from 'prosemirror-commands';
import { keymap } from 'prosemirror-keymap';
import { Schema, type Node as PMNode } from 'prosemirror-model';
import { type Command, EditorState, Plugin, TextSelection } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView, type MarkViewConstructor } from 'prosemirror-view';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { mathMarkup } from '../../lib/mathMarkup';
import { useUi } from '../../state/ui';
import { SourceContext, useApi, type VisualApi } from './api';
import { chipFor } from './chips';
import { colorStyle } from './colorStyle';
import { drawPicture, type InlinePicture, inlineSnippet, type Pictures, shownPicture, useInlinePictures } from './inlinePreview';
import { RefContext, type Refs } from './refs';
import { lineAt, type Drawn } from './renderReport';
import { reportRender } from '../../qa/renders';
import { INSERTABLE, type InsertKind } from './insert';
import { t } from '../../i18n';

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph' },
    paragraph: { content: 'inline*', toDOM: () => ['p', 0] },
    text: { group: 'inline' },
    atom: {
      group: 'inline', inline: true, atom: true, attrs: { src: {} },
      toDOM: (node) => paintChip(document.createElement('span'), node.attrs.src as string, null),
    },
  },
  marks: {
    bold: { toDOM: () => ['strong', 0] },
    italic: { toDOM: () => ['em', 0] },
    code: { toDOM: () => ['code', 0] },
    underline: { toDOM: () => ['u', 0] },
    color: { attrs: { spec: {} }, toDOM: (mark) => ['span', { class: 'tc', title: mark.attrs.spec as string }, 0] },
  },
});

/** The chips on screen, for the QA status. */
const reported = new WeakMap<HTMLElement, { key: string; line: () => number }>();
let chips = 0;

function reportChip(dom: HTMLElement, what: Omit<Drawn, 'kind'> | null): void {
  const entry = reported.get(dom);
  if (entry) reportRender(entry.key, what && { kind: 'inlinePicture', ...what, get line() { return entry.line(); } });
}

/** Fills a chip with what its source stands for; leaves it alone when that has not changed. */
function paintChip(dom: HTMLElement, src: string, refs: Refs | null, pictures: Pictures | null = null): HTMLElement {
  const chip = chipFor(src, refs);
  const title = chip.title ? `${chip.title}\n${src.trim()}` : src.trim();
  const drawable = chip.kind === 'raw' ? inlineSnippet(src) : null;
  const snippet = pictures ? drawable : null;
  const paint = (picture: InlinePicture | null) => {
    const painted = `${chip.kind}|${chip.label}|${title}|${picture?.url ?? ''}`;
    if (dom.dataset.painted === painted) return;
    dom.dataset.painted = painted;
    const selected = dom.classList.contains('ProseMirror-selectednode');
    dom.className = `chip chip-${picture ? 'picture' : chip.kind}${chip.missing ? ' chip-missing' : ''}${selected ? ' ProseMirror-selectednode' : ''}`;
    dom.title = title;
    dom.setAttribute('data-src', src);
    if (chip.width !== undefined) dom.style.width = chip.width;
    if (picture) {
      const image = document.createElement('img');
      image.src = picture.url;
      image.alt = src.trim();
      image.width = Math.round(picture.width);
      image.style.verticalAlign = `${-picture.depth}px`;
      dom.replaceChildren(image);
      return;
    }
    const math = chip.kind === 'math' ? mathMarkup(src.trim().replace(/^\$|^\\\(|\$$|\\\)$/g, '')) : null;
    if (math !== null) dom.innerHTML = math;
    else dom.textContent = chip.label;
  };
  if (snippet === null) {
    delete dom.dataset.drawing;
    paint(null);
    reportChip(dom, drawable === null ? null : { source: src, state: 'source', reason: 'disabled' });
    return dom;
  }
  const wanted = `${pictures!.state}|${snippet}`;
  paint(shownPicture(snippet, pictures!));
  if (dom.dataset.drawing !== wanted) {
    dom.dataset.drawing = wanted;
    reportChip(dom, { source: src, state: 'pending', reason: null });
    void drawPicture(snippet, pictures!).then((outcome) => {
      if (!outcome || dom.dataset.drawing !== wanted) return;
      paint(outcome.picture);
      reportChip(dom, outcome.picture ? { source: src, state: 'rendered', reason: null }
        : { source: src, state: 'source', reason: outcome.reason, message: outcome.message });
    });
  }
  return dom;
}

/** Ties (`~`) are marked, so that they can be told from spaces and removed. */
const ties = new Plugin({
  props: {
    decorations(state) {
      const found: Decoration[] = [];
      state.doc.descendants((node, pos) => {
        if (node.isText) for (let i = node.text!.indexOf('\u00a0'); i >= 0; i = node.text!.indexOf('\u00a0', i + 1)) {
          found.push(Decoration.inline(pos + i, pos + i + 1, { class: 'tie', title: '~' }));
        }
      });
      return DecorationSet.create(state.doc, found);
    },
  },
});

const colorViews = (refs: () => Refs | null): { color: MarkViewConstructor } => ({
  color: (mark) => {
    const dom = document.createElement('span');
    const spec = mark.attrs.spec as string;
    const rgb = resolveColor(spec, refs()?.numbering.colors);
    dom.className = 'tc';
    dom.title = spec;
    if (rgb) dom.style.cssText = colorStyle(rgb);
    return { dom };
  },
});

export interface InlineHandlers {
  /** Enter, with the source offset of the caret. */
  enter?: (offset: number, atStart: boolean, atEnd: boolean) => void;
  backspaceAtStart?: (empty: boolean) => void;
  tab?: (back: boolean, offset: number) => void;
  /** writes the first content of something not yet in the source; returns where it went */
  create?: (text: string) => number | null;
}

interface Anchor { from: number; text: string }

/** The insert list shown while typing: it takes no focus, so that writing just carries on. */
interface Slash { x: number; y: number; at: number; index: number }

const docFor = (units: readonly InlineUnit[]): PMNode => schema.node('doc', null, [schema.node('paragraph', null, units.map((u) => {
  const marks = u.marks.map((m) => (m.startsWith('color:') ? schema.mark('color', { spec: m.slice(6) }) : schema.mark(m)));
  return u.atom ? schema.node('atom', { src: u.text }, undefined, marks) : schema.text(u.text, marks);
}))]);

function tokensOf(doc: PMNode): InlineToken[] {
  const out: InlineToken[] = [];
  doc.firstChild!.forEach((node) => {
    const marks = node.marks.map((m) => (m.type.name === 'color' ? `color:${m.attrs.spec as string}` : m.type.name) as MarkType).sort();
    if (node.isText) for (const c of node.text!) out.push({ text: c, atom: false, marks });
    else out.push({ text: node.attrs.src as string, atom: true, marks });
  });
  return out;
}

/** Number of units before a document position; astral characters are one unit but two positions. */
const unitsBefore = (doc: PMNode, pos: number): number => Array.from(doc.textBetween(1, Math.max(1, pos), '', '\ufffc')).length;

export interface InlineEditorProps {
  from: number;
  to: number;
  label: string;
  placeholder?: string;
  groupKey: string;
  handlers?: InlineHandlers;
}

export function InlineEditor(props: InlineEditorProps) {
  const api = useApi();
  const rendered = useContext(SourceContext);
  const refs = useContext(RefContext);
  const refsNow = useRef(refs);
  refsNow.current = refs;
  const pictures = useInlinePictures();
  const picturesNow = useRef(pictures);
  picturesNow.current = pictures;
  /** parses the source as this editor shows it */
  const read = (source: string, from: number, to: number) => parseInline(source, from, to, refsNow.current?.isColor);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const anchor = useRef<Anchor>({ from: props.from, text: '' });
  const live = useRef<{ api: VisualApi; props: InlineEditorProps }>({ api, props });
  const run = useRef({ count: 0, at: 0 });
  /** the document the anchor was last seen in: what the user is typing against */
  const base = useRef('');
  /** something was typed that the source does not have yet */
  const unwritten = useRef(false);
  /** writes what was typed; set while the source is behind what is on screen */
  const pending = useRef<(() => void) | null>(null);
  const flushPending = () => {
    if (pending.current) pending.current();
    // what an input method has just committed is not scheduled: it is written a moment later
    else if (unwritten.current && view.current && !view.current.composing) flush(view.current);
  };
  const [slash, setSlash] = useState<Slash | null>(null);
  const slashRef = useRef(slash);
  const showSlash = (next: Slash | null) => {
    slashRef.current = next;
    setSlash(next);
  };
  const choose = (kind: InsertKind) => {
    const v = view.current;
    const open = slashRef.current;
    if (!v || !open) return;
    showSlash(null);
    const end = v.state.doc.content.size - 1;
    if (v.state.doc.textBetween(open.at, Math.min(open.at + 1, end)) === '/') {
      // with the space before it, which would otherwise trail the paragraph
      const space = open.at > 1 && open.at + 1 === end && v.state.doc.textBetween(open.at - 1, open.at) === ' ';
      v.dispatch(v.state.tr.delete(space ? open.at - 1 : open.at, open.at + 1));
    }
    flushSync(flushPending);
    live.current.api.insert(kind);
  };
  live.current = { api, props };

  /** The source offset of a position in the editor. */
  const offsetOf = (v: EditorView, pos: number): number => {
    const { from, text } = anchor.current;
    const inline = read(live.current.api.source(), from, from + text.length);
    if (!inline) return from;
    const n = unitsBefore(v.state.doc, pos);
    return inline.units[n]?.from ?? inline.units[inline.units.length - 1]?.to ?? from;
  };

  const flush = (v: EditorView) => {
    const { api: current, props: p } = live.current;
    const source = current.source();
    const { text } = anchor.current;
    let { from } = anchor.current;
    const tokens = tokensOf(v.state.doc);
    unwritten.current = false;
    if (p.handlers?.create) {
      const empty = parseInline('', 0, 0)!;
      const edits = writeInline('', empty, tokens);
      const written = edits?.map((e) => e.insert).join('').trim();
      if (!written) return;
      const at = p.handlers.create(written);
      if (at !== null) anchor.current = { from: at, text: written };
      base.current = current.source();
      return;
    }
    // the file may have been replaced since this text was shown: never write by old positions
    if (source !== base.current && !(text && source.startsWith(text, from))) {
      const found = text ? source.indexOf(text) : -1;
      if (found < 0 || found !== source.lastIndexOf(text)) return keep(v, tokens);
      from = found;
    }
    const inline = read(source, from, from + text.length);
    const edits = inline && writeInline(source, inline, tokens);
    if (!edits) {
      // most often a comment, such as the marker of a linked claim, stands among the changed words
      const commented = /(?<!\\)(?:\\\\)*%/.test(text);
      useUi.getState().notify(commented
        ? t('A comment or claim marker stands in the text you changed, and there is no sure place for it. Use "Edit source" for this block.')
        : t('That change cannot be written to the source safely. Use "Edit source" for this block.'), 'error');
      load(v, from, from + text.length);
      return;
    }
    if (!edits.length) return;
    const delta = edits.reduce((n, e) => n + e.insert.length - (e.to - e.from), 0);
    // one undo step per typed word or pause
    const now = Date.now();
    if (now - run.current.at > 1000 || edits.some((e) => /\s/.test(e.insert) || e.to - e.from > 1)) run.current.count++;
    run.current.at = now;
    current.apply(edits, { group: `${p.groupKey}:${run.current.count}` });
    anchor.current = { from, text: current.source().slice(from, from + text.length + delta) };
    base.current = current.source();
  };

  /** The paragraph being typed in was changed outside: the input goes to the conflict dialog. */
  const keep = (v: EditorView, tokens: InlineToken[]) => {
    const { from, text } = anchor.current;
    const old = base.current;
    const inline = read(old, from, from + text.length);
    const edits = (inline && writeInline(old, inline, tokens))
      // what cannot be written properly is still kept as it was typed
      ?? [{ from, to: from + text.length, insert: tokens.map((x) => x.text).join('') }];
    if (!edits.length) return load(v, live.current.props.from, live.current.props.to);
    const mine = applyEdits(old, edits);
    const delta = mine.length - old.length;
    anchor.current = { from, text: mine.slice(from, from + text.length + delta) };
    base.current = mine;
    live.current.api.conflict(mine);
  };

  const report = (v: EditorView) => {
    if (!v.hasFocus() || live.current.props.handlers?.create) return;
    const { head, from, to, empty } = v.state.selection;
    live.current.api.caret(offsetOf(v, head));
    live.current.api.selected(empty ? null : { from: offsetOf(v, from), to: offsetOf(v, to) });
  };

  /**
   * The character is painted first and written to the source right after that frame, so that typing
   * does not wait for work that grows with the document. Anything that could act on the source
   * flushes first.
   */
  const schedule = (v: EditorView) => {
    if (pending.current) return;
    const write = () => {
      if (pending.current !== write) return;
      pending.current = null;
      if (view.current !== v || v.composing) return;
      flush(v);
      report(v);
    };
    pending.current = write;
    requestAnimationFrame(() => setTimeout(write, 0));
    // frames stop in a hidden window
    setTimeout(write, 100);
  };

  const load = (v: EditorView, from: number, to: number) => {
    const source = live.current.api.source();
    const inline = read(source, from, to);
    anchor.current = { from, text: source.slice(from, to) };
    base.current = source;
    unwritten.current = false;
    if (!inline) return;
    const doc = docFor(inline.units);
    if (doc.eq(v.state.doc)) return;
    const head = Math.min(v.state.selection.head, doc.content.size - 1);
    const state = EditorState.create({ doc, plugins: v.state.plugins });
    v.updateState(state.apply(state.tr.setSelection(TextSelection.near(state.doc.resolve(Math.max(1, head))))));
  };

  // declared first: the effects below need the view on the very first run
  useLayoutEffect(() => {
    const at = () => ({ api: live.current.api, handlers: live.current.props.handlers });
    const key = (action: (v: EditorView) => boolean): Command => (_state, _dispatch, v) => (v && !v.composing ? action(v) : false);
    const edge = (v: EditorView) => v.state.selection.empty && v.state.selection.head <= 1;
    const keys = keymap({
      'Mod-b': toggleMark(schema.marks.bold!),
      'Mod-i': toggleMark(schema.marks.italic!),
      'Mod-u': toggleMark(schema.marks.underline!),
      'Mod-z': () => (at().api.undo(), true),
      'Mod-y': () => (at().api.redo(), true),
      'Mod-Shift-z': () => (at().api.redo(), true),
      'Alt-Shift-ArrowUp': () => (at().api.moveBlock(-1), true),
      'Alt-Shift-ArrowDown': () => (at().api.moveBlock(1), true),
      Escape: () => (at().api.selectBlock(), true),
      Enter: key((v) => {
        const head = v.state.selection.head;
        at().handlers?.enter?.(offsetOf(v, head), head <= 1, head >= v.state.doc.content.size - 1);
        return true;
      }),
      Backspace: key((v) => {
        if (!edge(v)) return false;
        at().handlers?.backspaceAtStart?.(v.state.doc.firstChild!.content.size === 0);
        return true;
      }),
      Tab: key((v) => (at().handlers?.tab ? (at().handlers!.tab!(false, offsetOf(v, v.state.selection.head)), true) : false)),
      'Shift-Tab': key((v) => (at().handlers?.tab ? (at().handlers!.tab!(true, offsetOf(v, v.state.selection.head)), true) : false)),
      ArrowUp: key((v) => (v.endOfTextblock('up') ? (at().api.moveSelection(-1), true) : false)),
      ArrowDown: key((v) => (v.endOfTextblock('down') ? (at().api.moveSelection(1), true) : false)),
    });
    const v: EditorView = new EditorView(host.current!, {
      state: EditorState.create({ doc: docFor([]), plugins: [keys, ties] }),
      nodeViews: {
        atom: (node, v, getPos) => {
          const dom = document.createElement('span');
          const key = `chip-${++chips}`;
          reported.set(dom, {
            key,
            line: () => {
              const pos = getPos();
              return lineAt(live.current.api.source(), pos === undefined ? anchor.current.from : offsetOf(v, pos));
            },
          });
          return {
            dom: paintChip(dom, node.attrs.src as string, refsNow.current, picturesNow.current),
            ignoreMutation: () => true,
            destroy: () => {
              reported.delete(dom);
              reportRender(key, null);
            },
          };
        },
      },
      markViews: colorViews(() => refsNow.current),
      // the click still selects; a reference or link is also followed
      handleClickOn(_v, _pos, node) {
        if (node.type !== schema.nodes.atom) return false;
        const src = node.attrs.src as string;
        setTimeout(() => live.current.api.follow(src), 0);
        return false;
      },
      attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': live.current.props.label, spellcheck: 'true' },
      dispatchTransaction(tr) {
        v.updateState(v.state.apply(tr));
        if (tr.docChanged) unwritten.current = true;
        // nothing is written while an input method is composing
        if (v.composing) return;
        if (tr.docChanged) schedule(v);
        else if (tr.selectionSet && !pending.current) report(v);
      },
      // keys that are not just characters act on the source, which must be up to date for them
      handleKeyDown(_v, event) {
        const open = slashRef.current;
        if (open && event.key !== 'Shift') {
          const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
          if (step) showSlash({ ...open, index: (open.index + step + INSERTABLE.length) % INSERTABLE.length });
          else if (event.key === 'Enter') choose(INSERTABLE[open.index]!.id);
          else showSlash(null);
          if (step || event.key === 'Enter' || event.key === 'Escape') return true;
        }
        // rendered too: the key handlers work with the block positions of the current render
        // not for the keys the input method itself is still taking
        if (!_v.composing && event.keyCode !== 229 && (pending.current || unwritten.current)
          && (event.key.length > 1 || event.ctrlKey || event.metaKey || event.altKey)) flushSync(flushPending);
        return false;
      },
      handleTextInput(_v, from, to, text) {
        if (text === '/' && v.state.doc.firstChild!.content.size === 0 && live.current.props.handlers?.create) {
          live.current.api.slash(v.dom.getBoundingClientRect());
          return true;
        }
        // at the start of a line or after a space: `/` is typed as usual and offers what can be inserted
        if (text === '/' && !v.composing) {
          const before = v.state.doc.textBetween(Math.max(1, from - 1), from);
          if (before === '' || before === ' ') {
            const box = v.coordsAtPos(from);
            showSlash({ x: box.left, y: box.bottom + 2, at: from, index: 0 });
          }
        }
        if (text !== '$' || v.composing) return false;
        // closing a second `$` turns what is between into a formula
        const $from = v.state.doc.resolve(from);
        const before = $from.parent.textBetween(0, $from.parentOffset, '', '\ufffc');
        const m = /\$([^$\ufffc]+)$/.exec(before);
        if (!m || m[1]!.startsWith(' ') || m[1]!.endsWith(' ')) return false;
        v.dispatch(v.state.tr.replaceWith(from - m[0].length, to, schema.node('atom', { src: `$${m[1]}$` })));
        return true;
      },
    });
    view.current = v;
    load(v, live.current.props.from, live.current.props.to);
    const composed = () => setTimeout(() => {
      if (view.current !== v || v.composing) return;
      flush(v);
      live.current.api.commit();
    }, 40);
    const blur = () => {
      showSlash(null);
      if (v.composing) return;
      flushPending();
      live.current.api.commit();
    };
    v.dom.addEventListener('compositionstart', flushPending);
    v.dom.addEventListener('compositionend', composed);
    v.dom.addEventListener('blur', blur);
    return () => {
      // also what is still being composed: the block may be going away because of an outside change
      pending.current = null;
      if (unwritten.current) flush(v);
      view.current = null;
      v.destroy();
    };
    // the view lives as long as the component; everything it calls reads refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // follow the source: keep what is shown while our own text is still where we left it
  useLayoutEffect(() => {
    const v = view.current;
    if (!v || v.composing) return;
    // before anything is reloaded over it
    if (unwritten.current) {
      pending.current = null;
      flush(v);
    }
    const source = live.current.api.source();
    // positions from an older text say nothing about the current one
    if (rendered !== source) return;
    const { from, to } = props;
    const known = anchor.current;
    if (source.startsWith(known.text, known.from) && from >= known.from && from <= known.from + known.text.length
      && to <= known.from + known.text.length && (known.text || source === base.current)) base.current = source;
    else if (known.text && source.startsWith(known.text, from) && to <= from + known.text.length) {
      anchor.current = { from, text: known.text };
      base.current = source;
    } else load(v, from, to);
  });

  // numbers and colours change with edits elsewhere and with builds, pictures also with other files
  useLayoutEffect(() => {
    view.current?.dom.querySelectorAll<HTMLElement>('.chip[data-src]').forEach((dom) => paintChip(dom, dom.getAttribute('data-src')!, refs, pictures));
  }, [refs, pictures]);
  const colors = refs ? [...refs.numbering.colors].join(';') : '';
  useLayoutEffect(() => {
    const v = view.current;
    if (!v || v.composing || unwritten.current) return;
    v.setProps({ markViews: colorViews(() => refsNow.current) });
    load(v, anchor.current.from, anchor.current.from + anchor.current.text.length);
    // only when the colours themselves change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colors]);

  useLayoutEffect(() => {
    const request = api.focusRequest();
    const v = view.current;
    if (!request || !v) return;
    const { from, text } = anchor.current;
    if (!!request.draft !== !!props.handlers?.create) return;
    if (!request.draft && (request.at < from || request.at > from + text.length)) return;
    const inline = read(api.source(), from, from + text.length);
    let pos = v.state.doc.content.size - 1;
    if (!request.end && inline) {
      const index = inline.units.findIndex((u) => u.to > request.at);
      if (index >= 0) {
        let n = 0;
        pos = 1;
        v.state.doc.firstChild!.forEach((node) => {
          for (const c of node.isText ? Array.from(node.text!) : ['\ufffc']) {
            if (n++ < index) pos += node.isText ? c.length : node.nodeSize;
          }
        });
      }
    }
    api.focused();
    v.focus();
    v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, pos)).scrollIntoView());
  });

  return (
    <>
      <div className="inline" ref={host} data-placeholder={props.from === props.to ? props.placeholder : undefined} />
      {slash && (
        <div className="menu slash-menu" role="menu" aria-label={t('Insert block')} style={{ left: slash.x, top: Math.min(slash.y, window.innerHeight - 340) }}>
          {INSERTABLE.map((item, i) => (
            <button
              key={item.id} type="button" role="menuitem" tabIndex={-1} aria-current={i === slash.index || undefined}
              onMouseDown={(e) => e.preventDefault()} onClick={() => choose(item.id)}
            >
              <span>{t(item.label)}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
