import { findDuplicates, type ImportedEntry, importEntries, normalizeDoi } from '@litcius/latex-model';
import { useState } from 'react';
import { errorCode, errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import { sourceTexts } from '../../state/sources';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { addEntries, references, withFreeKeys } from './library';
import { t, tMessage } from '../../i18n';

interface Preview { entries: (ImportedEntry & { duplicate: string | null })[]; errors: string[] }

async function preview(text: string, regenerate: boolean): Promise<Preview> {
  const read = importEntries(text);
  const existing = references(await sourceTexts(['bib'])).map((r) => r.entry);
  const entries = (await withFreeKeys(read.entries, regenerate)).map((e) => {
    const mine = { type: e.type, key: e.key, fields: Object.fromEntries(e.fields), fieldList: [], from: 0, to: 0 };
    const match = findDuplicates([...existing, mine]).find((g) => g.items.includes(existing.length));
    return { ...e, duplicate: match ? existing[match.items[0]!]!.key : null };
  });
  return { entries, errors: read.errors };
}

/** Imports from a DOI, pasted BibTeX or a file, always with a preview first. */
export function ImportDialog({ file, onClose }: { file: string | null; onClose: () => void }) {
  const [doi, setDoi] = useState('');
  const [text, setText] = useState('');
  const [shown, setShown] = useState<Preview | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const warned = shown?.entries.some((e) => e.warnings.length > 0) ?? false;

  const show = async (source: string, regenerate: boolean) => {
    setProblem('');
    setAccepted(false);
    const next = await preview(source, regenerate);
    setShown(next);
    if (!next.entries.length) setProblem(t('No BibTeX entry was found.'));
  };

  const lookUp = async () => {
    const id = normalizeDoi(doi);
    if (!/^10\.\d{4,9}\/\S+$/.test(id)) return setProblem(t('A DOI looks like 10.1000/example.'));
    setBusy(true);
    setProblem('');
    setShown(null);
    try {
      const { bibtex } = await backend().call('referenceLookupDoi', { doi: id });
      // Services return keys of their own style: replace them with the project's pattern.
      await show(bibtex, true);
    } catch (e) {
      const offline = errorCode(e) === 'io';
      setProblem(t('{problem} You can still paste BibTeX or add the reference by hand.', { problem: offline ? t('The DOI service could not be reached. Are you offline?') : errorMessage(e) }));
    } finally {
      setBusy(false);
    }
  };

  const chooseFile = async (chosen: File | undefined) => {
    if (!chosen) return;
    if (chosen.size > 5_000_000) return setProblem(t('That file is too large to import.'));
    const source = await chosen.text();
    setText(source);
    await show(source, false);
  };

  const add = async () => {
    if (shown && await addEntries(file, shown.entries)) {
      useUi.getState().notify(t('Added {keys}.', { keys: shown.entries.map((e) => e.key).join(', ') }));
      onClose();
    }
  };

  return (
    <Dialog name="reference-import"
      title={t('Import references')} onClose={onClose}
      footer={(
        <>
          <Button id="dialog-reference-import-cancel" onClick={onClose}>{t('Cancel')}</Button>
          <Button id="dialog-reference-import-ok" tone="primary" disabled={!shown?.entries.length || (warned && !accepted)} onClick={() => void add()}>
            {shown && shown.entries.length > 1 ? t('Add {n} references', { n: shown.entries.length }) : t('Add reference')}
          </Button>
        </>
      )}
    >
      <div className="field-row">
        <label className="field">
          <span>DOI</span>
          <input
            value={doi} onChange={(e) => setDoi(e.target.value)} spellCheck={false}
            onKeyDown={(e) => e.key === 'Enter' && void lookUp()}
          />
        </label>
        <Button disabled={busy || !doi.trim()} onClick={() => void lookUp()}>{busy ? t('Looking up…') : t('Look up DOI')}</Button>
      </div>
      <p className="hint">{t('Looking up sends this DOI to doi.org / Crossref over the network. Nothing else is sent.')}</p>
      <label className="field">
        <span>{t('Or paste BibTeX')}</span>
        <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} className="mono" />
      </label>
      <div className="row-actions">
        <Button disabled={!text.trim()} onClick={() => void show(text, false)}>{t('Preview pasted text')}</Button>
        <label className="btn file-button">
          {t('Choose a .bib file')}
          <input type="file" accept=".bib,.txt" className="sr-only" onChange={(e) => void chooseFile(e.target.files?.[0])} />
        </label>
      </div>
      {problem && <p className="field-error" role="alert">{problem}</p>}
      {shown && (
        <ul className="list preview" aria-label={t('Preview')}>
          {shown.entries.map((e) => (
            <li key={e.key}>
              <strong>{e.key}</strong> <span className="list-meta">{e.type}</span>
              <dl className="preview-fields">
                {e.fields.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
              </dl>
              {e.duplicate && <p className="status-warning">{t('Looks like a duplicate of {key}.', { key: e.duplicate })}</p>}
              {e.warnings.map((w) => <p key={w} className="field-error">{tMessage(w)}</p>)}
            </li>
          ))}
          {shown.errors.map((m) => <li key={m} className="status-warning">{m}</li>)}
        </ul>
      )}
      {warned && (
        <label className="check">
          <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
          {t('I have read these fields and want to add them anyway')}
        </label>
      )}
    </Dialog>
  );
}
