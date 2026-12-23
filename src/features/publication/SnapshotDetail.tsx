/** One snapshot: check it, restore it into a new folder, or compare it. */
import { useEffect, useState } from 'react';
import { t, tMessage } from '../../i18n';
import { isValidName } from '../../lib/paths';
import { backend, platform } from '../../platform/platform';
import type { OpResult } from '../../platform/types';
import { projectId } from '../../state/project';
import { Button } from '../../ui/controls';
import { DiffView } from './DiffView';
import { LOG, PROBLEMS } from './words';

export type Attempt = (work: () => Promise<void>) => Promise<void>;

function Check({ check }: { check: OpResult<'researchSnapshotVerify'> }) {
  return (
    <div role="status">
      <p><strong>{check.intact ? t('Every file matches the record.') : t('The snapshot does not match its record.')}</strong> {t(LOG[check.activityLog])}</p>
      <ul className="publication-list">
        {check.problems.map((p) => <li key={p.path}><code>{p.path}</code> {t(PROBLEMS[p.problem])}</li>)}
      </ul>
      {check.notKept.length > 0 && (
        <>
          <p>{t('Kept by hash only, so their content is not in the snapshot:')}</p>
          <ul className="publication-list">
            {check.notKept.map((f) => (
              <li key={f.path}><code>{f.path}</code>: {f.available ? t('the workspace still has the same bytes') : t('the workspace no longer has the same bytes')}</li>
            ))}
          </ul>
        </>
      )}
      <p className="hint">{t('This check finds accidental changes and most edits. It is not proof against someone who rewrites both the files and the records.')}</p>
    </div>
  );
}

export function SnapshotDetail({ name, others, busy, attempt }: {
  name: string; others: string[]; busy: boolean; attempt: Attempt;
}) {
  const [record, setRecord] = useState<OpResult<'researchSnapshot'> | null>(null);
  const [check, setCheck] = useState<OpResult<'researchSnapshotVerify'> | null>(null);
  const [parent, setParent] = useState('');
  const [folder, setFolder] = useState(`${name}-restored`);
  const [restored, setRestored] = useState<OpResult<'researchSnapshotRestore'> | null>(null);
  const [to, setTo] = useState('');
  const [diff, setDiff] = useState<OpResult<'researchDiff'> | null>(null);
  const native = platform().kind !== 'http';

  useEffect(() => {
    void attempt(async () => setRecord(await backend().call('researchSnapshot', { projectId: projectId(), name })));
    // once per snapshot: `attempt` is a new function on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  const hashOnly = record?.files.filter((f) => !f.stored) ?? [];

  return (
    <section aria-label={t('Snapshot {name}', { name })} className="publication-detail">
      <h3>{t('Snapshot {name}', { name })}</h3>
      {record && (
        <>
          {record.note && <p>{record.note}</p>}
          {record.warnings.length > 0 && (
            <>
              <p>{t('Noted when it was made:')}</p>
              <ul className="publication-list">{record.warnings.map((w) => <li key={w}>{tMessage(w)}</li>)}</ul>
            </>
          )}
          {hashOnly.length > 0 && (
            <p className="banner banner-warning">{t('{count} files were kept by hash only. Their content is not in this snapshot, so reproducing it needs the original files.', { count: hashOnly.length })}</p>
          )}
        </>
      )}

      <Button disabled={busy} onClick={() => void attempt(async () => setCheck(await backend().call('researchSnapshotVerify', { projectId: projectId(), name })))}>{t('Verify')}</Button>
      {check && <Check check={check} />}

      <h4>{t('Restore into a new folder')}</h4>
      <div className="field-row">
        <label className="field">
          <span>{t('Create inside folder')}</span>
          <input value={parent} spellCheck={false} onChange={(e) => setParent(e.target.value)} />
        </label>
        {native && <Button onClick={() => void platform().dialogs.pickDirectory(t('Choose where to restore')).then((p) => p && setParent(p))}>{t('Browse…')}</Button>}
        <label className="field">
          <span>{t('Name of the new folder')}</span>
          <input value={folder} spellCheck={false} onChange={(e) => setFolder(e.target.value)} />
        </label>
        <Button
          disabled={busy || !parent.trim() || !isValidName(folder)}
          onClick={() => void attempt(async () => {
            const destination = `${parent.trim().replace(/[\\/]+$/, '')}/${folder}`;
            setRestored(await backend().call('researchSnapshotRestore', { projectId: projectId(), name, destination }));
          })}
        >
          {t('Restore')}
        </Button>
      </div>
      <p className="hint">{t('Your workspace is not changed, and no existing file is replaced.')}</p>
      {restored && (
        <div role="status">
          <p>{t('Restored {count} files to {path}', { count: restored.restored, path: restored.destination })}</p>
          {restored.takenFromWorkspace.length > 0 && <p>{t('Copied from the workspace, where the bytes are still the same: {files}', { files: restored.takenFromWorkspace.join(', ') })}</p>}
          {restored.missing.length > 0 && <p className="banner banner-warning">{t('Not restored, their content is not available: {files}', { files: restored.missing.join(', ') })}</p>}
        </div>
      )}

      <h4>{t('Compare')}</h4>
      <div className="field-row">
        <label className="field">
          <span>{t('Compare with')}</span>
          <select value={to} onChange={(e) => { setTo(e.target.value); setDiff(null); }}>
            <option value="">{t('The workspace now')}</option>
            {others.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </label>
        <Button disabled={busy} onClick={() => void attempt(async () => setDiff(await backend().call('researchDiff', { projectId: projectId(), from: name, ...(to && { to }) })))}>{t('Show differences')}</Button>
      </div>
      {diff && <DiffView diff={diff} />}
    </section>
  );
}
