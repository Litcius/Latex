import { describe, expect, it } from 'vitest';
import { blocks, checkProject, documentStats, formatLatex, index, outline, parse, parseTable, print, reparse } from '../src';

const chunk = `\\section{Title}\\label{sec:x}
Some paragraph text with $x^2 + y_1$ math, a citation~\\cite{key} and \\textbf{bold \\emph{nested}} words. % note
Another line of prose that goes on for a while, and then some more of it.

\\begin{itemize}
  \\item first \\ref{sec:x}
  \\item second [with brackets]
\\end{itemize}

\\begin{equation}
  \\frac{a}{b} = \\sum_{i=0}^{n} c_i \\label{eq:x}
\\end{equation}

`;
const big = `\\documentclass{article}\n\\begin{document}\n${chunk.repeat(Math.ceil(1_000_000 / chunk.length))}\\end{document}\n`;

const timed = (fn: () => void) => {
  const start = Date.now();
  fn();
  return Date.now() - start;
};

describe('performance on a 1 MB document', { timeout: 60000 }, () => {
  it('parses, blocks and indexes quickly', () => {
    expect(big.length).toBeGreaterThan(1_000_000);
    // lenient bound for slow CI machines; locally this takes a fraction of it
    expect(timed(() => {
      const tree = parse(big);
      blocks(tree);
      index(tree, 'main.tex');
      outline(tree);
    })).toBeLessThan(4000);
    const tree = parse(big);
    expect(print(tree)).toBe(big);
    const at = big.indexOf('prose') + 2;
    const next = big.slice(0, at) + 'z' + big.slice(at);
    expect(timed(() => reparse(tree, next, [{ from: at, to: at, insert: 'z' }]))).toBeLessThan(2000);
    expect(timed(() => {
      documentStats(big);
      formatLatex(big);
      checkProject([{ path: 'main.tex', text: big }]);
    })).toBeLessThan(10000);
  });

  it('stays linear on adversarial input', () => {
    for (const s of ['% c\n'.repeat(50000) + '{', '\\a % x\n'.repeat(50000), '[\\a'.repeat(50000), '$ {'.repeat(50000),
      '\\begin{a}'.repeat(20000) + '}'.repeat(20000), '{'.repeat(50000) + '\\end{a}'.repeat(20000), '\\url{'.repeat(30000),
      '\\lstinline['.repeat(30000), '\\verb'.repeat(30000), '& \\\\'.repeat(30000)]) {
      expect(timed(() => {
        blocks(s);
        index(s, 'a');
        parseTable(s);
      }), s.slice(0, 20)).toBeLessThan(3000);
    }
  });
});
