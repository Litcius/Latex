import { describe, expect, it } from 'vitest';
import {
  applyEdits, deleteColumn, deleteRow, emptyTable, escapeLatex, gridErrors, headerRowCount, insertColumn, insertRow,
  mergeCells, moveColumn, moveRow, parseDelimited, parseTable, renderTable, replaceTable, requiredPackages, setAlign,
  setBackground, setBooktabs, setCell, setColumnWidth, setHeaderRows, splitCell, tableFromHtml, tableFromMatrix,
  TableError,
} from '../src';
import type { TableModel } from '../src';

const source = `Before.
\\begin{table}[htbp]
  \\centering
  \\small
  \\caption[short]{A caption}
  \\label{tab:a}
  \\begin{tabular}{@{}l|c p{3cm}@{}}
    \\toprule
    % header
    Name & \\multicolumn{2}{c}{Values} \\\\
    \\cmidrule(lr){2-3}
    \\multirow{2}{*}{\\textbf{A}} & 1 & \\cellcolor[gray]{0.9}x \\\\[2pt] % first
      & \\makecell[l]{a \\\\ b} & \\verb|&| \\\\
    \\bottomrule
  \\end{tabular}
\\end{table}
After.
`;

const parsed = (s = source): TableModel => {
  const result = parseTable(s);
  if (!result.ok) throw new Error(result.reason);
  return result.model;
};
/** The model without source bookkeeping, for comparing render and parse. */
const bare = (m: TableModel) => JSON.parse(JSON.stringify(m, (k, v: unknown) => (k === 'source' || k === 'src' || k === 'implicit' ? undefined : v)));
const apply = (next: TableModel, s = source) => applyEdits(s, replaceTable(s, parsed(s), next));

describe('parseTable', () => {
  it('reads structure, spans and attributes', () => {
    const m = parsed();
    expect(m.columns.map((c) => c.type)).toEqual(['l', 'c', 'p']);
    expect(m.vlines).toEqual([0, 1, 0, 0]);
    expect(m.float).toMatchObject({ placement: 'htbp', centering: true, caption: 'A caption', shortCaption: 'short', label: 'tab:a', captionPosition: 'top' });
    expect(m.rows[0]!.leading).toBe('% header');
    expect(m.rows[0]!.cells[1]).toMatchObject({ colspan: 2, content: 'Values', multiSpec: 'c' });
    expect(m.rows[1]!.cells[0]).toMatchObject({ rowspan: 2, bold: true, content: 'A' });
    expect(m.rows[1]!.cells[2]!.background).toEqual({ color: '0.9', model: 'gray' });
    expect(m.rows[1]).toMatchObject({ spacing: '2pt', trailing: '% first' });
    expect(m.rows[2]!.cells[0]!.covered).toBe(true);
    expect(m.rows[2]!.cells[1]).toMatchObject({ multiline: 'makecell', multilineAlign: 'l' });
    expect(m.rows[1]!.rulesAbove).toEqual([{ kind: 'cmidrule', trim: 'lr', start: 2, end: 3 }]);
    expect(gridErrors(m)).toEqual([]);
    expect(headerRowCount(m)).toBe(0);
    expect(requiredPackages(m).sort()).toEqual(['booktabs', 'colortbl', 'makecell', 'multirow', 'xcolor']);
  });

  it('renders something that parses to the same model', () => {
    const m = parsed();
    const again = parsed(renderTable(m));
    expect(bare(again)).toEqual(bare(m));
    expect(renderTable(again)).toBe(renderTable(m));
  });

  it('gives a reason instead of dropping unknown constructs', () => {
    for (const s of ['\\begin{tabular}{lD}a\\end{tabular}', '\\begin{tabular}{l}a&b\\end{tabular}', '\\begin{tabular}{l}$a\\end{tabular}',
      '\\begin{tabular}{l}a}\\end{tabular}', 'no table', '\\begin{tabular}{l}a']) {
      expect(parseTable(s)).toMatchObject({ ok: false });
    }
  });

  it('expands repeated columns and reads longtable heads', () => {
    const m = parsed('\\begin{longtable}{*{2}{|c}|}\n\\caption{x}\\\\\n\\hline\na&b\\\\\n\\hline\n\\endhead\nc&d\\tabularnewline[1ex]\n\\end{longtable}');
    expect(m.columns).toHaveLength(2);
    expect(m.vlines).toEqual([1, 1, 1]);
    expect(m.rows[2]!.rulesAbove.map((r) => r.kind)).toEqual(['hline', 'endhead']);
    expect(headerRowCount(m)).toBe(2);
    expect(m.rows[2]).toMatchObject({ newline: '\\tabularnewline', spacing: '1ex' });
    expect(bare(parsed(renderTable(m)))).toEqual(bare(m));
  });
});

