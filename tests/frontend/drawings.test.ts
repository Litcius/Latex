import { ensurePackages, applyEdits, visualObjects } from '@litcius/latex-model';
import { describe, expect, it } from 'vitest';
import { addAxes, addNode, align, plainEdge } from '../../src/features/diagram/ops';
import { fromTikz, toTikz } from '../../src/features/diagram/tikz';
import type { Diagram } from '../../src/features/diagram/types';
import { histogram, readTable } from '../../src/features/plot/data';
import { generate, plotProblem, recognize } from '../../src/features/plot/pgf';
import { emptyConfig, newSeries, type PlotConfig } from '../../src/features/plot/types';
import { drawingEdits, locateDrawing, wrapDrawing } from '../../src/lib/drawn';

const table = readTable('time,speed,err\n1,2,0.1\n2,4,0.2\n3,9,0.3\n');
const config: PlotConfig = {
  ...emptyConfig(), source: { kind: 'file', path: 'data/run.csv' }, x: 'time',
  series: [{ ...newSeries('speed', 0), error: 'err' }], xlabel: 'Time', xunit: 's',
};

describe('plots', () => {
  it('links the data file and can be reopened', () => {
    const { code, packages } = generate(config, table, 'data/run.csv');
    expect(code).toContain('table[col sep=comma, x={time}, y={speed}, y error={err}] {data/run.csv};');
    expect(code).toContain('xlabel={Time (s)}');
    expect(code).not.toContain('2,4');
    expect(packages).toContain('pgfplots');
    expect(recognize(code)).toEqual({ config, edited: false });
    expect(recognize(code.replace('grid=major', 'grid=both'))).toMatchObject({ edited: true });
    expect(recognize(code.replace(/\n/g, '\n    '))).toMatchObject({ edited: false });
  });
  it('writes values only when asked, and computes histograms', () => {
    expect(generate(config, table, null).code).toContain('  2,4,0.2');
    expect(histogram([1, 2, 2, 3], 2)).toEqual({ edges: [1, 2, 3], counts: [1, 3] });
  });
  it('gives each legend entry to its own series when some have none', () => {
    const series = [{ ...newSeries('speed', 0), label: '' }, newSeries('err', 1)];
    const line: PlotConfig = { ...config, series };
    const { code } = generate(line, table, 'data/run.csv');
    expect(code.match(/forget plot/g)).toHaveLength(1);
    expect(code.match(/\\addlegendentry\{[^}]*\}/g)).toEqual(['\\addlegendentry{err}']);
    expect(recognize(code)).toEqual({ config: line, edited: false });
    // bars are then placed by hand, or the forgotten one would sit under its neighbour
    expect(generate({ ...line, type: 'bar' }, table, null).code.match(/bar shift=-?[\d.]+pt/g)).toHaveLength(2);
  });
  it('names what is wrong', () => {
    expect(plotProblem({ ...config, series: [newSeries('nope', 0)] }, table)).toMatch(/not numeric/);
    expect(plotProblem({ ...config, title: 'a}b' }, table)).toMatch(/unmatched/);
    expect(plotProblem(config, table)).toBeNull();
  });
});

describe('diagrams', () => {
  const two = (() => {
    const a = addNode({ nodes: [], edges: [] }, 'rounded');
    const b = addNode(a.diagram, 'diamond');
    const d: Diagram = addAxes({ ...b.diagram, edges: [{ ...plainEdge('n1', 'n2'), route: 'hv', label: { side: 'right', text: '$x_1 > 0$' } }] });
    return d;
  })();

  it('round-trips what it writes', () => {
    const { code, packages } = toTikz(two);
    expect(code).toContain('\\draw[->] (n1) -| node[right] {$x_1 > 0$} (n2);');
    expect(packages).toContain('tikzlibrary:shapes.geometric');
    expect(fromTikz(code)).toEqual(two);
  });
  it('says why hand-written code cannot be edited', () => {
    const wrap = (body: string) => fromTikz(`\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}`);
    expect(wrap('\\foreach \\i in {1,2} \\fill (\\i,0) circle (2pt);')).toEqual({ reason: expect.stringContaining('\\foreach') });
    expect(wrap('% note\n\\draw (0,0) -- (1,1);')).toEqual({ reason: expect.stringContaining('comments') });
    expect(wrap('\\draw[red] (0,0) -- (1,1);')).toEqual({ reason: expect.stringContaining('red') });
    expect(wrap('\\draw (0,0) -- (1,1) -- (2,0);')).toHaveProperty('reason');
    expect(wrap('\\node[draw, rectangle, minimum width=2cm, minimum height=1cm, thick] (a) at (0,0) {A};')).toHaveProperty('reason');
  });
  it('aligns', () => {
    const moved = align({ ...two, nodes: two.nodes.map((n, i) => ({ ...n, x: i })) }, new Set(['n1', 'n2']), 'center');
    expect(new Set(moved.nodes.map((n) => n.x)).size).toBe(1);
  });
});

describe('drawings in a document', () => {
  const plot = generate(config, table, 'data/run.csv').code;
  const figure = wrapDrawing(plot, 'Speed', 'fig:speed');
  const bare = toTikz({ nodes: [], edges: [plainEdge('a', 'b')] }).code;
  const doc = `\\documentclass{article}\n\\begin{document}\n${figure}\n\ntext\n\n${figure}\n\n${bare}\n\\end{document}\n`;

  it('are found as plots and diagrams', () => {
    const found = visualObjects(doc);
    expect(found.map((o) => o.kind)).toEqual(['plot', 'plot', 'diagram']);
    expect(doc.slice(found[2]!.from, found[2]!.to)).toBe(bare);
  });
  it('change only the drawing, caption and label', () => {
    const at = locateDrawing(figure);
    if ('reason' in at) throw new Error(at.reason);
    expect(recognize(at.code)).toMatchObject({ edited: false, config });
    expect(applyEdits(figure, drawingEdits(figure, 0, at, at.code, 'Speed', 'fig:speed'))).toBe(figure);
    expect(applyEdits(figure, drawingEdits(figure, 0, at, at.code, 'New', 'fig:speed'))).toBe(figure.replace('{Speed}', '{New}'));
  });
  it('add the preamble lines once', () => {
    const wanted = ['tikz', 'tikzlibrary:shapes.geometric', 'pgfplotscompat'];
    const once = applyEdits(doc, ensurePackages(doc, wanted));
    expect(once).toContain('\\usepackage{tikz}\n\\usetikzlibrary{shapes.geometric}\n\\pgfplotsset{compat=1.16}\n');
    expect(ensurePackages(once, wanted)).toEqual([]);
  });
});
