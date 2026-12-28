import { BIB_TYPES, type BibEntry, BibError, generateKey, setField, setKey, setType, validateEntry, validKey } from '@litcius/latex-model';
import { useState } from 'react';
import { errorMessage } from '../../platform/backend';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { addEntries, editEntry, keyPattern, type Reference, setKeyPattern, takenKeys } from './library';
import { t } from '../../i18n';

const LONG = new Set(['title', 'booktitle', 'abstract', 'note', 'author', 'editor', 'keywords', 'annotation']);

/** Edits one entry, or creates one when `reference` is null. Only changed fields are rewritten. */
export function EntryDialog({ reference, file, onClose }: { reference: Reference | null; file: string | null; onClose: () => void }) {
  const original = reference?.entry;
  const [type, setTypeName] = useState(original?.type ?? 'article');
  const [key, setKeyName] = useState(original?.key ?? '');
  const [fields, setFields] = useState<Record<string, string>>(original?.fields ?? {});
  const [extra, setExtra] = useState('');
  const [pattern, setPattern] = useState(keyPattern);
  const [problem, setProblem] = useState('');
  const info = BIB_TYPES[type];
  const required = info?.required ?? [];
  const names = [...new Set([
    ...required.flatMap((r) => (r.split('|').find((n) => n in fields) ?? r.split('|')[0]!)),
    ...(info?.optional ?? []),
    ...Object.keys(fields),
  ])];
  const draft: BibEntry = { type, key: key || 'x', fields, fieldList: [], from: 0, to: 0 };

  const generate = async () => {
    setKeyPattern(pattern);
    const taken = (await takenKeys()).filter((k) => k !== original?.key);
    setKeyName(generateKey(pattern, fields, taken));
  };

  const save = async () => {
    try {
      if (!validKey(key)) throw new BibError(t('Enter a citation key without spaces, commas or braces.'));
      if (key !== original?.key && (await takenKeys()).includes(key)) throw new BibError(t('The key “{key}” is already used.', { key }));
      if (!reference) {
        if (await addEntries(file, [{ type, key, fields: Object.entries(fields) }])) onClose();
        return;
      }
      // One field at a time: each edit is computed against the text the previous one left.
      const changes: Parameters<typeof editEntry>[1][] = [
        ...(type !== original!.type ? [(text: string, e: BibEntry) => setType(text, e, type)] : []),
        ...names.filter((n) => (fields[n] ?? '') !== (original!.fields[n] ?? ''))
          .map((n) => (text: string, e: BibEntry) => setField(text, e, n, fields[n] ?? '')),
      ];
      for (const change of changes) if (!(await editEntry(reference, change))) return;
      if (key !== original!.key && !(await editEntry(reference, (text, e) => setKey(text, e, key)))) return;
      onClose();
    } catch (e) {
      setProblem(errorMessage(e));
    }
  };

  return (
    <Dialog name="reference-entry"
      title={reference ? t('Edit {name}', { name: original!.key }) : t('New reference')} onClose={onClose}
      footer={(
        <>
          <Button id="dialog-reference-entry-cancel" onClick={onClose}>{t('Cancel')}</Button>
          <Button id="dialog-reference-entry-ok" tone="primary" onClick={() => void save().catch((e: unknown) => useUi.getState().notify(errorMessage(e), 'error'))}>
            {reference ? t('Save changes') : t('Add reference')}
          </Button>
        </>
      )}
    >
      {problem && <p className="field-error" role="alert">{problem}</p>}
      <div className="field-row">
        <label className="field">
          <span>{t('Entry type')}</span>
          <select value={type} onChange={(e) => setTypeName(e.target.value)}>
            {[...new Set([type, ...Object.keys(BIB_TYPES)])].map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('Citation key')}</span>
          <input value={key} onChange={(e) => setKeyName(e.target.value)} spellCheck={false} disabled={reference !== null} />
        </label>
        {!reference && <Button onClick={() => void generate()}>{t('Generate key')}</Button>}
      </div>
      {!reference && (
        <label className="field">
          <span>{t('Key pattern:')}{' '}{'{author} {year} {title} {journal}'}</span>
          <input value={pattern} onChange={(e) => setPattern(e.target.value)} spellCheck={false} />
        </label>
      )}
      {reference && <p className="hint">{t('Use “Rename key” in the list to change the key together with its citations.')}</p>}
      {validateEntry(draft).length > 0 && <p className="hint" role="status">{validateEntry(draft).join('. ')}.</p>}
      {names.map((name) => {
        const Input = LONG.has(name) ? 'textarea' : 'input';
        return (
          <label key={name} className="field">
            <span>{name}{required.some((r) => r.split('|').includes(name)) ? ' (required)' : ''}</span>
            <Input
              value={fields[name] ?? ''} {...(Input === 'textarea' ? { rows: 2 } : {})}
              onChange={(e) => setFields((f) => ({ ...f, [name]: e.target.value }))}
            />
          </label>
        );
      })}
      <div className="field-row">
        <label className="field">
          <span>{t('Other field name')}</span>
          <input value={extra} onChange={(e) => setExtra(e.target.value)} spellCheck={false} />
        </label>
        <Button
          disabled={!/^[A-Za-z][\w:-]*$/.test(extra)}
          onClick={() => {
            setFields((f) => ({ [extra.toLowerCase()]: '', ...f }));
            setExtra('');
          }}
        >
          {t('Add field')}
        </Button>
      </div>
    </Dialog>
  );
}
