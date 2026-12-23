import { beforeEach, describe, expect, it } from 'vitest';
import { editFigure, renameLabel, resizeFigure, strengthen, undoLayout } from '../../src/features/layout/apply';
import { setCaption } from '../../src/features/layout/edit';
import { type MemoryBackend, memoryRev } from '../../src/platform/memory';
import type { LayoutMap, SyncRect } from '../../src/platform/types';
import { getBuffer, openDocument, saveAll } from '../../src/state/documents';
import { loadLayout, setLayoutMode, useLayout } from '../../src/state/layout';
import { useUi } from '../../src/state/ui';
import { setupProject } from './helpers';

const MAIN = `\\begin{figure}
  \\includegraphics[width=.4\\linewidth]{a}
  \\includegraphics[width=3cm]{b}
  \\caption{Two}\\label{fig:two}
\\end{figure}
`;
const OTHER = 'As in \\ref{fig:two}.\n';

const box = (x: number, width: number, page = 1): SyncRect => ({ page, x, y: 0, width, height: 50 });
const graphic = (name: string, line: number, rect: SyncRect) =>
  ({ file: 'main.tex', line, name, rect, lineWidth: 400, columnWidth: 400, textWidth: 400 });
const mapOf = (files: Record<string, string>, a = box(0, 160), b = box(200, 85)): LayoutMap => ({
  reason: null, pdfRev: 'p', files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, memoryRev(v)])),
  floats: [{ id: 1, env: 'figure', file: 'main.tex', beginLine: 1, endLine: 5, rotated: false, captions: [], boxes: [],
    graphics: [graphic('a', 2, a), graphic('b', 3, b)] }],
});

let backend: MemoryBackend;
const text = () => getBuffer(docId)!.getText();
let docId = 0;
const element = () => useLayout.getState().elements[0]!;
const toasts = () => useUi.getState().toasts.map((t) => t.text).join('\n');

beforeEach(async () => {
  backend = await setupProject({ 'main.tex': MAIN, 'other.tex': OTHER });
  docId = (await openDocument('main.tex'))!.id;
  useLayout.setState({ project: '', elements: [], past: [], future: [], notice: [], failed: false });
  setLayoutMode('edit');
  backend.layout = mapOf({ 'main.tex': MAIN, 'other.tex': OTHER });
  await loadLayout();
});

describe('writing a layout edit', () => {
  it('changes one picture of several, as one undo step', async () => {
    await resizeFigure(element(), 1, 2, 2);
    expect(text()).toBe(MAIN.replace('width=3cm', 'width=6cm'));
    expect(backend.files.get('main.tex')).toBe(text());
    getBuffer(docId)!.undo();
    expect(text()).toBe(MAIN);
  });

  it('does not grow a picture past its line', async () => {
    await resizeFigure(element(), 0, 9, 9);
    // 160 pt of a 400 pt line was .4
    expect(text()).toBe(MAIN.replace('.4\\linewidth', '\\linewidth'));
  });

  it('refuses when the disk or the buffer no longer holds the compiled text', async () => {
    const target = element();
    backend.files.set('main.tex', MAIN + '% elsewhere\n');
    await resizeFigure(target, 0, 2, 2);
    expect(toasts()).toContain('Nothing was modified');
    expect(text()).toBe(MAIN);
    backend.files.set('main.tex', MAIN);
    getBuffer(docId)!.applyEdits([{ from: 0, to: 0, insert: '\n' }]);
    await resizeFigure(target, 0, 2, 2);
    expect(text()).toBe('\n' + MAIN);
    expect(useLayout.getState().past).toEqual([]);
  });

  it('says what LaTeX did with the request', async () => {
    backend.buildResult = { log: 'LaTeX Warning: Float too large for page by 12.5pt on input line 5.' };
    const compiled = () => mapOf({ 'main.tex': backend.files.get('main.tex')!, 'other.tex': OTHER }, box(0, 100, 2), box(200, 85, 2));
    backend.call = ((original) => ((name: never, args: never) => {
      if (name === 'layoutMap') backend.layout = compiled();
      return original(name, args);
    }) as typeof backend.call)(backend.call.bind(backend));
    await resizeFigure(element(), 0, 2, 2);
    expect(useLayout.getState().notice).toEqual([
      'Requested width 320.0 pt; on the page it is 100.0 pt.',
      'The figure is too tall for the page by 12.5 pt.',
      'LaTeX moved the figure from page 1 to page 2.',
      'Floats go where they fit and where their placement options allow.',
    ]);
  });

  it('offers to revert after a failed compile', async () => {
    backend.buildResult = { status: 'failed' };
    const target = element();
    await editFigure(target, (now) => setCaption(now, { ...target, ...target.range! }, '\\bad'));
    expect(useLayout.getState().failed).toBe(true);
    backend.buildResult = {};
    await undoLayout();
    expect(backend.files.get('main.tex')).toBe(MAIN);
    expect(useLayout.getState()).toMatchObject({ failed: false, past: [] });
    expect(useLayout.getState().future).toHaveLength(1);
  });

  it('renames a label with its references, and will not undo over later changes', async () => {
    await renameLabel(element(), 'fig:pair');
    expect(backend.files.get('main.tex')).toContain('\\label{fig:pair}');
    expect(backend.files.get('other.tex')).toBe('As in \\ref{fig:pair}.\n');
    getBuffer(docId)!.applyEdits([{ from: 0, to: 0, insert: '%\n' }]);
    await undoLayout();
    expect(toasts()).toContain('was changed after this edit');
    expect(getBuffer((await openDocument('other.tex'))!.id)!.getText()).toContain('fig:pair');
  });

  it('insists on a place with [h!], [H] or a barrier, adding the package each needs', async () => {
    const whole = `\\documentclass{article}\n\\begin{document}\n${MAIN}After.\n\\end{document}\n`;
    backend.files.set('main.tex', whole);
    getBuffer(docId)!.replaceAll(whole);
    await saveAll();
    backend.layout = mapOf({ 'main.tex': whole, 'other.tex': OTHER });
    backend.layout.floats[0]!.beginLine = 3;
    backend.layout.floats[0]!.endLine = 7;
    backend.layout.floats[0]!.graphics.forEach((g) => (g.line += 2));
    await loadLayout();
    for (const [offer, expected] of [
      ['h!', ['\\begin{figure}[h!]']],
      ['H', ['\\usepackage{float}', '\\begin{figure}[H]']],
      ['barrier', ['\\usepackage{placeins}', '\\end{figure}\n\\FloatBarrier\n']],
    ] as const) {
      await strengthen(element(), offer);
      for (const part of expected) expect(backend.files.get('main.tex')).toContain(part);
      await undoLayout();
      expect(backend.files.get('main.tex')).toBe(whole);
      await loadLayout();
    }
  });
});
