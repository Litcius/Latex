/** Units, uncertainties and descriptions of a dataset's columns. The data file is not touched. */
import { useEffect, useState } from 'react';
import { Button } from '../../../../src/ui/controls';
import { confirmAction } from '../../../../src/state/ui';
import { t } from '../i18n';
import { explain } from '../lib/messages';
import type { Column, Metadata, Uncertainty } from '../model';
import { toBackendError } from '../platform/backend';
import type { OpResult } from '../platform/types';
import { log, refresh, report, tracked, useApp } from '../state/app';
import { Notice, Text } from './shared';

interface Draft { unit: string; description: string; kind: 'none' | 'column' | 'constant'; value: string }

const draftOf = (metadata: Metadata, name: string): Draft => {
  const c = metadata.columns?.[name];
  const u = c?.uncertainty;
  return {
    unit: c?.unit ?? '', description: c?.description ?? '',
    kind: !u ? 'none' : 'column' in u ? 'column' : 'constant',
    value: !u ? '' : 'column' in u ? u.column : u.constant,
  };
};

export function MetadataEditor({ info, editable }: { info: OpResult<'analysisMetadata'>; editable: boolean }) {
  const readOnly = useApp((s) => s.status!.readOnly) || !editable;
  // What the fields started from; kept while the user edits so that a change outside is noticed on save.
  const [base, setBase] = useState(info);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [description, setDescription] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const dirty = Object.keys(drafts).length > 0 || description !== null;
  if (!dirty && base !== info) setBase(info);
  useEffect(() => { useApp.setState({ unsaved: dirty }); }, [dirty]);
  useEffect(() => () => useApp.setState({ unsaved: false }), []);
  const discard = () => {
    setDrafts({});
    setDescription(null);
    setProblem(null);
    setBase(info);
  };

  const save = async () => {
    const columns = { ...base.metadata.columns };
    for (const [name, d] of Object.entries(drafts)) {
      const { unit: _unit, description: _description, uncertainty: _uncertainty, ...kept } = columns[name] ?? {};
      const uncertainty: Uncertainty | undefined = d.kind === 'column' && d.value ? { column: d.value } : d.kind === 'constant' && d.value ? { constant: d.value } : undefined;
      const next = { ...kept, ...(d.unit.trim() && { unit: d.unit.trim() }), ...(d.description && { description: d.description }), ...(uncertainty && { uncertainty }) };
      if (Object.keys(next).length) columns[name] = next;
      else delete columns[name];
    }
    const { description: previous, ...rest } = base.metadata;
    const about = description ?? previous;
    const label = t('Save metadata of {name}', { name: info.artifactId });
    try {
      await tracked(label, 'analysisSetMetadata', {
        artifactId: info.artifactId, metadata: { ...rest, ...(about && { description: about }), columns },
        ...(base.hash && { baseHash: base.hash }),
      });
      setDrafts({});
      setDescription(null);
      setProblem(null);
      await refresh();
    } catch (e) {
      report(label, e);
      setProblem(explain(e));
      if (toBackendError(e).code === 'conflict'
        && await confirmAction(t('The metadata file changed'), t('It was changed outside since it was read. Load the changed file and discard your edits?'), t('Load the file'), true)) {
        discard();
        log(t('Edits of the metadata were discarded.'));
        await refresh();
      }
    }
  };

  return (
    <div className="metadata stack">
      {!editable && <Notice tone="info">{t('The metadata of processed data follows from its source and pipeline; change it there.')}</Notice>}
      {problem && <Notice tone="error">{problem}</Notice>}
      <Text label={t('Description of the dataset')} value={description ?? base.metadata.description ?? ''} onChange={readOnly ? () => undefined : setDescription} />
      <div className="table-scroll metadata-table" tabIndex={0} role="group" aria-label={t('Columns')}>
        <table className="table">
          <thead><tr><th>{t('Column')}</th><th>{t('Type')}</th><th>{t('Unit')}</th><th>{t('Standard uncertainty')}</th><th>{t('Description')}</th></tr></thead>
          <tbody>
            {base.columns.map((column: Column) => {
              const d = drafts[column.name] ?? draftOf(base.metadata, column.name);
              const edit = (patch: Partial<Draft>) => setDrafts((all) => ({ ...all, [column.name]: { ...d, ...patch } }));
              return (
                <tr key={column.name}>
                  <th scope="row" className="mono">{column.name}</th>
                  <td>{t(`${column.type}|type`)}</td>
                  <td><input aria-label={t('Unit of {column}', { column: column.name })} value={d.unit} size={8} disabled={readOnly} onChange={(e) => edit({ unit: e.target.value })} /></td>
                  <td className="uncertainty">
                    <select aria-label={t('Uncertainty of {column}', { column: column.name })} value={d.kind} disabled={readOnly} onChange={(e) => edit({ kind: e.target.value as Draft['kind'], value: '' })}>
                      <option value="none">{t('None')}</option>
                      <option value="column">{t('From a column')}</option>
                      <option value="constant">{t('Same for every row')}</option>
                    </select>
                    {d.kind === 'column' && (
                      <select aria-label={t('Uncertainty column of {column}', { column: column.name })} value={d.value} disabled={readOnly} onChange={(e) => edit({ value: e.target.value })}>
                        <option value="">{t('Choose…')}</option>
                        {base.columns.filter((c: Column) => c.name !== column.name).map((c: Column) => <option key={c.name}>{c.name}</option>)}
                      </select>
                    )}
                    {d.kind === 'constant' && <input aria-label={t('Uncertainty value of {column}', { column: column.name })} value={d.value} size={8} disabled={readOnly} onChange={(e) => edit({ value: e.target.value })} />}
                  </td>
                  <td><input aria-label={t('Description of {column}', { column: column.name })} value={d.description} disabled={readOnly} onChange={(e) => edit({ description: e.target.value })} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {editable && (
        <div className="row-actions">
          <Button tone="primary" disabled={readOnly || !dirty} onClick={() => void save()}>{t('Save metadata')}</Button>
          <Button disabled={!dirty} onClick={discard}>{t('Discard changes')}</Button>
        </div>
      )}
    </div>
  );
}
