/**
 * Joins the boxes of the layout map with the figures the lossless parser finds in the source.
 * The map only says where something is; what it belongs to is decided here, and anything that
 * does not match exactly is shown as unsupported. See docs/architecture/layout-editor.md.
 */
import { parse, type SyntaxNode, walk } from '@litcius/latex-model';
import type { LayoutFloat, LayoutGraphic, SyncRect } from '../../platform/types';

export type Reason = 'macro' | 'ambiguous' | 'repeated' | 'mismatch' | 'transformed' | 'rotated';

export interface FigureElement {
  /** survives recompiling and edits elsewhere */
  id: string;
  file: string;
  line: number;
  env: 'figure' | 'figure*';
  endLine: number;
  twoColumns: boolean;
  /** the environment in the compiled source; null when it is not written there */
  range: { from: number; to: number } | null;
  label: string | null;
  caption: string | null;
  placement: string | null;
  graphics: (SourceGraphic & { boxes: SyncRect[]; widths: Widths | null })[];
  /** the whole float; else one box per page around its pictures */
  boxes: SyncRect[];
  captions: SyncRect[];
  reason: Reason | null;
}

const DEFINITIONS = new Set(['newcommand', 'renewcommand', 'providecommand', 'DeclareRobustCommand', 'newenvironment', 'renewenvironment', 'def']);
const TRANSFORM = /\\(?:resizebox|scalebox|rotatebox|reflectbox|adjustbox)\b|\\begin\{(?:adjustbox|turn|rotate)\}/;

const uncommented = (s: string) => s.replace(/(\\[\s\S])|%[^\n]*/g, (_, esc: string | undefined) => esc ?? '');
const squeeze = (s: string) => s.replace(/\s+/g, '');
const lineAt = (text: string, at: number) => text.slice(0, at).split('\n').length;

/** Content of the first required, or with `optional` the last optional, argument. */
function argument(text: string, node: SyntaxNode, optional = false): string | null {
  const args = (node.args ?? []).filter((a) => (a.type === 'optional') === optional);
  const arg = optional ? args[args.length - 1] : args[0];
  return arg ? uncommented(text.slice(arg.contentFrom ?? arg.from, arg.contentTo ?? arg.to)).trim() : null;
}

export interface Widths { line: number; column: number; text: number }
export interface SourceGraphic { path: string; width: string | null; from: number; to: number }

export interface SourceFigure {
  env: 'figure' | 'figure*';
  from: number;
  to: number;
  line: number;
  endLine: number;
  label: string | null;
  caption: string | null;
  placement: string | null;
  graphics: SourceGraphic[];
  transformed: boolean;
}

/** The figure environments written in `text`, outside definitions, in source order. */
export function sourceFigures(text: string): SourceFigure[] {
  const found: SourceFigure[] = [];
  walk(parse(text).root, (node, ancestors) => {
    if (node.type !== 'environment' || (node.name !== 'figure' && node.name !== 'figure*')) return true;
    if (ancestors.some((a) => a.type === 'command' && DEFINITIONS.has(a.name!))) return false;
    const figure: SourceFigure = {
      env: node.name, from: node.from, to: node.to,
      line: lineAt(text, node.from), endLine: lineAt(text, node.to - 1),
      label: null, caption: null, graphics: [],
      placement: /^\\begin\{figure\*?\}[ \t]*\[([^\]]*)\]/.exec(text.slice(node.from, node.contentTo))?.[1] ?? null,
      transformed: TRANSFORM.test(uncommented(text.slice(node.from, node.to))),
    };
    walk(node, (n, inside) => {
      const sub = inside.some((a) => a !== node && a.type === 'environment' && /^sub(figure|caption)/.test(a.name!))
        || inside.some((a) => a.type === 'command' && (a.name === 'subfloat' || a.name === 'subcaptionbox'));
      if (n.type !== 'command') return true;
      if (n.name === 'includegraphics') {
        const width = /(?:^|,)\s*width\s*=\s*([^,]+)/.exec(argument(text, n, true) ?? '')?.[1]?.trim() ?? null;
        figure.graphics.push({ path: argument(text, n) ?? '', width, from: n.from, to: n.to });
      }
      // as written, so that it can be edited and written back
      const caption = !sub && n.name === 'caption' ? n.args?.find((a) => a.type !== 'optional') : undefined;
      if (caption) figure.caption = text.slice(caption.contentFrom ?? caption.from, caption.contentTo ?? caption.to);
      if (!sub && n.name === 'label') figure.label = argument(text, n);
      return true;
    });
    found.push(figure);
    return false;
  });
  return found;
}

const inside = (r: SyncRect, b: SyncRect) =>
  r.page === b.page && r.x >= b.x - 1 && r.y >= b.y - 1 && r.x + r.width <= b.x + b.width + 1 && r.y + r.height <= b.y + b.height + 1;

