import { describe, expect, it } from 'vitest';
import { completionContext, targetAt } from '../../src/features/editor/latex/context';
import { foldingRanges, matchingEnvironment, unclosedBegin } from '../../src/features/editor/latex/structure';

describe('completion context', () => {
  it.each([
    ['text \\sec', { kind: 'command', prefix: 'sec' }],
    ['a \\\\sec', null],
    ['\\begin{ite', { kind: 'environment', prefix: 'ite', closing: false }],
    ['\\end{', { kind: 'environment', prefix: '', closing: true }],
    ['see \\ref{fig:a', { kind: 'label', prefix: 'fig:a' }],
    ['\\cref{a,b', { kind: 'label', prefix: 'b' }],
    ['\\eqref{', { kind: 'label', prefix: '' }],
    ['\\citep[p.~2]{knuth, lam', { kind: 'citation', prefix: 'lam' }],
    ['\\input{chapters/in', { kind: 'file', prefix: 'chapters/in', files: 'tex' }],
    ['\\includegraphics[width=2cm]{fig', { kind: 'file', prefix: 'fig', files: 'graphics' }],
    ['\\usepackage{amsmath,boo', { kind: 'package', prefix: 'boo' }],
    ['% \\ref{', null],
    ['50\\% \\ref{', { kind: 'label', prefix: '' }],
    ['plain words', null],
  ])('%s', (line, expected) => {
    expect(completionContext(line)).toEqual(expected);
  });

  it('finds the key under the cursor', () => {
    const line = 'as in \\cite{alpha,beta} and';
    expect(targetAt(line, line.indexOf('beta') + 1)).toMatchObject({ command: 'cite', value: 'beta' });
    expect(targetAt(line, 8)).toMatchObject({ command: 'cite', value: 'alpha' });
    expect(targetAt('\\section{Intro}', 2)).toMatchObject({ command: 'section', value: '' });
    expect(targetAt(line, 1)).toBeNull();
  });
});

describe('structure', () => {
  it('folds environments and sections', () => {
    const lines = ['\\section{A}', 'x', '\\begin{itemize}', '\\item y', '\\end{itemize}', '', '\\section{B}', 'z'];
    expect(foldingRanges(lines)).toEqual([{ start: 1, end: 5 }, { start: 3, end: 4 }, { start: 7, end: 8 }]);
  });

  it('pairs nested environment names', () => {
    const text = '\\begin{a}\\begin{a}\\end{a}\\end{a}';
    const pair = matchingEnvironment(text, 7)!;
    expect(pair.other.from).toBe(text.lastIndexOf('{a}') + 1);
  });

  it('closes only unbalanced environments', () => {
    expect(unclosedBegin('\\begin{itemize}', '\n')).toBe('itemize');
    expect(unclosedBegin('\\begin{itemize}', '\n\\end{itemize}')).toBeNull();
    expect(unclosedBegin('plain', '')).toBeNull();
  });
});
