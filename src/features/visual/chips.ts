/** How an atomic piece of inline source is shown. */
import { t } from '../../i18n';
import type { Refs, Target } from './refs';

const ACCENTLESS = /^\\(LaTeX|TeX|LaTeXe)\b/;

export interface Chip {
  kind: string;
  label: string;
  title?: string;
  /** a reference or citation to something that does not exist */
  missing?: boolean;
  /** spacing, in CSS units */
  width?: string;
}

/** Widths of the spacing commands, in em. */
const SPACES: Record<string, number> = {
  '\\quad': 1, '\\qquad': 2, '\\,': 0.17, '\\thinspace': 0.17, '\\:': 0.22, '\\>': 0.22, '\\;': 0.28, '\\!': 0, '\\enspace': 0.5, '\\ ': 0.33, '\\newblock': 0.3,
};
const UNITS: Record<string, string> = { em: 'em', ex: 'ex', pt: 'pt', mm: 'mm', cm: 'cm', in: 'in', bp: 'pt', pc: 'pc' };

function spacing(text: string): Chip | null {
  if (Object.hasOwn(SPACES, text)) return { kind: 'space', label: '', width: `${SPACES[text]}em` };
  const length = /^\\hspace\*?\s*\{\s*(-?(?:\d+(?:\.\d*)?|\.\d+))\s*(em|ex|pt|mm|cm|in|bp|pc)\s*\}$/.exec(text);
  return length ? { kind: 'space', label: '', width: `${Math.max(0, Number(length[1]))}${UNITS[length[2]!]}` } : null;
}

const AUTOREF: Partial<Record<Target['kind'], string>> = { equation: 'Equation', figure: 'Figure', table: 'Table' };

/** `Equation 3` for `\autoref`, `eq. (3)` for `\cref`; null when the name is not known. */
function named(command: string, targets: Target[], names: Refs['names']): string | null {
  const numbers = targets.map((x) => (x.kind === 'equation' && command !== 'autoref' ? `(${x.number})` : x.number!));
  const { kind, level = 'section' } = targets[0]!;
  if (!names) return numbers.join(', ');
  if (targets.some((x) => x.kind !== kind)) return null;
  if (command === 'autoref') {
    const name = kind === 'section' ? level : AUTOREF[kind];
    return name ? `${name} ${numbers[0]}` : null;
  }
  // cleveref groups and compresses longer lists in ways not repeated here
  if (targets.length > 2) return null;
  const many = targets.length > 1;
  const capital = command === 'Cref' || names.capital;
  const short = command === 'cref' && names.short;
  let word: string;
  if (kind === 'equation') word = short ? (many ? 'eqs.' : 'eq.') : many ? 'equations' : 'equation';
  else if (kind === 'figure') word = short ? (many ? 'figs.' : 'fig.') : many ? 'figures' : 'figure';
  else if (kind === 'table') word = many ? 'tables' : 'table';
  else if (kind === 'section') word = `${level === 'chapter' ? 'chapter' : 'section'}${many ? 's' : ''}`;
  else return null;
  if (capital) word = word[0]!.toUpperCase() + word.slice(1);
  return `${word} ${numbers.join(' and ')}`;
}

function reference(command: string, keys: string[], refs: Refs | null): Chip {
  const shown = command === 'eqref' ? `(${keys.join(', ')})` : `\u2192 ${keys.join(', ')}`;
  if (!refs) return { kind: 'ref', label: shown };
  const targets = keys.map((k) => refs.label(k));
  const missing = keys.filter((_, i) => targets[i] === 'missing');
  if (missing.length) return { kind: 'ref', label: `? ${missing.join(', ')}`, missing: true, title: t('Not found in the project: {key}', { key: missing.join(', ') }) };
  const found = targets as (Target | null)[];
  let label: string | null = null;
  if (command === 'pageref') label = found[0]?.page ?? null;
  else if (found.every((x) => x && x.number !== null)) {
    const known = found as Target[];
    if (command === 'ref') label = known[0]!.number;
    else if (command === 'eqref') label = `(${known[0]!.number})`;
    else if (/^(autoref|cref|Cref)$/.test(command)) label = named(command, known, refs.names);
  }
  return { kind: 'ref', label: label ?? shown };
}

