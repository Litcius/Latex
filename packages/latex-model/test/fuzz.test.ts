import { describe, expect, it } from 'vitest';
import {
  applyEdits, blocks, checkProject, deleteBlock, deleteColumn, deleteRow, documentStats, duplicateBlock,
  emptyTable, ensurePackages, formatLatex, gridErrors, index, insertBlock, insertColumn, insertRow, mergeCells,
  moveBlock, moveColumn, moveRow, outline, parse, parseBib, parseEquation, parseFigure, parseTable, print,
  renderTable, reparse, replaceEquation, replaceFigure, replaceTable, setBooktabs, setCell, setHeaderRows,
  splitCell, TableError, walk, tableFromHtml, parseDelimited,
} from '../src';
import type { SyntaxTree, TableModel, TextEdit } from '../src';

/** mulberry32 */
function random(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  return { int, pick: <T>(list: readonly T[]): T => list[int(list.length)]!, chance: (p: number) => next() < p };
}
type Random = ReturnType<typeof random>;

const TOKENS = [
  'a', 'b c', ' ', ' ', '\n', '\n', '\n\n', '\r\n', '{', '}', '{', '}', '[', ']', '$', '$$', '\\[', '\\]', '\\(', '\\)', '%', '% c\n',
  '\\%', '\\\\', '\\', '&', '*', '#', '_', 'é', '😀', '\\verb|', '|', '\\begin{x}', '\\end{x}', '\\begin{document}', '\\end{document}',
  '\\begin{itemize}', '\\end{itemize}', '\\item', '\\begin{equation}', '\\end{equation}', '\\begin{align}', '\\end{align}',
  '\\begin{figure}', '\\end{figure}', '\\begin{table}', '\\end{table}', '\\begin{tabular}{cc}', '\\end{tabular}',
  '\\begin{verbatim}', '\\end{verbatim}', '\\section', '\\label', '{k}', '\\ref', '\\cite', '\\caption', '\\includegraphics',
  '\\newcommand', '\\def', '\\url', '\\href', '\\lstinline', '\\mintinline', '\\multicolumn', '\\multirow', '{2}', '\\hline',
  '\\toprule', '\\cmidrule', '\\makeatletter', '\\a@b', '\\begin', '\\end', '\\documentclass{a}', '\\usepackage', '\\input ',
  '\\makecell', '\\textbf', '\\subfloat', '\\centering', '\\nonumber',
];

const soup = (r: Random, max = 40) => Array.from({ length: r.int(max) }, () => r.pick(TOKENS)).join('');

/** Ranges must be ordered, nested and in bounds. */
function checkTree(tree: SyntaxTree) {
  walk(tree.root, (node) => {
    let pos = node.from;
    for (const child of node.children ?? []) {
      if (child.from < pos || child.to < child.from || child.to > node.to) throw new Error(`bad range ${child.type} in ${JSON.stringify(tree.source)}`);
      pos = child.to;
    }
    if (node.contentFrom !== undefined && !(node.from <= node.contentFrom && node.contentFrom <= node.contentTo! && node.contentTo! <= node.to)) {
      throw new Error(`bad content range ${node.type} in ${JSON.stringify(tree.source)}`);
    }
  });
}

/** `expect` with the failing input in the message, evaluated only on failure. */
const must = (condition: boolean, label: string, input: string) => {
  if (!condition) throw new Error(`${label}: ${JSON.stringify(input)}`);
};
/** Runs `fn`, reporting the input when it throws. */
const guard = (input: string, fn: () => void) => {
  try {
    fn();
  } catch (error) {
    throw new Error(`${(error as Error).stack}\ninput: ${JSON.stringify(input)}`, { cause: error });
  }
};

const apply = (s: string, edits: TextEdit[]) => applyEdits(s, edits);

