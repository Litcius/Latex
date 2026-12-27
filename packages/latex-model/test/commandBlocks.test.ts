import { describe, expect, it } from 'vitest';
import { applyEdits, blocks, deleteBlock, duplicateBlock, joinParagraphs, moveBlock, updateBlocks } from '../src';

const doc = (body: string) => `\\documentclass{article}\n\\begin{document}\n${body}\\end{document}\n`;
const body = '\\maketitle\nText.\n\n\\newpage Next \\label{a} page.\n\n\\clearpage % why\n\\tableofcontents\nLast.\n';
const content = (s: string) => blocks(s).filter((b) => b.id !== 'preamble' && b.id !== 'end').map((b) => s.slice(b.contentFrom, b.contentTo));

describe('commands that begin a paragraph', () => {
  for (const [name, source] of [['LF', doc(body)], ['CRLF', doc(body).replace(/\n/g, '\r\n')]] as const) {
    it(`get blocks of their own that still cover the source (${name})`, () => {
      expect(content(source)).toEqual(['\\maketitle', 'Text.', '\\newpage', 'Next \\label{a} page.', '\\clearpage % why', '\\tableofcontents', 'Last.']);
      expect(blocks(source).map((b) => source.slice(b.from, b.to)).join('')).toBe(source);
    });

    it(`are never joined to text, and can be deleted, moved and duplicated (${name})`, () => {
      const list = blocks(source);
      expect(joinParagraphs(source, list[1]!, list[2]!)).toEqual([]);
      for (let i = 1; i < list.length - 1; i++) {
        for (const edits of [deleteBlock(source, i), duplicateBlock(source, i), moveBlock(source, i, 1), moveBlock(source, i, list.length - 2)]) {
          const next = applyEdits(source, edits);
          // no command has run into the words beside it
          expect(next).not.toMatch(/\\(?:maketitle|newpage|clearpage|tableofcontents)[a-zA-Z]/);
          expect(blocks(next).map((b) => next.slice(b.from, b.to)).join('')).toBe(next);
        }
      }
      expect(applyEdits(source, deleteBlock(source, 2))).toBe(source.replace(/\r?\nText\./, ''));
    });
  }

  it('leaves a command inside a paragraph, or glued to what follows, where it is', () => {
    expect(content(doc('Words\n\\newpage\nmore.\n'))).toEqual(['Words\n\\newpage\nmore.']);
    expect(content(doc('\\newpage\\noindent Text.\n'))).toEqual(['\\newpage\\noindent Text.']);
  });

  it('are read the same after an edit as from scratch', () => {
    let source = doc(body);
    let list = blocks(source);
    for (const [a, b] of [['Text.', 'Texts.'], ['Next', 'x Next'], ['\\maketitle\n', '\\maketitle'], ['\\newpage ', '\\newpage']] as const) {
      const next = source.replace(a, b);
      list = updateBlocks(list, source, next).blocks;
      expect(list.map((x) => ({ ...x, id: '' }))).toEqual(blocks(next).map((x) => ({ ...x, id: '' })));
      source = next;
    }
  });
});
