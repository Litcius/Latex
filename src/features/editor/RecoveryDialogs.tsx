import { useEffect, useState } from 'react';
import { backend } from '../../platform/platform';
import type { RecoveryEntry } from '../../platform/types';
import { type Doc, getBuffer, resolveConflict, resolveRecovery, useDocuments } from '../../state/documents';
import { projectId } from '../../state/project';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { DiffView } from '../../ui/DiffView';
import { t } from '../../i18n';

function Conflict({ doc }: { doc: Doc }) {
  const conflict = doc.conflict!;
  const [mine] = useState(() => getBuffer(doc.id)?.getText() ?? '');
  const [merged, setMerged] = useState(mine);
  const edited = merged !== mine;
  return (
    <Dialog name="conflict"
      title={t('{path} changed on disk', { path: doc.path })} size="large"
      footer={(
        <>
          <Button id="dialog-conflict-disk" onClick={() => void resolveConflict(doc.id, 'disk')}>{t('Take the disk version')}</Button>
          <Button id="dialog-conflict-mine" disabled={edited} onClick={() => void resolveConflict(doc.id, 'mine')}>{t('Keep my version')}</Button>
          <Button id="dialog-conflict-ok" tone="primary" disabled={!edited} onClick={() => void resolveConflict(doc.id, 'merged', merged)}>
            {t('Save the edited version')}
          </Button>
        </>
      )}
    >
      <p>{t('Another program changed this file while you had unsaved edits. Nothing has been overwritten. Choose a version, or edit the right-hand side to merge them.')}</p>
      <DiffView
        path={doc.path} original={conflict.diskText} modified={merged} onChange={setMerged}
        labels={[t('On disk'), t('Your version (editable)')]}
      />
    </Dialog>
  );
}

function Recovery({ entry }: { entry: RecoveryEntry }) {
  const [disk, setDisk] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void backend().call('fsReadText', { projectId: projectId(), path: entry.path }).then(
      (f) => !cancelled && setDisk(f.text),
      () => !cancelled && setDisk(''),
    );
    return () => {
      cancelled = true;
    };
  }, [entry]);
  return (
    <Dialog name="recovery"
      title={t('Unsaved changes found in {path}', { path: entry.path })} size="large"
      footer={(
        <>
          <Button id="dialog-recovery-discard" tone="danger" onClick={() => void resolveRecovery(entry, 'discard')}>{t('Discard recovered text')}</Button>
          <Button id="dialog-recovery-ok" tone="primary" onClick={() => void resolveRecovery(entry, 'restore')}>{t('Restore recovered text')}</Button>
        </>
      )}
    >
      <p>
        {t('Litcius TeX kept a copy of work that was not saved ({time}).', { time: new Date(entry.savedAt).toLocaleString() })}
        {entry.diskRev !== entry.baseRev && t(' The file on disk has also changed since then.')}
      </p>
      {disk === null ? <p className="empty">{t('Loading…')}</p>
        : <DiffView path={entry.path} original={disk} modified={entry.text} labels={[t('On disk'), t('Recovered')]} />}
    </Dialog>
  );
}

export function RecoveryDialogs() {
  const recovery = useDocuments((s) => s.recovery[0]);
  const conflicted = useDocuments((s) => s.docs.find((d) => d.conflict !== null));
  if (recovery) return <Recovery key={recovery.path} entry={recovery} />;
  if (conflicted) return <Conflict key={conflicted.id} doc={conflicted} />;
  return null;
}
