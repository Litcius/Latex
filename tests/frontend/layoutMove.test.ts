import { applyEdits } from '@litcius/latex-model';
import { describe, expect, it } from 'vitest';
import { bodyItems, move, MOVE_REFUSALS } from '../../src/features/layout/move';

const FIGURE = '% about the figure\r\n\\begin{figure}\r\n  \\includegraphics{a} % kept\r\n  \\caption{C}\\label{f}\r\n\\end{figure}';
const doc = (...parts: string[]) => `\\documentclass{article}\r\n\\begin{document}\r\n${parts.join('\r\n\r\n')}\r\n\\end{document}\r\n`;
const BLOCKS = ['\\section{S}', 'One %c', '\\begin{equation}\r\n x\r\n\\end{equation}', 'Two\r\nlines.'];
const start = (text: string) => text.indexOf('\\begin{figure}');
const moved = (text: string, gap: number) => {
  const plan = move(text, start(text), gap);
  if (typeof plan === 'string') return plan;
  const next = applyEdits(text, plan.edits);
  expect(plan.figureFrom).toBe(start(next));
  return next;
};
/** the document without the figure and without white space */
const rest = (text: string) => text.replace(FIGURE, '').replace(/\s+/g, ' ').replace(/ +/g, '');

describe('moving a figure block', () => {
  it('changes only its place, and moving back gives the identical file', () => {
    for (let from = 0; from <= BLOCKS.length; from++) {
      const text = doc(...BLOCKS.slice(0, from), FIGURE, ...BLOCKS.slice(from));
      for (let gap = 0; gap <= BLOCKS.length + 1; gap++) {
        const next = moved(text, gap);
        expect(next).toContain(FIGURE);
        expect(rest(next)).toBe(rest(text));
        if (next !== text) expect(moved(next, gap > from ? from : from + 1)).toBe(text);
      }
    }
  });

  it('keeps paragraphs as they were around a figure written inside one', () => {
    const text = doc(`Start\r\n${FIGURE}\r\nend.`, 'Next.');
    const next = moved(text, 4);
    expect(next).toContain('Start\r\nend.\r\n\r\nNext.\r\n% about');
    expect(bodyItems(next).items).toHaveLength(3);
  });

  it('keeps claim markers with the figure', () => {
    const text = doc('One', `%litcius:begin:c1\r\n${FIGURE}\r\n%litcius:end:c1`, 'Two');
    expect(moved(text, 0)).toContain('\\begin{document}\r\n%litcius:begin:c1\r\n% about the figure');
    expect(moved(text, 0)).toContain('%litcius:end:c1\r\n\r\nOne');
  });

  it('refuses what could change the meaning', () => {
    const refused = (before: string, after: string) => move(doc(before, FIGURE, after), start(doc(before, FIGURE, after)), 3);
    expect(refused('A', '\\setlength{\\parindent}{0pt}\r\n\r\nB')).toBe(MOVE_REFUSALS.setting);
    const uses = doc(FIGURE.replace('{C}', '{\\name}'), '\\newcommand{\\name}{x}', 'B');
    expect(move(uses, start(uses), 3)).toBe(MOVE_REFUSALS.setting);
    expect(refused('A', '\\begingroup\r\n\r\nB')).toBe(MOVE_REFUSALS.scope);
    expect(refused('A', '\\iffalse\r\n\r\nB')).toBe(MOVE_REFUSALS.scope);
    expect(refused('A', '%litcius:begin:c\r\nB1\r\n\r\nB2\r\n%litcius:end:c')).toBe(MOVE_REFUSALS.claim);
    expect(refused('A', '\\input{more}\r\n\r\nB')).toBe(MOVE_REFUSALS.setting);
    const nested = doc(`\\begin{minipage}{2cm}\r\n${FIGURE}\r\n\\end{minipage}`, 'B');
    expect(move(nested, start(nested), 0)).toBe(MOVE_REFUSALS.nested);
  });
});
