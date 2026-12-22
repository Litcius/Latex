import * as monaco from 'monaco-editor/editor/editor.api.js';

/**
 * Two Monaco behaviours lose input when keys are queued faster than the page gets
 * to its timers and repaints, as happens on a busy machine.
 */

/**
 * After Go to Line (or any quick input) closes, Monaco clears its `inQuickInput`
 * context from a timer. Keys handled before that timer were still routed to the
 * closed widget and dropped. With the editor focused they belong to the editor.
 */
function returnKeysToEditor(): void {
  const when = 'editorTextFocus && inQuickInput';
  monaco.editor.addKeybindingRules([
    // No command: the browser default inserts the line break, as for any Enter.
    { keybinding: monaco.KeyCode.Enter, command: null, when },
    { keybinding: monaco.KeyCode.UpArrow, command: 'cursorUp', when },
    { keybinding: monaco.KeyCode.DownArrow, command: 'cursorDown', when },
    { keybinding: monaco.KeyCode.PageUp, command: 'cursorPageUp', when },
    { keybinding: monaco.KeyCode.PageDown, command: 'cursorPageDown', when },
  ]);
}

/** Not in Monaco's public typings. */
interface Tokenizing {
  tokenization?: { forceTokenization?: (lineNumber: number) => void };
}

/**
 * Monaco does not auto-close `{` or `$` on a line it has not tokenized yet, and a
 * fresh line is only tokenized at the next repaint. Tokenize the cursor line at once.
 */
function keepAutoClosing(editor: monaco.editor.ICodeEditor): void {
  editor.onDidChangeCursorPosition((event) => {
    const model = editor.getModel() as (monaco.editor.ITextModel & Tokenizing) | null;
    model?.tokenization?.forceTokenization?.(event.position.lineNumber);
  });
}

export function protectTyping(): void {
  returnKeysToEditor();
  monaco.editor.onDidCreateEditor(keepAutoClosing);
}
