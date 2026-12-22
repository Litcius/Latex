/** The pipeline operations and their parameters (worker/litcius_worker/pipeline.schema.json). */
import type { Step } from '../model';
import { msg, type MessageKey } from '../i18n';

export type Field =
  | { key: string; kind: 'text' | 'column' | 'number' | 'check'; label: MessageKey; optional?: boolean }
  | { key: string; kind: 'columns'; label: MessageKey; optional?: boolean }
  | { key: string; kind: 'select'; label: MessageKey; options: string[]; optional?: boolean }
  | { key: string; kind: 'rows'; label: MessageKey; fields: Field[] }
  | { key: string; kind: 'grid' | 'numbers'; label: MessageKey; optional?: boolean };

const column = (key = 'column', label: MessageKey = msg('Column')): Field => ({ key, kind: 'column', label });
const columns = (optional = false): Field => ({ key: 'columns', kind: 'columns', label: msg('Columns'), optional });
const text = (key: string, label: MessageKey, optional = false): Field => ({ key, kind: 'text', label, optional });
const select = (key: string, label: MessageKey, options: string[], optional = false): Field => ({ key, kind: 'select', label, options, optional });

export const OPERATIONS: Record<string, { label: MessageKey; fields: Field[]; start: () => Step }> = {
  filter: {
    label: msg('Filter rows'),
    fields: [text('where', msg('Keep rows where')), select('onMissing', msg('If the condition is undefined'), ['error', 'keep', 'remove'], true)],
    start: () => ({ op: 'filter', where: '' }),
  },
  sort: {
    label: msg('Sort'),
    fields: [
      { key: 'by', kind: 'rows', label: msg('Sort by'), fields: [column(), { key: 'descending', kind: 'check', label: msg('Descending'), optional: true }] },
      select('missing', msg('Missing values go'), ['first', 'last'], true),
    ],
    start: () => ({ op: 'sort', by: [{ column: '' }] }),
  },
  select: { label: msg('Select columns'), fields: [columns()], start: () => ({ op: 'select', columns: [] }) },
  rename: {
    label: msg('Rename columns'),
    fields: [{ key: 'columns', kind: 'rows', label: msg('Columns'), fields: [column('from', msg('From')), text('to', msg('To'))] }],
    start: () => ({ op: 'rename', columns: [{ from: '', to: '' }] }),
  },
  derive: {
    label: msg('Derive a column'),
    fields: [text('name', msg('New column')), text('expression', msg('Expression')), text('unit', msg('Unit'), true), text('description', msg('Description'), true), { key: 'replace', kind: 'check', label: msg('Replace an existing column'), optional: true }],
    start: () => ({ op: 'derive', name: '', expression: '' }),
  },
  missing: {
    label: msg('Missing values'),
    fields: [select('strategy', msg('Strategy'), ['drop_rows', 'fill_value', 'fill_mean', 'fill_median', 'forward_fill', 'interpolate']), columns(true), text('value', msg('Fill value'), true), { key: 'x', kind: 'column', label: msg('Interpolate along'), optional: true }],
    start: () => ({ op: 'missing', strategy: 'drop_rows' }),
  },
  duplicates: {
    label: msg('Duplicate rows'),
    fields: [select('action', msg('Action'), ['flag', 'remove']), columns(true), select('keep', msg('Keep'), ['first', 'last'], true), text('flagColumn', msg('Flag column'), true)],
    start: () => ({ op: 'duplicates', action: 'flag' }),
  },
  convert_unit: {
    label: msg('Convert unit'),
    fields: [column(), text('to', msg('To unit')), text('from', msg('From unit'), true), text('as', msg('New column'), true)],
    start: () => ({ op: 'convert_unit', column: '', to: '' }),
  },
  normalize: {
    label: msg('Normalize'),
    fields: [column(), select('method', msg('Method'), ['minmax', 'zscore', 'max_abs']), { key: 'ddof', kind: 'number', label: msg('Degrees of freedom'), optional: true }, text('as', msg('New column'), true)],
    start: () => ({ op: 'normalize', column: '', method: 'minmax' }),
  },
  aggregate: {
    label: msg('Aggregate'),
    fields: [
      { key: 'by', kind: 'columns', label: msg('Group by') },
      { key: 'aggregations', kind: 'rows', label: msg('Aggregations'), fields: [column(), select('function', msg('Function'), ['count', 'sum', 'mean', 'median', 'min', 'max', 'std', 'var']), text('as', msg('New column'))] },
    ],
    start: () => ({ op: 'aggregate', by: [], aggregations: [{ column: '', function: 'mean', as: '' }] }),
  },
  merge: {
    label: msg('Merge datasets'),
    fields: [text('input', msg('Input name')), { key: 'on', kind: 'rows', label: msg('Match on'), fields: [column('left', msg('This column')), text('right', msg('Other column'))] }, select('how', msg('Join'), ['inner', 'left'], true)],
    start: () => ({ op: 'merge', input: 'other', on: [{ left: '', right: '' }] }),
  },
  resample: {
    label: msg('Resample'),
    fields: [column('x', msg('Along column')), columns(), { key: 'at', kind: 'numbers', label: msg('At these positions'), optional: true }, { key: 'grid', kind: 'grid', label: msg('Or on a regular grid'), optional: true }],
    start: () => ({ op: 'resample', x: '', columns: [], grid: { start: 0, stop: 1, count: 11 } }),
  },
  outliers: {
    label: msg('Flag outliers'),
    fields: [column(), select('method', msg('Method'), ['iqr', 'zscore', 'mad']), { key: 'threshold', kind: 'number', label: msg('Threshold'), optional: true }, text('flagColumn', msg('Flag column'), true)],
    start: () => ({ op: 'outliers', column: '', method: 'iqr' }),
  },
};
