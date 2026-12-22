import { useEffect, useState } from 'react';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { ConflictSides, Resolution } from '../../platform/types';
import { projectId } from '../../state/project';
import { resolveSyncConflicts, useSync } from '../../state/sync';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { DiffView } from '../../ui/DiffView';

const close = () => useUi.getState().openDialog(null);

type Choice = Resolution['choice'];
interface Picked { choice?: Choice; merged?: string }

const NOT_TEXT = 'This side deleted the file, or it is not a text file.';

function Versions({ path, sides, picked, onPick }: {
  path: string; sides: ConflictSides; picked: Picked; onPick: (p: Picked) => void;
}) {
  const { ours, theirs } = sides;
  const editable = ours !== null && theirs !== null;
  const merging = picked.choice === 'merged';
  const options: { id: Choice; label: string }[] = [
    { id: 'ours', label: 'Keep this computer’s version' },
    { id: 'theirs', label: 'Keep GitHub’s version' },
    ...(editable ? [{ id: 'merged' as const, label: 'Edit a combined version' }] : []),
  ];
  return (
    <>
      <fieldset className="conflict-choices">
        <legend className="sr-only">Resolution for {path}</legend>
        {options.map((o) => (
          <label key={o.id} className="check">
            <input
              type="radio" name={`choice-${path}`} checked={picked.choice === o.id}
              onChange={() => onPick({ choice: o.id, merged: picked.merged ?? ours ?? '' })}
            />
            {o.label}
          </label>
        ))}
      </fieldset>
      {editable ? (
        <DiffView
          // A fresh editor when switching between viewing and editing.
          key={`${path}:${merging}`}
          path={path} original={theirs} modified={merging ? (picked.merged ?? ours) : ours}
          labels={['GitHub', merging ? 'Combined (editable)' : 'This computer']}
          onChange={merging ? (merged) => onPick({ choice: 'merged', merged }) : undefined}
        />
      ) : (
        <div className="conflict-sides">
          <section aria-label="GitHub version">
            <h3>GitHub</h3>
            {theirs === null ? <p className="hint">{NOT_TEXT}</p> : <pre>{theirs}</pre>}
          </section>
          <section aria-label="This computer’s version">
            <h3>This computer</h3>
            {ours === null ? <p className="hint">{NOT_TEXT}</p> : <pre>{ours}</pre>}
          </section>
        </div>
      )}
    </>
  );
}

export function ConflictDialog() {
  const paths = useSync((s) => s.status?.conflicts) ?? [];
  const [path, setPath] = useState(paths[0] ?? '');
  const [sides, setSides] = useState<Record<string, ConflictSides>>({});
  const [picked, setPicked] = useState<Record<string, Picked>>({});
  const [busy, setBusy] = useState(false);
  const current = paths.includes(path) ? path : (paths[0] ?? '');

  useEffect(() => {
    if (!current || sides[current]) return;
    backend().call('syncConflictRead', { projectId: projectId(), path: current }).then(
      (read) => setSides((s) => ({ ...s, [current]: read })),
      (e: unknown) => useUi.getState().notify(`Cannot read ${current}: ${errorMessage(e)}`, 'error'),
    );
  }, [current, sides]);

  const ready = paths.length > 0 && paths.every((p) => picked[p]?.choice) && !busy;
  const resolve = async () => {
    setBusy(true);
    const resolutions = paths.map((p): Resolution => {
      const { choice = 'ours', merged } = picked[p]!;
      return choice === 'merged' ? { path: p, choice, text: merged ?? '' } : { path: p, choice };
    });
    if (await resolveSyncConflicts(resolutions)) {
      close();
      useUi.getState().notify('Conflict resolved. Both earlier versions remain in the history.');
    }
    setBusy(false);
  };

  return (
    <Dialog
      title="Resolve sync conflicts" size="large" onClose={close} className="conflict-dialog"
      footer={(
        <>
          <span className="hint">{paths.filter((p) => picked[p]?.choice).length} of {paths.length} decided</span>
          <span className="toolbar-spacer" />
          <Button onClick={close}>Decide later</Button>
          <Button tone="primary" disabled={!ready} onClick={() => void resolve()}>Resolve and upload</Button>
        </>
      )}
    >
      <p>
        These files changed both here and on GitHub. Nothing has been overwritten. Choose for each file what to keep.
      </p>
      {paths.length === 0 && <p className="empty">There are no conflicts left.</p>}
      <div className="conflict-files" role="group" aria-label="Files in conflict">
        {paths.map((p) => (
          <button key={p} type="button" className="chip" aria-pressed={p === current} onClick={() => setPath(p)}>
            {p}{picked[p]?.choice ? ' (decided)' : ''}
          </button>
        ))}
      </div>
      {current && (sides[current] ? (
        <Versions
          path={current} sides={sides[current]} picked={picked[current] ?? {}}
          onPick={(p) => setPicked((all) => ({ ...all, [current]: p }))}
        />
      ) : <p className="empty">Loading…</p>)}
    </Dialog>
  );
}
