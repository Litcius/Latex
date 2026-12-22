import * as monaco from 'monaco-editor/editor/editor.api.js';
import { useEffect, useRef } from 'react';
import { languageOf } from '../monaco/language';
import { useSettings } from '../state/settings';
import { useTheme } from './theme';

/** Side-by-side comparison. `onChange` makes the right-hand side editable. */
export function DiffView({ original, modified, path, onChange, labels }: {
  original: string;
  modified: string;
  path: string;
  onChange?: (value: string) => void;
  labels: [string, string];
}) {
  const host = useRef<HTMLDivElement>(null);
  const theme = useTheme();
  const fontSize = useSettings((s) => s.fontSize);
  const change = useRef(onChange);
  change.current = onChange;
  const editable = onChange !== undefined;

  useEffect(() => {
    const language = languageOf(path);
    const left = monaco.editor.createModel(original, language);
    const right = monaco.editor.createModel(modified, language);
    const editor = monaco.editor.createDiffEditor(host.current!, {
      automaticLayout: true, readOnly: !editable, originalEditable: false, fontSize,
      renderSideBySide: true, useInlineViewWhenSpaceIsLimited: false, scrollBeyondLastLine: false,
      minimap: { enabled: false }, wordWrap: 'on', theme: `litcius-${theme}`,
    });
    editor.setModel({ original: left, modified: right });
    const subscription = right.onDidChangeContent(() => change.current?.(right.getValue()));
    return () => {
      subscription.dispose();
      editor.dispose();
      left.dispose();
      right.dispose();
    };
    // The models are seeded once per comparison; later edits live inside them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [original, path, editable]);

  useEffect(() => monaco.editor.setTheme(`litcius-${theme}`), [theme]);

  return (
    <div className="diff">
      <div className="diff-labels"><span>{labels[0]}</span><span>{labels[1]}</span></div>
      <div className="diff-host" ref={host} />
    </div>
  );
}
