import { useEffect, useState } from 'react';
import { ensurePackages } from '@litcius/latex-model';
import { preambleSource } from '../../lib/builderApply';
import { editFile } from '../../lib/editFiles';
import { cursorTarget, editTarget } from '../../lib/insertAtCursor';
import { errorMessage } from '../../platform/backend';
import { projectId } from '../../state/project';
import { confirmAction, useUi } from '../../state/ui';
import { Button, IconButton } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { type ListKind, listPackages, type SymbolEntry, symbolProblem, updateList } from './nomenclature';
import { insertLatex, QuantityDialog } from './QuantityDialog';
import { loadSymbols, saveSymbols, type SymbolFile } from './store';
import './symbols.css';
import { t, msg } from '../../i18n';

const blank = (): SymbolEntry => ({ id: crypto.randomUUID(), kind: 'symbol', symbol: '', name: '', meaning: '', unit: '' });
const fields = [
  ['symbol', msg('Symbol or abbreviation')], ['name', msg('Name')], ['meaning', msg('Meaning')], ['unit', msg('Unit (text, or siunitx commands)')],
] as const;

function EntryForm({ entry, onSave, onClose }: { entry: SymbolEntry; onSave: (e: SymbolEntry) => Promise<void>; onClose: () => void }) {
  const [draft, setDraft] = useState(entry);
  const problem = symbolProblem(draft);
  return (
    <Dialog name="symbol"
      title={entry.symbol ? t('Edit {name}', { name: entry.symbol }) : t('New symbol or abbreviation')} size="small" onClose={onClose}
      footer={(
        <>
          <Button id="dialog-symbol-cancel" onClick={onClose}>{t('Cancel')}</Button>
          <Button id="dialog-symbol-ok" tone="primary" disabled={problem !== null} onClick={() => void onSave(draft)}>{t('Save')}</Button>
        </>
      )}
    >
      <label className="field">
        <span>{t('Kind')}</span>
        <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as SymbolEntry['kind'] })}>
          <option value="symbol">{t('Symbol')}</option>
          <option value="abbreviation">{t('Abbreviation')}</option>
        </select>
      </label>
      {fields.map(([key, label]) => (
        <label key={key} className="field">
          <span>{t(label)}</span>
          <input value={draft[key]} spellCheck={false} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
        </label>
      ))}
      {draft.symbol !== '' && problem && <p className="field-error" role="alert">{problem}</p>}
    </Dialog>
  );
}

async function generate(entries: SymbolEntry[], kind: ListKind): Promise<void> {
  const target = cursorTarget();
  if (!target) return;
  const edits = updateList(target.text, target.cursor, entries, kind);
  const notify = useUi.getState().notify;
  if (!Array.isArray(edits)) return notify(edits.problem, 'error');
  // Packages go to the preamble first; the list itself is computed against the text afterwards.
  const packages = listPackages(entries, kind);
  const preamble = packages.length ? await preambleSource(target.path, target.text) : null;
  if (preamble) await editFile(preamble.path, (text) => ensurePackages(text, packages));
  const now = cursorTarget();
  if (!now) return;
  const fresh = updateList(now.text, now.cursor + (now.text.length - target.text.length), entries, kind);
  if (Array.isArray(fresh)) editTarget(now, fresh);
  notify(edits.length ? t('The list is up to date.') : t('Nothing changed: the list was already up to date.'));
}

export function SymbolsPanel() {
  const [file, setFile] = useState<SymbolFile | null>(null);
  const [editing, setEditing] = useState<SymbolEntry | null>(null);
  const [quantity, setQuantity] = useState(false);
  useEffect(() => void loadSymbols(projectId()).then(setFile), []);

  const store = async (entries: SymbolEntry[]) => {
    try {
      setFile(await saveSymbols(projectId(), file!, entries));
      setEditing(null);
    } catch (e) {
      useUi.getState().notify(t('Cannot save the symbols: {error}', { error: errorMessage(e) }), 'error');
      // Someone else changed the file: show what is there now.
      setFile(await loadSymbols(projectId()));
    }
  };
  const entries = file?.entries ?? [];

  return (
    <div className="panel">
      <div className="panel-header">
        <h2>{t('Symbols')}</h2>
        <IconButton icon="filePlus" label={t('New symbol')} disabled={!file || file.problem !== null} onClick={() => setEditing(blank())} />
      </div>
      {file?.problem && <p className="field-error panel-note" role="alert">{file.problem}</p>}
      <div className="symbol-actions">
        <Button onClick={() => setQuantity(true)}>{t('Quantity or unit…')}</Button>
        <Button disabled={!entries.some((e) => e.kind === 'symbol')} onClick={() => void generate(entries, 'symbol')}>{t('Update nomenclature')}</Button>
        <Button disabled={!entries.some((e) => e.kind === 'abbreviation')} onClick={() => void generate(entries, 'abbreviation')}>{t('Update abbreviations')}</Button>
      </div>
      <p className="hint panel-note">{t('Lists are written at the cursor the first time, then updated between their marker comments.')}</p>
      <ul className="list" aria-label={t('Symbols')}>
        {entries.map((s) => (
          <li key={s.id} className="symbol-row">
            <span><strong className="mono">{s.symbol}</strong> {s.name}</span>
            <span className="list-meta">{[s.meaning, s.unit].filter(Boolean).join(' · ')}</span>
            <span className="row-actions">
              <Button onClick={() => void insertLatex(s.kind === 'symbol' ? `$${s.symbol}$` : s.symbol, [])}>{t('Insert')}</Button>
              <Button onClick={() => setEditing(s)}>{t('Edit')}</Button>
              <Button
                onClick={() => void confirmAction(t('Delete entry?'), t('Delete “{name}” from the list?', { name: s.symbol }), 'Delete', true)
                  .then((ok) => (ok ? store(entries.filter((e) => e.id !== s.id)) : undefined))}
              >
                {t('Delete')}
              </Button>
            </span>
          </li>
        ))}
        {file && entries.length === 0 && <li className="empty">{t('No symbols yet. They are kept in .litcius/symbols.json.')}</li>}
      </ul>
      {editing && (
        <EntryForm
          entry={editing} onClose={() => setEditing(null)}
          onSave={(e) => store(entries.some((x) => x.id === e.id) ? entries.map((x) => (x.id === e.id ? e : x)) : [...entries, e])}
        />
      )}
      {quantity && <QuantityDialog onClose={() => setQuantity(false)} />}
    </div>
  );
}
