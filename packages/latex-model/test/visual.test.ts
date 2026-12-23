/// <reference types="node" />
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addItem, applyEdits, blocks, indentItem, joinParagraphs, listView, moveBlockRange, outdentItem, parseInline, removeItem,
  sectionEnd, sectionNumbers, setHeading, splitParagraph, toHeading, toList, toParagraph, updateBlocks, writeInline,
  type Block, type InlineToken, type MarkType,
} from '../src';

function random(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  return { int, pick: <T>(list: readonly T[]): T => list[int(list.length)]!, chance: (p: number) => next() < p };
}

const read = (source: string) => {
  const inline = parseInline(source, 0, source.length);
  if (!inline) throw new Error(`not inline: ${source}`);
  return inline;
};
const tokens = (source: string): InlineToken[] => read(source).units.map(({ text, atom, marks }) => ({ text, atom, marks }));
const typed = (text: string, marks: MarkType[] = []): InlineToken[] => Array.from(text, (c) => ({ text: c, atom: false, marks }));
const shown = (list: InlineToken[]) => list.map((t) => (t.atom ? '\u25a1' : t.text)).join('');
const change = (source: string, at: number, remove: number, insert: InlineToken[]) => {
  const list = tokens(source);
  list.splice(at, remove, ...insert);
  const edits = writeInline(source, read(source), list);
  return edits && applyEdits(source, edits);
};

describe('reading inline text', () => {
  it('shows TeX spelling as the characters it prints', () => {
    const source = "Caf\\'e ``quoted'' 50\\% a~b -- c --- d {\\v s} \\v{s} na\\\"{\\i}ve";
    expect(shown(tokens("Caf\\'e ``q'' 50\\%~-- --- \\v{s}"))).toBe('Caf\u00e9 \u201cq\u201d 50%\u00a0\u2013 \u2014 \u0161');
    expect(read(source).units.filter((u) => u.atom).map((u) => u.text)).toEqual(['{\\v s}', '\\"{\\i}']);
  });

  it('keeps unknown commands, math, references and footnotes as atoms', () => {
    const atoms = read('A $x_1$ \\cite[p.~2]{k} \\ref{s} \\footnote{n \\emph{m}} \\myown{a}{b} \\LaTeX{} \\TeX text\\\\ more')
      .units.filter((u) => u.atom).map((u) => u.text);
    expect(atoms).toEqual(['$x_1$', '\\cite[p.~2]{k}', '\\ref{s}', '\\footnote{n \\emph{m}}', '\\myown{a}{b}', '\\LaTeX{}', '\\TeX ', '\\\\']);
  });

  it('marks formatting, also nested, and ignores comments and line wrapping', () => {
    const units = read('a \\textbf{b \\emph{c}} % note\n  d\n  e').units;
    expect(shown(units)).toBe('a b c d e');
    expect(units[4]!.marks).toEqual(['bold', 'italic']);
    expect(shown(tokens('wo% join\n   rd'))).toBe('word');
  });

  it('refuses what is not inline text', () => {
    for (const source of ['a $$x$$ b', 'a \\begin{x}b\\end{x}', 'a } b', 'a\n\nb', 'a \\[x\\]']) {
      expect(parseInline(source, 0, source.length), source).toBeNull();
    }
  });
});

