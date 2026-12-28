import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { Commit, FileNode } from '../../platform/types';
import { findDoc, getBuffer, openDocument, useDocuments } from '../../state/documents';
import { projectId, useProject } from '../../state/project';
import { isConnected, useSync } from '../../state/sync';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { DiffView } from '../../ui/DiffView';
import { t } from '../../i18n';

const fail = (what: string, e: unknown) => useUi.getState().notify(`${what}: ${errorMessage(e)}`, 'error');

const textFiles = (node: FileNode | null): string[] =>
  !node ? [] : node.kind === 'file'
    ? (/\.(tex|bib|sty|cls|txt|md|json)$/i.test(node.path) ? [node.path] : [])
    : (node.children ?? []).flatMap(textFiles);

/** Puts an earlier text into the editor buffer, so that undo brings the current one back. */
async function restore(path: string, text: string): Promise<boolean> {
  try {
    const doc = await openDocument(path);
    const buffer = doc && getBuffer(doc.id);
    if (!buffer) return false;
    buffer.replaceAll(text);
    useUi.getState().notify(t('Restored {path}. Undo brings back the previous content.', { path }));
    return true;
  } catch (e) {
    fail(t('Cannot restore {path}', { path }), e);
    return false;
  }
}

function Version({ commit, initialPath, onClose }: { commit: Commit; initialPath: string; onClose: () => void }) {
  const files = textFiles(useProject((s) => s.tree));
  const [path, setPath] = useState(initialPath);
  const [pair, setPair] = useState<{ path: string; then: string; now: string } | { error: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPair(null);
    void (async () => {
      const then = (await backend().call('gitReadFile', { projectId: projectId(), commit: commit.id, path })).text;
      const doc = findDoc(path);
      const now = (doc && getBuffer(doc.id)?.getText())
        ?? (await backend().call('fsReadText', { projectId: projectId(), path }).then((f) => f.text, () => ''));
      if (!cancelled) setPair({ path, then, now });
    })().catch((e: unknown) => !cancelled && setPair({ error: errorMessage(e) }));
    return () => {
      cancelled = true;
    };
  }, [commit.id, path]);

  const ready = pair !== null && 'then' in pair;
  return (
    <Dialog name="history-compare"
      title={t('Version {id}', { id: commit.shortId })} size="large" onClose={onClose}
      footer={(
        <>
          <span className="hint ellipsis">{commit.message}</span>
          <span className="toolbar-spacer" />
          <Button id="dialog-history-compare-cancel" onClick={onClose}>{t('Close')}</Button>
          <Button id="dialog-history-compare-ok"
            tone="primary" disabled={!ready || pair.then === pair.now}
            onClick={() => ready && void restore(pair.path, pair.then).then((ok) => ok && onClose())}
          >
            {t('Restore this version')}
          </Button>
        </>
      )}
    >
      <label className="field">
        <span>{t('File')}</span>
        <select value={path} onChange={(e) => setPath(e.target.value)}>
          {[...new Set([initialPath, ...files])].map((f) => <option key={f}>{f}</option>)}
        </select>
      </label>
      {pair === null ? <p className="empty">{t('Loading…')}</p>
        : 'error' in pair ? <p className="field-error" role="alert">{pair.error}</p>
          : <DiffView key={pair.path} path={pair.path} original={pair.then} modified={pair.now} labels={[t('That version'), t('Current')]} />}
    </Dialog>
  );
}

export function HistoryPanel() {
  const active = useDocuments((s) => s.docs.find((d) => d.id === s.activeId)?.path);
  const root = useProject((s) => s.info?.config.rootDocument) ?? 'main.tex';
  const connected = useSync((s) => s.status !== null && s.status.state !== 'disconnected');
  const synced = useSync((s) => s.status?.lastSyncedAt);
  const ahead = useSync((s) => s.status?.ahead);
  const [onlyFile, setOnlyFile] = useState(false);
  const [commits, setCommits] = useState<Commit[] | null>(null);
  const [open, setOpen] = useState<Commit | null>(null);
  const path = onlyFile ? active : undefined;

  const load = useCallback(() => {
    if (!isConnected()) return;
    backend().call('gitLog', { projectId: projectId(), path, limit: 200 }).then(
      setCommits,
      (e: unknown) => fail(t('Cannot read the history'), e),
    );
  }, [path]);
  // Reload when a sync has added commits.
  useEffect(load, [load, connected, synced, ahead]);

  return (
    <div className="panel">
      <div className="panel-header"><h2>{t('History')}</h2>{connected && <Button tone="quiet" onClick={load}>{t('Refresh')}</Button>}</div>
      {!connected ? (
        <div className="panel-note stack">
          <p className="hint">{t('History appears once the project is connected to GitHub. Snapshots work without it.')}</p>
          <div><Button onClick={() => useUi.getState().openDialog('githubConnect')}>{t('Connect to GitHub…')}</Button></div>
        </div>
      ) : (
        <>
          <label className="check panel-note">
            <input type="checkbox" checked={onlyFile} disabled={!active} onChange={(e) => setOnlyFile(e.target.checked)} />
            {t('Only the current file')}
          </label>
          <ul className="list" aria-label={t('Commits')}>
            {commits?.map((c) => (
              <li key={c.id}>
                <button type="button" className="list-row history-row" onClick={() => setOpen(c)}>
                  <strong className="ellipsis">{c.message}</strong>
                  <span className="list-meta">{c.shortId} · {c.author} · {new Date(c.time).toLocaleString()}</span>
                </button>
              </li>
            ))}
            {commits?.length === 0 && <li className="empty">{t('No commits for this file yet.')}</li>}
          </ul>
        </>
      )}
      {open && <Version commit={open} initialPath={path ?? active ?? root} onClose={() => setOpen(null)} />}
    </div>
  );
}
