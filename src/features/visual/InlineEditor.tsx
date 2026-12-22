/**
 * Inline text of one block in ProseMirror. ProseMirror only holds what is on screen: after every
 * change the difference is written to the LaTeX source, which stays the document.
 */
import { type InlineToken, type InlineUnit, type MarkType, parseInline, writeInline } from '@litcius/latex-model';
import { toggleMark } from 'prosemirror-commands';
import { keymap } from 'prosemirror-keymap';
import { Schema, type Node as PMNode } from 'prosemirror-model';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { useContext, useLayoutEffect, useRef } from 'react';
import { mathMarkup } from '../../lib/mathMarkup';
import { useUi } from '../../state/ui';
import { SourceContext, useApi, type VisualApi } from './api';
import { chipFor } from './chips';

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph' },
    paragraph: { content: 'inline*', toDOM: () => ['p', 0] },
    text: { group: 'inline' },
    atom: {
      group: 'inline', inline: true, atom: true, attrs: { src: {} },
      toDOM(node) {
        const src = node.attrs.src as string;
        const chip = chipFor(src);
        const dom = document.createElement('span');
        dom.className = `chip chip-${chip.kind}`;
        dom.title = src.trim();
        dom.setAttribute('data-src', src);
        const math = chip.kind === 'math' ? mathMarkup(src.trim().replace(/^\$|^\\\(|\$$|\\\)$/g, '')) : null;
        if (math !== null) dom.innerHTML = math;
        else dom.textContent = chip.label;
        return dom;
      },
    },
  },
  marks: {
    bold: { toDOM: () => ['strong', 0] },
    italic: { toDOM: () => ['em', 0] },
    code: { toDOM: () => ['code', 0] },
    underline: { toDOM: () => ['u', 0] },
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

const docFor = (units: readonly InlineUnit[]): PMNode => schema.node('doc', null, [schema.node('paragraph', null, units.map((u) => {
  const marks = u.marks.map((m) => schema.mark(m));
  return u.atom ? schema.node('atom', { src: u.text }, undefined, marks) : schema.text(u.text, marks);
}))]);

function tokensOf(doc: PMNode): InlineToken[] {
  const out: InlineToken[] = [];
  doc.firstChild!.forEach((node) => {
    const marks = node.marks.map((m) => m.type.name as MarkType).sort();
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
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const anchor = useRef<Anchor>({ from: props.from, text: '' });
  const live = useRef<{ api: VisualApi; props: InlineEditorProps }>({ api, props });
  const run = useRef({ count: 0, at: 0 });
  live.current = { api, props };

  /** The source offset of a position in the editor. */
  const offsetOf = (v: EditorView, pos: number): number => {
    const { from, text } = anchor.current;
    const inline = parseInline(live.current.api.source(), from, from + text.length);
    if (!inline) return from;
    const n = unitsBefore(v.state.doc, pos);
    return inline.units[n]?.from ?? inline.units[inline.units.length - 1]?.to ?? from;
  };

  const flush = (v: EditorView) => {
    const { api: current, props: p } = live.current;
    const source = current.source();
    const { from, text } = anchor.current;
    const tokens = tokensOf(v.state.doc);
    if (p.handlers?.create) {
      const empty = parseInline('', 0, 0)!;
      const edits = writeInline('', empty, tokens);
      const written = edits?.map((e) => e.insert).join('').trim();
      if (!written) return;
      const at = p.handlers.create(written);
      if (at !== null) anchor.current = { from: at, text: written };
      return;
    }
    const inline = parseInline(source, from, from + text.length);
    const edits = inline && writeInline(source, inline, tokens);
    if (!edits) {
      useUi.getState().notify('That change cannot be written to the source safely. Use "Edit source" for this block.', 'error');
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
  };

  const load = (v: EditorView, from: number, to: number) => {
    const source = live.current.api.source();
    const inline = parseInline(source, from, to);
    anchor.current = { from, text: source.slice(from, to) };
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
      state: EditorState.create({ doc: docFor([]), plugins: [keys] }),
      attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': live.current.props.label, spellcheck: 'true' },
      dispatchTransaction(tr) {
        v.updateState(v.state.apply(tr));
        // nothing is written while an input method is composing
        if (tr.docChanged && !v.composing) flush(v);
        if ((tr.selectionSet || tr.docChanged) && v.hasFocus() && !v.composing && !live.current.props.handlers?.create) {
          live.current.api.caret(offsetOf(v, v.state.selection.head));
        }
      },
      handleTextInput(_v, from, to, text) {
        if (text === '/' && v.state.doc.firstChild!.content.size === 0 && live.current.props.handlers?.create) {
          live.current.api.slash(v.dom.getBoundingClientRect());
          return true;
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
      if (!v.composing) live.current.api.commit();
    };
    v.dom.addEventListener('compositionend', composed);
    v.dom.addEventListener('blur', blur);
    return () => {
      view.current = null;
      v.destroy();
    };
    // the view lives as long as the component; everything it calls reads refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // follow the source: keep what is shown while our own text is still where we left it
  useLayoutEffect(() => {
    const v = view.current;
    const source = live.current.api.source();
    // positions from an older text say nothing about the current one
    if (!v || v.composing || rendered !== source) return;
    const { from, to } = props;
    const known = anchor.current;
    if (source.startsWith(known.text, known.from) && from >= known.from && from <= known.from + known.text.length
      && to <= known.from + known.text.length) return;
    if (known.text && source.startsWith(known.text, from) && to <= from + known.text.length) anchor.current = { from, text: known.text };
    else load(v, from, to);
  });

  useLayoutEffect(() => {
    const request = api.focusRequest();
    const v = view.current;
    if (!request || !v) return;
    const { from, text } = anchor.current;
    if (!!request.draft !== !!props.handlers?.create) return;
    if (!request.draft && (request.at < from || request.at > from + text.length)) return;
    const inline = parseInline(api.source(), from, from + text.length);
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

  return <div className="inline" ref={host} data-placeholder={props.from === props.to ? props.placeholder : undefined} />;
}
