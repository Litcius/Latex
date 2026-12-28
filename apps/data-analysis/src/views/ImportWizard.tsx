/** Preview, adjust, then import. Detection only proposes; the chosen file is only read. */
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../../../src/ui/controls';
import { Dialog } from '../../../../src/ui/Dialog';
import { t } from '../i18n';
import { idFrom, validId } from '../lib/values';
import type { ColumnType, ImportOptions, ImportPreview, Uncertainty } from '../model';
import { platform } from '../platform/backend';
import { explain, largeTable, largeText, listed, warningText, type LargeTable } from '../lib/messages';
import { call, refresh, report, select, showImpact, tracked, useApp } from '../state/app';
import { Notice, Select, Text } from './shared';

interface ColumnMeta { unit?: string; description?: string; kind?: 'none' | 'column' | 'constant'; value?: string }

const DELIMITERS: [string, () => string][] = [
  [',', () => t('Comma')], [';', () => t('Semicolon')], ['\t', () => t('Tab')], ['|', () => t('Vertical bar')], ['whitespace', () => t('Spaces')],
];
const ENCODINGS = ['utf-8', 'utf-8-sig', 'utf-16', 'utf-16-le', 'utf-16-be', 'cp949', 'cp1252', 'latin-1'];
export function ImportWizard({ update, onClose }: { update?: string; onClose: () => void }) {
  const artifacts = useApp((s) => s.status?.artifacts);
  const [path, setPath] = useState('');
  const [chosen, setChosen] = useState<ImportOptions>({});
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [accept, setAccept] = useState(false);
  const [register, setRegister] = useState(false);
  const root = useApp((s) => s.status?.root ?? '');
  const [id, setId] = useState(update ?? '');
  const [meta, setMeta] = useState<Record<string, ColumnMeta>>({});
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const [large, setLarge] = useState<LargeTable | null>(null);
  const [acceptCells, setAcceptCells] = useState<number>();
  const consent = acceptCells === undefined ? {} : { acceptCells };
  const failed = (e: unknown) => {
    const table = largeTable(e);
    setLarge(table);
    setProblem(table ? null : explain(e));
  };

  // Typed paths and options are read after a short pause.
  useEffect(() => {
    const current = ++sequence.current;
    if (!path.trim()) return;
    setReading(true);
    const timer = setTimeout(() => {
      call('analysisImportPreview', { path: path.trim(), options: chosen, rows: 20, ...(acceptCells !== undefined && { acceptCells }) }).then(
        (next) => {
          if (current !== sequence.current) return;
          setPreview(next);
          setProblem(null);
          setLarge(null);
          setReading(false);
        },
        (e: unknown) => {
          if (current !== sequence.current) return;
          failed(e);
          setReading(false);
        },
      );
    }, 300);
    return () => clearTimeout(timer);
  }, [path, chosen, acceptCells]);

  const setFile = (file: string) => {
    setPath(file);
    setChosen({});
    setPreview(null);
    setProblem(null);
    setMeta({});
    setAccept(false);
    setLarge(null);
    setAcceptCells(undefined);
    if (!update) setId(idFrom(file.replace(/\\/g, '/').split('/').pop() ?? ''));
  };
  const set = <K extends keyof ImportOptions>(key: K, value: ImportOptions[K] | '') => {
    setAccept(false);
    setChosen((c) => {
      const next = { ...c };
      if (value === undefined || value === '') delete next[key];
      else next[key] = value;
      return next;
    });
  };
  const value = (key: keyof ImportOptions) => String(chosen[key] ?? preview?.options[key] ?? '');
  const proposed = (key: keyof ImportOptions, label: string) => (key in chosen || preview?.options[key] === undefined ? label : t('{option} (proposed)', { option: label }));
  const types = chosen.columnTypes ?? [];
  const columns = preview?.columns ?? [];
  const unit = (name: string) => meta[name]?.unit ?? preview?.suggestedUnits.find((u) => u.column === name)?.unit ?? preview?.columns.find((c) => c.name === name)?.unit ?? '';

  const taken = !!artifacts?.some((a) => a.artifactId === id);
  const idProblem = !validId(id) ? t('Use lower-case letters, digits, dot, hyphen or underscore.') : taken && !update ? t('This name is already used.') : null;
  const ready = !!preview && !problem && !large && !reading && !idProblem && !(preview.needsDecision && !accept) && !busy;

  const submit = async () => {
    if (!ready) return;
    const described: Record<string, { unit?: string; description?: string; uncertainty?: Uncertainty }> = {};
    for (const column of columns) {
      const m = meta[column.name];
      const u = unit(column.name).trim();
      const uncertainty: Uncertainty | undefined = m?.kind === 'column' && m.value ? { column: m.value }
        : m?.kind === 'constant' && m.value ? { constant: m.value } : undefined;
      if (u || m?.description || uncertainty) described[column.name] = { ...(u && { unit: u }), ...(m?.description && { description: m.description }), ...(uncertainty && { uncertainty }) };
    }
    setBusy(true);
    const label = t('Import {name}', { name: id });
    try {
      // With nothing entered here, a new version keeps the metadata of the one before.
      const metadata = Object.keys(described).length ? { metadata: { schemaVersion: '1.0', columns: described } } : {};
      await tracked(label, 'analysisImport', { path: path.trim(), artifactId: id, options: chosen, acceptProposals: accept, newVersion: !!update, ...consent, ...(register && { mode: 'register' }), ...metadata });
      await refresh();
      await select(id);
      if (update) await showImpact([id]);
      onClose();
    } catch (e) {
      if (!largeTable(e)) report(label, e);
      failed(e);
      setBusy(false);
    }
  };

  const yesNo: [string, string][] = [['', t('Detect')], ['true', t('Yes')], ['false', t('No')]];
  const choice = (key: 'header' | 'unitsRow', label: string) => (
    <Select label={proposed(key, label)} value={value(key)} options={yesNo} onChange={(v) => set(key, v === '' ? '' : v === 'true')} />
  );
  const missingCell = (cell: string | null) => (cell === null ? <span className="grid-missing">{t('missing')}</span> : cell === '' ? <span className="grid-empty">{t('empty text')}</span> : cell);
  return (
    <Dialog
      name="analysis-import"
      size="large" title={update ? t('Import a new version of {name}', { name: update }) : t('Import data')} onClose={onClose}
      footer={(
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button tone="primary" disabled={!ready} onClick={() => void submit()}>{t('Import')}</Button>
        </>
      )}
    >
      <Notice tone="info">
        {update
          ? t('The chosen file is only read. The earlier version stays in the workspace; results computed from it become stale.')
          : register ? t('The chosen file is only read and never changed. The workspace records it where it is.')
            : t('The chosen file is only read and never changed. A copy is kept in the raw data folder of the workspace.')}
      </Notice>
      <div className="field-row">
        <Text label={t('Data file (CSV, text, XLSX or JSON)')} value={path} onChange={setFile} />
        {platform().kind === 'tauri' && <Button onClick={() => void platform().pickFile(t('Choose the data file')).then((p) => p && setFile(p))}>{t('Browse…')}</Button>}
      </div>
      <label className="check">
        <input type="checkbox" checked={register} onChange={(e) => setRegister(e.target.checked)} />
        {t('Use the file where it is instead of copying it (it must be inside the workspace)')}
      </label>
      {register && <p className="hint">{t('Workspace folder: {path}. Changing the file later makes what was computed from it stale.', { path: root })}</p>}
      {problem && <Notice tone="error">{problem}</Notice>}
      {reading && !preview && <p role="status" className="hint">{t('Reading the file…')}</p>}
      {large && !reading && (large.confirmable ? (
        <div className="notice notice-warning" role="alert">
          <div>
          <p>{largeText(large)}</p>
          <Button onClick={() => { setLarge(null); setAcceptCells(large.cells); }}>{t('Open the large table')}</Button>
          </div>
        </div>
      ) : (
        <Notice tone="error">{t('This table of {cells} cells ({rows} rows × {columns} columns) is too large to be opened.', { cells: large.cells.toLocaleString(), rows: large.rows.toLocaleString(), columns: large.columns })}</Notice>
      ))}
      {(preview || problem) && (
        <fieldset className="options">
          <legend>{t('How the file is read')}</legend>
          {preview?.sheets && <Select label={proposed('sheet', t('Sheet'))} value={value('sheet')} options={preview.sheets} onChange={(v) => set('sheet', v)} />}
          <Select label={proposed('encoding', t('Encoding'))} value={value('encoding')} options={[['', t('Detect')], ...ENCODINGS.map((e): [string, string] => [e, e])]} onChange={(v) => set('encoding', v)} />
          <Select label={proposed('delimiter', t('Delimiter'))} value={value('delimiter')} options={[['', t('Detect')], ...DELIMITERS.map(([v, l]): [string, string] => [v, l()])]} onChange={(v) => set('delimiter', v)} />
          <Select label={proposed('decimal', t('Decimal mark'))} value={value('decimal')} options={[['', t('Detect')], ['.', t('Point')], [',', t('Comma')]]} onChange={(v) => set('decimal', v as '.' | ',' | '')} />
          {choice('header', t('First row is a header'))}
          {choice('unitsRow', t('Second row holds units'))}
          <Text label={t('Lines to skip at the start')} type="number" value={value('skipLines')} onChange={(v) => set('skipLines', v === '' ? '' : Math.max(0, Math.floor(Number(v))))} />
          <Text label={t('Comment prefix')} value={value('commentPrefix')} onChange={(v) => set('commentPrefix', v)} />
          <Text label={t('Tokens read as missing (comma separated)')} value={(chosen.missingValues ?? preview?.options.missingValues ?? []).filter(Boolean).join(',')} onChange={(v) => set('missingValues', v ? ['', ...v.split(',').filter(Boolean)] : '')} />
          <Select label={t('Rows with a wrong number of fields')} value={value('badRows') || 'error'} options={[['error', t('Stop')], ['exclude', t('Leave out and list them')]]} onChange={(v) => set('badRows', v === 'exclude' ? v : '')} />
          <Select label={t('Values that do not fit the column type')} value={value('badValues') || 'error'} options={[['error', t('Stop')], ['missing', t('Read as missing and list them')]]} onChange={(v) => set('badValues', v === 'missing' ? v : '')} />
        </fieldset>
      )}
      {preview && !problem && !large && (
        <>
          {preview.issues.length > 0 && (
            <section aria-label={t('What was noticed in the file')}>
              <h3>{t('What was noticed in the file')}</h3>
              <ul className="issues">
                {preview.issues.map((issue, i) => (
                  <li key={i} className={`issue issue-${issue.severity}`}>
                    <strong>{issue.severity === 'ambiguity' ? t('Ambiguous') : issue.severity === 'warning' ? t('Warning') : t('Note')}</strong>{' '}
                    {warningText(issue)} {issue.lines?.length ? listed(issue.lines) : ''}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {preview.needsDecision && (
            <label className="check notice notice-warning">
              <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
              <span>{t('The file can be read in more than one way. I have checked the proposals and the preview; use them.')}</span>
            </label>
          )}
          <h3>{t('Columns, units and uncertainty')}</h3>
          <div className="table-scroll" tabIndex={0} role="group" aria-label={t('Columns, units and uncertainty')}>
            <table className="table">
              <thead><tr><th>{t('Column')}</th><th>{t('Type')}</th><th>{t('Unit')}</th><th>{t('Standard uncertainty')}</th><th>{t('Description')}</th></tr></thead>
              <tbody>
                {columns.map((column, index) => {
                  const m = meta[column.name] ?? {};
                  const edit = (patch: ColumnMeta) => setMeta((all) => ({ ...all, [column.name]: { ...all[column.name], ...patch } }));
                  return (
                    <tr key={column.name}>
                      <th scope="row" className="mono">{column.name}</th>
                      <td>
                        <select
                          aria-label={t('Type of {column}', { column: column.name })} value={types.find((x) => x.index === index)?.type ?? column.type}
                          onChange={(e) => set('columnTypes', [...types.filter((x) => x.index !== index), { index, type: e.target.value as ColumnType }])}
                        >
                          {(['number', 'integer', 'boolean', 'text'] as const).map((v) => <option key={v} value={v}>{t(`${v}|type`)}</option>)}
                        </select>
                      </td>
                      <td><input aria-label={t('Unit of {column}', { column: column.name })} value={unit(column.name)} onChange={(e) => edit({ unit: e.target.value })} size={8} /></td>
                      <td className="uncertainty">
                        <select aria-label={t('Uncertainty of {column}', { column: column.name })} value={m.kind ?? 'none'} onChange={(e) => edit({ kind: e.target.value as ColumnMeta['kind'], value: '' })}>
                          <option value="none">{t('None')}</option>
                          <option value="column">{t('From a column')}</option>
                          <option value="constant">{t('Same for every row')}</option>
                        </select>
                        {m.kind === 'column' && (
                          <select aria-label={t('Uncertainty column of {column}', { column: column.name })} value={m.value ?? ''} onChange={(e) => edit({ value: e.target.value })}>
                            <option value="">{t('Choose…')}</option>
                            {columns.filter((c) => c.name !== column.name).map((c) => <option key={c.name}>{c.name}</option>)}
                          </select>
                        )}
                        {m.kind === 'constant' && <input aria-label={t('Uncertainty value of {column}', { column: column.name })} value={m.value ?? ''} onChange={(e) => edit({ value: e.target.value })} size={8} />}
                      </td>
                      <td><input aria-label={t('Description of {column}', { column: column.name })} value={m.description ?? ''} onChange={(e) => edit({ description: e.target.value })} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <h3>{t('Preview of {shown} of {total} rows', { shown: preview.preview.length, total: preview.rows })}</h3>
          <div className="table-scroll" tabIndex={0} role="group" aria-label={t('Preview')}>
            <table className="table mono">
              <thead><tr><th>{t('Row')}</th>{columns.map((c) => <th key={c.name}>{c.name}</th>)}</tr></thead>
              <tbody>
                {preview.preview.map((row) => (
                  <tr key={row.row}><th scope="row">{row.row}</th>{row.cells.map((cell, i) => <td key={i}>{missingCell(cell)}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          <Text label={t('Name of the dataset (identifier)')} value={id} onChange={update ? () => undefined : setId} error={idProblem} />
        </>
      )}
    </Dialog>
  );
}