describe('writing inline changes', () => {
  const source = 'The quick % first\n  brown \\textbf{fox jumps} over\n  $x$ the \\emph{lazy} dog~\\cite{k}.';

  it('changes only what was typed, keeping wrapping and comments', () => {
    expect(change(source, 4, 5, typed('slow'))).toBe(source.replace('quick', 'slow'));
    expect(change(source, shown(tokens(source)).indexOf('fox') + 3, 0, typed('es', ['bold']))).toBe(source.replace('fox', 'foxes'));
    expect(change(source, tokens(source).length, 0, typed(' End'))).toBe(`${source} End`);
    expect(change('a\nb', 1, 0, typed('!'))).toBe('a!\nb');
  });

  it('escapes typed characters that TeX treats specially', () => {
    expect(change('a', 1, 0, typed(' 50% & $5 #1 a_b {x} \\ ~ ^'))).toBe(
      'a 50\\% \\& \\$5 \\#1 a\\_b \\{x\\} \\textbackslash{} \\textasciitilde{} \\textasciicircum{}',
    );
    expect(change('a', 1, 0, typed(' \u201chi\u201d -- \uD55C\uAE00'))).toBe("a ``hi'' -- \uD55C\uAE00");
  });

  it('deletes units and formatting left empty, but not comments', () => {
    const list = tokens(source);
    const at = shown(list).indexOf('quick');
    expect(change(source, at, 12, [])).toContain('% first\n');
    const lazy = shown(list).indexOf('lazy');
    expect(change(source, lazy, 4, [])).toBe(source.replace('\\emph{lazy} ', ''));
  });

  const words = (s: string) => s.replace(/\\[a-z]+\{|\}/g, '');

  it('never moves a comment when formatting changes around it', () => {
    const between = 'alpha % one\n  beta gamma delta';
    const at = shown(tokens(between)).indexOf('alpha beta');
    // bold across the comment: it stays between the same two words, with its indentation
    expect(change(between, at, 10, typed('alpha beta', ['bold']))).toBe('\\textbf{alpha % one\n  beta} gamma delta');
    expect(change('\\emph{alpha % one\n  beta} gamma', 0, 10, typed('alpha beta'))).toBe('alpha % one\n  beta gamma');
    const ends = 'first line % one\nsecond line% two\nthird';
    const all = tokens(ends);
    const bold = change(ends, 0, all.length, all.map((t) => ({ ...t, marks: ['bold' as const] })))!;
    expect(words(bold)).toBe(ends);
  });

  it('keeps the markers of a claim around part of a paragraph where they are', () => {
    const source = 'Intro words here.\n%litcius:begin:c1\nThe slope is high. %litcius:end:c1\nAnd more follows.';
    const bold = (from: string, length = from.length) => change(source, shown(tokens(source)).indexOf(from), length, typed(from, ['bold']))!;
    for (const chosen of ['here. The', 'high. And', 'words here. The slope', 'slope']) {
      const out = bold(chosen);
      expect(words(out), chosen).toBe(source);
    }
    // typing at the edges and inside leaves both markers on their own places
    const typedAt = (word: string, text: string) => change(source, shown(tokens(source)).indexOf(word), 0, typed(text))!;
    expect(typedAt('slope', 'steep ')).toBe(source.replace('slope', 'steep slope'));
    expect(typedAt('And', 'So. ')).toBe(source.replace('And', 'So. And'));
    // at the start edge as well, what is typed stays outside the claim
    expect(typedAt('The', 'So. ')).toBe(source.replace('here.\n', 'here.\nSo. '));
  });

  it('refuses when a comment has no sure place', () => {
    const source = 'the old % note\nwords stay';
    // both neighbours of the comment are replaced
    expect(change(source, 4, 9, typed('new terms'))).toBeNull();
    // one neighbour is enough to know where it belongs
    expect(change(source, 4, 3, typed('red'))).toBe('the red % note\nwords stay');
    expect(change(source, 8, 5, typed('terms'))).toBe('the old % note\nterms stay');
  });

  it('adds and removes formatting around a selection', () => {
    expect(change('one two three', 4, 3, typed('two', ['bold']))).toBe('one \\textbf{two} three');
    expect(change('one \\textbf{two} three', 4, 3, typed('two'))).toBe('one two three');
    expect(change('\\emph{ab cd}', 3, 2, typed('cd', ['bold', 'italic']))).toBe('\\emph{ab \\textbf{cd}}');
  });

  it('keeps a control word apart from letters typed after it', () => {
    expect(change('\\LaTeX{}x', 1, 1, [])).toBe('\\LaTeX{}');
    const out = change('\\alpha, b', 1, 2, typed('z'))!;
    expect(shown(tokens(out))).toBe('\u25a1zb');
  });
});

