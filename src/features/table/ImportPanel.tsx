import { parseDelimited, type TableModel } from '@litcius/latex-model';
import { useMemo, useState } from 'react';
import { Button } from '../../ui/controls';
import { checkSize, decodeText, matrixTable } from './data';
import { ImportError, LIMITS, openWorkbook, type Sheet, type Workbook } from './xlsx';
import { t } from '../../i18n';

type Delimiter = 'auto' | ',' | '\t' | ';';
type Source = { name: string } & ({ text: string } | { workbook: Workbook });

export function ImportPanel({ onReplace, onInsert, onClose }: {
  onReplace: (table: TableModel) => void;
  onInsert: (table: TableModel) => void;
  onClose: () => void;
}) {
  const [source, setSource] = useState<Source | null>(null);
  const [delimiter, setDelimiter] = useState<Delimiter>('auto');
  const [headerRows, setHeaderRows] = useState(1);
  const [latex, setLatex] = useState(false);
  const [sheet, setSheet] = useState(0);
  const [failure, setFailure] = useState<string | null>(null);

  const open = async (file: File | undefined) => {
    if (!file) return;
    setFailure(null);
    setSource(null);
    setSheet(0);
    try {
      if (file.size > LIMITS.file) throw new ImportError(t('The file is larger than 5 MB.'));
      const bytes = new Uint8Array(await file.arrayBuffer());
      setSource(/\.xlsx$/i.test(file.name)
        ? { name: file.name, workbook: openWorkbook(bytes) }
        : { name: file.name, text: decodeText(bytes) });
    } catch (e) {
      setFailure(e instanceof ImportError ? e.message : t('The file cannot be read.'));
    }
  };

  const data = useMemo((): { sheet: Sheet } | { error: string } | null => {
    if (!source) return null;
    try {
      const found = 'workbook' in source
        ? source.workbook.read(sheet)
        : { name: source.name, merges: [], rows: parseDelimited(source.text, delimiter) };
      checkSize(found.rows);
      if (!found.rows.length) return { error: t('There is no data to import.') };
      return { sheet: found };
    } catch (e) {
      return { error: e instanceof ImportError ? e.message : t('The data cannot be read.') };
    }
  }, [source, sheet, delimiter]);

  const table = () => {
    const found = (data as { sheet: Sheet }).sheet;
    return matrixTable(found.rows, { headerRows, escape: !latex, merges: found.merges });
  };
  const ready = data !== null && 'sheet' in data;
  const error = failure ?? (data && 'error' in data ? data.error : null);

  return (
    <section className="import-panel" aria-label={t('Import data')}>
      <div className="props">
        <label className="field">
          <span>{t('CSV, TSV or XLSX file')}</span>
          <input type="file" data-autofocus accept=".csv,.tsv,.txt,.xlsx" onChange={(e) => void open(e.target.files?.[0])} />
        </label>
        {source && 'text' in source && (
          <label className="field">
            <span>{t('Delimiter')}</span>
            <select value={delimiter} onChange={(e) => setDelimiter(e.target.value as Delimiter)}>
              <option value="auto">{t('Detect')}</option>
              <option value=",">{t('Comma')}</option>
              <option value={'\t'}>{t('Tab')}</option>
              <option value=";">{t('Semicolon')}</option>
            </select>
          </label>
        )}
        {source && 'workbook' in source && (
          <label className="field">
            <span>{t('Sheet')}</span>
            <select value={sheet} onChange={(e) => setSheet(Number(e.target.value))}>
              {source.workbook.sheets.map((name, i) => <option key={name} value={i}>{name}</option>)}
            </select>
          </label>
        )}
        <label className="field">
          <span>{t('Header rows')}</span>
          <input type="number" min={0} max={10} value={headerRows} onChange={(e) => setHeaderRows(Math.max(0, Number(e.target.value)))} />
        </label>
        <label className="check">
          <input type="checkbox" checked={latex} onChange={(e) => setLatex(e.target.checked)} />
          {t('Values are LaTeX (do not escape)')}
        </label>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      {ready && (
        <>
          <p className="hint">{t('{rows} rows, {columns} columns, {merges} merged ranges. First rows:', { rows: data.sheet.rows.length, columns: data.sheet.rows[0]?.length ?? 0, merges: data.sheet.merges.length })}</p>
          <div className="import-preview">
            <table className="table" aria-label={t('Import preview')}>
              <tbody>
                {data.sheet.rows.slice(0, 8).map((row, r) => (
                  <tr key={r} className={r < headerRows ? 'is-header' : ''}>
                    {row.slice(0, 12).map((value, c) => <td key={c}>{value}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="row-actions">
        <Button tone="primary" disabled={!ready} onClick={() => onReplace(table())}>{t('Replace table with data')}</Button>
        <Button disabled={!ready} onClick={() => onInsert(table())}>{t('Paste at selected cell')}</Button>
        <Button onClick={onClose}>{t('Close import')}</Button>
      </div>
    </section>
  );
}
