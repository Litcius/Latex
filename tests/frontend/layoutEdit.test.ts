import { applyEdits } from '@litcius/latex-model';
import { describe, expect, it } from 'vitest';
import {
  alignmentOf, type Edits, REFUSALS, renameReferences, resetSize, resize, type Resize, setAlignment, setCaption, setLabel, setPlacement, setWidth,
} from '../../src/features/layout/edit';
import { sourceFigures } from '../../src/features/layout/model';

const widths = { line: 400, column: 400, text: 400 };
const to = (x: number, y = x): Resize => ({ x, y, width: 200, height: 100, widths });
const figureOf = (text: string) => sourceFigures(text)[0]!;
const after = (text: string, edits: Edits) => {
  if (typeof edits === 'string') throw new Error(edits);
  return applyEdits(text, edits);
};
const wrap = (body: string, option = '') => `\\begin{figure}${option}\n  ${body}\n\\end{figure}\n`;
const sized = (options: string, change: Resize = to(0.5)) => {
  const text = wrap(`\\includegraphics${options}{a}`);
  return /\\includegraphics(.*)\{a\}/s.exec(after(text, resize(text, figureOf(text).graphics[0]!, change)))![1];
};

describe('resizing', () => {
  it('keeps the unit the source uses and every other option', () => {
    expect(sized('[width=0.8\\linewidth]')).toBe('[width=0.4\\linewidth]');
    expect(sized('[width=\\textwidth]')).toBe('[width=0.5\\textwidth]');
    expect(sized('[width=0.5\\columnwidth, trim={1 2 3 4}, clip]', to(2))).toBe('[width=\\columnwidth, trim={1 2 3 4}, clip]');
    expect(sized('[width = 3cm ,draft]')).toBe('[width = 1.5cm ,draft]');
    expect(sized('[width=.8\\figwidth]')).toBe('[width=0.4\\figwidth]');
    expect(sized('[height=4cm]')).toBe('[height=2cm]');
    expect(sized('[width=4cm,height=2cm,keepaspectratio]')).toBe('[width=2cm,height=1cm,keepaspectratio]');
    expect(sized('[scale=0.5]')).toBe('[scale=0.25]');
    expect(sized('[%\n    width=2in, % half\n    clip]')).toBe('[%\n    width=1in, % half\n    clip]');
  });

  it('changes only the picture asked for, also inside a subfigure', () => {
    const text = wrap('\\begin{subfigure}{.4\\textwidth}\\includegraphics[width=\\linewidth]{a}\\end{subfigure}\n  \\includegraphics[width=2cm]{a}');
    const [inner, outer] = figureOf(text).graphics;
    expect(after(text, resize(text, inner!, to(0.5)))).toBe(text.replace('width=\\linewidth', 'width=0.5\\linewidth'));
    expect(after(text, resize(text, outer!, to(2)))).toBe(text.replace('2cm', '4cm'));
  });

  it('writes a width of the line where there is none', () => {
    expect(sized('')).toBe('[width=0.25\\linewidth]');
    expect(sized('[angle=90]')).toBe('[angle=90,width=0.25\\linewidth]');
  });

  it('changes the ratio only when asked, and refuses what it cannot read', () => {
    expect(sized('[width=4cm,keepaspectratio]', to(0.5, 1))).toBe('[width=2cm,height=3.53cm]');
    const text = wrap('\\includegraphics[width=\\dimexpr\\linewidth-1cm\\relax]{a}');
    expect(resize(text, figureOf(text).graphics[0]!, to(0.5))).toBe(REFUSALS.computed);
    const turned = wrap('\\includegraphics[angle=90]{a}');
    expect(resize(turned, figureOf(turned).graphics[0]!, to(0.5, 1))).toBe(REFUSALS.rotated);
  });

  it('takes a typed width and resets to the file\'s size', () => {
    const text = wrap('\\includegraphics[scale=2,clip]{a}');
    const graphic = figureOf(text).graphics[0]!;
    expect(after(text, setWidth(text, graphic, '0.6\\linewidth'))).toContain('[clip,width=0.6\\linewidth]{a}');
    expect(setWidth(text, graphic, '5')).toBe(REFUSALS.computed);
    expect(setWidth(text, graphic, '1cm]{b}\\input{x')).toBe(REFUSALS.computed);
    expect(after(text, resetSize(text, graphic))).toContain('\\includegraphics[clip]{a}');
    const only = wrap('\\includegraphics[width=2cm,height=1cm]{a}');
    expect(after(only, resetSize(only, figureOf(only).graphics[0]!))).toContain('\\includegraphics{a}');
  });
});

describe('the figure around the pictures', () => {
  const SOURCE = wrap('\\centering % middle\r\n  \\includegraphics{a}\r\n  \\caption[short]{Old \\emph{text}}\r\n  \\label{fig:a}', '[t]').replace(/(?<!\r)\n/g, '\r\n');

  it('changes placement', () => {
    expect(after(SOURCE, setPlacement(SOURCE, figureOf(SOURCE), 'htbp'))).toContain('\\begin{figure}[htbp]\r\n');
    expect(after(SOURCE, setPlacement(SOURCE, figureOf(SOURCE), ''))).toContain('\\begin{figure}\r\n');
    const bare = wrap('x');
    expect(after(bare, setPlacement(bare, figureOf(bare), 't'))).toBe(wrap('x', '[t]'));
  });

  it('changes alignment through one command', () => {
    expect(alignmentOf(SOURCE, figureOf(SOURCE))).toBe('center');
    expect(after(SOURCE, setAlignment(SOURCE, figureOf(SOURCE), 'left'))).toContain('[t]\r\n  \\raggedright % middle\r\n');
    const bare = wrap('\\includegraphics{a}');
    expect(after(bare, setAlignment(bare, figureOf(bare), 'right'))).toBe(wrap('\\raggedleft\n  \\includegraphics{a}'));
    const boxed = wrap('\\begin{center}x\\end{center}');
    expect(setAlignment(boxed, figureOf(boxed), 'left')).toBe(REFUSALS.environment);
  });

  it('edits caption and label, and nothing else', () => {
    const edited = after(SOURCE, setCaption(SOURCE, figureOf(SOURCE), 'New $x^{2}$ 100\\%'));
    expect(edited).toBe(SOURCE.replace('Old \\emph{text}', 'New $x^{2}$ 100\\%'));
    for (const bad of ['a % b', 'a}{', 'a\n\nb', 'a\\']) expect(setCaption(SOURCE, figureOf(SOURCE), bad)).toBe(REFUSALS.caption);
    expect(after(SOURCE, setLabel(SOURCE, figureOf(SOURCE), 'fig:b'))).toContain('\\label{fig:b}');
    expect(setLabel(SOURCE, figureOf(SOURCE), 'a}b')).toBe(REFUSALS.label);
    const bare = wrap('\\includegraphics{a}');
    expect(setLabel(bare, figureOf(bare), 'x')).toBe(REFUSALS.noCaption);
    expect(after(bare, setCaption(bare, figureOf(bare), 'C'))).toBe(wrap('\\includegraphics{a}\n  \\caption{C}'));
  });

  it('renames references to a label', () => {
    const text = 'See \\ref{fig:a}, \\cref{x,fig:a} and \\autoref{fig:ab}. % \\ref{fig:a}';
    expect(applyEdits(text, renameReferences(text, 'm.tex', 'fig:a', 'fig:z'))).toBe('See \\ref{fig:z}, \\cref{x,fig:z} and \\autoref{fig:ab}. % \\ref{fig:a}');
  });
});
