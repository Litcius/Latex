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
import { t, msg } from '../../i18n';

const close = () => useUi.getState().openDialog(null);

type Choice = Resolution['choice'];
interface Picked { choice?: Choice; merged?: string }

const NOT_TEXT = msg('This side deleted the file, or it is not a text file.');

function Versions({ path, sides, picked, onPick }: {
  path: string; sides: ConflictSides; picked: Picked; onPick: (p: Picked) => void;
}) {
  const { ours, theirs } = sides;
  const editable = ours !== null && theirs !== null;
  const merging = picked.choice === 'merged';
  const options: { id: Choice; label: string }[] = [
    { id: 'ours', label: t('Keep this computer’s version') },
    { id: 'theirs', label: t('Keep GitHub’s version') },
    ...(editable ? [{ id: 'merged' as const, label: t('Edit a combined version') }] : []),
  ];
  return (
    <>
      <fieldset className="conflict-choices">
        <legend className="sr-only">{t('Resolution for {path}', { path })}</legend>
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
          labels={['GitHub', merging ? t('Combined (editable)') : t('This computer')]}
          onChange={merging ? (merged) => onPick({ choice: 'merged', merged }) : undefined}
        />
      ) : (
        <div className="conflict-sides">
          <section aria-label={t('GitHub version')}>
            <h3>GitHub</h3>
            {theirs === null ? <p className="hint">{t(NOT_TEXT)}</p> : <pre>{theirs}</pre>}
          </section>
          <section aria-label={t('This computer’s version')}>
            <h3>{t('This computer')}</h3>
            {ours === null ? <p className="hint">{t(NOT_TEXT)}</p> : <pre>{ours}</pre>}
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
      (e: unknown) => useUi.getState().notify(t('Cannot read {path}: {error}', { path: current, error: errorMessage(e) }), 'error'),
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
      useUi.getState().notify(t('Conflict resolved. Both earlier versions remain in the history.'));
    }
    setBusy(false);
  };

  return (
    <Dialog name="sync-conflicts"
      title={t('Resolve sync conflicts')} size="large" onClose={close} className="conflict-dialog"
      footer={(
        <>
          <span className="hint">{t('{n} of {total} decided', { n: paths.filter((p) => picked[p]?.choice).length, total: paths.length })}</span>
          <span className="toolbar-spacer" />
          <Button id="dialog-sync-conflicts-cancel" onClick={close}>{t('Decide later')}</Button>
          <Button id="dialog-sync-conflicts-ok" tone="primary" disabled={!ready} onClick={() => void resolve()}>{t('Resolve and upload')}</Button>
        </>
      )}
    >
      <p>
        {t('These files changed both here and on GitHub. Nothing has been overwritten. Choose for each file what to keep.')}
      </p>
      {paths.length === 0 && <p className="empty">{t('There are no conflicts left.')}</p>}
      <div className="conflict-files" role="group" aria-label={t('Files in conflict')}>
        {paths.map((p) => (
          <button key={p} type="button" className="chip" aria-pressed={p === current} onClick={() => setPath(p)}>
            {picked[p]?.choice ? t('{path} (decided)', { path: p }) : p}
          </button>
        ))}
      </div>
      {current && (sides[current] ? (
        <Versions
          path={current} sides={sides[current]} picked={picked[current] ?? {}}
          onPick={(p) => setPicked((all) => ({ ...all, [current]: p }))}
        />
      ) : <p className="empty">{t('Loading…')}</p>)}
    </Dialog>
  );
}
