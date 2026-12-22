import { describe, expect, it } from 'vitest';
import { parse, print, reparse, walk } from '../src/parser';
import type { SyntaxNode, SyntaxTree } from '../src/types';

const find = (tree: SyntaxTree, type: string, name?: string): SyntaxNode[] => {
  const found: SyntaxNode[] = [];
  walk(tree.root, (n) => {
    if (n.type === type && (name === undefined || n.name === name)) found.push(n);
  });
  return found;
};
const src = (tree: SyntaxTree, n: SyntaxNode) => tree.source.slice(n.from, n.to);

const nasty = [
  '', '\\', '{', '}', '$', '$$', '%', '\\%', '\\\\', '\\\\*[2pt]', 'a % c\r\nb', '\\verb|%{|', '\\verb*+x+', '\\verb|unterminated',
  '\\begin{a}\\end{b}', '\\end{x}', '\\begin{x}', '{\\begin{x}}\\end{x}', '\\newcommand{\\foo}{\\begin{x}}', '$a$$b$',
  '\\[ x \\]', '\\( y', '$ a\n\nb $', '\\item[a[b]c] x', '\\cmd[{]}]{y}', '\\url{http://a%20b} c', '\\href{a%b}{c}',
  '\\end{document} } $ {', '\\makeatletter\\a@b\\makeatother\\a@b', '\\begin{verbatim}\n}{\\end{x}\n\\end{verbatim}',
  '\\begin{lstlisting}[language=C]\n$ %', '😀 \\😀 {é}', '\\section*{A {B} C}\\label{s}', '\\begin{tabular}{c|c}a&b\\\\\\end{tabular}',
  '$\\begin{matrix} a \\end{matrix}$', '\\[\\text{if $x$}\\]', '[', ']', '\\begin', '\\begin{', '\\begin {a} \\end {a}',
];

describe('parse/print', () => {
  it.each(nasty)('is lossless for %j', (s) => {
    expect(print(parse(s))).toBe(s);
  });

  it('parses commands with star and arguments', () => {
    const tree = parse('\\section*[short]{Long {nested} title} rest {not}');
    const [section] = find(tree, 'command', 'section');
    expect(section!.star).toBe(true);
    expect(section!.args!.map((a) => src(tree, a))).toEqual(['[short]', '{Long {nested} title}']);
  });

  it('handles optional arguments with nested brackets', () => {
    const tree = parse('\\item[{a]b}] x \\foo[a[b]c]{d}');
    expect(src(tree, find(tree, 'command', 'item')[0]!.args![0]!)).toBe('[{a]b}]');
    expect(src(tree, find(tree, 'command', 'foo')[0]!.args![0]!)).toBe('[a[b]c]');
  });

  it('parses environments, math and verbatim', () => {
    const tree = parse('\\begin{equation}x\\end{equation} $a$ $$b$$ \\(c\\) \\[d\\] \\verb|$| \\begin{minted}{py}\n$\n\\end{minted}');
    expect(find(tree, 'environment', 'equation')[0]!.closed).toBe(true);
    expect(find(tree, 'math').map((m) => m.delim)).toEqual(['$', '$$', '\\(', '\\[']);
    expect(find(tree, 'verbatim').map((v) => v.name)).toEqual(['verb', 'minted']);
  });

  it('keeps unterminated constructs local', () => {
    const tree = parse('a $ b\n\n\\section{X} {');
    expect(find(tree, 'math')[0]!.closed).toBe(false);
    expect(find(tree, 'command', 'section')).toHaveLength(1);
    expect(find(tree, 'error')).toHaveLength(1);
  });

  it('closes mismatched environments inside the outer one', () => {
    const tree = parse('\\begin{document}\\begin{a}x\\end{b}\\end{document} } trailing {');
    expect(find(tree, 'environment', 'a')[0]!.closed).toBe(false);
    expect(find(tree, 'environment', 'document')[0]!.closed).toBe(true);
    expect(find(tree, 'raw')).toHaveLength(1);
  });

  it('does not let a definition body escape its group', () => {
    const tree = parse('\\newcommand{\\foo}{\\begin{x}} after');
    const [env] = find(tree, 'environment', 'x');
    expect(env!.closed).toBe(false);
    expect(tree.source.slice(env!.from, env!.to)).toBe('\\begin{x}');
  });

  it('survives very deep nesting', () => {
    for (const s of ['{'.repeat(100000) + '}'.repeat(100000), '\\begin{a}'.repeat(30000), '\\a['.repeat(30000),
      '{'.repeat(100000), '$'.repeat(30001), '\\x{'.repeat(50000) + '}'.repeat(50000)]) {
      const tree = parse(s);
      expect(print(tree) === s).toBe(true);
      walk(tree.root, () => {});
    }
  });

  it('reparses incrementally with the same result', () => {
    const s = 'Hello world \\section{Title} text % comment\n$x+y$';
    for (const [from, to, insert] of [[2, 3, 'zz'], [22, 24, ''], [1, 1, 'q'], [34, 34, ' '], [s.length - 2, s.length - 2, '1']] as const) {
      const next = s.slice(0, from) + insert + s.slice(to);
      expect(reparse(parse(s), next, [{ from, to, insert }])).toEqual(parse(next));
    }
  });
});
