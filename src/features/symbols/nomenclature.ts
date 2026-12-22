/** The generated nomenclature and abbreviation sections, kept between marker comments. */
import { balancedBraces, escapeLatex, insertionPoint, type TextEdit } from '@litcius/latex-model';
import { t } from '../../i18n';

export interface SymbolEntry {
  id: string;
  kind: 'symbol' | 'abbreviation';
  /** math for symbols, plain text for abbreviations */
  symbol: string;
  name: string;
  meaning: string;
  /** siunitx commands such as \metre\per\second, or plain text */
  unit: string;
}

export type ListKind = 'symbol' | 'abbreviation';
const names: Record<ListKind, { marker: string; heading: string }> = {
  symbol: { marker: 'nomenclature', heading: 'Nomenclature' },
  abbreviation: { marker: 'abbreviations', heading: 'Abbreviations' },
};

const unitText = (unit: string): string =>
  unit.startsWith('\\') && balancedBraces(unit) && !/[%$]/.test(unit) ? `\\unit{${unit}}` : escapeLatex(unit);

export function symbolProblem(entry: SymbolEntry): string | null {
  if (!entry.symbol.trim()) return t('Enter the symbol or abbreviation.');
  if (entry.kind === 'symbol' && (!balancedBraces(entry.symbol) || /(^|[^\\])[$%#]/.test(entry.symbol))) {
    return t('Write the symbol as math without $, % or #, with matching braces.');
  }
  return null;
}

/** LaTeX for one list, markers included; `\n` line ends. */
export function renderList(entries: readonly SymbolEntry[], kind: ListKind): string {
  const { marker, heading } = names[kind];
  const items = entries.filter((e) => e.kind === kind && !symbolProblem(e))
    .sort((a, b) => a.symbol.replace(/\\/g, '').localeCompare(b.symbol.replace(/\\/g, '')))
    .map((e) => {
      // Braced so that a "]" in the symbol cannot end the label early.
      const label = kind === 'symbol' ? `$${e.symbol}$` : escapeLatex(e.symbol);
      const text = [e.name, e.meaning].filter(Boolean).map(escapeLatex).join(': ');
      const unit = e.unit.trim() ? ` (${unitText(e.unit.trim())})` : '';
      return `  \\item[{${label}}] ${text}${unit}`;
    });
  const body = items.length ? ['\\begin{description}', ...items, '\\end{description}'] : ['% (no entries)'];
  return [`% BEGIN litcius:${marker}`, `\\section*{${heading}}`, ...body, `% END litcius:${marker}`].join('\n');
}

export const listPackages = (entries: readonly SymbolEntry[], kind: ListKind): string[] =>
  entries.some((e) => e.kind === kind && e.unit.startsWith('\\')) ? ['siunitx'] : [];

/** The region between the markers, or why it cannot be replaced. Null when there is none. */
export function findRegion(source: string, kind: ListKind): { from: number; to: number } | { problem: string } | null {
  const marks = (word: string) => [...source.matchAll(new RegExp(`^[ \\t]*% ${word} litcius:${names[kind].marker}[ \\t]*(?=\\r?$)`, 'gm'))];
  const begin = marks('BEGIN');
  const end = marks('END');
  if (!begin.length && !end.length) return null;
  if (begin.length !== 1 || end.length !== 1 || end[0]!.index < begin[0]!.index) {
    return { problem: t('The {name} markers are incomplete or repeated. Fix them by hand; nothing was changed.', { name: names[kind].marker }) };
  }
  return { from: begin[0]!.index, to: end[0]!.index + end[0]![0].length };
}

/** Replaces the marked region, or inserts a new one at `cursor`. */
export function updateList(source: string, cursor: number, entries: readonly SymbolEntry[], kind: ListKind): TextEdit[] | { problem: string } {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const region = findRegion(source, kind);
  const text = renderList(entries, kind).split('\n').join(eol);
  if (region && 'problem' in region) return region;
  if (region) return source.slice(region.from, region.to) === text ? [] : [{ ...region, insert: text }];
  const point = insertionPoint(source, cursor, true);
  return [{ from: point.at, to: point.at, insert: point.prefix + text + point.suffix }];
}
