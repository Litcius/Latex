import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { figureElements, sourceFigures } from '../../src/features/layout/model';
import { PageOverlay } from '../../src/features/layout/Overlay';
import { LayoutPanel } from '../../src/features/layout/Panel';
import { memoryRev } from '../../src/platform/memory';
import type { LayoutFloat, SyncRect } from '../../src/platform/types';
import { getBuffer, openDocument } from '../../src/state/documents';
import { setLayoutMode, useLayout } from '../../src/state/layout';
import { useResearch } from '../../src/state/research';
import { setupProject } from './helpers';

afterEach(cleanup);

const SOURCE = `\\newcommand{\\mine}{\\begin{figure}\\includegraphics{m}\\end{figure}}
% \\begin{figure}\\end{figure}
\\begin{figure}[ht]
  \\includegraphics[width=0.8\\linewidth]{red}
  \\caption{A red one}\\label{fig:red}
\\end{figure}
\\mine
\\begin{figure*}
  \\begin{subfigure}{.5\\linewidth}\\includegraphics{a}\\caption{Left}\\label{fig:a}\\end{subfigure}
  \\includegraphics{a}
  \\caption{Both}
\\end{figure*}
`;

const box = (x: number, y: number, page = 1): SyncRect => ({ page, x, y, width: 100, height: 50 });
const float = (beginLine: number, endLine: number, names: [string, number][], extra: Partial<LayoutFloat> = {}): LayoutFloat => ({
  id: beginLine, env: 'figure', file: 'main.tex', beginLine, endLine, rotated: false, captions: [],
  boxes: [{ page: 1, x: 0, y: 0, width: 400, height: 300 }],
  graphics: names.map(([name, line], i) => ({ file: 'main.tex', line, name, rect: box(i * 110, 10), lineWidth: 400, columnWidth: 400, textWidth: 400 })),
  ...extra,
});
const RED = float(3, 6, [['red', 4]]);
const MACRO = float(7, 7, [['m', 7]]);
const WIDE = float(8, 12, [['a', 9], ['a', 10]], { env: 'figure*' });
const map = (floats: LayoutFloat[], text = SOURCE) => figureElements(floats, new Map([['main.tex', text]]));

describe('matching boxes to the source', () => {
  it('reads figures with the parser, not those in comments or definitions', () => {
    expect(sourceFigures(SOURCE).map((f) => [f.line, f.endLine, f.env])).toEqual([[3, 6, 'figure'], [8, 12, 'figure*']]);
  });

  it('describes a figure and keeps the source range', () => {
    const [red] = map([RED]);
    expect(red).toMatchObject({
      id: 'figure:label:fig:red', reason: null, label: 'fig:red', placement: 'ht', caption: 'A red one',
      graphics: [{ path: 'red', width: '0.8\\linewidth' }],
    });
    expect(SOURCE.slice(red!.range!.from, red!.range!.to)).toMatch(/^\\begin\{figure\}\[ht\][\s\S]*\\end\{figure\}$/);
  });

  it('keeps ids across edits elsewhere and tells repeated pictures apart', () => {
    const [wide] = map([WIDE]);
    expect(wide!.graphics.map((g) => g.boxes[0]!.x)).toEqual([0, 110]);
    expect(wide!.id).toBe('figure:main.tex:a,a:0');
    const moved = 'New text.\n\n' + SOURCE;
    expect(map([float(10, 14, [['a', 11], ['a', 12]], { env: 'figure*' }), float(5, 8, [['red', 6]])], moved).map((e) => e.id).sort())
      .toEqual(['figure:label:fig:red', 'figure:main.tex:a,a:0']);
  });

  it('marks what it cannot match instead of guessing', () => {
    const reason = (floats: LayoutFloat[], text?: string) => map(floats, text).map((e) => e.reason);
    expect(reason([MACRO])).toEqual(['macro']);
    expect(map([MACRO])[0]!.range).toBeNull();
    expect(reason([float(3, 6, [['other', 4]])])).toEqual(['mismatch']);
    expect(reason([float(3, 6, [['red', 4], ['red', 4]])])).toEqual(['mismatch']);
    expect(reason([float(3, 6, [])])).toEqual(['mismatch']);
    expect(reason([RED, { ...RED, id: 99 }])).toEqual(['repeated', 'repeated']);
    expect(reason([{ ...RED, rotated: true }])).toEqual([]);
    expect(reason([RED], SOURCE.replace('\\includegraphics[width=0.8\\linewidth]{red}', '\\resizebox{1cm}{!}{\\includegraphics{red}}'))).toEqual(['transformed']);
    const outside = { ...RED, graphics: [{ ...RED.graphics[0]!, rect: box(900, 10) }] };
    expect(reason([outside])).toEqual(['mismatch']);
  });

  it('joins the slides of a beamer overlay', () => {
    const slide = (page: number) => ({ ...RED, id: page, boxes: [], graphics: [{ ...RED.graphics[0]!, rect: box(0, 0, page) }] });
    const [only, ...rest] = map([slide(1), slide(2)]);
    expect(rest).toEqual([]);
    expect(only!.boxes.map((b) => b.page)).toEqual([1, 2]);
  });
});

describe('Layout Edit mode', () => {
  async function setup() {
    const backend = await setupProject({ 'main.tex': SOURCE });
    backend.layout = { reason: null, pdfRev: 'r', files: { 'main.tex': memoryRev(SOURCE) }, floats: [RED, MACRO] };
    setLayoutMode('edit');
    render(<><PageOverlay page={1} scale={2} /><LayoutPanel /></>);
    await screen.findByText('Figures found: 2');
    return backend;
  }

  it('selects an outline and shows where it comes from', async () => {
    await setup();
    const outline = screen.getByRole('button', { name: 'Figure fig:red, main.tex line 3' });
    expect(outline.style.width).toBe('800px');
    fireEvent.click(outline);
    expect(outline.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('red: 0.8\\linewidth')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'main.tex:3' })).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'Figure' }), { target: { value: useLayout.getState().elements[1]!.id } });
    expect(screen.getByText(/produced by a macro/)).toBeTruthy();
  });

  it('turns stale as soon as the file changes', async () => {
    await setup();
    await act(async () => {
      const doc = await openDocument('main.tex');
      getBuffer(doc!.id)!.applyEdits([{ from: 0, to: 0, insert: 'x' }]);
    });
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/source changed/));
    expect(screen.getByRole('button', { name: /fig:red/ }).className).toContain('is-stale');
  });

  it('names the research artifact a linked figure comes from', async () => {
    const backend = await setup();
    useResearch.setState({ status: { workspace: { access: 'granted' }, artifacts: [{ artifactId: 'a1', name: 'Fit plot' }] } as never });
    const call = backend.call.bind(backend);
    vi.spyOn(backend, 'call').mockImplementation(((name: never, args: never) =>
      name === 'researchLocate' ? Promise.resolve({ artifactId: 'a1' }) : call(name, args)) as never);
    fireEvent.click(screen.getByRole('button', { name: /fig:red/ }));
    await screen.findByRole('button', { name: 'Fit plot' });
    useResearch.setState({ status: null });
  });

  it('says why there is nothing to edit', async () => {
    const backend = await setupProject({ 'main.tex': SOURCE });
    backend.layout = { reason: 'differs', pdfRev: null, files: {}, floats: [] };
    render(<LayoutPanel />);
    await screen.findByText(/laid out differently/);
  });
});