describe('fuzz: source', { timeout: 180_000 }, () => {
  it('parses, prints, blocks and indexes any token soup', () => {
    const r = random(1);
    for (let n = 0; n < 5000; n++) {
      const s = soup(r);
      guard(s, () => {
        const tree = parse(s);
        must(print(tree) === s, 'print', s);
        checkTree(tree);
        const list = blocks(tree);
        must(list.map((b) => s.slice(b.from, b.to)).join('') === s, 'cover', s);
        let pos = 0;
        for (const b of list) {
          must(b.from === pos && b.from <= b.contentFrom && b.contentFrom <= b.contentTo && b.contentTo <= b.to, 'block ranges', s);
          pos = b.to;
        }
        outline(tree);
        index(tree, 'f');
        documentStats(s);
        parseBib(s);
        tableFromHtml(s);
        parseDelimited(s);
        checkProject([{ path: 'a.tex', text: s }], { assets: [] });
        const formatted = apply(s, formatLatex(s));
        const strip = (x: string) => x.replace(/(^|\r\n|\r|\n)[ \t]+/g, '$1');
        must(strip(formatted) === strip(s), 'format only touches indentation', s);
        must(apply(formatted, formatLatex(formatted)) === formatted, 'format is idempotent', s);
        apply(s, ensurePackages(s, ['amsmath']));
      });
    }
  });

  it('reparses like a full parse', () => {
    const r = random(2);
    for (let n = 0; n < 4000; n++) {
      const s = soup(r);
      const from = r.int(s.length + 1);
      const to = Math.min(s.length, from + (r.chance(0.6) ? 0 : r.int(5)));
      const insert = r.chance(0.7) ? r.pick(['q', 'zz', '', '1', '.', '|', 'é']) : r.pick(TOKENS);
      const next = s.slice(0, from) + insert + s.slice(to);
      expect(reparse(parse(s), next, [{ from, to, insert }]), JSON.stringify([s, from, to, insert])).toEqual(parse(next));
    }
  });

  it('keeps unrelated bytes through block operations', () => {
    const r = random(3);
    const parts = ['Para text.', '\\section{S}\\label{s}', '% note\nText % end', '\\begin{itemize}\n\\item x\n\\end{itemize}',
      '\\[\n a \n\\]', '\\begin{verbatim}\n\n % }\n\\end{verbatim}', '\\maketitle', '% lonely', 'x {y\n z}'];
    for (let n = 0; n < 1500; n++) {
      const eol = r.chance(0.3) ? '\r\n' : '\n';
      const body = Array.from({ length: r.int(6) }, () => r.pick(parts) + r.pick(['\n', '\n\n', '\n\n\n'])).join('');
      const wrapped = r.chance(0.5);
      const s = (wrapped ? `\\documentclass{a}\n\\begin{document}\n${body}\\end{document}\n` : body).replace(/\n/g, eol);
      guard(s, () => {
        const list = blocks(s);
        const movable = list.map((_, i) => i).filter((i) => !['preamble', 'end', 'blank'].includes(list[i]!.id));
        const insertedAt = r.int(list.length + 1);
        const inserted = apply(s, insertBlock(s, insertedAt, 'NEW'));
        must(inserted.includes('NEW') && blocks(inserted).some((b) => inserted.slice(b.contentFrom, b.contentTo).includes('NEW')), 'insert', s);
        if (!movable.length) return;
        const i = r.pick(movable);
        const block = list[i]!;
        const chunk = s.slice(block.from, block.contentTo);
        for (const edits of [moveBlock(s, i, r.pick(movable)), duplicateBlock(s, i), deleteBlock(s, i)]) {
          const out = apply(s, edits);
          if (wrapped) {
            must(out.startsWith(s.slice(0, s.indexOf('\\begin{document}') + 16)), 'preamble kept', s);
            must(out.endsWith(`\\end{document}${eol}`), 'end kept', s);
          }
        }
        const moved = apply(s, moveBlock(s, i, r.pick(movable)));
        must(moved.includes(chunk), 'moved chunk intact', s);
        for (const b of list) must(b.id === block.id || moved.includes(s.slice(b.contentFrom, b.contentTo)), 'others intact', s);
        must(!wrapped || /\\end\{document\}/.test(moved.split(/\r?\n/).map((l) => l.replace(/(?<!\\)%.*$/, '')).join('\n')), 'end not commented', s);
      });
    }
  });

  it('round-trips equations and figures found in soups', () => {
    const r = random(4);
    for (let n = 0; n < 4000; n++) {
      const s = soup(r, 25);
      guard(s, () => {
        const e = parseEquation(s);
        if (e.ok) {
          must(replaceEquation(s, e.model, e.model).length === 0, 'equation no-op', s);
          apply(s, replaceEquation(s, e.model, { ...e.model, body: 'z', label: 'n' }));
          apply(s, replaceEquation(s, e.model, { ...e.model, starred: !e.model.starred, label: null }));
        }
        const f = parseFigure(s);
        if (f.ok) {
          must(replaceFigure(s, f.model, f.model).length === 0, 'figure no-op', s);
          const next = { ...f.model, caption: 'c', label: null, items: [...f.model.items].reverse().slice(0, 2), placement: 'h' };
          const out = apply(s, replaceFigure(s, f.model, next));
          const src = f.model.source!;
          must(out.startsWith(s.slice(0, src.from)) && out.endsWith(s.slice(src.to)), 'outside figure', s);
        }
      });
    }
  });
});