describe('replaceTable', () => {
  it('produces no edits for an unmodified model', () => {
    expect(replaceTable(source, parsed(), parsed())).toEqual([]);
  });

  it('limits a cell change to that cell', () => {
    const edits = replaceTable(source, parsed(), setCell(parsed(), 1, 1, { content: '42' }));
    expect(edits).toEqual([{ from: source.indexOf('& 1 &') + 2, to: source.indexOf('& 1 &') + 3, insert: '42' }]);
  });

  it('fills an empty cell', () => {
    const s = '\\begin{tabular}{ccc}\na && \\\\\n\\end{tabular}';
    const out = apply(setCell(setCell(parsed(s), 0, 1, { content: 'b' }), 0, 2, { content: 'c' }), s);
    expect(bare(parsed(out)).rows[0].cells.map((c: { content: string }) => c.content)).toEqual(['a', 'b', 'c']);
  });

  it('edits caption, label and spec without touching extras', () => {
    const next = parsed();
    next.float!.caption = 'New';
    next.float!.label = null;
    next.columns[1]!.type = 'r';
    const out = apply(next);
    expect(out).toBe(source.replace('{A caption}', '{New}').replace('  \\label{tab:a}\n', '').replace('l|c p{3cm}', 'l|rp{3cm}'));
  });

  it('rewrites only the tabular on structural changes', () => {
    const out = apply(insertRow(parsed(), 3));
    expect(out.slice(0, out.indexOf('\\begin{tabular}'))).toBe(source.slice(0, source.indexOf('\\begin{tabular}')));
    expect(out.endsWith('\\end{table}\nAfter.\n')).toBe(true);
    expect(parsed(out).rows).toHaveLength(4);
    for (const kept of ['% header', '% first', '\\verb|&|', '\\\\[2pt]']) expect(out).toContain(kept);
  });

  it('adds and removes the float', () => {
    const s = 'x\n\\begin{tabular}{c}\na\n\\end{tabular}\ny';
    const next = parsed(s);
    next.float = { env: 'table', placement: 'h', centering: true, caption: 'C', shortCaption: null, label: 'l', captionPosition: 'bottom' };
    const out = apply(next, s);
    expect(out).toBe('x\n\\begin{table}[h]\n\\centering\n\\begin{tabular}{c}\na\n\\end{tabular}\n\\caption{C}\n\\label{l}\n\\end{table}\ny');
    const removed = parsed(out);
    removed.float = null;
    expect(apply(removed, out).replace(/\n+/g, '\n')).toBe(s);
  });

  it('refuses a stale model', () => {
    const m = parsed();
    expect(() => replaceTable(source.replace('Name', 'Nom'), m, m)).toThrow();
  });
});

