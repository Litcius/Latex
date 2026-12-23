/** Zotero in the references panel: whether it answers, what to do if not, and the two actions. */
import { useCallback, useEffect, useState } from 'react';
import { t } from '../../i18n';
import { backend } from '../../platform/platform';
import type { ZoteroStatus } from '../../platform/types';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { failure, STATE_WORDS } from './actions';
import './zotero.css';

export function ZoteroSection() {
  const [status, setStatus] = useState<ZoteroStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const check = useCallback(async () => {
    setStatus(null);
    setError(null);
    try {
      setStatus(await backend().call('zoteroStatus', {}));
    } catch (e) {
      setError(failure(e).message);
    }
  }, []);
  useEffect(() => void check(), [check]);
  const open = (dialog: 'zotero' | 'zoteroUpdate') => useUi.getState().openDialog(dialog);

  return (
    <section className="zotero-section" aria-label="Zotero">
      <h3>Zotero</h3>
      <p className="hint" role="status">
        {error ?? (status ? t(STATE_WORDS[status.state]) : t('Checking…'))}
        {status?.state === 'ready' && !status.betterBibtex && ` ${t('Better BibTeX is not installed, so its citation keys are not used.')}`}
      </p>
      <div className="ref-actions">
        <Button onClick={() => open('zotero')}>{t('Cite from Zotero')}</Button>
        <Button onClick={() => open('zoteroUpdate')}>{t('Update from Zotero')}</Button>
        <Button tone="quiet" onClick={() => void check()}>{t('Check again')}</Button>
      </div>
    </section>
  );
}