const WORDS = [
  'alpha', 'beta ', ' ', ' ', '\n', ' % c\n', '\\textbf{', '\\emph{', '}', '}', '$x^2$', '\\cite{a}', '\\ref{b}', '~', '--',
  '``', "''", '\\%', '\\&', "\\'e", '\\LaTeX ', '\\LaTeX{}', '\\mycmd{z}', '\\footnote{f}', '.', ',', '\uD55C\uAE00', '\\\\ ', '\\_', '\\verb|x|', '{g}',
];
const soup = (r: ReturnType<typeof random>) => Array.from({ length: r.int(14) }, () => r.pick(WORDS)).join('').trim();
const INSERTS = [' ', 'a', 'Z', '%', '\\', '{', '}', '$', '&', '~', '\uAC00', '.', '-', "'", '"'];

/** Checks that a random change is written as asked (or refused), leaving every other byte alone. */
function randomEdit(source: string, r: ReturnType<typeof random>): 'written' | 'refused' | 'skip' {
  const inline = parseInline(source, 0, source.length);
  if (!inline) return 'skip';
  const list: InlineToken[] = inline.units.map(({ text, atom, marks }) => ({ text, atom, marks }));
  const at = r.int(list.length + 1);
  const kind = r.int(4);
  const around = list[Math.max(0, at - 1)]?.marks ?? [];
  if (kind === 0) list.splice(at, 0, ...typed(r.pick(INSERTS) + (r.chance(0.5) ? r.pick(INSERTS) : ''), around));
  else if (kind === 1) list.splice(at, 1 + r.int(5));
  else if (kind === 2) list.splice(at, 1 + r.int(4), ...typed(r.pick(INSERTS), around));
  else {
    const mark = r.pick<MarkType>(['bold', 'italic', 'code']);
    for (let i = at; i < Math.min(list.length, at + 1 + r.int(6)); i++) {
      const has = list[i]!.marks.includes(mark);
      list[i] = { ...list[i]!, marks: has ? list[i]!.marks.filter((m) => m !== mark) : [...list[i]!.marks, mark].sort() };
    }
  }
  const edits = writeInline(source, inline, list);
  if (!edits) return 'refused';
  const next = applyEdits(source, edits);
  // edits are ordered, inside the text, and everything outside them is byte for byte the same
  let pos = 0;
  for (const e of edits) {
    expect(e.from >= pos && e.to <= source.length, JSON.stringify([source, edits])).toBe(true);
    pos = e.to;
  }
  expect(parseInline(next, 0, next.length), JSON.stringify([source, next])).not.toBeNull();
  const comments = (s: string) => [...s.matchAll(/(?<!\\)(?:\\\\)*%/g)].length;
  // a comment inside an atom goes with it
  const inAtoms = inline.units.filter((u) => u.atom).reduce((sum, u) => sum + comments(source.slice(u.from, u.to)), 0);
  if (comments(next) < comments(source) - inAtoms) throw new Error(`comment lost: ${JSON.stringify([source.slice(Math.max(0, edits[0]!.from - 80), edits[0]!.from + 80), edits])}`);
  // formatting alone never moves a comment away from the words around it
  if (kind === 3) {
    const plain = (s: string) => {
      const read = parseInline(s, 0, s.length)!;
      return [...s.matchAll(/(?<!\\)%[^\n]*/g)].map((m) => [m[0].replace(/\}+$/, ''), read.units.filter((u) => u.from < m.index && (u.atom || u.text !== ' ')).length]);
    };
    if (!inAtoms) expect(plain(next), JSON.stringify([source, next])).toEqual(plain(source));
  }
  return 'written';
}

describe('random inline edits', { timeout: 120_000 }, () => {
  it('are written as asked or refused, never anything else', () => {
    const r = random(11);
    const count = { written: 0, refused: 0, skip: 0 };
    for (let n = 0; n < 6000; n++) count[randomEdit(soup(r), r)]++;
    expect(count.written).toBeGreaterThan(3000);
    // refusing is safe but should be rare
    expect(count.refused).toBeLessThan(count.written / 25);
  });
});

/* The inline mapping over real documents: every unit is where it says, and an edit stays local. */
const TEXMF = '/usr/share/texlive/texmf-dist';
function texFiles(dir: string, out: string[] = []): string[] {
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, d.name);
    if (d.isDirectory()) texFiles(path, out);
    else if (/\.tex$/.test(d.name)) out.push(path);
  }
  return out;
}