/** One box per page around `rects`. */
function around(rects: SyncRect[]): SyncRect[] {
  const pages = new Map<number, SyncRect>();
  for (const r of rects) {
    const u = pages.get(r.page);
    if (!u) pages.set(r.page, { ...r });
    else {
      const x = Math.min(u.x, r.x);
      const y = Math.min(u.y, r.y);
      pages.set(r.page, { page: r.page, x, y, width: Math.max(u.x + u.width, r.x + r.width) - x, height: Math.max(u.y + u.height, r.y + r.height) - y });
    }
  }
  return [...pages.values()];
}

/** Boxes of each source picture, or null unless TeX placed exactly those written in the figure. */
function place(source: SourceFigure, record: LayoutFloat): LayoutGraphic[][] | null {
  const sorted: LayoutGraphic[] = [...record.graphics].sort((a, b) => a.line - b.line);
  if (sorted.length !== source.graphics.length || sorted.some((g) => g.file !== record.file)) return null;
  const boxes: LayoutGraphic[][] = source.graphics.map(() => []);
  for (const g of sorted) {
    const at = source.graphics.findIndex((s, i) => !boxes[i]!.length && squeeze(s.path) === squeeze(g.name));
    if (at < 0 || g.line < record.beginLine || g.line > record.endLine) return null;
    boxes[at]!.push(g);
  }
  return boxes;
}

/** Elements for the compiled figures; `texts` holds the compiled text of each file. */
export function figureElements(floats: LayoutFloat[], texts: Map<string, string>): FigureElement[] {
  const parsed = new Map([...texts].map(([file, text]) => [file, sourceFigures(text)]));
  const labels = [...parsed.values()].flat().map((f) => f.label);
  const identity = (file: string, figure: SourceFigure): string => {
    if (figure.label && labels.filter((l) => l === figure.label).length === 1) return `figure:label:${figure.label}`;
    const paths = (f: SourceFigure) => f.graphics.map((g) => g.path).join(',');
    const same = parsed.get(file)!.filter((f) => paths(f) === paths(figure));
    return `figure:${file}:${paths(figure)}:${same.indexOf(figure)}`;
  };

  const groups = new Map<string, LayoutFloat[]>();
  for (const float of floats) {
    const key = `${float.file}:${float.beginLine}:${float.endLine}:${float.env}`;
    groups.set(key, [...(groups.get(key) ?? []), float]);
  }
  const elements: FigureElement[] = [];
  for (const [key, records] of groups) {
    const first = records[0]!;
    const candidates = (parsed.get(first.file) ?? [])
      .filter((f) => f.line === first.beginLine && f.endLine === first.endLine && f.env === first.env);
    const source = candidates.length === 1 ? candidates[0]! : null;
    // beamer builds a slide several times and floats nothing
    const overlays = records.every((r) => !r.boxes.length);
    const placed = source ? records.map((r) => place(source, r)) : [];
    let reason: Reason | null = null;
    if (!source) reason = candidates.length ? 'ambiguous' : 'macro';
    else if (records.some((r) => r.rotated)) reason = 'rotated';
    else if (source.transformed) reason = 'transformed';
    else if (records.length > 1 && !overlays) reason = 'repeated';
    else if (placed.some((p) => !p)) reason = 'mismatch';
    else if (records.some((r) => r.boxes.length && r.graphics.some((g) => !r.boxes.some((b) => inside(g.rect, b))))) reason = 'mismatch';

    const shared = {
      file: first.file, line: first.beginLine, endLine: first.endLine, env: first.env, reason, twoColumns: records.some((r) => !!r.twoColumns),
      range: source && { from: source.from, to: source.to },
      label: source?.label ?? null, caption: source?.caption ?? null, placement: source?.placement ?? null,
    };
    const whole = (r: LayoutFloat) => (r.rotated ? [] : r.boxes.length ? r.boxes : around(r.graphics.map((g) => g.rect)));
    if (reason) {
      // each occurrence by itself, so that it can be pointed at and explained
      records.forEach((r, i) => elements.push({
        ...shared, id: `unsupported:${key}:${i}`, boxes: whole(r), captions: [],
        graphics: (source?.graphics ?? []).map((g) => ({ ...g, boxes: [], widths: null })),
      }));
      continue;
    }
    elements.push({
      ...shared, id: identity(first.file, source!),
      graphics: source!.graphics.map((g, i) => {
        const found = placed.flatMap((p) => p![i]!);
        const widths = found[0] ? { line: found[0].lineWidth, column: found[0].columnWidth, text: found[0].textWidth } : null;
        return { ...g, boxes: found.map((f) => f.rect), widths };
      }),
      boxes: records.flatMap(whole), captions: records.flatMap((r) => r.captions),
    });
  }
  return elements.filter((e) => e.boxes.length)
    .sort((a, b) => a.boxes[0]!.page - b.boxes[0]!.page || a.boxes[0]!.y - b.boxes[0]!.y || a.boxes[0]!.x - b.boxes[0]!.x);
}
