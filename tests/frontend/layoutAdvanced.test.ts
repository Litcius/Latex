import { applyEdits } from '@litcius/latex-model';
import { describe, expect, it } from 'vitest';
import {
  crowdedRows, parts, setPartCaption, setPartLabel, setPartWidth, setSeparator, setSpan, SPAN_REFUSALS, swapParts,
} from '../../src/features/layout/advanced';
import { type Edits, REFUSALS } from '../../src/features/layout/edit';

const A = '\\begin{subfigure}{.45\\textwidth}\\includegraphics[width=\\textwidth]{a}\\caption{A}\\label{s:a}\\end{subfigure}';
const B = '\\begin{subfigure}{.45\\textwidth}\\includegraphics{b}\\end{subfigure}';
const TEXT = `\\begin{figure*}[t]\n  ${A}\n  \\hfill % \\textwidth\n  ${B}\n  \\caption{Both}\n\\end{figure*}\n`;
const all = (text: string) => ({ from: 0, to: text.trimEnd().length });
const after = (text: string, edits: Edits) => {
  if (typeof edits === 'string') throw new Error(edits);
  return applyEdits(text, edits);
};

describe('full width', () => {
  it('renames the environment, and takes widths of the page back to the column', () => {
    const single = after(TEXT, setSpan(TEXT, all(TEXT), false));
    expect(single).toBe(TEXT.replaceAll('figure*', 'figure').replace(/(\{\.45|width=)\\textwidth/g, '$1\\linewidth'));
    expect(after(single, setSpan(single, all(single), true))).toContain('\\begin{figure*}[t]');
  });

  it('refuses where LaTeX would not do what was asked', () => {
    const here = '\\begin{figure}[H]\nx\n\\end{figure}';
    expect(setSpan(here, all(here), true)).toBe(SPAN_REFUSALS.here);
    const columns = '\\begin{multicols}{2}\n\\begin{figure*}\nx\n\\end{figure*}\n\\end{multicols}';
    expect(setSpan(columns, { from: 21, to: 55 }, false)).toBe(SPAN_REFUSALS.columns);
  });
});

describe('compound figures', () => {
  it('edits one part and leaves the other', () => {
    const range = all(TEXT);
    expect(parts(TEXT, range).map((p) => p.label?.name ?? null)).toEqual(['s:a', null]);
    expect(after(TEXT, swapParts(TEXT, range, 0))).toBe(TEXT.replace(A, 'X').replace(B, A).replace('X', B));
    expect(after(TEXT, setPartWidth(TEXT, range, 1, '.5\\textwidth'))).toContain('{.5\\textwidth}\\includegraphics{b}');
    expect(after(TEXT, setPartCaption(TEXT, range, 1, 'Two'))).toContain('{b}\\caption{Two}\\end{subfigure}');
    expect(setPartLabel(TEXT, range, 1, 's:b')).toBe(REFUSALS.noCaption);
    expect(setPartCaption(TEXT, range, 0, 'a % b')).toBe(REFUSALS.caption);
  });

  it('puts parts on rows of their own, and counts crowded rows', () => {
    expect(setSeparator(TEXT, all(TEXT), 0, 'row')).toBe(SPAN_REFUSALS.separator); // a comment stands between
    const plain = TEXT.replace(' % \\textwidth', '');
    expect(after(plain, setSeparator(plain, all(plain), 0, 'row'))).toContain(`${A}\n  \\par\\medskip\n  ${B}`);
    const wide = plain.replaceAll('.45', '.6');
    expect(crowdedRows(plain, all(plain))).toBe(0);
    expect(crowdedRows(wide, all(wide))).toBe(1);
  });
});
