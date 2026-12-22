import type { TextEdit } from './types';
import { parse, walk } from './parser';

/** Environments in which leading blanks on a line are known to be insignificant. */
const SAFE = new Set((
  'document itemize enumerate description equation equation* align align* gather gather* multline multline* alignat '
  + 'alignat* flalign flalign* eqnarray eqnarray* split aligned gathered cases matrix pmatrix bmatrix Bmatrix vmatrix '
  + 'Vmatrix array figure figure* subfigure table table* subtable tabular tabular* tabularx longtable center flushleft '
  + 'flushright abstract quote quotation theorem lemma corollary proposition definition remark example proof frame '
  + 'columns column block minipage thebibliography algorithm algorithmic tikzpicture axis scope appendices'
).split(' '));

/**
 * Re-indents environment contents. Only blanks at the start of lines change, and lines inside
 * verbatim material or environments not on the safe list are left alone.
 */
export function formatLatex(source: string, options: { indent?: string } = {}): TextEdit[] {
  const unit = options.indent ?? '  ';
  const tree = parse(source);
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n' || (source[i] === '\r' && source[i + 1] !== '\n')) lineStarts.push(i + 1);
  }
  /** offset of the first non-blank character of each line */
  const code = lineStarts.map((at) => {
    while (source[at] === ' ' || source[at] === '\t') at++;
    return at;
  });
  const firstAfter = (positions: readonly number[], at: number) => {
    let lo = 0;
    let hi = positions.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (positions[mid]! > at) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };
  // Difference arrays over line numbers keep this linear for deep nesting.
  const depth = new Int32Array(lineStarts.length + 1);
  const frozen = new Int32Array(lineStarts.length + 1);
  /** Applies to the lines whose position (per `positions`) lies strictly between from and to. */
  const mark = (array: Int32Array, positions: readonly number[], from: number, to: number) => {
    const a = firstAfter(positions, from);
    const b = firstAfter(positions, to - 1);
    if (b > a) {
      array[a]!++;
      array[b]!--;
    }
  };
  walk(tree.root, (node) => {
    if (node.type === 'verbatim') mark(frozen, lineStarts, node.from, node.to);
    else if (node.type === 'environment') {
      if (!SAFE.has(node.name!)) mark(frozen, lineStarts, node.from, node.to);
      // the \end line belongs to the outer level
      else if (node.name !== 'document') mark(depth, code, node.from, node.closed ? node.contentTo! : node.to);
    } else if (node.type === 'group' || node.type === 'optional') mark(depth, code, node.from, node.contentTo!);
  });
  const edits: TextEdit[] = [];
  let level = 0;
  let skip = 0;
  for (let line = 0; line < lineStarts.length; line++) {
    level += depth[line]!;
    skip += frozen[line]!;
    if (skip > 0) continue;
    const from = lineStarts[line]!;
    const to = code[line]!;
    const next = source[to];
    if (next === undefined || next === '\n' || next === '\r') continue;
    if (level <= 0 && !/^\\(begin|end)\{/.test(source.slice(to, to + 7))) continue;
    const wanted = unit.repeat(Math.max(0, Math.min(level, 20)));
    if (source.slice(from, to) !== wanted) edits.push({ from, to, insert: wanted });
  }
  return edits;
}
