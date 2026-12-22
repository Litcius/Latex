import * as monaco from 'monaco-editor/editor/editor.api.js';
import type { EditorAction } from '../../state/editor';
import { LATEX } from '../../monaco/language';
import { findReferences, goToDefinition } from './latex/navigation';
import { unclosedBegin } from './latex/structure';

type Editor = monaco.editor.IStandaloneCodeEditor;

function wrapSelection(editor: Editor, before: string, after: string): void {
  const selections = editor.getSelections() ?? [];
  const model = editor.getModel();
  if (!model || selections.length === 0) return;
  editor.pushUndoStop();
  editor.executeEdits('wrap', selections.map((s) => ({
    range: s, text: `${before}${model.getValueInRange(s)}${after}`, forceMoveMarkers: true,
  })));
  const only = editor.getSelection();
  if (selections.length === 1 && only && selections[0]!.isEmpty()) {
    editor.setPosition({ lineNumber: only.endLineNumber, column: only.endColumn - after.length });
  }
  editor.pushUndoStop();
}

export function runAction(editor: Editor, action: EditorAction): void {
  const model = editor.getModel();
  const position = editor.getPosition();
  if (!model || !position) return;
  editor.focus();
  switch (action) {
    case 'bold': return wrapSelection(editor, '\\textbf{', '}');
    case 'italic': return wrapSelection(editor, '\\textit{', '}');
    case 'math': return wrapSelection(editor, '$', '$');
    case 'comment': return void editor.trigger('command', 'editor.action.commentLine', null);
    case 'format': return void editor.trigger('command', 'editor.action.formatDocument', null);
    case 'find': return void editor.trigger('command', 'actions.find', null);
    case 'definition': return void goToDefinition(model, position);
    case 'references': return void findReferences(model, position);
  }
}

function closeEnvironment(editor: Editor): void {
  const model = editor.getModel();
  const position = editor.getPosition();
  if (!model || !position || model.getLanguageId() !== LATEX || position.lineNumber < 2) return;
  const previous = model.getLineContent(position.lineNumber - 1);
  const name = unclosedBegin(previous, model.getValue().slice(model.getOffsetAt(position)));
  if (!name) return;
  const indent = /^\s*/.exec(previous)![0];
  const column = model.getLineMaxColumn(position.lineNumber);
  editor.executeEdits('close-environment', [{
    range: new monaco.Range(position.lineNumber, column, position.lineNumber, column),
    text: `${model.getEOL()}${indent}\\end{${name}}`,
  }], [monaco.Selection.fromPositions(position)]);
}

/** Closes `\begin{..}` on Enter and follows Ctrl+click to definitions. */
export function attachLatexBehaviour(editor: Editor): monaco.IDisposable[] {
  return [
    editor.onDidChangeModelContent((event) => {
      const typed = event.changes.length === 1 && /^\r?\n[ \t]*$/.test(event.changes[0]!.text);
      if (typed && !event.isUndoing && !event.isRedoing) queueMicrotask(() => closeEnvironment(editor));
    }),
    editor.onMouseDown((e) => {
      if ((e.event.ctrlKey || e.event.metaKey) && e.event.leftButton && e.target.position) {
        const model = editor.getModel();
        if (model?.getLanguageId() === LATEX) void goToDefinition(model, e.target.position);
      }
    }),
  ];
}
