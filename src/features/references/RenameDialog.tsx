import { useState } from 'react';
import { errorMessage } from '../../platform/backend';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { applyRename, planRename } from './library';
import { t } from '../../i18n';

interface Change { path: string; line: number; before: string; after: string }

async function changes(from: string, to: string): Promise<Change[]> {
  return [...await planRename(from, to)].flatMap(([path, { edits, text }]) => edits.map((e) => {
    const start = text.lastIndexOf('\n', e.from - 1) + 1;
    const end = text.indexOf('\n', e.to);
    const line = text.slice(start, end < 0 ? text.length : end);
    return {
      path, line: text.slice(0, e.from).split('\n').length, before: line.trim(),
      after: (line.slice(0, e.from - start) + e.insert + line.slice(e.to - start)).trim(),
    };
  }));
}

export function RenameDialog({ citationKey, onClose }: { citationKey: string; onClose: () => void }) {
  const [next, setNext] = useState(citationKey);
  const [plan, setPlan] = useState<Change[] | null>(null);
  const [problem, setProblem] = useState('');

  const run = (action: () => Promise<void>) => void action().catch((e: unknown) => setProblem(errorMessage(e)));
  const look = () => run(async () => {
    setProblem('');
    setPlan(await changes(citationKey, next));
  });
  const apply = () => run(async () => {
    if (!(await applyRename(citationKey, next))) return;
    useUi.getState().notify(t('Renamed {from} to {to}. Undo works file by file.', { from: citationKey, to: next }));
    onClose();
  });

  return (
    <Dialog name="rename-citation"
      title={t('Rename {name}', { name: citationKey })} onClose={onClose}
      footer={(
        <>
          <Button id="dialog-rename-citation-cancel" onClick={onClose}>{t('Cancel')}</Button>
          <Button id="dialog-rename-citation-preview" onClick={look} disabled={next === citationKey}>{t('Preview changes')}</Button>
          <Button id="dialog-rename-citation-ok" tone="primary" disabled={!plan?.length} onClick={apply}>{t('Rename everywhere')}</Button>
        </>
      )}
    >
      <label className="field">
        <span>{t('New citation key')}</span>
        <input
          data-autofocus value={next} spellCheck={false}
          onChange={(e) => {
            setNext(e.target.value);
            setPlan(null);
          }}
          onKeyDown={(e) => e.key === 'Enter' && next !== citationKey && look()}
        />
      </label>
      {problem && <p className="field-error" role="alert">{problem}</p>}
      {plan && (
        <ul className="list preview" aria-label={t('Changes')}>
          {plan.map((c, i) => (
            <li key={i}>
              <span className="list-meta">{c.path}:{c.line}</span>
              <div className="mono"><del>{c.before}</del></div>
              <div className="mono"><ins>{c.after}</ins></div>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