describe('table operations', () => {
  const grid = () => tableFromMatrix([['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']]);
  const ok = (m: TableModel) => {
    expect(gridErrors(m)).toEqual([]);
    expect(bare(parsed(renderTable(m))).rows).toEqual(bare(m).rows);
    return m;
  };
  const text = (m: TableModel) => m.rows.map((r) => r.cells.map((c) => c.content));

  it('merges, grows around spans and splits', () => {
    const merged = ok(mergeCells(grid(), 1, 0, 2, 1));
    expect(merged.rows[1]!.cells[0]).toMatchObject({ content: 'd e g h', colspan: 2, rowspan: 2 });
    // the selection grows until it contains the whole merged block
    expect(ok(mergeCells(merged, 0, 1, 2, 2)).rows[0]!.cells[0]).toMatchObject({ colspan: 3, rowspan: 3 });
    const split = ok(splitCell(merged, 2, 1));
    expect(split.rows.map((r) => r.cells.length)).toEqual([3, 3, 3]);
  });

  it('inserts and deletes rows and columns through spans', () => {
    const merged = mergeCells(grid(), 1, 0, 2, 1);
    expect(ok(insertRow(merged, 2)).rows[1]!.cells[0]!.rowspan).toBe(3);
    expect(ok(insertColumn(merged, 1)).rows[1]!.cells[0]!.colspan).toBe(3);
    expect(ok(deleteColumn(merged, 0)).rows[1]!.cells[0]).toMatchObject({ colspan: 1, rowspan: 2 });
    expect(ok(deleteRow(merged, 1)).rows[1]!.cells[0]).toMatchObject({ content: 'd e g h', rowspan: 1 });
    expect(ok(deleteRow(merged, 2)).rows[1]!.cells[0]!.rowspan).toBe(1);
    ok(deleteRow(grid(), 0));
    ok(insertRow(grid(), 0));
  });

  it('moves rows and columns, refusing to tear spans', () => {
    expect(text(ok(moveRow(grid(), 2, 1)))[1]).toEqual(['g', 'h', 'i']);
    expect(text(ok(moveColumn(grid(), 0, 2)))[0]).toEqual(['b', 'c', 'a']);
    const merged = mergeCells(grid(), 1, 0, 2, 1);
    expect(() => moveRow(merged, 2, 0)).toThrow(TableError);
    expect(() => moveColumn(merged, 2, 1)).toThrow(TableError);
    ok(moveColumn(merged, 2, 0));
  });

  it('changes attributes', () => {
    let m = grid();
    m = setAlign(m, { column: 0 }, 'c');
    m = setAlign(m, { row: 1, column: 1 }, 'r');
    m = setBackground(m, { row: 0 }, { color: 'red!20' });
    m = setColumnWidth(m, 0, '2cm');
    m = setHeaderRows(m, 2);
    ok(m);
    expect(headerRowCount(m)).toBe(2);
    expect(m.columns[0]).toMatchObject({ type: 'p', width: '2cm', before: '>{\\centering\\arraybackslash}' });
    expect(setColumnWidth(m, 0, null).columns[0]).toMatchObject({ type: 'c', before: '' });
    expect(renderTable(setBooktabs(m, false))).toContain('\\hline');
    expect(setCell(m, 0, 0, { content: 'x \\\\ y' }).rows[0]!.cells[0]!.multiline).toBe('makecell');
    expect(() => setCell(m, 0, 0, { content: 'a & b' })).toThrow(TableError);
    expect(() => setCell(m, 0, 0, { content: '{' })).toThrow(TableError);
  });
});

describe('importers', () => {
  it('parses delimited text', () => {
    expect(parseDelimited('a,"b,""c""\nd",\r\n1,2,3\n')).toEqual([['a', 'b,"c"\nd', ''], ['1', '2', '3']]);
    expect(parseDelimited('a\tb,c\n')).toEqual([['a', 'b,c']]);
    expect(parseDelimited('')).toEqual([]);
  });

  it('escapes special characters and aligns numbers', () => {
    expect(escapeLatex('50% & #1 _x {y} \\ ~^$')).toBe(
      '50\\% \\& \\#1 \\_x \\{y\\} \\textbackslash{} \\textasciitilde{}\\textasciicircum{}\\$');
    const m = tableFromMatrix([['n', 'v'], ['a', '1.5'], ['b', '-2%']]);
    expect(m.columns.map((c) => c.type)).toEqual(['l', 'r']);
    expect(gridErrors(m)).toEqual([]);
  });

  it('reads HTML tables with spans and styles', () => {
    const m = tableFromHtml('<style>td{}</style><table><thead><tr><th colspan="2">A &amp; B</th><th>C</th></tr></thead>'
      + '<tr><td rowspan=2><b>x</b></td><td>y<script>bad()</script></td><td><em>z</em> w</td></tr><tr><td>1<br>2</td><td>&#x3b1;</td></tr></table>')!;
    expect(gridErrors(m)).toEqual([]);
    expect(m.rows[0]!.cells[0]).toMatchObject({ content: 'A \\& B', colspan: 2 });
    expect(m.rows[1]!.cells.map((c) => [c.content, c.rowspan, c.bold])).toEqual([['x', 2, true], ['y', 1, false], ['\\textit{z} w', 1, false]]);
    expect(m.rows[2]!.cells[1]!.content).toBe('1 \\\\ 2');
    expect(headerRowCount(m)).toBe(1);
    expect(tableFromHtml('<p>no</p>')).toBeNull();
    expect(emptyTable(2, 2).rows).toHaveLength(2);
  });
});
