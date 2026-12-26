import { describe, expect, it } from 'vitest';
import { toTikz } from '../../src/features/diagram/tikz';
import { builderReads, diagramSnippet, pictureSnippet } from '../../src/features/visual/graphics';

const tikz = '\\begin{tikzpicture}\n  \\draw (0,0) -- (1,1); % \\caption{not one}\n\\end{tikzpicture}';

describe('pictures written in LaTeX', () => {
  it('takes a float without its caption and label', () => {
    expect(pictureSnippet(`\\begin{figure}[ht]\n  \\centering\n  ${tikz}\n  \\caption{A {nested} one}\\label{fig:a}\n\\end{figure}`)).toBe(tikz);
    expect(pictureSnippet(tikz)).toBe(tikz);
    expect(pictureSnippet('\\begin{center}\n\\chemfig{*6(=-=-=-)} \\qquad \\chemfig{CH_3-C(=[2]O)-OH}\n\\end{center}'))
      .toBe('\\chemfig{*6(=-=-=-)} \\qquad \\chemfig{CH_3-C(=[2]O)-OH}');
    expect(pictureSnippet('\\resizebox{\\linewidth}{!}{\\tikz \\draw (0,0) circle (1);}')).toContain('\\resizebox');
  });

  it('sets several rows as a table', () => {
    expect(pictureSnippet('\\chemfig{A-B}\n\n\\chemfig{C-D}')).toBe('\\begin{tabular}{@{}c@{}}\n\\chemfig{A-B}\n\\\\[1ex]\n\\chemfig{C-D}\n\\end{tabular}');
  });

  it('leaves anything with text or unknown commands alone', () => {
    for (const source of [
      'See \\chemfig{A-B} here.', `\\begin{center}Words ${tikz}\\end{center}`, '\\includegraphics{a.png}',
      `\\begin{figure}\\includegraphics{a.png}\\end{figure}`, '\\begin{tikzpicture}', '\\unknown{x}', '\\qquad',
      `\\begin{figure}\\begin{subfigure}{1cm}${tikz}\\end{subfigure}\\end{figure}`,
    ]) expect(pictureSnippet(source), source).toBeNull();
  });

  it('knows which drawings a builder can open', async () => {
    const made = toTikz({ nodes: [], edges: [] }).code;
    expect(await builderReads(`\\begin{figure}\n${made}\n\\end{figure}`)).toBe(true);
    expect(await builderReads(`\\begin{figure}\n${tikz.replace('\\draw', '\\addplot')}\n\\end{figure}`)).toBe(false);
    expect(await builderReads('\\begin{figure}\\chemfig{A-B}\\end{figure}')).toBe(false);
  });

  it('takes a diagram out of its equation', () => {
    const cd = '\\begin{tikzcd} A \\arrow[r] & B \\end{tikzcd}';
    expect(diagramSnippet(`\\begin{equation}\\label{eq}\n${cd}\n\\end{equation}`)).toBe(`$\\displaystyle ${cd}$`);
    expect(diagramSnippet('\\[ x = 1 \\]')).toBeNull();
  });
});
