/**
 * The places a figure can be moved to: gaps between the blocks of its file, named in words and
 * found on the pages. A place whose position is not certain is not listed.
 */
import { t } from '../../i18n';
import { backend } from '../../platform/platform';
import type { SyncRect } from '../../platform/types';
import { projectId } from '../../state/project';
import type { FigureElement } from './model';
import { bodyItems, type Item, move, type MoveRefusal } from './move';

export interface Target {
  gap: number;
  name: string;
  refusal: MoveRefusal | null;
  /** where the line of this place is drawn */
  line: { page: number; x: number; y: number; width: number };
}

const lineAt = (text: string, at: number) => text.slice(0, at).split('\n').length;

/** The output of each item, first to last; figures from the layout pass, the rest from SyncTeX. */
export async function positions(path: string, text: string, elements: FigureElement[]): Promise<{ items: Item[]; rects: SyncRect[][] }> {
  const { items, end } = bodyItems(text);
  // TeX often counts a paragraph to the blank line that ends it
  const spans = items.map((item, i): [number, number] => {
    const first = lineAt(text, item.from);
    // the last one ends at \end{document}, on whose line TeX then counts it
    const next = items[i + 1];
    return [first, Math.max(first, next ? lineAt(text, next.from) - 1 : lineAt(text, end))];
  });
  const found = await backend().call('layoutLines', { projectId: projectId(), path, spans });
  const rects = items.map((item, i) => {
    if (item.block.kind !== 'figure') return found[i] ?? [];
    return elements.find((e) => e.file === path && !e.reason && e.range?.from === item.block.contentFrom)?.boxes ?? [];
  });
  return { items, rects };
}

function excerpt(text: string, item: Item): string {
  const { block } = item;
  const source = text.slice(block.contentFrom, block.contentTo);
  const caption = /\\caption(?:\[[^\]]*\])?\{([^}]*)/.exec(source)?.[1];
  const words = String(block.meta.title ?? caption ?? block.meta.label ?? source)
    .replace(/%[^\n]*|\\(?:begin|end|label)\{[^}]*\}/g, ' ').replace(/\\[A-Za-z]+\*?|[{}$\\[\]~]/g, ' ').trim().split(/\s+/);
  const short = words.slice(0, 6).join(' ');
  return (short || source.slice(0, 30)) + (words.length > 6 ? '…' : '');
}

function described(text: string, item: Item): string | null {
  const values = { text: excerpt(text, item) };
  switch (item.block.kind) {
    case 'paragraph': return t('the paragraph starting “{text}”', values);
    case 'section': return t('the heading “{text}”', values);
    case 'figure': return t('the figure “{text}”', values);
    case 'table': return t('the table “{text}”', values);
    case 'equation': return t('the equation “{text}”', values);
    case 'list': return t('the list starting “{text}”', values);
    default: return null;
  }
}

/** The places the figure could go; `own` is -1 when it does not stand as a block of its own. */
export async function moveTargets(element: FigureElement, text: string, elements: FigureElement[]): Promise<{ own: number; targets: Target[] }> {
  const from = element.range!.from;
  const { items, rects } = await positions(element.file, text, elements);
  const own = items.findIndex((i) => i.block.contentFrom === from);
  const targets: Target[] = [];
  for (let gap = 0; own >= 0 && gap <= items.length; gap++) {
    if (gap === own || gap === own + 1) continue;
    const above = items[gap - 1];
    const below = items[gap];
    const last = rects[gap - 1]?.at(-1);
    const first = rects[gap]?.[0];
    const before = above && last && described(text, above);
    const after = below && first && described(text, below);
    if (!before && !after) continue;
    const rect = before ? last! : first!;
    const plan = move(text, from, gap);
    targets.push({
      gap, name: before ? t('after {target}', { target: before }) : t('before {target}', { target: after as string }),
      refusal: typeof plan === 'string' ? plan : null,
      line: { page: rect.page, x: rect.x, y: before ? rect.y + rect.height : rect.y, width: rect.width },
    });
  }
  return { own, targets };
}

/** Whether `a` is read before `b`: an earlier page, or above, or in an earlier column. */
export function readsBefore(a: SyncRect, b: SyncRect): boolean {
  if (a.page !== b.page) return a.page < b.page;
  const overlap = a.x < b.x + b.width && b.x < a.x + a.width;
  return overlap ? a.y < b.y : a.x < b.x;
}
