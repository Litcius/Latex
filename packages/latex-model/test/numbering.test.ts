import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blocks, numberDocument, parseAux, parseInline, resolveColor, writeInline, applyEdits, definedColor } from '../src';

const doc = (body: string, preamble = '\\usepackage{amsmath}', cls = 'article') =>
  `\\documentclass{${cls}}\n${preamble}\n\\begin{document}\n${body}\n\\end{document}\n`;
const number = (source: string) => numberDocument(source, blocks(source));
const rows = (source: string) => [...number(source).equations.values()].flat();

describe('equation numbers', () => {
  it('numbers each row of align, and the next equation after them', () => {
    const source = doc('\\begin{equation}a\\end{equation}\n\\begin{equation}b\\end{equation}\n\\begin{align}\na &= b \\label{x} \\\\\nc &= d\n\\end{align}\n\\begin{equation}e\\end{equation}');
    expect(rows(source)).toEqual(['(1)', '(2)', '(3)', '(4)', '(5)']);
    expect(number(source).labels.get('x')).toEqual({ number: '3', kind: 'equation' });
  });

  it('follows the environment', () => {
    const one = (body: string) => rows(doc(body));
    expect(one('\\begin{align*}a\\\\b\\end{align*}')).toEqual([null, null]);
    expect(one('\\begin{gather}a\\\\b \\nonumber\\\\c \\tag{A}\\\\d\\tag*{B}\\\\e\\end{gather}')).toEqual(['(1)', null, '(A)', 'B', '(2)']);
    expect(one('\\begin{multline}a\\\\b\\end{multline}')).toEqual([null, '(1)']);
    expect(one('\\begin{equation}\\begin{split}a&=1\\\\&=2\\end{split}\\end{equation}')).toEqual(['(1)']);
    expect(one('\\begin{alignat}{2}a&=1&b&=2\\end{alignat}\\begin{flalign}c&=3&\\end{flalign}')).toEqual(['(1)', '(2)']);
    expect(one('\\begin{eqnarray}a&=&1\\\\b&=&2\\end{eqnarray}')).toEqual(['(1)', '(2)']);
    expect(one('\\[ x \\] $$ y $$')).toEqual([null, null]);
    // a trailing `\\` makes one more numbered line, as in the PDF
    expect(one('\\begin{align}\na&=1\\\\\n\\end{align}')).toEqual(['(1)', '(2)']);
  });

  it('counts subequations once, and within sections or chapters when told', () => {
    const source = doc('\\section{A}\\begin{equation}a\\end{equation}\n\\section{B}\n\\begin{subequations}\\label{p}\n\\begin{align}a\\label{pa}\\\\b\\end{align}\n\\end{subequations}', '\\numberwithin{equation}{section}');
    expect(rows(source)).toEqual(['(1.1)', '(2.1a)', '(2.1b)']);
    expect(number(source).labels.get('p')!.number).toBe('2.1');
    const report = doc('\\begin{equation}a\\end{equation}\\chapter{A}\\begin{equation}a\\end{equation}\\appendix\\chapter{B}\\begin{equation}a\\end{equation}', '', 'report');
    expect(rows(report)).toEqual(['(1)', '(1.1)', '(A.1)']);
  });

  it('gives no number where the source cannot tell', () => {
    for (const source of [
      doc('\\setcounter{equation}{4}\\begin{equation}a\\label{a}\\end{equation}'),
      doc('\\input{chapter}\n\n\\begin{equation}a\\label{a}\\end{equation}'),
      doc('\\begin{equation}a\\label{a}\\end{equation}', '', 'oblivoir'),
      '\\section{part of a larger file}\n\\begin{equation}a\\label{a}\\end{equation}\n',
    ]) {
      expect(number(source).reliable).toBe(false);
      expect(rows(source)).toEqual([null]);
      expect(number(source).labels.get('a')!.number).toBeNull();
    }
  });

  it('still counts when an included file counts nothing', () => {
    const source = doc('\\input{words}\n\n\\begin{equation}a\\end{equation}');
    const read = (text: string) => [...numberDocument(source, blocks(source), () => text).equations.values()].flat();
    expect(read('Some words, \\emph{nothing} more.')).toEqual(['(1)']);
    expect(read('\\begin{equation}b\\end{equation}')).toEqual([null]);
  });

  it('numbers floats, sections and the bibliography of the fixture as the PDF does', () => {
    const source = readFileSync('e2e/data/visual-qa.tex', 'utf8');
    const n = number(source);
    expect(n.reliable).toBe(true);
    const of = (name: string) => n.labels.get(name)!.number;
    expect(['sec:intro', 'eq:gibbs', 'eq:constant', 'eq:sum', 'eq:tagged', 'eq:long', 'eq:split', 'eq:pair', 'eq:pa', 'eq:pb', 'eq:u', 'tab:optimization', 'fig:yield', 'sec:results'].map(of))
      .toEqual(['1', '2', '3', '4', 'A', '5', '6', '7', '7a', '7b', '10', '1', '1', '3']);
    expect([...n.bibitems]).toEqual([['lamport1994', '1'], ['knuth1984', '2']]);
  });
});

