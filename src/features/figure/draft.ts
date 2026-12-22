/** Builder state for a figure and what applying it writes. */
import {
  applyEdits, contentPackages, emptyGraphicsOptions, parseFigure, renderFigure, replaceFigure, requiredFigurePackages,
  type FigureItem, type FigureModel,
} from '@litcius/latex-model';
import type { BuildOutput } from '../../lib/builderApply';
import { extension } from '../../lib/paths';
import type { BuilderRequest } from '../../state/builder';
import { t } from '../../i18n';

export type Draft = Omit<FigureModel, 'source'>;
export interface Base { draft: Draft; original: FigureModel | null }

export function load(request: BuilderRequest): Base | { reason: string } {
  if (!request.object) {
    return {
      original: null,
      draft: {
        env: 'figure', placement: 'htbp', centering: true, raggedLeft: false, items: [], caption: '', shortCaption: null,
        label: '', captionPosition: 'bottom', gap: '\\hfill', rowGap: null,
      },
    };
  }
  const parsed = parseFigure(request.text, { from: request.object.from, to: request.object.to });
  if (!parsed.ok) return { reason: parsed.reason };
  if (!parsed.model.items.length) return { reason: t('the figure has no \\includegraphics (it may be drawn with code)') };
  const { source: _, ...draft } = parsed.model;
  return { original: parsed.model, draft };
}

export const newItem = (path: string, sub: boolean): FigureItem => ({
  kind: sub ? 'subfigure' : 'image', path, caption: null, label: null, breakAfter: false,
  width: sub ? '0.48\\textwidth' : null,
  options: { ...emptyGraphicsOptions(), width: { factor: sub ? 1 : 0.8, of: sub ? 'linewidth' : 'textwidth' } },
});

const widthFor = (columns: number) => `${columns === 1 ? 0.6 : Math.floor((1 - 0.04 * (columns - 1)) / columns * 100) / 100}\\textwidth`;

export function columnsOf(items: FigureItem[]): number {
  const first = items.findIndex((i) => i.breakAfter);
  return first < 0 ? Math.max(1, items.length) : first + 1;
}

/** Puts the items in rows of `columns`, sizing sub-figures to fit. */
export function arrange(items: FigureItem[], columns: number, resize: boolean): FigureItem[] {
  return items.map((item, i) => ({
    ...item,
    breakAfter: i < items.length - 1 && i % columns === columns - 1,
    width: resize && item.kind === 'subfigure' ? widthFor(Math.min(columns, items.length)) : item.width,
  }));
}

/** Adds images; a lone image becomes the first sub-figure when a second one arrives. */
export function addItems(draft: Draft, paths: string[]): Draft {
  const many = draft.items.length + paths.length > 1;
  const existing = draft.items.map((item): FigureItem => {
    if (!many || item.kind !== 'image') return item;
    return { ...item, kind: 'subfigure', width: '0.48\\textwidth', options: { ...item.options, width: { factor: 1, of: 'linewidth' } } };
  });
  const kind = existing.find((i) => i.kind === 'subfloat');
  const added = paths.map((p) => (kind ? { ...newItem(p, false), kind: 'subfloat' as const, caption: '' } : newItem(p, many)));
  const items = [...existing, ...added];
  if (!many) return { ...draft, items };
  const columns = draft.items.length > 1 ? columnsOf(draft.items) : Math.min(items.length, items.length > 4 ? 3 : 2);
  return { ...draft, items: arrange(items, columns, true) };
}

export function removeItem(draft: Draft, index: number): Draft {
  const columns = columnsOf(draft.items);
  return { ...draft, items: arrange(draft.items.filter((_, i) => i !== index), columns, false) };
}

export function moveItem(draft: Draft, from: number, to: number): Draft {
  if (to < 0 || to >= draft.items.length) return draft;
  const breaks = draft.items.map((i) => i.breakAfter);
  const items = [...draft.items];
  items.splice(to, 0, ...items.splice(from, 1));
  return { ...draft, items: items.map((item, i) => ({ ...item, breakAfter: breaks[i]! })) };
}

export interface Result { output: BuildOutput | null; source: string; problem: string | null }

function modelOf(draft: Draft): Draft {
  return {
    ...draft,
    caption: draft.caption || null,
    label: draft.label || null,
    items: draft.items.map((i) => ({ ...i, caption: i.kind === 'subfigure' ? i.caption || null : i.caption, label: i.label || null })),
  };
}

export function packagesFor(draft: Draft): string[] {
  const packages = new Set(requiredFigurePackages(draft as FigureModel));
  contentPackages([draft.caption, ...draft.items.map((i) => i.caption)].join('\n')).forEach((p) => packages.add(p));
  if (draft.placement?.includes('H')) packages.add('float');
  return [...packages];
}

export function build(request: BuilderRequest, base: Base, draft: Draft): Result {
  if (!draft.items.length) return { output: null, source: '', problem: null };
  const svg = draft.items.some((i) => extension(i.path) === 'svg');
  const problem = svg ? t('pdfLaTeX cannot include SVG files. Export the image as PDF or PNG and use that instead.') : null;
  try {
    const model = modelOf(draft);
    const packages = packagesFor(model);
    if (!base.original) {
      const source = renderFigure(model as FigureModel);
      return { output: svg ? null : { insert: source, block: true, packages }, source, problem };
    }
    const { from, to } = request.object!;
    const edits = JSON.stringify(draft) === JSON.stringify(base.draft) ? [] : replaceFigure(request.text, base.original, model as FigureModel);
    const next = applyEdits(request.text, edits);
    return {
      output: svg ? null : { edits, block: true, packages },
      source: next.slice(from, to + next.length - request.text.length),
      problem,
    };
  } catch (e) {
    return { output: null, source: '', problem: (e as Error).message };
  }
}
