import type { SyntaxNode, Range } from './types';
import { walk } from './parser';

export const SECTION_LEVELS: Record<string, number> = {
  part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5, subparagraph: 6,
};
export const EQUATION_ENVS = new Set([
  'equation', 'equation*', 'align', 'align*', 'gather', 'gather*', 'multline', 'multline*', 'alignat', 'alignat*',
  'eqnarray', 'eqnarray*', 'flalign', 'flalign*', 'displaymath',
]);
export const DEFINITION_COMMANDS = new Set([
  'newcommand', 'renewcommand', 'providecommand', 'DeclareRobustCommand', 'newenvironment', 'renewenvironment',
  'DeclareMathOperator',
]);

export const isTrivia = (n: SyntaxNode): boolean =>
  n.type === 'whitespace' || n.type === 'parbreak' || n.type === 'comment';

/** Replaces comment characters with blanks, keeping every offset. */
export const blankComments = (s: string): string =>
  s.replace(/(\\[\s\S])|%[^\r\n]*/g, (m, esc: string | undefined) => (esc ? m : ' '.repeat(m.length)));

/** Text of an argument without comments, trimmed. */
export const argText = (source: string, arg: SyntaxNode | undefined): string =>
  arg ? blankComments(source.slice(arg.contentFrom ?? arg.from, arg.contentTo ?? arg.to)).trim() : '';

export const groupArgs = (n: SyntaxNode): SyntaxNode[] => n.args?.filter((a) => a.type !== 'optional') ?? [];
export const optionalArgs = (n: SyntaxNode): SyntaxNode[] => n.args?.filter((a) => a.type === 'optional') ?? [];

export interface ListItem extends Range { value: string }
/** Splits a comma separated argument into trimmed items with their ranges. */
export function listItems(source: string, arg: SyntaxNode | undefined): ListItem[] {
  if (!arg) return [];
  const start = arg.contentFrom ?? arg.from;
  const text = blankComments(source.slice(start, arg.contentTo ?? arg.to));
  const items: ListItem[] = [];
  let offset = 0;
  for (const part of text.split(',')) {
    const value = part.trim();
    if (value) {
      const from = start + offset + part.indexOf(value[0]!);
      items.push({ value, from, to: from + value.length });
    }
    offset += part.length + 1;
  }
  return items;
}

export function findFirst(node: SyntaxNode, test: (n: SyntaxNode) => boolean): SyntaxNode | null {
  let found: SyntaxNode | null = null;
  walk(node, (n) => {
    if (found) return false;
    if (test(n)) {
      found = n;
      return false;
    }
    return true;
  });
  return found;
}

/** The \label following `siblings[at]`, separated only by blanks (no blank line) or comments. */
export function followingLabel(siblings: SyntaxNode[], at: number): SyntaxNode | null {
  for (let i = at + 1; i < siblings.length; i++) {
    const n = siblings[i]!;
    if (n.type === 'whitespace' || n.type === 'comment') continue;
    return n.type === 'command' && n.name === 'label' ? n : null;
  }
  return null;
}
