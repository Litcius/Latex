/// <reference types="node" />
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyEdits, emptyGraphicsOptions, emptyTable, ensurePackages, insertColumn, insertRow, mergeCells, parseTable,
  renderEquation, renderFigure, renderTable, requiredFigurePackages, requiredPackages, setBackground, setCell,
  setColumnWidth, setHeaderRows, splitCell, tableFromHtml, tableFromMatrix,
} from '../src';
import type { FigureItem, FigureModel, TableModel } from '../src';

const available = spawnSync('pdflatex', ['--version']).status === 0;
const required = process.env.LITCIUS_REQUIRE_TEX === '1';

function compile(body: string[], packages: string[]): void {
  const head = '\\documentclass{article}\n\\usepackage[demo]{graphicx}\n\\begin{document}\n';
  let source = `${head}${body.join('\n\n')}\n\\end{document}\n`;
  source = applyEdits(source, ensurePackages(source, packages));
  const dir = mkdtempSync(join(tmpdir(), 'litcius-tex-'));
  try {
    writeFileSync(join(dir, 'main.tex'), source);
    const result = spawnSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', 'main.tex'], {
      cwd: dir, encoding: 'utf8', timeout: 45000,
    });
    if (result.status !== 0) {
      const log = readFileSync(join(dir, 'main.log'), 'utf8');
      const at = log.indexOf('\n!');
      throw new Error(`pdflatex failed:\n${log.slice(Math.max(0, at), at + 800)}\n${source}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const tables = (): TableModel[] => {
  let merged = tableFromMatrix([['Name', 'A & B', '50%'], ['x_1', '{2}', '~3'], ['#', '$4', '^\\']]);
  merged = mergeCells(merged, 1, 0, 2, 1);
  merged = setBackground(merged, { row: 0 }, { color: 'red!20' });
  merged = setCell(merged, 1, 2, { content: 'two \\\\ lines', bold: true });
  merged = insertRow(insertColumn(merged, 1), 2);

  let wide = emptyTable(3, 3, 'tabularx');
  wide = setCell(wide, 0, 0, { content: '[opt] % comment', italic: true });
  wide = setCell(wide, 1, 0, { content: '*star', background: { color: '0.8', model: 'gray' } });
  wide = setColumnWidth(wide, 1, '3cm');
  wide = mergeCells(wide, 0, 1, 0, 2);
  wide.float = { env: 'table', placement: 'ht', centering: true, caption: 'A table', shortCaption: 'T', label: 'tab:w', captionPosition: 'top' };

  let long = tableFromMatrix([['h1', 'h2'], ['a', '1'], ['b', '2']]);
  long = setHeaderRows({ ...long, env: 'longtable' }, 1);

  const html = tableFromHtml('<table><tr><th colspan=2>H &amp; 100%</th></tr><tr><td rowspan=2>a<br>b</td><td>c_d</td></tr><tr><td>&lt;e&gt;</td></tr></table>')!;
  return [merged, splitCell(merged, 1, 0), wide, long, html, emptyTable(1, 1)];
};

const item = (kind: FigureItem['kind'], path: string): FigureItem => ({
  kind, path,
  options: { ...emptyGraphicsOptions(), width: { factor: 0.4, of: 'textwidth' }, keepaspectratio: true, height: '2cm' },
  width: kind === 'subfigure' ? '0.45\\textwidth' : null,
  caption: kind === 'image' ? null : `Sub ${path}`,
  label: kind === 'image' ? null : `fig:${path}`,
  breakAfter: false,
});
const figure = (items: FigureItem[]): FigureModel => ({
  env: 'figure', placement: 'ht', centering: true, items, caption: 'A figure', shortCaption: null, label: 'fig:all', captionPosition: 'bottom',
});

describe.skipIf(!available && !required)(`generated LaTeX compiles with pdflatex${available ? '' : ' (pdflatex not found)'}`, () => {
  it('compiles tables, equations and subfigures', () => {
    const list = tables();
    for (const model of list) {
      const parsed = parseTable(renderTable(model));
      expect(parsed.ok, parsed.ok ? '' : parsed.reason).toBe(true);
    }
    const base = { starred: false, delimiters: 'env' as const, label: null, rows: [], extra: '' };
    const equations = [
      renderEquation({ ...base, env: 'equation', body: 'a = b % why', label: 'eq:1' }),
      renderEquation({ ...base, env: 'align', body: 'a &= b \\\\\nc &= d' }),
      renderEquation({ ...base, env: 'gather', starred: true, body: 'x' }),
      renderEquation({ ...base, env: 'alignat', extra: '2', body: 'a &= b &\\quad c &= d' }),
      renderEquation({ ...base, env: '', delimiters: '\\[', body: 'y' }),
      `Inline ${renderEquation({ ...base, env: '', delimiters: '$', body: 'z' })}.`,
    ];
    const fig = figure([item('subfigure', 'a'), { ...item('subfigure', 'b'), breakAfter: true }, item('image', 'c')]);
    compile(
      [...list.map((m) => renderTable(m)), ...equations, renderFigure(fig)],
      [...list.flatMap(requiredPackages), ...requiredFigurePackages(fig), 'amsmath'],
    );
  }, 60000);

  it('compiles subfloat figures', () => {
    const fig = figure([item('subfloat', 'a'), item('subfloat', 'b')]);
    compile([renderFigure(fig)], requiredFigurePackages(fig));
  }, 60000);
});

if (!available && !required) console.warn('pdflatex not found: TeX compilation tests skipped (set LITCIUS_REQUIRE_TEX=1 to fail instead)');
