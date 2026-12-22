import { describe, expect, it } from 'vitest';
import {
  applyEdits, contentPackages, emptyTable, equationRowCore, insertionPoint, mathEquivalent, mergeCells, objectAt, parseEquation,
  parseFigure, parseTable, pasteCells, renderTable, replaceEquation, replaceFigure, replaceTable, setBorders, setCell,
  graphicsPaths, setColumnType, setEnvironment, splitLongtable, tableFromMatrix, visualObjects, type EquationModel, type FigureModel,
} from '../src';

const equation = (source: string): EquationModel => {
  const parsed = parseEquation(source);
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.model;
};
const figure = (source: string): FigureModel => {
  const parsed = parseFigure(source);
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.model;
};

describe('equation rows', () => {
  const source = '\\begin{align}\n  a &= 1 \\label{eq:a} \\\\[2pt] % keep\n  b &= 2 \\nonumber \\\\\n  c &= 3\n\\end{align}\n';

  it('rewrites only the row that changed', () => {
    const model = equation(source);
    const rows = model.rows.map((r, i) => (i === 2 ? { ...r, latex: 'c &= 4' } : r));
    expect(applyEdits(source, replaceEquation(source, model, { ...model, rows }))).toBe(source.replace('c &= 3', 'c &= 4'));
  });

  it('renames a row label without leaving the old one behind', () => {
    const model = equation(source);
    const rows = model.rows.map((r, i) => (i === 0 ? { ...r, label: 'eq:z' } : r));
    const next = applyEdits(source, replaceEquation(source, model, { ...model, rows }));
    expect(next).toContain('\\label{eq:z}');
    expect(next).not.toContain('eq:a');
  });

  it('numbers a row again by removing \\nonumber, also when rows are re-rendered', () => {
    const model = equation(source);
    const rows = model.rows.map((r, i) => (i === 1 ? { ...r, numbered: true } : r));
    expect(applyEdits(source, replaceEquation(source, model, { ...model, rows }))).not.toContain('nonumber');
    const fewer = rows.slice(0, 2);
    expect(applyEdits(source, replaceEquation(source, model, { ...model, rows: fewer }))).not.toContain('nonumber');
  });

  it('strips row metadata', () => {
    expect(equationRowCore('x \\label{a} \\notag')).toBe('x');
  });
});

describe('math equivalence', () => {
  it.each([
    ['x^{2}', 'x^2'], ['\\frac{1}{2}', '\\frac12'], ['a \\le b', 'a\\leq b'], ['a  +\n b % c', 'a+b'],
  ])('accepts %s as %s', (a, b) => expect(mathEquivalent(a, b)).toBe(true));
  it.each([['x^{10}', 'x^10'], ['\\text{a b}', '\\text{ab}'], ['\\myunknown{x}', 'x'], ['a', 'b']])(
    'rejects %s as %s', (a, b) => expect(mathEquivalent(a, b)).toBe(false),
  );
});

describe('visual objects', () => {
  const source = [
    '\\documentclass{article}', '\\begin{document}', 'Text $x$ here.', '\\begin{table}', '\\begin{tabular}{l}', '$y$', '\\end{tabular}', '\\end{table}',
    '\\begin{tabular}{w{c}{1cm}}', 'a', '\\end{tabular}', '% \\begin{figure} \\end{figure}', '\\end{document}', '',
  ].join('\n');

  it('finds outermost constructs and says which are unsupported', () => {
    expect(visualObjects(source).map((o) => [o.kind, o.display, o.supported])).toEqual([
      ['equation', false, true], ['table', true, true], ['table', true, false],
    ]);
    expect(objectAt(source, source.indexOf('$y$') + 1)?.kind).toBe('table');
    expect(objectAt(source, 0)).toBeNull();
  });

  it('never inserts into the preamble or inside another construct', () => {
    expect(insertionPoint(source, 0, true).moved).toBe('preamble');
    const inside = insertionPoint(source, source.indexOf('$y$'), true);
    expect(inside).toMatchObject({ moved: 'inside', at: source.indexOf('\\end{table}') + 11 });
    expect(insertionPoint(source, source.length, false).moved).toBe('end');
  });
});

