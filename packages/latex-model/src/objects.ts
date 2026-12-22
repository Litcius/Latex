/** The environments a visual builder can open, and where new ones may be inserted. */
import type { SyntaxNode } from './types';
import { parse, walk } from './parser';
import { detectEol } from './edits';
import { EQUATION_ENVS } from './nodes';
import { parseTable } from './table';
import { parseEquation } from './equation';
import { parseFigure } from './figure';

export type VisualKind = 'table' | 'equation' | 'figure' | 'plot' | 'diagram';
export interface VisualObject {
  kind: VisualKind;
  from: number;
  to: number;
  /** false only for inline math */
  display: boolean;
  supported: boolean;
  reason?: string;
}

const TABULAR = /^(tabular\*?|tabularx|longtable)$/;
/** the comment lines written above a drawing, directly before it */
const MARKER = /(?:(?<![^\n])[ \t]*% litcius-[^\n]*\n)+[ \t]*$/;

const markerBefore = (source: string, at: number): RegExpExecArray | null => {
  const before = source.slice(0, at);
  const found = MARKER.exec(before);
  return found && found.index + found[0].length === before.length ? found : null;
};

/** A plot or diagram, when `node` is a tikzpicture or a figure that only holds drawings. */
function drawingOf(source: string, node: SyntaxNode): 'plot' | 'diagram' | null {
  if (node.type !== 'environment') return null;
  let tikz: SyntaxNode | null = node.name === 'tikzpicture' ? node : null;
  if (node.name === 'figure' || node.name === 'figure*') {
    let image = false;
    walk(node, (n) => {
      if (n.type === 'command' && n.name === 'includegraphics') image = true;
      if (n.type === 'environment' && n.name === 'tikzpicture') tikz ??= n;
      return true;
    });
    if (image) return null;
  }
  const found = tikz as SyntaxNode | null;
  if (!found) return null;
  return markerBefore(source, found.from)?.[0].includes('% litcius-plot') ? 'plot' : 'diagram';
}

function kindOf(node: SyntaxNode): VisualKind | null {
  if (node.type === 'math') return 'equation';
  if (node.type !== 'environment') return null;
  const name = node.name!;
  if (TABULAR.test(name)) return 'table';
  if (name === 'figure' || name === 'figure*') return 'figure';
  if (EQUATION_ENVS.has(name) || name === 'math') return 'equation';
  if (name === 'table' || name === 'table*') {
    let found = false;
    walk(node, (n) => {
      if (n.type === 'environment' && TABULAR.test(n.name!)) found = true;
      return !found;
    });
    return found ? 'table' : null;
  }
  return null;
}

const PARSERS = { table: parseTable, equation: parseEquation, figure: parseFigure };
/** drawings are read by their builders */
const drawn = (_: string) => ({ ok: true as const });

/** Outermost tables, figures and formulas, in source order. */
export function visualObjects(source: string): VisualObject[] {
  const out: VisualObject[] = [];
  walk(parse(source).root, (node) => {
    const drawing = drawingOf(source, node);
    const kind = drawing ?? kindOf(node);
    if (!kind) return true;
    let from = node.from;
    if (drawing && node.name === 'tikzpicture') {
      const marker = markerBefore(source, from);
      if (marker) from = marker.index + /^[ \t]*/.exec(marker[0])![0].length;
    }
    const parser = kind === 'plot' || kind === 'diagram' ? drawn : PARSERS[kind];
    const result: { ok: boolean; reason?: string } = parser(source.slice(from, node.to));
    const display = node.type === 'environment' ? node.name !== 'math' : node.delim === '$$' || node.delim === '\\[';
    out.push({
      kind, from, to: node.to, display, supported: result.ok,
      ...(!result.ok && { reason: result.reason }),
    });
    return false;
  });
  return out;
}

export const objectAt = (source: string, offset: number): VisualObject | null =>
  visualObjects(source).find((o) => offset >= o.from && offset <= o.to) ?? null;

export interface InsertionPoint {
  at: number;
  /** text to put before and after the new construct */
  prefix: string;
  suffix: string;
  /** indentation for the construct's continuation lines */
  indent: string;
  /** why the point differs from the cursor */
  moved: 'preamble' | 'inside' | 'end' | null;
}

/** Where a new construct goes when the cursor is at `offset`. Blocks get their own lines. */
export function insertionPoint(source: string, offset: number, block: boolean): InsertionPoint {
  const eol = detectEol(source);
  let at = Math.max(0, Math.min(offset, source.length));
  let moved: InsertionPoint['moved'] = null;
  const top = parse(source).root.children!;
  const document = top.find((n) => n.type === 'environment' && n.name === 'document');
  if (document && at < document.contentFrom!) {
    at = document.contentFrom!;
    moved = 'preamble';
  } else if (document?.closed && at > document.contentTo!) {
    at = document.contentTo!;
    moved = 'end';
  }
  const inside = visualObjects(source).find((o) => at > o.from && at < o.to);
  if (inside) {
    at = inside.to;
    moved = 'inside';
  }
  if (!block) return { at, prefix: '', suffix: '', indent: '', moved };
  const lineStart = source.lastIndexOf('\n', at - 1) + 1;
  const newline = source.indexOf('\n', at);
  let lineEnd = newline < 0 ? source.length : newline;
  if (source[lineEnd - 1] === '\r') lineEnd--;
  const before = source.slice(lineStart, at);
  const indent = /^[ \t]*/.exec(source.slice(lineStart, lineEnd))![0];
  // At the start of a line the construct goes above it, otherwise below the line.
  if (!before.trim() && moved !== 'preamble' && moved !== 'inside') {
    const rest = source.slice(at, lineEnd).trim();
    return { at: lineStart, prefix: indent, suffix: rest ? eol + eol : eol, indent, moved };
  }
  return { at: lineEnd, prefix: eol + indent, suffix: '', indent, moved };
}
