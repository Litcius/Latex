/** Publication snapshots of the research workspace (crates/publish, docs/architecture/publication.md). */
import { useEffect, useState } from 'react';
import { t, tMessage } from '../../i18n';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { SnapshotSummary } from '../../platform/types';
import { saveAll } from '../../state/documents';
import { projectId } from '../../state/project';
import { useResearch } from '../../state/research';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { type Attempt, SnapshotDetail } from './SnapshotDetail';
import './publication.css';

export function PublicationDialog() {
  const readOnly = useResearch((s) => !!s.status?.workspace?.readOnly);
  const [list, setList] = useState<SnapshotSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [hashOnly, setHashOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => useUi.getState().openDialog(null);

  const attempt: Attempt = async (work) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(tMessage(errorMessage(e)));
    } finally {
      setBusy(false);
    }
  };
  const load = async () => setList((await backend().call('researchSnapshots', { projectId: projectId() })).snapshots);
  useEffect(() => void attempt(load), []);

  const create = () => attempt(async () => {
    if (!(await saveAll())) throw new Error(t('Resolve unsaved files before making a snapshot.'));
    const made = await backend().call('researchSnapshotCreate', {
      projectId: projectId(), name, ...(note.trim() && { note: note.trim() }), ...(hashOnly && { datasets: 'hashOnly' as const }),
    });
    setName('');
    setNote('');
    setSelected(made.name);
    useUi.getState().notify(t('Snapshot {name} made: {count} files', { name: made.name, count: made.files }));
    await load();
  });

  return (
    <Dialog name="publication" size="large" title={t('Publication snapshots')} onClose={close} footer={<Button id="dialog-publication-cancel" onClick={close}>{t('Close')}</Button>}>
      {error && <p className="banner banner-error" role="alert">{error}</p>}
      <p className="hint">{t('A snapshot records the manuscript, data and results as they are now, under a name. It is never written again. These are not the local Snapshots of the sidebar.')}</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (name && !busy && !readOnly) void create();
        }}
      >
        <div className="field-row">
          <label className="field">
            <span>{t('Name of the snapshot')}</span>
            <input data-autofocus value={name} spellCheck={false} placeholder="submission-1" onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>{t('Note (optional)')}</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <Button tone="primary" disabled={!name || busy || readOnly} onClick={() => void create()}>{t('Make snapshot')}</Button>
        </div>
        <label className="check">
          <input type="checkbox" checked={hashOnly} onChange={(e) => setHashOnly(e.target.checked)} />
          {t('Keep datasets by hash only (for data that may not be copied)')}
        </label>
        {hashOnly && <p className="hint">{t('The snapshot will not contain the data. Reproducing it needs the original files.')}</p>}
      </form>
      {!list && !error && <p className="empty" role="status">{t('Loading…')}</p>}
      {list?.length === 0 && <p className="empty">{t('No publication snapshot yet.')}</p>}
      {!!list?.length && (
        <ul className="publication-snapshots" aria-label={t('Publication snapshots')}>
          {list.map((s) => (
            <li key={s.name}>
              <button type="button" className="list-row" aria-pressed={selected === s.name} disabled={!!s.problem} onClick={() => setSelected(s.name)}>
                <strong>{s.name}</strong>
                <span className="hint">
                  {s.problem ? tMessage(s.problem) : [
                    s.createdAt && new Date(s.createdAt).toLocaleString(), s.note,
                    t('{count} files', { count: s.files ?? 0 }), s.warnings ? t('{count} notes', { count: s.warnings }) : null,
                  ].filter(Boolean).join(' · ')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <SnapshotDetail
          key={selected} name={selected} busy={busy} attempt={attempt}
          others={(list ?? []).filter((s) => s.name !== selected && !s.problem).map((s) => s.name)}
        />
      )}
    </Dialog>
  );
}
