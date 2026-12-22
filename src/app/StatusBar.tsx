import { documentStats } from '@litcius/latex-model';
import { useEffect, useState } from 'react';
import { useElapsed } from '../features/build';
import { SyncStatusItem } from '../features/github/project';
import { useBuild } from '../state/build';
import { type Doc, getBuffer, useDocuments } from '../state/documents';
import { useEditor } from '../state/editor';
import { useProject } from '../state/project';
import { useUi } from '../state/ui';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function saveState(docs: Doc[]): { text: string; tone: '' | 'warning' | 'error' } {
  if (docs.some((d) => d.conflict)) return { text: 'Conflict with disk', tone: 'error' };
  if (docs.some((d) => d.error)) return { text: 'Save failed', tone: 'error' };
  if (docs.some((d) => d.saving)) return { text: 'Saving…', tone: '' };
  const unsaved = docs.filter((d) => d.dirty).length;
  if (unsaved) return { text: `${unsaved} unsaved file${unsaved > 1 ? 's' : ''}`, tone: 'warning' };
  return { text: 'All changes saved', tone: '' };
}

function useWordCount(doc: Doc | undefined): number | null {
  const [words, setWords] = useState<number | null>(null);
  useEffect(() => {
    const buffer = doc?.path.endsWith('.tex') ? getBuffer(doc.id) : undefined;
    setWords(buffer ? documentStats(buffer.getText()).words : null);
  }, [doc?.id, doc?.tick, doc?.rev, doc?.path]);
  return words;
}

export function StatusBar() {
  const docs = useDocuments((s) => s.docs);
  const active = useDocuments((s) => s.docs.find((d) => d.id === s.activeId));
  const cursor = useEditor((s) => s.cursor);
  const engine = useProject((s) => s.info?.config.engine);
  const { running, result, diagnostics } = useBuild();
  const elapsed = useElapsed();
  const words = useWordCount(active);
  const state = saveState(docs);
  const count = (s: string) => diagnostics.filter((d) => d.severity === s).length;
  return (
    <footer className="status-bar">
      <button
        type="button" title="Show problems"
        onClick={() => useUi.getState().setLayout({ bottom: true, bottomView: 'problems' })}
      >
        {plural(count('error'), 'error')}, {plural(count('warning'), 'warning')}
      </button>
      <span data-testid="build-status" role="status">
        {running ? `Compiling ${elapsed.toFixed(1)}s`
          : result ? `Build ${result.status} in ${(result.durationMs / 1000).toFixed(1)}s` : 'Not compiled'}
      </span>
      <span className="toolbar-spacer" />
      {active?.kind === 'text' && <span>Ln {cursor.line}, Col {cursor.column}</span>}
      {words !== null && (
        <button type="button" title="Statistics for the whole document" onClick={() => useUi.getState().openDialog('stats')}>
          {words.toLocaleString()} words
        </button>
      )}
      <span>{engine}</span>
      <span className={state.tone ? `status-${state.tone}` : ''} data-testid="save-state" role="status">{state.text}</span>
      <SyncStatusItem />
    </footer>
  );
}