/** Commands whose citation a numeric style prints as just the bracketed numbers. */
const NUMERIC = /^(?:cite|citep|parencite|autocite)$/;

function citation(command: string, options: string[], keys: string[], refs: Refs | null): Chip {
  const plain: Chip = { kind: 'cite', label: `[${keys.join(',')}]` };
  if (!refs || command === 'nocite') return plain;
  const numbers = keys.map((k) => refs.cite(k));
  const missing = keys.filter((_, i) => numbers[i] === 'missing');
  if (missing.length) {
    return {
      kind: 'cite', missing: true, label: `[${keys.map((k, i) => (numbers[i] === 'missing' ? `? ${k}` : numbers[i] ?? k)).join(', ')}]`,
      title: t('Not found in the project: {key}', { key: missing.join(', ') }),
    };
  }
  if (!NUMERIC.test(command) || numbers.some((n) => n === null)) return plain;
  const [before, after] = options.length > 1 ? [options[0], options[1]] : [undefined, options[0]];
  return { kind: 'cite', label: `[${before ? `${before} ` : ''}${numbers.join(', ')}${after ? `, ${after.replace(/~/g, '\u00a0')}` : ''}]` };
}

const unescaped = (s: string) => s.replace(/\\([%#&_~{}])/g, '$1');

/** The address of a `\url` or `\href`. */
export function linkOf(src: string): string | null {
  const m = /^\\(?:url|href)\s*\{((?:\\.|[^{}\\])*)\}/.exec(src.trim());
  return m ? unescaped(m[1]!).trim() : null;
}

/** The keys a reference or citation points to. */
export function keysOf(src: string): { type: 'label' | 'cite'; keys: string[] } | null {
  const m = /^\\([a-zA-Z]*cite[a-zA-Z]*|eqref|(?:page|auto|name|c|C|v)?ref)\*?(?:\[[^\]]*\])*\{([^}]*)\}$/.exec(src.trim());
  return m ? { type: m[1]!.includes('cite') ? 'cite' : 'label', keys: m[2]!.split(',').map((k) => k.trim()).filter(Boolean) } : null;
}

export function chipFor(src: string, refs: Refs | null = null): Chip {
  const text = src.trim() || src;
  if (text.startsWith('$') || text.startsWith('\\(')) return { kind: 'math', label: text };
  // the backslash-space command loses its space to trimming
  const space = spacing(text === '\\' ? '\\ ' : text);
  if (space) return space;
  let m: RegExpExecArray | null;
  const keys = keysOf(text);
  if (keys?.type === 'cite') {
    const command = /^\\([a-zA-Z]+)/.exec(text)![1]!;
    return citation(command, [...text.matchAll(/\[([^\]]*)\]/g)].map((x) => x[1]!), keys.keys, refs);
  }
  if (keys) return reference(/^\\([a-zA-Z]+)/.exec(text)![1]!, keys.keys, refs);
  if ((m = /^\\label\{([^}]*)\}$/.exec(text))) return { kind: 'label', label: `# ${m[1]}` };
  if ((m = /^\\footnote\{([\s\S]*)\}$/.exec(text))) return { kind: 'footnote', label: `note: ${m[1]!.slice(0, 12)}` };
  if ((m = /^\\(?:url|href)\{([^}]*)\}(?:\{([\s\S]*)\})?$/.exec(text))) return { kind: 'link', label: unescaped(m[2] || m[1]!) };
  const word = ACCENTLESS.exec(text);
  if (word) return { kind: 'word', label: word[1]! };
  if (text === '\\\\') return { kind: 'break', label: '\u21b5' };
  return { kind: 'raw', label: text.length > 40 ? `${text.slice(0, 39)}\u2026` : text };
}
