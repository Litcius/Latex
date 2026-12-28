/** "Update from Zotero": the differences first; an edited entry is only replaced when ticked. */
import { zoteroLinks } from '@litcius/latex-model';
import { useEffect, useState } from 'react';
import { t, tMessage } from '../../i18n';
import { sourceTexts } from '../../state/sources';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { applyUpdate, changeId, failure, planUpdate, type Update } from './actions';
import './zotero.css';

export function ZoteroUpdateDialog() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const close = () => useUi.getState().openDialog(null);

  useEffect(() => {
    void (async () => {
      try {
        const bibs = await sourceTexts(['bib']);
        const plan = await planUpdate(zoteroLinks(bibs), bibs);
        setUpdate(plan);
        setChosen(new Set(plan.changes.filter((c) => c.status === 'updated').map(changeId)));
      } catch (e) {
        setError(failure(e).message);
      }
    })();
  }, []);

  const tick = (id: string, on: boolean) => setChosen((now) => {
    const next = new Set(now);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  });
  const apply = async () => {
    const { done, skipped } = await applyUpdate(update!, chosen);
    useUi.getState().notify(
      skipped ? t('Replaced {n}; {skipped} had changed meanwhile and were left alone.', { n: done, skipped }) : t('Replaced {n} entries. Undo in the .bib file brings them back.', { n: done }),
      skipped ? 'error' : undefined,
    );
    close();
  };
  const differing = update?.changes.filter((c) => c.status !== 'current') ?? [];

  return (
    <Dialog name="zotero-update"
      size="large" title={t('Update from Zotero')} onClose={close}
      footer={(
        <>
          <Button id="dialog-zotero-update-cancel" onClick={close}>{t('Close')}</Button>
          <Button id="dialog-zotero-update-ok" tone="primary" disabled={!update || chosen.size === 0} onClick={() => void apply()}>{t('Replace chosen entries')}</Button>
        </>
      )}
    >
      {error && <p className="banner banner-error" role="alert">{error}</p>}
      {!update && !error && <p className="empty" role="status">{t('Checking…')}</p>}
      {update && (
        <p role="status">
          {update.changes.length === 0 ? t('No entry here was added from Zotero.') : differing.length === 0 ? t('All entries from Zotero are up to date.') : t('Nothing changes until you choose to replace it.')}
        </p>
      )}
      {update?.warnings.map((w) => <p key={w} className="hint">{tMessage(w)}</p>)}
      <ul className="zotero-changes">
        {differing.map((c) => (
          <li key={changeId(c)}>
            {c.status === 'missing' ? (
              <span>{t('{key}: Zotero has no usable item for it. The entry is kept.', { key: c.key })}</span>
            ) : (
              <>
                <label>
                  <input type="checkbox" checked={chosen.has(changeId(c))} onChange={(e) => tick(changeId(c), e.target.checked)} />
                  {' '}{c.status === 'conflict' ? t('{key} in {path}: you edited this entry. Replace it anyway?', { key: c.key, path: c.path }) : t('{key} in {path}: changed in Zotero.', { key: c.key, path: c.path })}
                </label>
                <div className="zotero-diff">
                  <figure><figcaption>{t('Now')}</figcaption><pre tabIndex={0}>{c.before}</pre></figure>
                  <figure><figcaption>{t('From Zotero')}</figcaption><pre tabIndex={0}>{c.after}</pre></figure>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
