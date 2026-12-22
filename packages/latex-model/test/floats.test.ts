import { describe, expect, it } from 'vitest';
import {
  applyEdits, parseEquation, parseFigure, renderEquation, renderFigure, replaceEquation, replaceFigure,
  requiredFigurePackages,
} from '../src';
import type { EquationModel, FigureModel } from '../src';

const eq = (s: string): EquationModel => {
  const r = parseEquation(s);
  if (!r.ok) throw new Error(r.reason);
  return r.model;
};
const editEq = (s: string, change: (m: EquationModel) => void) => {
  const next = eq(s);
  change(next);
  return applyEdits(s, replaceEquation(s, eq(s), next));
};

describe('equations', () => {
  it.each(['$a$', '$$a$$', '\\(a\\)', '\\[ a \\]', '\\begin{equation*}a\\end{equation*}', '\\begin{align}a&=b\\end{align}'])(
    'leaves %s unchanged', (s) => {
      expect(replaceEquation(s, eq(s), eq(s))).toEqual([]);
      expect(eq(renderEquation(eq(s))).body).toBe(eq(s).body);
    });

  const single = 'x\n\\begin{equation}\n  E = mc^2\n  \\label{eq:e}\n\\end{equation}\ny';

  it('separates body and label', () => {
    expect(eq(single)).toMatchObject({ env: 'equation', starred: false, body: 'E = mc^2', label: 'eq:e' });
    expect(editEq(single, (m) => (m.body = 'E = 0'))).toBe(single.replace('E = mc^2', 'E = 0'));
    expect(editEq(single, (m) => (m.label = 'eq:f'))).toBe(single.replace('eq:e', 'eq:f'));
    expect(editEq(single, (m) => (m.label = null))).toBe(single.replace('  \\label{eq:e}\n', ''));
    expect(editEq('\\begin{equation}\n  a\n\\end{equation}', (m) => (m.label = 'n')))
      .toBe('\\begin{equation}\n  a\n  \\label{n}\n\\end{equation}');
  });

  it('toggles numbering and converts delimiters', () => {
    expect(editEq(single, (m) => (m.starred = true))).toBe(single.replace(/equation\}/g, 'equation*}'));
    expect(editEq('\\[a\\]', (m) => { m.delimiters = 'env'; m.env = 'equation'; })).toBe('\\begin{equation}\n  a\n\\end{equation}');
  });

  it('splits align rows', () => {
    const s = '\\begin{align}\n  a &= 1 \\label{x} \\\\\n  b &= \\begin{cases} 1 \\\\ 2 \\end{cases} \\nonumber \\\\\n\\end{align}';
    const m = eq(s);
    expect(m.rows.map((r) => [r.label, r.numbered])).toEqual([['x', true], [null, false]]);
    const out = editEq(s, (n) => (n.rows[0]!.latex = 'a &= 2 \\label{x}'));
    expect(eq(out).rows.map((r) => r.latex)).toEqual(['a &= 2 \\label{x}', m.rows[1]!.latex]);
  });

  it('reads alignat and eqnarray and reports failures', () => {
    expect(eq('\\begin{alignat}{2}a\\end{alignat}')).toMatchObject({ extra: '2', body: 'a' });
    expect(eq('\\begin{eqnarray*}a\\end{eqnarray*}').env).toBe('eqnarray');
    expect(parseEquation('$a')).toMatchObject({ ok: false });
    expect(parseEquation('text')).toMatchObject({ ok: false });
  });
});

const source = `\\begin{figure*}[t]
  \\centering
  \\begin{subfigure}[b]{0.45\\textwidth}
    \\centering
    \\includegraphics[width=\\linewidth,custom=1, trim={1 2 3 4},clip]{a}
    \\caption{First}
    \\label{f:a}
  \\end{subfigure}
  \\hfill
  \\includegraphics[width=.5\\columnwidth]{b} % keep
  \\vspace{1em}
  \\caption{Both}
  \\label{f}
\\end{figure*}`;

const fig = (s = source): FigureModel => {
  const r = parseFigure(s);
  if (!r.ok) throw new Error(r.reason);
  return r.model;
};
const editFig = (change: (m: FigureModel) => void, s = source) => {
  const next = fig(s);
  change(next);
  return applyEdits(s, replaceFigure(s, fig(s), next));
};

describe('figures', () => {
  it('reads items, options and captions', () => {
    const m = fig();
    expect(m).toMatchObject({ env: 'figure*', placement: 't', centering: true, caption: 'Both', label: 'f', captionPosition: 'bottom' });
    expect(m.items.map((i) => [i.kind, i.path, i.width, i.caption, i.label])).toEqual(
      [['subfigure', 'a', '0.45\\textwidth', 'First', 'f:a'], ['image', 'b', null, null, null]]);
    expect(m.items[0]!.options).toMatchObject({ width: { factor: 1, of: 'linewidth' }, trim: '1 2 3 4', clip: true, other: ['custom=1'] });
    expect(m.items[1]!.options.width).toEqual({ factor: 0.5, of: 'columnwidth' });
    expect(requiredFigurePackages(m)).toEqual(['graphicx', 'subcaption']);
    expect(replaceFigure(source, m, fig())).toEqual([]);
  });

  it('changes only what was edited', () => {
    expect(editFig((m) => (m.items[0]!.options.width = { factor: 0.8, of: 'linewidth' })))
      .toBe(source.replace('width=\\linewidth,custom=1, trim={1 2 3 4},clip', 'width=0.8\\linewidth,custom=1,trim={1 2 3 4},clip'));
    expect(editFig((m) => (m.items[1]!.path = 'c'))).toBe(source.replace('{b}', '{c}'));
    expect(editFig((m) => (m.items[0]!.caption = 'One'))).toBe(source.replace('{First}', '{One}'));
    expect(editFig((m) => (m.caption = 'All'))).toBe(source.replace('{Both}', '{All}'));
    expect(editFig((m) => (m.placement = 'h'))).toBe(source.replace('[t]', '[h]'));
  });

  it('removes, adds and reorders items keeping extras', () => {
    const removed = editFig((m) => m.items.shift());
    expect(fig(removed).items.map((i) => i.path)).toEqual(['b']);
    expect(removed).toContain('% keep\n  \\vspace{1em}');
    const added = editFig((m) => m.items.push({ ...(JSON.parse(JSON.stringify(m.items[1])) as (typeof m.items)[number]), path: 'new', src: undefined }));
    expect(fig(added).items.map((i) => i.path)).toEqual(['a', 'b', 'new']);
    expect(added).toContain('\\vspace{1em}');
    const swapped = editFig((m) => m.items.reverse());
    expect(fig(swapped).items.map((i) => i.path)).toEqual(['b', 'a']);
    const broken = editFig((m) => (m.items[0]!.breakAfter = true));
    expect(fig(broken).items[0]!.breakAfter).toBe(true);
    expect(fig(editFig((m) => (m.items[0]!.breakAfter = false), broken)).items[0]!.breakAfter).toBe(false);
  });

  it('reads subfloat and renders a parsable figure', () => {
    const s = '\\begin{figure}\n\\subfloat[cap\\label{s}]{\\includegraphics{x}}\n\\end{figure}';
    expect(fig(s).items[0]).toMatchObject({ kind: 'subfloat', path: 'x', label: 's' });
    const m = fig();
    const again = fig(renderFigure(m));
    expect(renderFigure(again)).toBe(renderFigure(m));
    expect(again.items.map((i) => i.path)).toEqual(['a', 'b']);
  });
});
