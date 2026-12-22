import { visualObjects } from '@litcius/latex-model';
import { strToU8, zipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import { build as buildEquation, load as loadEquation, withKind } from '../../src/features/equation/draft';
import { loadLibrary, saveLibrary } from '../../src/features/equation/library';
import { addItems, build as buildFigure, load as loadFigure } from '../../src/features/figure/draft';
import { addImage, documentGraphicsPaths, resolveImage, safeName, texPath } from '../../src/features/figure/files';
import { bpSize, cropFromTrim, readJpeg, trimFromCrop } from '../../src/features/figure/image';
import { clipboardTable, LATEX_TSV, tsvOf } from '../../src/features/table/data';
import { build as buildTable, load as loadTable } from '../../src/features/table/model';
import { LIMITS, openWorkbook } from '../../src/features/table/xlsx';
import { applyBuild, relocate } from '../../src/lib/builderApply';
import type { MemoryBackend } from '../../src/platform/memory';
import type { BuilderRequest } from '../../src/state/builder';
import { findDoc, getBuffer, openDocument } from '../../src/state/documents';
import { setupProject } from './helpers';

const main = '\\documentclass{article}\n\\begin{document}\n\\input{child}\n\\end{document}\n';
const child = 'Intro.\n\n\\begin{tabular}{l}\n  a \\\\\n\\end{tabular}\n';
let backend: MemoryBackend;

async function request(path: string, kind: BuilderRequest['kind'], edit = true): Promise<BuilderRequest> {
  const doc = (await openDocument(path))!;
  const text = getBuffer(doc.id)!.getText();
  const object = edit ? visualObjects(text).find((o) => o.kind === kind)! : null;
  return { kind, docId: doc.id, path, text, object, cursor: text.length, nonce: 1 };
}
const textOf = (path: string) => getBuffer(findDoc(path)!.id)!.getText();

beforeEach(async () => {
  backend = await setupProject({ 'main.tex': main, 'child.tex': child });
});

describe('applying a builder result', () => {
  it('adds packages to the root document when editing an included file', async () => {
    const r = await request('child.tex', 'table', false);
    const result = await applyBuild(r, { insert: '\\begin{tabular}{l}\n  \\toprule\n\\end{tabular}', block: true, packages: ['booktabs'] });
    expect(result.ok).toBe(true);
    expect(textOf('main.tex')).toContain('\\documentclass{article}\n\\usepackage{booktabs}\n');
    expect(textOf('child.tex')).not.toContain('usepackage');
  });

  it('relocates the object when text was added before it, and refuses when it changed', async () => {
    const r = await request('child.tex', 'table');
    const base = loadTable(r);
    if ('reason' in base) throw new Error(base.reason);
    const draft = structuredClone(base.draft);
    draft.model.rows[0]!.cells[0]!.content = 'b';
    const { output } = buildTable(r, base, draft);
    const buffer = getBuffer(r.docId)!;
    buffer.replaceAll(`New paragraph.\n${child}`);
    expect((await applyBuild(r, output!)).ok).toBe(true);
    expect(textOf('child.tex')).toBe(`New paragraph.\n${child.replace('  a ', '  b ')}`);
    buffer.replaceAll(child.replace('  a ', '  z '));
    const refused = await applyBuild(r, output!);
    expect(refused.ok).toBe(false);
    expect(textOf('child.tex')).toContain('  z ');
  });

  it('refuses an ambiguous or commented-out original', async () => {
    const r = await request('child.tex', 'table');
    const output = { edits: [{ from: r.object!.from, to: r.object!.from, insert: 'x' }], block: true, packages: [] };
    expect(relocate(r, `\n${child}${child}`, output)).toBeNull();
    expect(relocate(r, `\n% ${child.slice(child.indexOf('\\begin'))}`, output)).toBeNull();
  });

  it('writes nothing for an unmodified formula, table or figure', async () => {
    const text = '\\begin{align}\n a&=b\\\\ c &= d  \\label{x}\n\\end{align}\n\\[ \\weird{y} \\]\n\\begin{figure}\n\\includegraphics[ width = 3cm ]{a}\n\\end{figure}\n';
    backend.put('other.tex', text);
    const doc = (await openDocument('other.tex'))!;
    for (const object of visualObjects(text)) {
      const r: BuilderRequest = { kind: object.kind, docId: doc.id, path: 'other.tex', text, object, cursor: 0, nonce: 1 };
      const base = object.kind === 'figure' ? loadFigure(r) : loadEquation(r);
      if ('reason' in base) throw new Error(base.reason);
      const result = object.kind === 'figure' ? buildFigure(r, base as never, base.draft as never) : buildEquation(r, base as never, base.draft as never);
      expect(result.output!.edits).toEqual([]);
    }
  });
});

describe('equation drafts', () => {
  it('keeps labels when the environment changes', async () => {
    const source = '\\begin{equation}\n  \\label{eq:a}\n  x = 1\n\\end{equation}\n';
    backend.put('e.tex', source);
    const r = await request('e.tex', 'equation');
    const base = loadEquation(r);
    if ('reason' in base) throw new Error(base.reason);
    const aligned = buildEquation(r, base, withKind(base.draft, 'align'));
    expect(aligned.source).toBe('\\begin{align}\n  x = 1 \\label{eq:a}\n\\end{align}');
    const back = withKind(withKind(base.draft, 'align'), 'gather');
    expect(buildEquation(r, base, back).source).toContain('\\label{eq:a}');
  });
});

describe('project equation library', () => {
  it('is optional, tolerant and never overwrites a broken file', async () => {
    const empty = await loadLibrary('mem');
    expect(empty).toMatchObject({ equations: [], problem: null });
    await saveLibrary('mem', empty, [{ name: 'a', latex: 'x' }]);
    expect((await loadLibrary('mem')).equations).toHaveLength(1);
    backend.put('.litcius/equations.json', '{ not json');
    const broken = await loadLibrary('mem');
    expect(broken.problem).toBeTruthy();
    await expect(saveLibrary('mem', broken, [])).rejects.toThrow();
    backend.put('.litcius/equations.json', '{"extra":1,"equations":[{"name":1},{"name":"ok","latex":"y"}]}');
    const partial = await loadLibrary('mem');
    expect(partial.equations).toEqual([{ name: 'ok', latex: 'y' }]);
    await saveLibrary('mem', partial, partial.equations);
    expect(backend.files.get('.litcius/equations.json')).toContain('"extra": 1');
  });
});

describe('figures', () => {
  it('copies images under safe, unused names', async () => {
    expect(safeName('Mi gráfico (1).PNG')).toBe('Mi-grafico-1.png');
    const file = new File(['x'], 'plot.png');
    Object.defineProperty(file, 'arrayBuffer', { value: async () => new Uint8Array([1]).buffer });
    expect(await addImage('mem', file, '')).toBe('figures/plot.png');
    expect(await addImage('mem', file, '')).toBe('figures/plot-2.png');
    await expect(addImage('mem', new File(['x'], 'run.exe'), '')).rejects.toThrow();
    expect(texPath('doc/figures/a.png', 'doc')).toBe('figures/a.png');
    expect(resolveImage('../figures/a', 'doc', ['figures/a.png'])).toBe('figures/a.png');
  });

  it('turns a lone image into the first sub-figure', async () => {
    backend.put('f.tex', '\\begin{figure}\n  \\centering\n  \\includegraphics[width=0.5\\textwidth]{a}\n  \\caption{C}\n\\end{figure}\n');
    const r = await request('f.tex', 'figure');
    const base = loadFigure(r);
    if ('reason' in base) throw new Error(base.reason);
    const { source } = buildFigure(r, base, addItems(base.draft, ['b']));
    expect(source).toBe([
      '\\begin{figure}', '  \\centering', '  \\begin{subfigure}{0.48\\textwidth}', '    \\centering',
      '    \\includegraphics[width=\\linewidth]{a}', '  \\end{subfigure}', '  \\hfill', '  \\begin{subfigure}{0.48\\textwidth}',
      '    \\centering', '    \\includegraphics[width=\\linewidth]{b}', '  \\end{subfigure}', '  \\caption{C}', '\\end{figure}',
    ].join('\n'));
  });

  it('converts crops to bp using the image resolution', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 0, 144, 0, 144, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 100, 0, 200, 1, 1, 0x11, 0]);
    const info = readJpeg(jpeg)!;
    expect(info).toMatchObject({ width: 200, height: 100, dpiX: 144 });
    const size = bpSize(info);
    expect(size).toEqual({ width: 100, height: 50 });
    expect(trimFromCrop({ left: 0.1, bottom: 0.2, right: 0, top: 0 }, size)).toBe('10 10 0 0');
    expect(cropFromTrim('1in 0 0 0', size)!.left).toBeCloseTo(0.72);
    expect(cropFromTrim('1em 0 0 0', size)).toBeNull();
  });
});

