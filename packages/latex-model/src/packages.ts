import type { SyntaxNode, TextEdit } from './types';
import { parse, walk } from './parser';
import { detectEol } from './edits';
import { DEFINITION_COMMANDS, groupArgs, listItems } from './nodes';

/** Position after the line holding `at`, when only blanks or a comment follow on it. */
function afterLine(source: string, at: number): { at: number; lead: boolean } {
  const m = /^[ \t]*(?:%[^\r\n]*)?(?:\r\n|\n|\r)/.exec(source.slice(at));
  return m ? { at: at + m[0].length, lead: false } : { at, lead: true };
}

/** Adds the missing `\usepackage` lines to the preamble; [] for files without one. */
/** `tikzlibrary:name` and `pgfplotscompat` stand for the preamble lines drawings need. */
function preambleLine(name: string): string {
  if (name.startsWith('tikzlibrary:')) return `\\usetikzlibrary{${name.slice('tikzlibrary:'.length)}}`;
  if (name === 'pgfplotscompat') return '\\pgfplotsset{compat=1.16}';
  return `\\usepackage{${name}}`;
}

export function ensurePackages(source: string, packages: readonly string[]): TextEdit[] {
  const tree = parse(source);
  const top = tree.root.children!;
  const document = top.find((n) => n.type === 'environment' && n.name === 'document');
  const documentClass = top.find((n) => n.type === 'command' && n.name === 'documentclass');
  if (!document && !documentClass) return [];
  const limit = document ? document.from : source.length;
  const present = new Set<string>();
  let last: SyntaxNode | null = null;
  walk(tree.root, (n) => {
    if (n.from >= limit && n !== tree.root) return false;
    if (n.type !== 'command') return true;
    if (DEFINITION_COMMANDS.has(n.name!)) return false;
    if (n.name === 'usepackage' || n.name === 'RequirePackage') {
      for (const item of listItems(source, groupArgs(n)[0])) present.add(item.value);
    }
    if (n.name === 'usetikzlibrary') {
      for (const item of listItems(source, groupArgs(n)[0])) present.add(`tikzlibrary:${item.value}`);
    }
    if (n.name === 'pgfplotsset' && source.slice(n.from, n.to).includes('compat')) present.add('pgfplotscompat');
    return true;
  });
  for (const n of top) {
    if (n.from < limit && n.type === 'command' && (n.name === 'usepackage' || n.name === 'RequirePackage')) last = n;
  }
  const missing = [...new Set(packages)].filter((p) => !present.has(p));
  if (!missing.length) return [];
  const eol = detectEol(source);
  const lines = missing.map(preambleLine).join(eol);
  const anchor = last ?? documentClass;
  if (!anchor) return [{ from: limit, to: limit, insert: lines + eol }];
  const { at, lead } = afterLine(source, anchor.to);
  return [{ from: at, to: at, insert: lead ? eol + lines : lines + eol }];
}

const CONTENT_PACKAGES: [RegExp, string][] = [
  [/\\(?:begin\{(?:[pbBvV]?matrix|smallmatrix|cases|aligned|gathered|split|subarray)\}|text(?![a-zA-Z])|eqref|dfrac|tfrac|binom|operatorname|iint|iiint|boldsymbol|overset|underset|xrightarrow|xleftarrow|substack)/, 'amsmath'],
  [/\\(?:mathbb|mathfrak|leqslant|geqslant|varnothing|nexists|therefore|because|lesssim|gtrsim|square|blacksquare|triangleq)(?![a-zA-Z])/, 'amssymb'],
  [/\\bm(?![a-zA-Z])/, 'bm'],
  [/\\(?:coloneqq|eqqcolon|coloneq|mathclap|prescript|DeclarePairedDelimiter)(?![a-zA-Z])/, 'mathtools'],
  [/\\(?:SI|qty|num|unit|si)(?![a-zA-Z])\s*[{[]/, 'siunitx'],
  [/\\includegraphics(?![a-zA-Z])/, 'graphicx'],
  [/\\(?:textcolor|colorbox)(?![a-zA-Z])/, 'xcolor'],
  [/\\(?:url|href)(?![a-zA-Z])/, 'hyperref'],
];

/** Packages needed by commands used inside cell, caption or formula source. */
export function contentPackages(latex: string): string[] {
  return CONTENT_PACKAGES.filter(([re]) => re.test(latex)).map(([, name]) => name);
}
