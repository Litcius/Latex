/** A table as a LaTeX file: shows the file exactly as it would be written, then writes it. */
import { useEffect, useState } from 'react';
import { Button } from '../../../../src/ui/controls';
import { Dialog } from '../../../../src/ui/Dialog';
import { confirmAction } from '../../../../src/state/ui';
import { t } from '../i18n';
import { explain } from '../lib/messages';
import { idFrom, validId } from '../lib/values';
import { toBackendError } from '../platform/backend';
import type { Files, TableContent, TableLayout } from '../platform/types';
import { call, refresh, report, select, tracked } from '../state/app';
import { Notice, Select, Text } from './shared';

export function TableDialog({ datasetId, content, initial, onClose }: {
  datasetId: string; content: TableContent; initial?: { outputId: string; layout: TableLayout }; onClose: () => void;
}) {
  const [outputId, setOutputId] = useState(() => initial?.outputId ?? idFrom(`${datasetId}-${content.kind}-table`));
  const [style, setStyle] = useState<'booktabs' | 'plain'>(initial?.layout.style ?? 'booktabs');
  const [siunitx, setSiunitx] = useState(initial?.layout.siunitx ?? false);
  const [digits, setDigits] = useState(String(initial?.layout.digits ?? ''));
  const [caption, setCaption] = useState(initial?.layout.caption ?? '');
  const [label, setLabel] = useState(initial?.layout.label ?? '');
  const [preview, setPreview] = useState<Files['files'] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const layout: TableLayout = { style, siunitx, ...(digits && { digits: Number(digits) }), ...(caption && { caption }), ...(label && { label }) };
  const args = { datasetId, outputId, content, layout };
  const key = JSON.stringify(args);
  const invalid = !validId(outputId);

  useEffect(() => {
    setPreview(null);
    setProblem(null);
    if (invalid) return;
    let live = true;
    const timer = setTimeout(() => {
      call('analysisTablePreview', JSON.parse(key) as typeof args).then(
        (r) => live && setPreview(r.files),
        (e: unknown) => live && setProblem(explain(e)),
      );
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [key, invalid]);

  const publish = async (overwrite = false) => {
    setBusy(true);
    const name = t('Publish {name}', { name: outputId });
    try {
      await tracked(name, 'analysisPublishTable', { ...args, overwrite });
      await refresh();
      await select(outputId);
      onClose();
    } catch (e) {
      report(name, e);
      await refresh();
      setProblem(t('{error} Earlier published files were kept as they were.', { error: explain(e) }));
      setBusy(false);
      if (!overwrite && toBackendError(e).code === 'conflict'
        && await confirmAction(t('The output was edited'), t('{error} Replace it with the computed result?', { error: explain(e) }), t('Replace'), true)) {
        await publish(true);
      }
    }
  };

  return (
    <Dialog
      name="analysis-table"
      size="large" title={t('Publish a table')} onClose={onClose}
      footer={(
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button tone="primary" disabled={!preview || busy || invalid} onClick={() => void publish()}>{t('Publish')}</Button>
        </>
      )}
    >
      <div className="field-row">
        <Text label={t('Name of the table (identifier)')} value={outputId} onChange={setOutputId} error={validId(outputId) ? null : t('Use lower-case letters, digits, dot, hyphen or underscore.')} />
        <Select label={t('Rules')} value={style} options={[['booktabs', 'booktabs'], ['plain', t('Plain (needs no package)')]]} onChange={(v) => setStyle(v as typeof style)} />
        <Text label={t('Significant digits (as stored if empty)')} type="number" value={digits} onChange={setDigits} />
      </div>
      <div className="field-row">
        <Text label={t('Caption (optional)')} value={caption} onChange={setCaption} />
        <Text label={t('LaTeX label (optional)')} value={label} onChange={setLabel} />
      </div>
      <label className="check"><input type="checkbox" checked={siunitx} onChange={(e) => setSiunitx(e.target.checked)} />{t('Align numbers with siunitx')}</label>
      <h3>{t('Files that will be written')}</h3>
      {problem && <Notice tone="error">{problem}</Notice>}
      {!preview && !problem && <p className="hint" role="status">{invalid ? t('Correct the names to see the files.') : t('Preparing the preview…')}</p>}
      {preview?.some((f) => f.exists) && <Notice tone="warning">{t('Some of these files exist already and will be replaced.')}</Notice>}
      {preview?.map((file) => (
        <section key={file.path} className="file-preview" aria-label={file.path}>
          <h4 className="mono">{file.path} {file.exists && <span className="badge">{t('replaces')}</span>}</h4>
          <pre tabIndex={0}>{file.text}</pre>
        </section>
      ))}
    </Dialog>
  );
}
