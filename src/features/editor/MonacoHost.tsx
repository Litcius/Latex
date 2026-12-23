import * as monaco from 'monaco-editor/editor/editor.api.js';
import { setSelection } from '../../lib/selection';
import { attachClaimDecorations } from '../claims/decorations';
import { useEffect, useRef } from 'react';
import { modelOf } from '../../monaco/setup';
import { useBuild } from '../../state/build';
import { getBuffer, useDocuments } from '../../state/documents';
import { useEditor } from '../../state/editor';
import { useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { useTheme } from '../../ui/theme';
import { allowArtifact, takeArtifact } from '../research/drop';
import { attachLatexBehaviour, runAction } from './editing';
import { registerCodeLens } from './latex/codelens';
import { registerCompletion } from './latex/completion';
import { registerNavigation } from './latex/navigation';
import { applyMarkers } from './markers';
import { t } from '../../i18n';

/** View state by path, so reopening a closed tab returns to the same place. */
const viewStates = new Map<string, monaco.editor.ICodeEditorViewState>();
let providersRegistered = false;

/** A mode switch or a jump can finish after a dialog has opened; the dialog keeps the focus. */
const takeFocus = (editor: monaco.editor.IStandaloneCodeEditor) => {
  if (!document.querySelector('[aria-modal="true"]')) editor.focus();
};

export function MonacoHost() {
  const host = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const shown = useRef<{ id: number; path: string } | null>(null);
  const theme = useTheme();
  const activeId = useDocuments((s) => s.activeId);
  const paths = useDocuments((s) => s.docs.map((d) => d.path).join('\n'));
  const reveal = useEditor((s) => s.reveal);
  const diagnostics = useBuild((s) => s.diagnostics);
  const root = useProject((s) => s.info?.root);
  const { fontSize, wordWrap, minimap, lineNumbers, language } = useSettings();

  useEffect(() => {
    if (!providersRegistered) {
      providersRegistered = true;
      registerCompletion();
      registerNavigation();
      registerCodeLens();
    }
    const editor = monaco.editor.create(host.current!, {
      model: null, automaticLayout: true, fixedOverflowWidgets: true, linkedEditing: true,
      scrollBeyondLastLine: false, tabSize: 2, renderWhitespace: 'selection', smoothScrolling: false,
      unicodeHighlight: { ambiguousCharacters: false }, occurrencesHighlight: 'singleFile',
      bracketPairColorization: { enabled: false }, padding: { top: 6 }, ariaLabel: t('LaTeX source editor. Ctrl+M lets Tab move focus out of the editor.'),
      quickSuggestions: { other: true, comments: false, strings: false }, wordBasedSuggestions: 'off',
      stickyScroll: { enabled: false },
    });
    editorRef.current = editor;
    // Remembered continuously: a closed tab's model is gone before this component hears of it.
    const remember = () => {
      const state = editor.saveViewState();
      if (shown.current && state && editor.getModel()) viewStates.set(shown.current.path, state);
    };
    const subscriptions = [
      ...attachLatexBehaviour(editor),
      attachClaimDecorations(editor),
      editor.onDidChangeCursorSelection(({ selection }) => {
        const model = editor.getModel();
        setSelection(model && shown.current && !selection.isEmpty()
          ? { docId: shown.current.id, from: model.getOffsetAt(selection.getStartPosition()), to: model.getOffsetAt(selection.getEndPosition()) }
          : null);
      }),
      editor.onDidScrollChange(remember),
      editor.onDidChangeCursorPosition((e) => {
        useEditor.setState({ cursor: { line: e.position.lineNumber, column: e.position.column } });
        remember();
      }),
    ];
    useEditor.setState({ run: (action) => runAction(editor, action) });
    // artifacts dropped from the research panel; capture, so that Monaco does not take the drop as text
    const element = host.current!;
    const dropped = (e: DragEvent) => takeArtifact(e, () => {
      const position = editor.getTargetAtClientPoint(e.clientX, e.clientY)?.position;
      const model = editor.getModel();
      return position && model && shown.current ? { docId: shown.current.id, offset: model.getOffsetAt(position) } : null;
    });
    element.addEventListener('dragover', allowArtifact, true);
    element.addEventListener('drop', dropped, true);
    return () => {
      const current = shown.current;
      const state = editor.saveViewState();
      if (current && state) viewStates.set(current.path, state);
      shown.current = null;
      useEditor.setState({ run: null });
      element.removeEventListener('dragover', allowArtifact, true);
      element.removeEventListener('drop', dropped, true);
      subscriptions.forEach((s) => s.dispose());
      editor.dispose();
      editorRef.current = null;
    };
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const docs = useDocuments.getState().docs;
    const doc = docs.find((d) => d.id === activeId);
    if (!doc) return;
    if (shown.current?.id === doc.id) {
      shown.current.path = doc.path;
      return;
    }
    const buffer = getBuffer(doc.id);
    const model = buffer && modelOf(buffer);
    if (!model) return;
    shown.current = null; // setModel emits events that must not overwrite stored state
    const state = viewStates.get(doc.path);
    editor.setModel(model);
    if (state) editor.restoreViewState(state);
    shown.current = { id: doc.id, path: doc.path };
    const position = editor.getPosition();
    if (position) useEditor.setState({ cursor: { line: position.lineNumber, column: position.column } });
    takeFocus(editor);
  }, [activeId, paths]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !reveal || reveal.docId !== shown.current?.id) return;
    const position = { lineNumber: reveal.line, column: reveal.column };
    editor.setPosition(position);
    editor.revealPositionInCenterIfOutsideViewport(position);
    takeFocus(editor);
    useEditor.setState({ reveal: null });
  }, [reveal, activeId]);

  useEffect(() => applyMarkers(diagnostics), [diagnostics, paths, root]);

  useEffect(() => {
    monaco.editor.setTheme(`litcius-${theme}`);
  }, [theme]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      ariaLabel: t('LaTeX source editor. Ctrl+M lets Tab move focus out of the editor.'),
      fontSize, wordWrap: wordWrap ? 'on' : 'off', minimap: { enabled: minimap },
      lineNumbers: lineNumbers ? 'on' : 'off',
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mono'),
    });
  }, [fontSize, wordWrap, minimap, lineNumbers, language]);

  return <div className="monaco-host" ref={host} data-testid="source-editor" />;
}
