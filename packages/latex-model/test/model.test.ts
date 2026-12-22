import { describe, expect, it } from 'vitest';
import {
  applyEdits, blocks, checkProject, deleteBlock, documentStats, duplicateBlock, ensurePackages, formatLatex, index,
  insertBlock, moveBlock, outline, parseBib,
} from '../src';

const doc = `\\documentclass{article}
\\usepackage[a]{b,graphicx}
% \\usepackage{amsmath}
\\begin{document}
% intro comment
\\section{Intro}\\label{sec:i}
First paragraph with \\cite[p.~1]{k1, k2} and \\cref{eq:a,fig:x}.

\\begin{equation}
  a = b \\label{eq:a}
\\end{equation}

Second paragraph. % trailing
\\begin{itemize}
  \\item one
\\end{itemize}

\\subsection{Deep}
\\input{chap}
\\includegraphics[width=2cm]{img/x}
\\end{document}
trash } {
`;

const run = (edits: ReturnType<typeof moveBlock>, s = doc) => applyEdits(s, edits);
const kinds = (s: string) => blocks(s).map((b) => b.kind);

describe('applyEdits', () => {
  it('validates bounds and overlap', () => {
    expect(applyEdits('abc', [{ from: 3, to: 3, insert: 'd' }, { from: 0, to: 1, insert: 'A' }])).toBe('Abcd');
    expect(() => applyEdits('abc', [{ from: 0, to: 2, insert: '' }, { from: 1, to: 3, insert: '' }])).toThrow(RangeError);
    expect(() => applyEdits('abc', [{ from: 2, to: 4, insert: '' }])).toThrow(RangeError);
  });
});

describe('outline and index', () => {
  it('builds the outline with ranges and labels', () => {
    const items = outline(doc);
    expect(items.map((i) => [i.kind, i.title, i.label])).toEqual([['section', 'Intro', 'sec:i'], ['subsection', 'Deep', null]]);
    expect(items[0]!.to).toBe(doc.indexOf('\\end{document}'));
  });

  it('indexes labels, refs, citations, includes and packages', () => {
    const ix = index(doc, 'main.tex');
    expect(ix.labels.map((l) => [l.name, l.kind])).toEqual([['sec:i', 'section'], ['eq:a', 'equation']]);
    expect(ix.refs.map((r) => r.name)).toEqual(['eq:a', 'fig:x']);
    expect(ix.citations.map((c) => doc.slice(c.from, c.to))).toEqual(['k1', 'k2']);
    expect(ix.includes.map((i) => i.path)).toEqual(['chap']);
    expect(ix.graphics.map((g) => g.path)).toEqual(['img/x']);
    expect(ix.packages.map((p) => [p.name, p.options])).toEqual([['b', 'a'], ['graphicx', 'a']]);
  });

  it('finds definitions and natbib/biblatex citations', () => {
    const ix = index('\\newcommand{\\x}[2]{#1\\label{#2}} \\newenvironment{e}{}{} \\def\\y{1} \\citet*{a} \\parencites{b}{c} \\Textcite{d}', 'a');
    expect(ix.newcommands.map((d) => [d.name, d.args])).toEqual([['\\x', 2], ['\\y', 0]]);
    expect(ix.newenvironments.map((d) => d.name)).toEqual(['e']);
    expect(ix.citations.map((c) => c.key)).toEqual(['a', 'b', 'c', 'd']);
    expect(ix.labels).toEqual([]);
  });
});