describe.skipIf(!existsSync(TEXMF))('the TeX Live corpus', { timeout: 300_000 }, () => {
  it('maps paragraphs without changing a byte, and edits them locally', () => {
    const r = random(12);
    let mapped = 0;
    const edited = { written: 0, refused: 0, skip: 0 };
    for (const path of texFiles(TEXMF)) {
      const source = readFileSync(path, 'utf8');
      if (source.length > 150_000) continue;
      for (const block of blocks(source)) {
        if (block.kind !== 'paragraph' || block.contentTo - block.contentFrom > 4000) continue;
        const text = source.slice(block.contentFrom, block.contentTo);
        const inline = parseInline(text, 0, text.length);
        if (!inline) continue;
        mapped++;
        // nothing to change means no edit, and units are ordered pieces of the source
        expect(writeInline(text, inline, inline.units), path).toEqual([]);
        let pos = 0;
        for (const u of inline.units) {
          expect(u.from >= pos && u.to > u.from && u.to <= text.length, `${path}: ${text}`).toBe(true);
          pos = u.to;
        }
        if (mapped % 5 === 0) edited[randomEdit(text, r)]++;
      }
    }
    expect(mapped).toBeGreaterThan(3000);
    expect(edited.refused).toBeLessThan(edited.written / 10);
    console.log(`corpus: ${mapped} paragraphs mapped, ${edited.written} edits written, ${edited.refused} refused`);
  });
});

/* ---------- blocks ---------- */

const comparable = (list: Block[]) => list.map(({ id: _, ...b }) => b);
const PIECES = [
  'Text one.', 'more text', ' ', '\n', '\n', '\n\n', '% c\n', '\\section{S}', '\\label{l}', '{', '}', '$', '\\[', '\\]',
  '\\begin{itemize}', '\\end{itemize}', '\\item ', '\\begin{verbatim}\n', '\\end{verbatim}', '\\end{document}', '\\url{', '%', '\\', 'x',
];

describe('incremental blocks', { timeout: 120_000 }, () => {
  it('always equal a full read', () => {
    const r = random(13);
    let local = 0;
    for (let n = 0; n < 400; n++) {
      const body = Array.from({ length: 4 + r.int(10) }, () => r.pick(['A paragraph.', '\\section{T}', '\\begin{itemize}\n\\item a\n\\end{itemize}', '$$x$$', '% note', 'b % c', '\\begin{equation}\n x\n\\end{equation}']))
        .join(r.pick(['\n\n', '\n\n', '\n']));
      let source = r.chance(0.5) ? `\\documentclass{a}\n\\begin{document}\n${body}\n\\end{document}\n` : body;
      let list = blocks(source);
      for (let step = 0; step < 25; step++) {
        const from = r.int(source.length + 1);
        const to = Math.min(source.length, from + (r.chance(0.6) ? 0 : r.int(12)));
        const insert = r.chance(0.6) ? r.pick(['q', ' ', '\n', 'ab']) : r.pick(PIECES);
        const next = source.slice(0, from) + insert + source.slice(to);
        const update = updateBlocks(list, source, next);
        expect(comparable(update.blocks), JSON.stringify([source, from, to, insert])).toEqual(comparable(blocks(next)));
        if (update.removed < list.length) local++;
        source = next;
        list = update.blocks;
      }
    }
    expect(local).toBeGreaterThan(500);
  });

  it('reads only the neighbourhood while ordinary text is typed', () => {
    for (const [head, tail] of [['', ''], ['\\documentclass{a}\n\\begin{document}\n', '\\end{document}\n']] as const) {
      let source = `${head}${Array.from({ length: 30 }, (_, i) => `Paragraph ${i} here.`).join('\n\n')}\n${tail}`;
      let list = blocks(source);
      for (const i of [2, 15, 28]) {
        const at = source.indexOf(`Paragraph ${i} `) + 5;
        const next = `${source.slice(0, at)}x${source.slice(at)}`;
        const update = updateBlocks(list, source, next);
        expect(update.removed).toBeLessThanOrEqual(3);
        expect(comparable(update.blocks)).toEqual(comparable(blocks(next)));
        [source, list] = [next, update.blocks];
      }
    }
  });
});

