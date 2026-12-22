/** Builder state for a formula and what applying it writes. */
import {
  applyEdits, contentPackages, equationRowCore, parseEquation, renderEquation, replaceEquation, type EquationModel,
} from '@litcius/latex-model';
import type { BuildOutput } from '../../lib/builderApply';
import type { BuilderRequest } from '../../state/builder';
import { t } from '../../i18n';

export type Kind = 'inline' | 'display' | 'equation' | 'align' | 'gather' | 'multline' | 'alignat' | 'flalign' | 'eqnarray';

export interface Row { core: string; label: string; numbered: boolean; index: number | null }
export interface Draft { kind: Kind; starred: boolean; body: string; label: string; rows: Row[] }

export const hasRows = (kind: Kind) => kind === 'align' || kind === 'gather' || kind === 'alignat' || kind === 'flalign' || kind === 'eqnarray';
export const hasNumbers = (kind: Kind) => kind !== 'inline' && kind !== 'display';

export const emptyRow = (): Row => ({ core: '', label: '', numbered: true, index: null });

const kindOf = (model: EquationModel): Kind => {
  if (model.delimiters === '$' || model.delimiters === '\\(' || model.env === 'math') return 'inline';
  if (model.delimiters !== 'env' || model.env === 'displaymath') return 'display';
  return model.env as Kind;
};

export interface Base { draft: Draft; original: EquationModel | null }

export function load(request: BuilderRequest): Base | { reason: string } {
  if (!request.object) {
    return { original: null, draft: { kind: 'equation', starred: false, body: '', label: '', rows: [emptyRow()] } };
  }
  const parsed = parseEquation(request.text, { from: request.object.from, to: request.object.to });
  if (!parsed.ok) return { reason: parsed.reason };
  const model = parsed.model;
  const kind = kindOf(model);
  return {
    original: model,
    draft: {
      kind, starred: model.starred, body: model.body, label: hasRows(kind) ? '' : model.label ?? '',
      rows: hasRows(kind)
        ? model.rows.map((r, index) => ({ core: equationRowCore(r.latex), label: r.label ?? '', numbered: r.numbered, index }))
        : [emptyRow()],
    },
  };
}

const composed = (row: Row, starred: boolean) =>
  `${row.core}${row.label ? ` \\label{${row.label}}` : ''}${!starred && !row.numbered ? ' \\nonumber' : ''}`;

const joined = (rows: Row[], starred: boolean) => rows.map((r) => composed(r, starred)).join(' \\\\\n');

/** Carries the content over when the environment changes. */
export function withKind(draft: Draft, kind: Kind): Draft {
  if (kind === draft.kind) return draft;
  const was = hasRows(draft.kind);
  const will = hasRows(kind);
  const starred = hasNumbers(kind) ? draft.starred : false;
  if (was === will) return { ...draft, kind, starred };
  if (will) {
    const parsed = parseEquation(`\\begin{align}\n${draft.body}\n\\end{align}`);
    const rows = parsed.ok && draft.body.trim()
      ? parsed.model.rows.map((r) => ({ ...emptyRow(), core: equationRowCore(r.latex) }))
      : [emptyRow()];
    rows[0]!.label = draft.label;
    return { ...draft, kind, starred, rows, label: '' };
  }
  const cores = draft.rows.map((r) => r.core);
  const env = cores.some((c) => c.includes('&')) ? 'aligned' : 'gathered';
  const body = cores.length === 1 ? cores[0]!
    : kind === 'multline' ? cores.join(' \\\\\n') : `\\begin{${env}}\n  ${cores.join(' \\\\\n  ')}\n\\end{${env}}`;
  return { ...draft, kind, starred, body, label: draft.rows.find((r) => r.label)?.label ?? '', rows: [emptyRow()] };
}

function modelFor(draft: Draft, original: EquationModel | null): EquationModel {
  const { kind, starred } = draft;
  const rows = hasRows(kind);
  const delimiters = kind === 'inline'
    ? (original && kindOf(original) === 'inline' ? original.delimiters : '$')
    : kind === 'display' ? (original && kindOf(original) === 'display' ? original.delimiters : '\\[') : 'env';
  return {
    env: delimiters === 'env' ? (original && kindOf(original) === kind ? original.env : (kind as EquationModel['env'])) : '',
    starred: delimiters === 'env' && starred,
    delimiters,
    body: rows ? joined(draft.rows, starred) : draft.body,
    label: rows || kind === 'inline' ? null : draft.label || null,
    rows: [],
    extra: original?.extra ?? '',
  };
}

export interface Result { output: BuildOutput | null; source: string; problem: string | null }

export function packagesFor(draft: Draft): string[] {
  const text = draft.kind === 'inline' || !hasRows(draft.kind) ? draft.body : draft.rows.map((r) => r.core).join('\n');
  const packages = new Set(contentPackages(text));
  const amsEnv = hasRows(draft.kind) || draft.kind === 'multline' || (draft.starred && draft.kind === 'equation');
  if (amsEnv && draft.kind !== 'eqnarray') packages.add('amsmath');
  return [...packages];
}

export function build(request: BuilderRequest, base: Base, draft: Draft): Result {
  const empty = hasRows(draft.kind) ? draft.rows.every((r) => !r.core.trim()) : !draft.body.trim();
  if (empty) return { output: null, source: '', problem: null };
  const blank = (d: Draft) => /\n[ \t]*\n/.test(hasRows(d.kind) ? d.rows.map((r) => r.core).join('\n') : d.body);
  // one that was there already (inside a macro's code) is not the edit's doing
  if (blank(draft) && !(base.original && blank(base.draft))) {
    return { output: null, source: '', problem: t('A blank line is not allowed inside a formula.') };
  }
  try {
    const packages = packagesFor(draft);
    const block = draft.kind !== 'inline';
    const { original } = base;
    if (!original) {
      const source = renderEquation(modelFor(draft, null));
      return { output: { insert: source, block, packages }, source, problem: null };
    }
    const src = original.source!;
    let edits: BuildOutput['edits'] = [];
    if (JSON.stringify(draft) !== JSON.stringify(base.draft)) {
      const eol = request.text.includes('\r\n') ? '\r\n' : '\n';
      if (draft.kind !== base.draft.kind) {
        const lineStart = request.text.lastIndexOf('\n', src.from - 1) + 1;
        const indent = /^[ \t]*/.exec(request.text.slice(lineStart, src.from))![0];
        const insert = renderEquation(modelFor(draft, original), { eol }).split(eol).join(eol + indent);
        edits = [{ from: src.from, to: src.to, insert }];
      } else if (hasRows(draft.kind)) {
        const rows = draft.rows.map((row) => {
          const old = row.index === null ? null : original.rows[row.index]!;
          const oldCore = old ? equationRowCore(old.latex) : '';
          const latex = !old ? row.core : oldCore && old.latex.includes(oldCore) ? old.latex.replace(oldCore, () => row.core) : row.core;
          return { latex, label: row.label || null, numbered: row.numbered, src: old?.src };
        });
        edits = replaceEquation(request.text, original, { ...original, starred: draft.starred, rows });
      } else {
        edits = replaceEquation(request.text, original, {
          ...original, starred: draft.starred, body: draft.body,
          label: draft.kind === 'inline' ? original.label : draft.label || null,
        });
      }
    }
    const next = applyEdits(request.text, edits!);
    return {
      output: { edits, block, packages },
      source: next.slice(src.from, src.to + next.length - request.text.length),
      problem: null,
    };
  } catch (e) {
    return { output: null, source: '', problem: (e as Error).message };
  }
}
