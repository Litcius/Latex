/** Which artifacts, and optionally which values, the selected text rests on. */
import { useEffect, useState } from 'react';
import { t } from '../../i18n';
import { backend } from '../../platform/platform';
import type { ResearchValue } from '../../platform/types';
import { saveLink, useClaims } from '../../state/claims';
import { projectId } from '../../state/project';
import { useResearch } from '../../state/research';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import './claims.css';

function Choice({ artifactId, name, picked, onPick }: {
  artifactId: string; name: string; picked: string | undefined;
  onPick: (value: string | undefined) => void;
}) {
  const [values, setValues] = useState<ResearchValue[]>([]);
  const checked = picked !== undefined;
  useEffect(() => {
    if (checked) void backend().call('researchArtifact', { projectId: projectId(), artifactId }).then((a) => setValues(a.values ?? []), () => undefined);
  }, [checked, artifactId]);
  return (
    <li>
      <label className="check">
        <input type="checkbox" checked={checked} onChange={(e) => onPick(e.target.checked ? '' : undefined)} />
        {name}
      </label>
      {checked && values.length > 0 && (
        <select aria-label={t('Value of {name}', { name })} value={picked} onChange={(e) => onPick(e.target.value)}>
          <option value="">{t('The whole artifact')}</option>
          {values.map((v) => <option key={v.name} value={v.name}>{v.name} ({[v.value, v.unit].filter(Boolean).join(' ')})</option>)}
        </select>
      )}
    </li>
  );
}

function Form() {
  const draft = useClaims((s) => s.draft)!;
  const artifacts = useResearch((s) => s.status?.artifacts ?? []);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const close = () => useClaims.setState({ draft: null });
  const evidence = Object.entries(picked).map(([artifactId, valueName]) => ({ artifactId, ...(valueName && { valueName }) }));
  const relinking = draft.claimId !== undefined;
  const save = async () => {
    setBusy(true);
    await saveLink(evidence, note.trim());
    setBusy(false);
  };
  return (
    <Dialog name="link-claim"
      title={relinking ? t('Restore the link') : t('Link to evidence')} onClose={close}
      footer={(
        <>
          <Button id="dialog-link-claim-cancel" onClick={close}>{t('Cancel')}</Button>
          <Button id="dialog-link-claim-ok" tone="primary" disabled={busy || (!relinking && !evidence.length)} onClick={() => void save()}>{relinking ? t('Restore the link') : t('Link')}</Button>
        </>
      )}
    >
      <p className="hint">{t('Two comment lines are put around this text. The compiled document does not change.')}</p>
      <blockquote className="claim-draft">{draft.quote}</blockquote>
      {!relinking && (
        <>
          <ul className="claim-choices" aria-label={t('Evidence')}>
            {artifacts.filter((a) => a.type !== 'manuscript').map((a) => (
              <Choice
                key={a.artifactId} artifactId={a.artifactId} name={a.name ?? a.artifactId} picked={picked[a.artifactId]}
                onPick={(value) => setPicked((now) => {
                  const next = { ...now };
                  if (value === undefined) delete next[a.artifactId];
                  else next[a.artifactId] = value;
                  return next;
                })}
              />
            ))}
          </ul>
          <label className="field">
            <span>{t('Note (optional)')}</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </>
      )}
    </Dialog>
  );
}

export function LinkDialog() {
  const open = useClaims((s) => s.draft !== null);
  return open ? <Form /> : null;
}
