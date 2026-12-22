import { useEffect, useState } from 'react';
import { backend } from '../../platform/platform';
import type { RecoveryEntry } from '../../platform/types';
import { type Doc, getBuffer, resolveConflict, resolveRecovery, useDocuments } from '../../state/documents';
import { projectId } from '../../state/project';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { DiffView } from '../../ui/DiffView';

function Conflict({ doc }: { doc: Doc }) {
  const conflict = doc.conflict!;
  const [mine] = useState(() => getBuffer(doc.id)?.getText() ?? '');
  const [merged, setMerged] = useState(mine);
  const edited = merged !== mine;
  return (
    <Dialog
      title={`${doc.path} changed on disk`} size="large"
      footer={(
        <>
          <Button onClick={() => void resolveConflict(doc.id, 'disk')}>Take the disk version</Button>
          <Button disabled={edited} onClick={() => void resolveConflict(doc.id, 'mine')}>Keep my version</Button>
          <Button tone="primary" disabled={!edited} onClick={() => void resolveConflict(doc.id, 'merged', merged)}>
            Save the edited version
          </Button>
        </>
      )}
    >
      <p>Another program changed this file while you had unsaved edits. Nothing has been overwritten.
        Choose a version, or edit the right-hand side to merge them.</p>
      <DiffView
        path={doc.path} original={conflict.diskText} modified={merged} onChange={setMerged}
        labels={['On disk', 'Your version (editable)']}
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
    <Dialog
      title={`Unsaved changes found in ${entry.path}`} size="large"
      footer={(
        <>
          <Button tone="danger" onClick={() => void resolveRecovery(entry, 'discard')}>Discard recovered text</Button>
          <Button tone="primary" onClick={() => void resolveRecovery(entry, 'restore')}>Restore recovered text</Button>
        </>
      )}
    >
      <p>
        Litcius TeX kept a copy of work that was not saved ({new Date(entry.savedAt).toLocaleString()}).
        {entry.diskRev !== entry.baseRev && ' The file on disk has also changed since then.'}
      </p>
      {disk === null ? <p className="empty">Loading…</p>
        : <DiffView path={entry.path} original={disk} modified={entry.text} labels={['On disk', 'Recovered']} />}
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