describe('\\graphicspath', () => {
  const files = ['doc/img/plot.png', 'doc/shared.png', 'doc/img/shared.png', 'art/logo.pdf'];
  const dirs = ['img/', '../art/'];

  it('resolves images through the listed folders, the root folder first', () => {
    expect(resolveImage('plot', 'doc', files, dirs)).toBe('doc/img/plot.png');
    expect(resolveImage('logo.pdf', 'doc', files, dirs)).toBe('art/logo.pdf');
    expect(resolveImage('shared.png', 'doc', files, dirs)).toBe('doc/shared.png');
    expect(resolveImage('plot.png', 'doc', files)).toBeNull();
  });

  it('writes the short path unless another file would be picked up instead', () => {
    expect(texPath('doc/img/plot.png', 'doc', files, dirs)).toBe('plot.png');
    expect(texPath('art/logo.pdf', 'doc', files, dirs)).toBe('logo.pdf');
    expect(texPath('doc/img/shared.png', 'doc', files, dirs)).toBe('img/shared.png');
    expect(texPath('doc/img/plot.png', 'doc', files)).toBe('img/plot.png');
  });

  it('reads it from the preamble or a file the preamble inputs, ignoring comments', async () => {
    const read = async (path: string) => (path === 'setup.tex' ? '\\graphicspath{{a/}{b/}}' : null);
    const wrap = (preamble: string) => `\\documentclass{article}\n${preamble}\n\\begin{document}\nx\n\\end{document}\n`;
    expect(await documentGraphicsPaths('main.tex', wrap('% \\graphicspath{{no/}}\n\\graphicspath{ {img/} }'), '', read)).toEqual(['img/']);
    expect(await documentGraphicsPaths('main.tex', wrap('\\input{setup}'), '', read)).toEqual(['a/', 'b/']);
    expect(await documentGraphicsPaths('main.tex', wrap(''), '', read)).toEqual([]);
  });
});