const CELLS = ['', 'a', 'x y', '1.5', '\\&', '$a_1$', '\\verb|&|', '\\textbf{b} c', 'é 😀', '{[}', '[x]', '*', 'p \\\\ q', 'z % c', '\\multicolumn'];

function randomOp(r: Random, m: TableModel): TableModel {
  const row = () => r.int(m.rows.length);
  const col = () => r.int(m.columns.length);
  switch (r.int(12)) {
    case 0: return insertRow(m, r.int(m.rows.length + 1));
    case 1: return deleteRow(m, row());
    case 2: return moveRow(m, row(), row());
    case 3: return insertColumn(m, r.int(m.columns.length + 1));
    case 4: return deleteColumn(m, col());
    case 5: return moveColumn(m, col(), col());
    case 6: return mergeCells(m, row(), col(), row(), col());
    case 7: return splitCell(m, row(), col());
    case 8: return setHeaderRows(m, row());
    case 9: return setBooktabs(m, r.chance(0.5));
    default: return setCell(m, row(), col(), { content: r.pick(CELLS), bold: r.chance(0.2), background: r.chance(0.1) ? { color: 'red' } : null });
  }
}

const bare = (m: TableModel) => JSON.stringify(m.rows.map((row) => ({
  ...row, leading: '', trailing: '',
  cells: row.cells.map((c) => ({ ...c, src: undefined, implicit: undefined })),
})));

describe('fuzz: tables', { timeout: 180_000 }, () => {
  it('keeps the grid valid and rewrites only the table', () => {
    const r = random(5);
    for (let n = 0; n < 600; n++) {
      let model = emptyTable(1 + r.int(4), 1 + r.int(4), r.pick(['tabular', 'longtable', 'tabularx'] as const));
      let s = `pre %x\n${renderTable(model)}\npost`;
      for (let step = 0; step < 10; step++) {
        const before = s;
        guard(before, () => {
          const parsed = parseTable(s);
          if (!parsed.ok) throw new Error(parsed.reason);
          let next: TableModel;
          try {
            next = randomOp(r, parsed.model);
          } catch (error) {
            if (error instanceof TableError) return;
            throw error;
          }
          must(gridErrors(next).length === 0, `grid ${gridErrors(next).join()}`, s);
          s = apply(s, replaceTable(s, parsed.model, next));
          must(s.startsWith('pre %x\n') && s.endsWith('\npost'), 'outside bytes', s);
          const again = parseTable(s);
          if (!again.ok) throw new Error(`${again.reason}\noutput: ${JSON.stringify(s)}`);
          must(gridErrors(again.model).length === 0, 'reparsed grid', s);
          must(bare(again.model) === bare(next), `model survives ${bare(again.model)} / ${bare(next)}`, s);
          must(replaceTable(s, again.model, again.model).length === 0, 'no-op', s);
          model = again.model;
          const once = renderTable(model);
          const twice = parseTable(once);
          must(twice.ok && renderTable(twice.model) === once, 'render is stable', once);
        });
      }
    }
  });

  it('parses soups inside a tabular without losing content', () => {
    const r = random(6);
    const pieces = ['a', ' ', '&', '&', '\\\\', '\\\\', '\n', '% c\n', '\\hline', '{', '}', '$', '\\multicolumn{2}{c}{m}',
      '\\multirow{2}{*}{r}', '\\textbf{x}', '[1pt]', '*', '\\cline{1-2}', '\\rowcolor{red}', '\\cellcolor{blue}', '\\makecell{a\\\\b}', '\\endhead'];
    let accepted = 0;
    for (let n = 0; n < 5000; n++) {
      const s = `\\begin{tabular}{ccc}${Array.from({ length: r.int(14) }, () => r.pick(pieces)).join('')}\\end{tabular}`;
      guard(s, () => {
        const p = parseTable(s);
        if (!p.ok) return;
        accepted++;
        must(replaceTable(s, p.model, p.model).length === 0, 'no-op', s);
        const out = renderTable(p.model);
        const again = parseTable(out);
        must(again.ok, `rendered output parses ${out}`, s);
        const essence = (x: string) => x.replace(/%[^\n]*|\s|\{\}|[&]|\\\\(\*)?/g, '').split('').sort().join('');
        must(essence(out) === essence(s), `nothing dropped: ${out}`, s);
        if (again.ok) must(renderTable(again.model) === out, `stable ${out}`, s);
      });
    }
    expect(accepted).toBeGreaterThan(1000);
  });
});
