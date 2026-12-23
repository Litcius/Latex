import { duplicateEntry, findDuplicates, generateKey, index, validateEntry, deleteEntry } from '@litcius/latex-model';
import { useMemo, useState } from 'react';
import { useSources } from '../../lib/useSources';
import { revealSource } from '../../state/editor';
import { confirmAction } from '../../state/ui';
import { Button, IconButton } from '../../ui/controls';
import { EntryDialog } from './EntryDialog';
import { ImportDialog } from './ImportDialog';
import { bibPaths, editEntry, insertCitation, type Reference, references } from './library';
import { ZoteroSection } from '../zotero/ZoteroSection';
import { RenameDialog } from './RenameDialog';
import './references.css';
import { t } from '../../i18n';

type Sort = 'key' | 'author' | 'year' | 'title';
type Open = { kind: 'edit'; reference: Reference | null } | { kind: 'import' } | { kind: 'rename'; key: string } | null;

const lineAt = (text: string, offset: number) => text.slice(0, offset).split('\n').length;

/** Every citation of every key in the project's sources. */
function usages(texts: ReadonlyMap<string, string>): Map<string, { path: string; line: number }[]> {
  const out = new Map<string, { path: string; line: number }[]>();
  for (const [path, text] of texts) {
    if (/\.bib$/i.test(path)) continue;
    for (const c of index(text, path).citations) {
      out.set(c.key, [...(out.get(c.key) ?? []), { path, line: lineAt(text, c.from) }]);
    }
  }
  return out;
}

export function ReferencesPanel() {
  const texts = useSources('tex ltx bib');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('key');
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [file, setFile] = useState<string | null>(null);

  const all = useMemo(() => (texts ? references(texts) : []), [texts]);
  const used = useMemo(() => (texts ? usages(texts) : new Map<string, { path: string; line: number }[]>()), [texts]);
  const duplicates = useMemo(() => {
    const out = new Map<number, string>();
    for (const group of findDuplicates(all.map((r) => r.entry))) {
      for (const i of group.items) out.set(i, t('Same {what} as {keys}', { what: group.reason === 'doi' ? 'DOI' : t('title and year'), keys: group.items.filter((j) => j !== i).map((j) => all[j]!.entry.key).join(', ') }));
    }
    for (const [i, r] of all.entries()) {
      if (all.some((other, j) => j !== i && other.entry.key === r.entry.key)) out.set(i, t('The key is used twice'));
    }
    return out;
  }, [all]);

  const files = texts ? bibPaths(texts) : [];
  const target = file && files.includes(file) ? file : files[0] ?? null;
  const needle = query.toLowerCase();
  const shown = all.map((r, i) => ({ ...r, i, id: `${r.path}:${r.entry.from}` }))
    .filter((r) => [r.entry.key, r.entry.type, ...Object.values(r.entry.fields)].join(' ').toLowerCase().includes(needle))
    .sort((a, b) => {
      const value = (r: Reference) => (sort === 'key' ? r.entry.key : r.entry.fields[sort] ?? '').toLowerCase();
      return value(a).localeCompare(value(b));
    });

  const remove = async (ref: Reference) => {
    const cited = used.get(ref.entry.key)?.length ?? 0;
    const warning = cited ? t(cited === 1 ? ' It is cited {n} time.' : ' It is cited {n} times.', { n: cited }) : '';
    if (await confirmAction(t('Delete reference?'), t('Delete “{key}” from {path}?{warning} Undo in that file brings it back.', { key: ref.entry.key, path: ref.path, warning }), 'Delete', true)) {
      await editEntry(ref, deleteEntry);
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <h2>{t('References')}</h2>
        <IconButton icon="filePlus" label={t('New reference')} onClick={() => setOpen({ kind: 'edit', reference: null })} />
        <IconButton icon="download" label={t('Import references')} onClick={() => setOpen({ kind: 'import' })} />
      </div>
      <div className="ref-tools">
        <input type="search" aria-label={t('Search references')} placeholder={t('Search')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label={t('Sort by')} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="key">{t('Key')}</option>
          <option value="author">{t('Author')}</option>
          <option value="year">{t('Year')}</option>
          <option value="title">{t('Title')}</option>
        </select>
        {files.length > 1 && (
          <select aria-label={t('Add new references to')} value={target ?? ''} onChange={(e) => setFile(e.target.value)}>
            {files.map((f) => <option key={f}>{f}</option>)}
          </select>
        )}
      </div>
      <ul className="list" aria-label={t('Bibliography')}>
        {shown.map(({ entry, path, i, id }) => {
          const places = used.get(entry.key) ?? [];
          const problems = validateEntry(entry);
          const reference = { entry, path };
          return (
            <li key={id} className="ref-item">
              <button type="button" className="list-row ref-row" aria-expanded={selected === id} onClick={() => setSelected(selected === id ? null : id)}>
                <strong className="ellipsis">{entry.key}</strong>
                <span className="list-meta ellipsis">{entry.fields.author ?? entry.fields.editor ?? entry.type} {entry.fields.year ?? entry.fields.date ?? ''}</span>
                <span className="ellipsis">{entry.fields.title}</span>
                <span className="list-meta">
                  {places.length ? t('Cited {n}×', { n: places.length }) : t('Not cited')}
                  {problems.length > 0 && <span className="status-warning"> {t('· {n} to check', { n: problems.length })}</span>}
                  {duplicates.has(i) && <span className="status-warning">{' '}{t('· duplicate')}</span>}
                </span>
              </button>
              {selected === id && (
                <div className="ref-detail">
                  {duplicates.has(i) && <p className="status-warning">{duplicates.get(i)}.</p>}
                  {problems.map((p) => <p key={p} className="status-warning">{p}.</p>)}
                  <div className="ref-actions">
                    <Button onClick={() => void insertCitation(entry.key)}>{t('Cite')}</Button>
                    <Button onClick={() => setOpen({ kind: 'edit', reference })}>{t('Edit')}</Button>
                    <Button onClick={() => setOpen({ kind: 'rename', key: entry.key })}>{t('Rename key')}</Button>
                    <Button onClick={() => void editEntry(reference, (text, e) => duplicateEntry(text, e, generateKey(e.key.replace(/[{}]/g, ''), {}, all.map((r) => r.entry.key))))}>{t('Duplicate')}</Button>
                    <Button onClick={() => void revealSource(path, lineAt(texts!.get(path)!, entry.from))}>{t('Show source')}</Button>
                    <Button tone="danger" onClick={() => void remove(reference)}>{t('Delete')}</Button>
                  </div>
                  {places.map((u, n) => (
                    <button key={n} type="button" className="list-row list-meta" onClick={() => void revealSource(u.path, u.line)}>
                      {u.path}:{u.line}
                    </button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
        {texts && shown.length === 0 && (
          <li className="empty">{all.length ? t('No reference matches.') : t('No references yet. Add one, or import from a DOI or BibTeX.')}</li>
        )}
      </ul>
      <ZoteroSection />
      {open?.kind === 'edit' && <EntryDialog reference={open.reference} file={target} onClose={() => setOpen(null)} />}
      {open?.kind === 'import' && <ImportDialog file={target} onClose={() => setOpen(null)} />}
      {open?.kind === 'rename' && <RenameDialog citationKey={open.key} onClose={() => setOpen(null)} />}
    </div>
  );
}