describe('longtable view', () => {
  const source = '\\begin{longtable}{ll}\n  \\caption{Data}\\label{tab:d} \\\\\n  \\toprule\n  A & B \\\\\n  \\midrule\n  \\endfirsthead\n  \\toprule\n  A & B \\\\\n  \\midrule\n  \\endhead\n  1 & 2 \\\\\n  \\bottomrule\n\\end{longtable}';
  const parsed = () => {
    const result = parseTable(source);
    if (!result.ok) throw new Error(result.reason);
    return result.model;
  };

  it('shows caption and header once and writes nothing when nothing changed', () => {
    const view = splitLongtable(parsed());
    expect(view).toMatchObject({ caption: 'Data', label: 'tab:d' });
    expect(view.model.rows).toHaveLength(2);
    expect(replaceTable(source, parsed(), view.join(view.model, view.caption, view.label))).toEqual([]);
  });

  it('changes both copies of an edited header cell and nothing else', () => {
    const view = splitLongtable(parsed());
    const next = view.join(setCell(view.model, 0, 0, { content: 'X' }), view.caption, view.label);
    expect(applyEdits(source, replaceTable(source, parsed(), next))).toBe(source.replaceAll('A & B', 'X & B'));
  });

  it('repeats the header of a new table that has a caption', () => {
    let model = setEnvironment(tableFromMatrix([['H'], ['1']]), 'longtable');
    model.rows[1]!.rulesAbove.push({ kind: 'endhead' });
    const text = renderTable(splitLongtable(model).join(model, 'C', null));
    expect(text.match(/H/g)).toHaveLength(2);
    expect(text).toContain('\\endfirsthead');
    model = splitLongtable(model).join(model, null, null);
    expect(renderTable(model)).not.toContain('\\endfirsthead');
  });
});

describe('table editing', () => {
  const base = () => tableFromMatrix([['a', 'b', 'c'], ['1', '2', '3']]);

  it('pastes a block with merges, growing the table', () => {
    const block = mergeCells(tableFromMatrix([['x', 'y'], ['z', 'w']]), 0, 0, 0, 1);
    const next = pasteCells(base(), 1, 2, block);
    expect([next.rows.length, next.columns.length]).toEqual([3, 4]);
    expect(next.rows[1]!.cells[2]).toMatchObject({ colspan: 2, content: 'x y' });
    expect(next.rows[2]!.cells.map((c) => c.content)).toEqual(['', '', 'z', 'w']);
  });

  it('toggles borders around a selection', () => {
    const range = { r1: 1, c1: 1, r2: 1, c2: 1 };
    const plain = base();
    plain.rows.forEach((row) => (row.rulesAbove = []));
    plain.bottomRules = [];
    const boxed = setBorders(plain, range, 'all');
    expect(renderTable(boxed)).toContain('\\cline{2-2}');
    expect(boxed.vlines).toEqual([0, 1, 1, 0]);
    expect(setBorders(boxed, range, 'all').vlines).toEqual([0, 0, 0, 0]);
  });

  it('keeps environment and column types consistent', () => {
    const stretched = setColumnType(base(), 0, 'X');
    expect(stretched).toMatchObject({ env: 'tabularx', width: '\\linewidth' });
    expect(setEnvironment(stretched, 'tabular').columns[0]!.type).toBe('l');
    const decimal = setColumnType(base(), 0, 'S');
    expect(decimal.rows.map((r) => r.cells[0]!.content)).toEqual(['{a}', '1']);
  });

  it('knows the packages cell content needs', () => {
    expect(contentPackages('$\\mathbb{R}$ \\text{x} \\SI{1}{m}')).toEqual(['amsmath', 'amssymb', 'siunitx']);
    expect(emptyTable(1, 1).rows).toHaveLength(1);
  });
});

