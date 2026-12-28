import { useEffect, useState } from 'react';
import { useElapsed } from '../features/build';
import { SyncStatusItem } from '../features/github/project';
import { countWords } from '../lib/wordCount';
import { useBuild } from '../state/build';
import { type Doc, getBuffer, useDocuments } from '../state/documents';
import { useEditor } from '../state/editor';
import { useProject } from '../state/project';
import { useSettings } from '../state/settings';
import { useUi } from '../state/ui';
import { t, tMessage } from '../i18n';


export function saveState(docs: Doc[]): { text: string; tone: '' | 'warning' | 'error' } {
  if (docs.some((d) => d.conflict)) return { text: t('Conflict with disk'), tone: 'error' };
  if (docs.some((d) => d.error)) return { text: t('Save failed'), tone: 'error' };
  if (docs.some((d) => d.saving)) return { text: t('Saving…'), tone: '' };
  const unsaved = docs.filter((d) => d.dirty).length;
  if (unsaved) return { text: t(unsaved === 1 ? '{n} unsaved file' : '{n} unsaved files', { n: unsaved }), tone: 'warning' };
  return { text: t('All changes saved'), tone: '' };
}

function useWordCount(doc: Doc | undefined): number | null {
  const [words, setWords] = useState<number | null>(null);
  useEffect(() => {
    const buffer = doc?.path.endsWith('.tex') ? getBuffer(doc.id) : undefined;
    if (!buffer) return setWords(null);
    let current = true;
    void countWords(buffer.getText()).then((n) => current && setWords(n));
    return () => { current = false; };
  }, [doc?.id, doc?.tick, doc?.rev, doc?.path]);
  return words;
}

export function StatusBar() {
  const docs = useDocuments((s) => s.docs);
  const active = useDocuments((s) => s.docs.find((d) => d.id === s.activeId));
  const cursor = useEditor((s) => s.cursor);
  const engine = useProject((s) => s.info?.config.engine);
  const { running, result, diagnostics, problem } = useBuild();
  const elapsed = useElapsed();
  const words = useWordCount(active);
  const qa = useSettings((s) => s.qaMode);
  const state = saveState(docs);
  const count = (s: string) => diagnostics.filter((d) => d.severity === s).length;
  return (
    <footer className="status-bar">
      <button id="status-problems"
        type="button" title={t('Show problems')}
        onClick={() => useUi.getState().setLayout({ bottom: true, bottomView: 'problems' })}
      >
        {count('error') === 1 ? t('1 error') : t('{n} errors', { n: count('error') })},{' '}
        {count('warning') === 1 ? t('1 warning') : t('{n} warnings', { n: count('warning') })}
      </button>
      <span id="status-compile" aria-busy={running} data-testid="build-status" role="status" className={problem && !running ? 'status-error' : ''} title={problem ?? undefined}>
        {running ? t('Compiling {seconds}s', { seconds: elapsed.toFixed(1) })
          : problem ? problem
          : result ? t('Build {status} in {seconds}s', { status: tMessage(result.status), seconds: (result.durationMs / 1000).toFixed(1) }) : t('Not compiled')}
      </span>
      <span className="toolbar-spacer" />
      {active?.kind === 'text' && <span>{t('Ln {line}, Col {column}', { line: cursor.line, column: cursor.column })}</span>}
      {words !== null && (
        <button id="status-words" type="button" title={t('Statistics for the whole document')} onClick={() => useUi.getState().openDialog('stats')}>
          {t('{n} words', { n: words.toLocaleString() })}
        </button>
      )}
      <span>{engine}</span>
      <span className={state.tone ? `status-${state.tone}` : ''} id="status-save" data-testid="save-state" role="status">{state.text}</span>
      {qa && <span id="status-qa" className="badge" title={t('QA mode is on: a file on this computer describes what the app shows.')}>QA</span>}
      <SyncStatusItem />
    </footer>
  );
}