describe('blocks', () => {
  it('covers the source with typed blocks', () => {
    const list = blocks(doc);
    expect(list.map((b) => b.kind)).toEqual(
      ['preamble', 'section', 'paragraph', 'equation', 'paragraph', 'list', 'section', 'paragraph', 'raw']);
    expect(list.map((b) => doc.slice(b.from, b.to)).join('')).toBe(doc);
    expect(doc.slice(list[1]!.from, list[1]!.contentTo)).toBe('% intro comment\n\\section{Intro}\\label{sec:i}');
    expect(list[1]!.meta).toMatchObject({ level: 2, title: 'Intro', label: 'sec:i' });
    expect(list[0]!.editable).toBe(false);
  });

  it('classifies other constructs', () => {
    expect(kinds('% only\n\n\\begin{verbatim}\nx\n\\end{verbatim}\n\\[x\\]\n\\begin{thm}y\\end{thm}\n\\begin{table}\\end{table}\n'
      + '\\begin{figure}\\end{figure}\n\\begin{comment}\n\\end{comment}\n\\begin{oops}\n'))
      .toEqual(['comment', 'code', 'equation', 'environment', 'table', 'figure', 'comment', 'raw']);
    expect(blocks('')).toEqual([]);
  });

  const movable = () => blocks(doc).filter((b) => !['preamble', 'raw'].includes(b.kind));

  it('moves a block with its comment without touching the rest', () => {
    const section = movable()[0]!;
    const out = run(moveBlock(doc, section.id, 3));
    expect(kinds(out)).toEqual(
      ['preamble', 'paragraph', 'equation', 'section', 'paragraph', 'list', 'section', 'paragraph', 'raw']);
    expect(out).toContain('\\end{equation}\n\n% intro comment\n\\section{Intro}\\label{sec:i}\n\nSecond');
    expect(out.slice(0, blocks(doc)[0]!.to)).toBe(doc.slice(0, blocks(doc)[0]!.to));
    expect(out.endsWith(doc.slice(doc.indexOf('\\end{document}')))).toBe(true);
  });

  it('moves to the end and back to the start', () => {
    const s = 'A\n\nB\n\nC\n';
    expect(applyEdits(s, moveBlock(s, 0, 2))).toBe('B\n\nC\n\nA\n');
    expect(applyEdits(s, moveBlock(s, 2, 0))).toBe('C\n\nA\n\nB\n');
    expect(moveBlock(s, 1, 1)).toEqual([]);
  });

  it('duplicates, deletes and inserts with blank lines', () => {
    const s = 'A\r\n\r\nB\r\n\r\nC\r\n';
    expect(applyEdits(s, duplicateBlock(s, 1))).toBe('A\r\n\r\nB\r\n\r\nB\r\n\r\nC\r\n');
    expect(applyEdits(s, deleteBlock(s, 1))).toBe('A\r\n\r\nC\r\n');
    expect(applyEdits(s, deleteBlock(s, 2))).toBe('A\r\n\r\nB\r\n');
    expect(applyEdits(s, insertBlock(s, 1, 'X\ny'))).toBe('A\r\n\r\nX\r\ny\r\n\r\nB\r\n\r\nC\r\n');
    expect(applyEdits(s, insertBlock(s, 3, 'Z\n'))).toBe('A\r\n\r\nB\r\n\r\nC\r\n\r\nZ\r\n');
  });

  it('keeps paragraphs apart when the block between them goes away', () => {
    const s = 'A\n\\[x\\]\n\nB';
    expect(kinds(applyEdits(s, deleteBlock(s, 1)))).toEqual(['paragraph', 'paragraph']);
  });

  it('inserts into an empty body', () => {
    const s = '\\begin{document}\n\\end{document}\n';
    expect(applyEdits(s, insertBlock(s, 1, 'Hi'))).toBe('\\begin{document}\nHi\n\\end{document}\n');
  });
});

describe('ensurePackages', () => {
  it('adds only missing packages after the last one', () => {
    const out = run(ensurePackages(doc, ['graphicx', 'amsmath', 'b']));
    expect(out).toContain('\\usepackage[a]{b,graphicx}\n\\usepackage{amsmath}\n% \\usepackage{amsmath}');
    expect(ensurePackages(doc, ['b'])).toEqual([]);
    expect(ensurePackages('\\section{x}', ['b'])).toEqual([]);
    expect(applyEdits('\\documentclass{a}\\begin{document}\\end{document}', ensurePackages('\\documentclass{a}\\begin{document}\\end{document}', ['x'])))
      .toBe('\\documentclass{a}\n\\usepackage{x}\\begin{document}\\end{document}');
  });
});