describe('figure spacing and order', () => {
  const source = '\\begin{figure}\n  \\centering\n  \\includegraphics{a}\n  \\hfill\n  \\includegraphics{b}\n  \\\\\n  \\includegraphics{c}\n  \\caption{C}\n\\end{figure}';

  it('keeps separators in place when items change places', () => {
    const model = figure(source);
    const [a, b, c] = model.items;
    const next = { ...model, items: [{ ...b!, breakAfter: false }, { ...a!, breakAfter: true }, { ...c!, breakAfter: false }] };
    expect(applyEdits(source, replaceFigure(source, model, next))).toBe(source.replace('{a}', '{tmp}').replace('{b}', '{a}').replace('{tmp}', '{b}'));
  });

  it('changes column and row spacing only', () => {
    const model = figure(source);
    const next = { ...model, gap: '\\quad', rowGap: '6pt' };
    expect(applyEdits(source, replaceFigure(source, model, next))).toBe(source.replace('\\hfill', '\\quad').replace('\\\\', '\\\\[6pt]'));
  });

  it('adds and removes right alignment', () => {
    const model = figure(source);
    const right = { ...model, centering: false, raggedLeft: true };
    const next = applyEdits(source, replaceFigure(source, model, right));
    expect(next).toContain('\\raggedleft');
    expect(figure(next).raggedLeft).toBe(true);
  });
});

/* Cases found by running parse and replace over the .tex and .sty files of TeX Live. */
describe('round trip against real-world sources', () => {
  const table = (source: string) => {
    const parsed = parseTable(source);
    if (!parsed.ok) throw new Error(parsed.reason);
    return parsed.model;
  };
  const edit = (source: string, row: number, column: number, content: string) => {
    const model = table(source);
    return applyEdits(source, replaceTable(source, model, setCell(model, row, column, { content })));
  };
  const tabular = (body: string, columns = 'cc') => `\\begin{tabular}{${columns}}${body}\\end{tabular}`;

  it('does not pad a cell written tight against its neighbours', () => {
    expect(edit(tabular('#1&#2', 'cc'), 0, 0, 'x')).toBe(tabular('x&#2'));
    expect(edit(tabular('#1', 'c'), 0, 0, 'x')).toBe(tabular('x', 'c'));
  });

  it('keeps a trailing control space', () => {
    const source = tabular('\n\\ \\\\\n', 'c');
    expect(table(source).rows[0]!.cells[0]!.content).toBe('\\ ');
    expect(edit(source, 0, 0, 'x')).toBe(tabular('\nx \\\\\n', 'c'));
  });

  it('leaves the layout around the content of a cell alone', () => {
    const source = tabular('\n\\cellcolor{red}\n\\centering old\n& b \\\\\n');
    expect(edit(source, 0, 0, 'new')).toBe(source.replace('\\centering old', 'new'));
  });

  it('writes a cell the row left out after its last one', () => {
    const source = tabular('\n  \\legend\n  \\\\ a & b \\\\\n');
    expect(edit(source, 0, 1, 'x')).toBe(source.replace('\\legend', '\\legend & x'));
    expect(edit(tabular('\\legend', 'ccc'), 0, 2, 'x')).toBe(tabular('\\legend & & x', 'ccc'));
  });

  it('does not glue new text onto a rule command', () => {
    const source = tabular('\\hline#1\\\\', 'c');
    expect(edit(source, 0, 0, 'x')).toBe(tabular('\\hline x\\\\', 'c'));
  });

  it('keeps the line break between the short and long caption', () => {
    const source = '\\begin{figure}\n  \\includegraphics{a}\n  \\caption[short]\n  {long}\n\\end{figure}';
    const parsed = parseFigure(source);
    if (!parsed.ok) throw new Error(parsed.reason);
    const next = { ...parsed.model, caption: 'longer', shortCaption: 'brief' };
    expect(applyEdits(source, replaceFigure(source, parsed.model, next)))
      .toBe(source.replace('short', 'brief').replace('{long}', '{longer}'));
  });

  it('leaves a \\label without braces (plain TeX) in the formula', () => {
    const source = '$$\\label[my-eq]\n  a = b \\eqmark\n$$';
    const parsed = parseEquation(source);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.model.label).toBeNull();
    const next = { ...parsed.model, body: `${parsed.model.body} + c` };
    expect(applyEdits(source, replaceEquation(source, parsed.model, next))).toBe(source.replace('\\eqmark', '\\eqmark + c'));
  });

  it('reads the last \\graphicspath, ignoring comments', () => {
    expect(graphicsPaths('% \\graphicspath{{no/}}\n\\graphicspath{{a/}}\n\\graphicspath{ {img/} {./b/} }')).toEqual(['img/', './b/']);
    expect(graphicsPaths('x')).toEqual([]);
  });
});