describe('structural edits', () => {
  const doc = '\\documentclass{article}\n\\begin{document}\n\\section{One}\\label{a}\n\nText A.\n\n\\subsection{Sub}\n\nText B.\n\n\\section*{Star}\n\nText C.\n\n\\section{Two}\n\n% about D\nText D.\n\\end{document}\n';
  const at = (list: Block[], text: string) => list.findIndex((b) => doc.slice(b.contentFrom, b.contentTo).includes(text));

  it('numbers headings and finds the extent of a section', () => {
    const list = blocks(doc);
    expect([...sectionNumbers(list).values()]).toEqual(['1', '1.1', '2']);
    expect(sectionEnd(list, at(list, '{One}'))).toBe(at(list, 'Text B'));
  });

  it('moves a whole section with its contents', () => {
    const list = blocks(doc);
    const first = at(list, '{Two}');
    const out = applyEdits(doc, moveBlockRange(doc, first, sectionEnd(list, first), at(list, '{One}')));
    expect(out.indexOf('{Two}')).toBeLessThan(out.indexOf('{One}'));
    expect(out).toContain('\\section{Two}\n\n% about D\nText D.\n\n\\section{One}');
    expect(out.split('\n').filter(Boolean).sort()).toEqual(doc.split('\n').filter(Boolean).sort());
  });

  it('converts between paragraph, heading and list', () => {
    const block = blocks('Some\n  words.')[0]!;
    expect(applyEdits('Some\n  words.', toHeading('Some\n  words.', block, 2))).toBe('\\section{Some words.}');
    const listed = applyEdits('Some\n  words.', toList('Some\n  words.', block, 'itemize'));
    expect(listed).toBe('\\begin{itemize}\n  \\item Some\n    words.\n\\end{itemize}');
    expect(applyEdits(listed, toList(listed, blocks(listed)[0]!, 'enumerate'))).toContain('\\begin{enumerate}');
    expect(applyEdits(listed, toParagraph(listed, blocks(listed)[0]!))).toBe('Some\n    words.');
    const heading = '\\subsection{T}\\label{x}';
    expect(applyEdits(heading, toParagraph(heading, blocks(heading)[0]!))).toBe('T\\label{x}');
    expect(applyEdits(heading, setHeading(heading, blocks(heading)[0]!, { level: 2, starred: true, label: 'y' }))).toBe('\\section*{T}\\label{y}');
  });

  it('splits and joins paragraphs', () => {
    expect(applyEdits('ab cd', [splitParagraph('ab cd', 2)])).toBe('ab\n\ncd');
    const two = 'ab\n\ncd';
    const [a, b] = blocks(two);
    expect(applyEdits(two, joinParagraphs(two, a!, b!))).toBe('ab\ncd');
    const comment = 'ab\n\n% k\ncd';
    expect(joinParagraphs(comment, blocks(comment)[0]!, blocks(comment)[1]!)).toEqual([]);
  });

  it('adds, removes, indents and outdents list items', () => {
    const source = '\\begin{itemize}\n  \\item one\n  \\item two three\n  \\item four % k\n\\end{itemize}';
    const view = listView(source, blocks(source)[0]!)!;
    expect(view.items).toHaveLength(3);
    expect(applyEdits(source, [addItem(source, view, 0)])).toContain('\\item one\n  \\item \n  \\item two');
    const split = source.indexOf('three');
    expect(applyEdits(source, [addItem(source, view, 1, split)])).toContain('\\item two\n  \\item three\n');
    expect(applyEdits(source, [removeItem(source, view, 0)])).not.toContain('one');
    const nested = applyEdits(source, indentItem(source, view, 1));
    expect(nested).toBe('\\begin{itemize}\n  \\item one\n    \\begin{itemize}\n      \\item two three\n    \\end{itemize}\n  \\item four % k\n\\end{itemize}');
    const outer = listView(nested, blocks(nested)[0]!)!;
    const innerFrom = nested.indexOf('\\begin{itemize}', 3);
    const inner = listView(nested, { contentFrom: innerFrom, contentTo: nested.indexOf('\\end{itemize}') + 13 })!;
    expect(applyEdits(nested, outdentItem(nested, outer, inner, 0))).toBe(source);
  });
});