describe('table data', () => {
  const clipboard = (data: Record<string, string>) => ({ getData: (type: string) => data[type] ?? '' });

  it('escapes spreadsheet text but not our own cells or a typed snippet', () => {
    expect(clipboardTable(clipboard({ 'text/plain': 'a_1\t5%\n' }))!.rows[0]!.cells.map((c) => c.content)).toEqual(['a\\_1', '5\\%']);
    const own = clipboardTable(clipboard({ [LATEX_TSV]: '$a_1$\tx' }))!;
    expect(tsvOf(own, { r1: 0, c1: 0, r2: 0, c2: 1 })).toBe('$a_1$\tx');
    const escaped = clipboardTable(clipboard({ 'text/plain': '5% a_1 & \\x' }))!;
    expect(tsvOf(escaped, { r1: 0, c1: 0, r2: 0, c2: 0 }, true)).toBe('5% a_1 & \\x');
    expect(clipboardTable(clipboard({ 'text/plain': '$x^2$' }))!.rows[0]!.cells[0]!.content).toBe('$x^2$');
    expect(() => clipboardTable(clipboard({ 'text/plain': 'a\n'.repeat(3000) }))).toThrow(/Too much data/);
  });

  it('refuses hostile workbooks', () => {
    const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const book = (sheet: string) => openWorkbook(zipSync({
      'xl/workbook.xml': strToU8(`<workbook ${ns}><sheets><sheet name="s"/></sheets></workbook>`),
      'xl/worksheets/sheet1.xml': strToU8(sheet),
    })).read(0);
    expect(book(`<worksheet ${ns}><sheetData><row r="1"><c r="B1"><v>2</v></c></row></sheetData></worksheet>`).rows).toEqual([['', '2']]);
    expect(() => book('<!DOCTYPE x [<!ENTITY a "b">]><worksheet/>')).toThrow(/document type/);
    expect(() => book(`<worksheet ${ns}><sheetData><row r="999999"><c r="ZZ999999"><v>1</v></c></row></sheetData></worksheet>`)).toThrow(/too large/);
    expect(() => openWorkbook(new Uint8Array(LIMITS.file + 1))).toThrow(/5 MB/);
    expect(() => openWorkbook(strToU8('not a zip'))).toThrow(/readable/);
    const bomb = zipSync({ 'xl/sharedStrings.xml': new Uint8Array(LIMITS.part + 1) });
    expect(() => openWorkbook(bomb)).toThrow(/too large/);
  });
});
