/** Builder state for a table and what applying it writes. */
import {
  applyEdits, cellAt, contentPackages, emptyTable, gridErrors, parseTable, renderTable, replaceTable, requiredPackages,
  setEnvironment, splitLongtable, type LongtableView, type TableEnv, type TableModel,
} from '@litcius/latex-model';
import type { BuildOutput } from '../../lib/builderApply';
import type { BuilderRequest } from '../../state/builder';
import { t } from '../../i18n';

export interface Draft {
  model: TableModel;
  /** caption and label of a longtable; other tables keep them in model.float */
  ltCaption: string | null;
  ltLabel: string | null;
}

export interface Base { draft: Draft; original: TableModel | null; view: LongtableView }

export function newDraft(): TableModel {
  const model = emptyTable(3, 3);
  model.rows[1]!.rulesAbove = [{ kind: 'midrule' }];
  model.float = { env: 'table', placement: 'htbp', centering: true, caption: '', shortCaption: null, label: '', captionPosition: 'top' };
  return model;
}

export function load(request: BuilderRequest): Base | { reason: string } {
  let original: TableModel | null = null;
  if (request.object) {
    const parsed = parseTable(request.text, { from: request.object.from, to: request.object.to });
    if (!parsed.ok) return { reason: parsed.reason };
    original = parsed.model;
  }
  const view = splitLongtable(original ?? newDraft());
  return { original, view, draft: { model: view.model, ltCaption: view.caption, ltLabel: view.label } };
}

export const captionOf = (d: Draft) => (d.model.env === 'longtable' ? d.ltCaption : d.model.float?.caption ?? null);
export const labelOf = (d: Draft) => (d.model.env === 'longtable' ? d.ltLabel : d.model.float?.label ?? null);

export const emptyFloat = () => ({
  env: 'table' as const, placement: 'htbp', centering: true, caption: null, shortCaption: null, label: null, captionPosition: 'top' as const,
});

/** A longtable cannot float, so its caption moves into the table and back. */
export function withEnvironment(draft: Draft, env: TableEnv): Draft {
  const was = draft.model.env;
  if (env === was) return draft;
  const model = setEnvironment(draft.model, env);
  let { ltCaption, ltLabel } = draft;
  if (env === 'longtable') {
    ltCaption = model.float?.caption || null;
    ltLabel = model.float?.label || null;
    model.float = null;
  } else if (was === 'longtable') {
    model.float = { ...emptyFloat(), caption: ltCaption, label: ltLabel };
    ltCaption = ltLabel = null;
  }
  return { model, ltCaption, ltLabel };
}

export function finalModel(base: Base, draft: Draft): TableModel {
  const model = base.view.join(draft.model, draft.ltCaption || null, draft.ltLabel || null);
  if (model.float) {
    model.float = { ...model.float, caption: model.float.caption || null, label: model.float.label || null };
  }
  return model;
}

export function packagesFor(model: TableModel): string[] {
  const texts = model.rows.flatMap((r) => r.cells.map((c) => c.content));
  const packages = new Set([...requiredPackages(model), ...contentPackages(`${texts.join('\n')}\n${model.float?.caption ?? ''}`)]);
  if (model.float?.placement?.includes('H')) packages.add('float');
  return [...packages];
}

export interface Result { output: BuildOutput | null; source: string; problem: string | null }

const untouched = (base: Base, draft: Draft) => JSON.stringify(draft) === JSON.stringify(base.draft);

export function build(request: BuilderRequest, base: Base, draft: Draft): Result {
  try {
    const model = finalModel(base, draft);
    const errors = gridErrors(model);
    if (errors.length) return { output: null, source: '', problem: t('The table is inconsistent: {error}', { error: errors[0]! }) };
    const packages = packagesFor(model);
    if (!base.original) {
      const source = renderTable(model);
      return { output: { insert: source, block: true, packages }, source, problem: null };
    }
    const { from, to } = request.object!;
    const edits = untouched(base, draft) ? [] : replaceTable(request.text, base.original, model);
    const next = applyEdits(request.text, edits);
    return { output: { edits, block: true, packages }, source: next.slice(from, to + next.length - request.text.length), problem: null };
  } catch (e) {
    return { output: null, source: '', problem: (e as Error).message };
  }
}

/** Cells with no content at all. */
export const isBlank = (model: TableModel): boolean =>
  model.rows.every((_, r) => model.columns.every((__, c) => !cellAt(model, r, c).cell.content));
