import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/features/register.all.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import type { TextBuffer } from '../state/buffers';
import { setBufferFactory } from '../state/documents';
import { languageOf, registerLanguages } from './language';
import { protectTyping } from './typing';

let modelCount = 0;
const models = new WeakMap<TextBuffer, monaco.editor.ITextModel>();

export const modelOf = (buffer: TextBuffer): monaco.editor.ITextModel | undefined => models.get(buffer);

/** The smallest replacement turning `a` into `b`, so cursors and undo stay local. */
function minimalEdit(model: monaco.editor.ITextModel, next: string): monaco.editor.IIdentifiedSingleEditOperation {
  const current = model.getValue();
  let start = 0;
  const max = Math.min(current.length, next.length);
  while (start < max && current[start] === next[start]) start++;
  let end = 0;
  while (end < max - start && current[current.length - 1 - end] === next[next.length - 1 - end]) end++;
  return {
    range: monaco.Range.fromPositions(model.getPositionAt(start), model.getPositionAt(current.length - end)),
    text: next.slice(start, next.length - end),
  };
}

function createMonacoBuffer(text: string, path: string): TextBuffer {
  // The URI is opaque so a rename keeps the model and its undo history.
  const uri = monaco.Uri.parse(`inmemory://document/${++modelCount}`);
  const model = monaco.editor.createModel(text, languageOf(path), uri);
  let open: { group: string; version: number } | null = null;
  // building the string is costly for large files and views ask for it many times per change
  let cache = { version: -1, value: '' };
  // A callback can outlive its document: a disposed buffer keeps its last text and takes no edits.
  let last = 0;
  const buffer: TextBuffer = {
    getText: () => {
      if (model.isDisposed()) return cache.value;
      const version = model.getVersionId();
      if (version !== cache.version) cache = { version, value: model.getValue() };
      return cache.value;
    },
    version: () => (model.isDisposed() ? last : model.getAlternativeVersionId()),
    replaceAll(next) {
      if (model.isDisposed() || next === model.getValue()) return;
      const eol = next.includes('\r\n') ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF;
      model.pushStackElement();
      if (next.includes('\n') && model.getEOL() !== (next.includes('\r\n') ? '\r\n' : '\n')) model.pushEOL(eol);
      model.pushEditOperations(null, [minimalEdit(model, next)], () => null);
      model.pushStackElement();
    },
    applyEdits(edits, group) {
      if (model.isDisposed() || !edits.length) return;
      const joined = !!group && open?.group === group && open.version === model.getAlternativeVersionId();
      if (!joined) model.pushStackElement();
      model.pushEditOperations(null, edits.map((e) => ({
        range: monaco.Range.fromPositions(model.getPositionAt(e.from), model.getPositionAt(e.to)), text: e.insert,
      })), () => null);
      // a group stays open until something else is written
      if (!group) model.pushStackElement();
      open = group ? { group, version: model.getAlternativeVersionId() } : null;
    },
    undo: () => void (model.isDisposed() || model.undo()),
    redo: () => void (model.isDisposed() || model.redo()),
    onChange(listener) {
      const subscription = model.onDidChangeContent(listener);
      return () => subscription.dispose();
    },
    dispose() {
      if (model.isDisposed()) return;
      buffer.getText();
      last = model.getAlternativeVersionId();
      model.dispose();
    },
  };
  models.set(buffer, model);
  return buffer;
}

const palette = {
  light: {
    base: 'vs' as const,
    rules: { comment: '5f6b80', keyword: '1f4f8f', section: '6b3a00', reference: '7a2e78', math: '1d6b52', type: '8a4a00' },
    colors: { 'editor.background': '#fcfcfd', 'editor.foreground': '#192136', 'editorLineNumber.foreground': '#6b7388' },
  },
  dark: {
    base: 'vs-dark' as const,
    rules: { comment: '8390aa', keyword: '8ab8ff', section: 'f0c274', reference: 'd9a0e8', math: '86d6b4', type: 'e8b978' },
    colors: { 'editor.background': '#121826', 'editor.foreground': '#dde3ef', 'editorLineNumber.foreground': '#76829e' },
  },
};

function defineThemes(): void {
  for (const [name, p] of Object.entries(palette)) {
    monaco.editor.defineTheme(`litcius-${name}`, {
      base: p.base,
      inherit: true,
      colors: p.colors,
      rules: [
        { token: 'comment', foreground: p.rules.comment, fontStyle: 'italic' },
        { token: 'keyword', foreground: p.rules.keyword },
        { token: 'keyword.section', foreground: p.rules.section, fontStyle: 'bold' },
        { token: 'keyword.reference', foreground: p.rules.reference },
        { token: 'string.math', foreground: p.rules.math },
        { token: 'string.math.command', foreground: p.rules.math, fontStyle: 'bold' },
        { token: 'delimiter.math', foreground: p.rules.math },
        { token: 'type', foreground: p.rules.type },
      ],
    });
  }
}

let ready = false;

export function setupMonaco(): void {
  if (ready) return;
  ready = true;
  self.MonacoEnvironment = { getWorker: () => new EditorWorker() };
  registerLanguages();
  protectTyping();
  defineThemes();
  setBufferFactory(createMonacoBuffer);
}
