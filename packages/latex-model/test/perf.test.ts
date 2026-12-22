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
const document = (size: number) => `\\documentclass{article}\n\\begin{document}\n${chunk.repeat(Math.ceil(size / chunk.length))}\\end{document}\n`;
const big = document(1_000_000);

/** Fastest of `runs`: load on the machine only ever adds time. */
const best = (fn: () => void, runs = 3) => {
  let out = Infinity;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    out = Math.min(out, performance.now() - start);
  }
  return out;
};

/*
 * Linearity is checked as growth, not as seconds: four times the input may take at most ten times
 * as long (linear code takes about four, quadratic about sixteen). Very short runs are rounded up
 * so that timer noise cannot fail them; a quadratic scan of these sizes is far above that floor.
 */
const SCALE = 4;
const LIMIT = 10;
function expectLinear<T>(label: string, make: (scale: number) => T, run: (input: T) => void) {
  const small = make(1 / SCALE);
  const large = make(1);
  let t = Infinity;
  let T4 = Infinity;
  // more rounds only when the ratio looks bad, to sit out a busy spell
  for (let round = 0; round < 4 && !(T4 / Math.max(t, 5) <= LIMIT); round++) {
    t = Math.min(t, best(() => run(small)));
    T4 = Math.min(T4, best(() => run(large)));
  }
  expect(T4 / Math.max(t, 5), `${label}: ${t.toFixed(1)} ms, then ${T4.toFixed(1)} ms for ${SCALE}x`).toBeLessThanOrEqual(LIMIT);
}

describe('performance on a 1 MB document', { timeout: 300_000 }, () => {
  const make = (scale: number) => document(1_000_000 * scale);

  it('parses, blocks and indexes in linear time', () => {
    expect(big.length).toBeGreaterThan(1_000_000);
    expect(print(parse(big))).toBe(big);
    expectLinear('parse', make, (text) => {
      const tree = parse(text);
      blocks(tree);
      index(tree, 'main.tex');
      outline(tree);
    });
  });

  it('reparses an edit, counts, formats and checks in linear time', () => {
    expectLinear('reparse', (scale) => {
      const text = make(scale);
      const at = text.indexOf('prose') + 2;
      return { tree: parse(text), next: text.slice(0, at) + 'z' + text.slice(at), at };
    }, ({ tree, next, at }) => reparse(tree, next, [{ from: at, to: at, insert: 'z' }]));
    expectLinear('stats', make, (text) => documentStats(text));
    expectLinear('format', make, (text) => formatLatex(text));
    expectLinear('check', make, (text) => checkProject([{ path: 'main.tex', text }]));
  });

  it('stays linear on adversarial input', () => {
    const inputs: ((scale: number) => string)[] = [
      (k) => '% c\n'.repeat(50000 * k) + '{', (k) => '\\a % x\n'.repeat(50000 * k), (k) => '[\\a'.repeat(50000 * k),
      (k) => '$ {'.repeat(50000 * k), (k) => '\\begin{a}'.repeat(20000 * k) + '}'.repeat(20000 * k),
      (k) => '{'.repeat(50000 * k) + '\\end{a}'.repeat(20000 * k), (k) => '\\url{'.repeat(30000 * k),
      (k) => '\\lstinline['.repeat(30000 * k), (k) => '\\verb'.repeat(30000 * k), (k) => '& \\\\'.repeat(30000 * k),
    ];
    for (const input of inputs) {
      expectLinear(JSON.stringify(input(1).slice(0, 20)), input, (s) => {
        blocks(s);
        index(s, 'a');
        parseTable(s);
      });
    }
  });
});