it('reads numbers and citations from the .aux of a build', () => {
  const aux = parseAux([
    '\\relax', '\\newlabel{eq:a}{{3.2a}{4}{Title {with} braces}{equation.3.2a}{}}', '\\newlabel{t}{{1}{2}}',
    '\\newlabel{t@cref}{{[table][1][]1}{[1][2][]2}}', '\\bibcite{k}{7}', '\\bibcite{n}{{2}{1984}{{Knuth}}{{}}}',
  ].join('\n'));
  expect(aux.labels.get('eq:a')).toEqual({ number: '3.2a', page: '4', kind: 'equation' });
  expect(aux.labels.get('t')!.kind).toBe('table');
  expect([...aux.cites]).toEqual([['k', '7'], ['n', '2']]);
});

describe('colours', () => {
  it('resolves names, definitions and mixes, and nothing else', () => {
    expect(resolveColor('blue!50')).toEqual([0.5, 0.5, 1]);
    expect(resolveColor('red!50!black')).toEqual([0.5, 0, 0]);
    expect(definedColor('HTML', '1B7F4B')).toEqual([27 / 255, 127 / 255, 75 / 255]);
    expect(definedColor('RGB', '255, 0, 0')).toEqual([1, 0, 0]);
    expect(definedColor('cmyk', '0,0,0,1')).toBeNull();
    expect(resolveColor('nosuch')).toBeNull();
    const source = '\\documentclass{article}\n\\definecolor{a}{gray}{0.5}\n\\colorlet{b}{a!50!black}\n\\begin{document}\nx\n\\end{document}\n';
    expect(number(source).colors.get('b')).toEqual([0.25, 0.25, 0.25]);
  });

  it('keeps coloured text editable and writes only what changed', () => {
    const source = 'see \\textcolor{blue!50}{pale text} now';
    const inline = parseInline(source, 0, source.length)!;
    expect(inline.units.filter((u) => u.marks.join() === 'color:blue!50')).toHaveLength(9);
    const tokens = inline.units.map((u) => ({ ...u }));
    tokens.splice(13, 0, { ...tokens[12]!, text: 's' });
    expect(applyEdits(source, writeInline(source, inline, tokens)!)).toBe('see \\textcolor{blue!50}{pale texts} now');
  });

  it('leaves what it cannot show as one piece', () => {
    for (const source of ['\\textcolor{nosuch}{x}', '\\textcolor[rgb]{1,0,0}{x}', '\\textcolor{red}{}', '\\textcolor{red}{a\n\nb}']) {
      expect(parseInline(source, 0, source.length)!.units).toMatchObject([{ atom: true, text: source }]);
    }
  });
});
