import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { Snapshot } from '../../platform/types';
import { findDoc, flushAll, getBuffer, handleFsChanged } from '../../state/documents';
import { projectId, refreshTree } from '../../state/project';
import { invalidateSources } from '../../state/sources';
import { confirmAction, useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { DiffView } from '../../ui/DiffView';
import { t } from '../../i18n';

const fail = (what: string, e: unknown) => useUi.getState().notify(`${what}: ${errorMessage(e)}`, 'error');
const describe = (s: Snapshot) =>
  s.label ?? (s.reason === 'beforeRestore' ? t('Before restore') : s.reason === 'auto' ? t('Automatic') : t('Snapshot'));

function Compare({ snapshot, onClose }: { snapshot: Snapshot; onClose: () => void }) {
  const [files, setFiles] = useState<string[]>([]);
  const [path, setPath] = useState('');
  const [pair, setPair] = useState<{ path: string; then: string; now: string } | null>(null);

  useEffect(() => {
    backend().call('snapshotFiles', { projectId: projectId(), id: snapshot.id }).then(
      (list) => {
        setFiles(list);
        setPath(list.find((p) => p.endsWith('.tex')) ?? list[0] ?? '');
      },
      (e: unknown) => fail(t('Cannot read the snapshot'), e),
    );
  }, [snapshot.id]);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    setPair(null);
    void (async () => {
      const then = (await backend().call('snapshotReadFile', { projectId: projectId(), id: snapshot.id, path })).text;
      const doc = findDoc(path);
      const now = (doc && getBuffer(doc.id)?.getText())
        ?? (await backend().call('fsReadText', { projectId: projectId(), path }).then((f) => f.text, () => ''));
      if (!cancelled) setPair({ path, then, now });
    })().catch((e: unknown) => fail(t('Cannot compare {path}', { path }), e));
    return () => {
      cancelled = true;
    };
  }, [snapshot.id, path]);

  return (
    <Dialog name="snapshot-compare" title={t('Compare with “{name}”', { name: describe(snapshot) })} size="large" onClose={onClose}>
      <label className="field">
        <span>{t('File in snapshot')}</span>
        <select value={path} onChange={(e) => setPath(e.target.value)}>
          {files.map((f) => <option key={f}>{f}</option>)}
        </select>
      </label>
      {pair ? <DiffView path={pair.path} original={pair.then} modified={pair.now} labels={[t('Snapshot'), t('Current')]} />
        : <p className="empty">{t('Loading…')}</p>}
    </Dialog>
  );
}

export function SnapshotsPanel() {
  const [list, setList] = useState<Snapshot[]>([]);
  const [label, setLabel] = useState('');
  const [comparing, setComparing] = useState<Snapshot | null>(null);

  const load = useCallback(() => {
    backend().call('snapshotList', { projectId: projectId() }).then(
      (s) => setList([...s].sort((a, b) => b.createdAt.localeCompare(a.createdAt))),
      (e: unknown) => fail(t('Cannot list snapshots'), e),
    );
  }, []);
  useEffect(load, [load]);

  const create = async () => {
    if (!(await flushAll())) return useUi.getState().notify(t('Resolve unsaved files before taking a snapshot.'), 'error');
    try {
      await backend().call('snapshotCreate', { projectId: projectId(), label: label.trim() || null });
      setLabel('');
      load();
    } catch (e) {
      fail(t('Cannot create the snapshot'), e);
    }
  };

  const restore = async (s: Snapshot) => {
    const ok = await confirmAction(
      t('Restore snapshot?'),
      t('Project files return to “{name}”. The current state is saved as a snapshot first.', { name: describe(s) }),
      t('Restore'), true,
    );
    if (!ok || !(await flushAll())) return;
    try {
      await backend().call('snapshotRestore', { projectId: projectId(), id: s.id });
      invalidateSources([]);
      await handleFsChanged([]);
      await refreshTree();
      useUi.getState().notify(t('Snapshot restored.'));
      load();
    } catch (e) {
      fail(t('Restore failed'), e);
    }
  };

  return (
    <div className="panel">
      <div className="panel-header"><h2>{t('Snapshots')}</h2></div>
      <form
        className="search-form"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <input aria-label={t('Snapshot label')} placeholder={t('Label (optional)')} value={label} onChange={(e) => setLabel(e.target.value)} />
        <Button type="submit" icon="archive">{t('Create snapshot')}</Button>
      </form>
      <ul className="list">
        {list.map((s) => (
          <li key={s.id} className="snapshot">
            <strong className="ellipsis">{describe(s)}</strong>
            <span className="list-meta">{new Date(s.createdAt).toLocaleString()} · {t('{n} files', { n: s.fileCount })}</span>
            <span className="row-actions">
              <Button onClick={() => setComparing(s)}>{t('Compare')}</Button>
              <Button onClick={() => void restore(s)}>{t('Restore')}</Button>
            </span>
          </li>
        ))}
        {list.length === 0 && <li className="empty">{t('No snapshots yet. A snapshot is a local copy of the whole project.')}</li>}
      </ul>
      {comparing && <Compare snapshot={comparing} onClose={() => setComparing(null)} />}
    </div>
  );
}