describe('parseBib', () => {
  it('reads strings, concatenation, nesting, comments and errors', () => {
    const bib = parseBib(`junk @string{j = "Journal of {X}"}
@comment{ @article{no, a={1}} }
@Article{k1, title = {A {B} \\{ c}, journal = j # " and " # {Y}, month = mar, year = 1999,}
@book(k2, title="Q {"} uote")
@misc{k1, note={dup}}
@misc{broken, title = {never closed
@misc{after, year=2000}
`);
    expect(bib.entries.map((e) => e.key)).toEqual(['k1', 'k2', 'k1', 'broken', 'after']);
    expect(bib.entries[0]!.fields).toMatchObject({ journal: 'Journal of {X} and Y', month: 'March', year: '1999' });
    expect(bib.entries[1]!.fields.title).toBe('Q {"} uote');
    expect(bib.duplicateKeys).toEqual(['k1']);
    expect(bib.comments).toHaveLength(1);
    expect(bib.errors).toHaveLength(1);
  });
});

describe('checkProject', () => {
  it('reports the project problems with paths and ranges', () => {
    const files = new Map([
      ['main.tex', '\\documentclass{a}\\begin{document}\\label{a}\\label{a}\\label{u}\\ref{a}\\ref{nope}\\cite{k,z}'
        + '\\input{sec/one}\\input{gone}\\includegraphics{fig}\\includegraphics{no}\\bibliography{refs}\\end{document}'],
      ['sec/one.tex', '\\begin{a}x\\end{b} } $y'],
      ['refs.bib', '@misc{k,a=1}@misc{unused,a=1}'],
    ]);
    const issues = checkProject(files, { assets: ['fig.png'] });
    expect(issues.map((i) => i.code).sort()).toEqual([
      'duplicate-label', 'mismatched-environment', 'mismatched-environment', 'missing-citation', 'missing-image',
      'missing-include', 'unbalanced-brace', 'unclosed-math', 'undefined-ref', 'unused-bib-entry', 'unused-label',
    ]);
    const undefinedRef = issues.find((i) => i.code === 'undefined-ref')!;
    expect(files.get(undefinedRef.path)!.slice(undefinedRef.from, undefinedRef.to)).toBe('nope');
  });

  it('accepts definition bodies', () => {
    expect(checkProject([{ path: 'a.tex', text: '\\newcommand{\\be}{\\begin{equation}}\\def\\ee{\\end{equation}}\\newenvironment{q}{\\begin{quote}}{\\end{quote}}' }]))
      .toEqual([]);
  });
});

describe('documentStats', () => {
  it('counts prose only', () => {
    const s = 'x\\begin{document}Hello \\textbf{bold} world % no\n$x+y$ \\[z\\] \\cite{a,b} \\label{l}'
      + '\\begin{figure}\\caption{Two words}\\end{figure}\\begin{table}\\begin{tabular}{cc}a&b\\end{tabular}\\end{table}\\end{document}';
    expect(documentStats(s)).toMatchObject({ words: 7, equations: 1, figures: 1, tables: 1, citations: 2 });
  });
});

describe('formatLatex', () => {
  it('indents environments only and leaves verbatim alone', () => {
    const s = '\\begin{document}\nText  stays\n\\begin{itemize}\n\\item a %  c  \n      \\begin{verbatim}\n  keep\n \\end{verbatim}\n'
      + '  \\end{itemize}\n\\begin{custom}\n     raw\n\\end{custom}\n\\end{document}\n';
    const out = applyEdits(s, formatLatex(s));
    expect(out).toBe('\\begin{document}\nText  stays\n\\begin{itemize}\n  \\item a %  c  \n  \\begin{verbatim}\n  keep\n \\end{verbatim}\n'
      + '\\end{itemize}\n\\begin{custom}\n     raw\n\\end{custom}\n\\end{document}\n');
    expect(formatLatex(out)).toEqual([]);
  });
});
