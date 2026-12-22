import { errorCode, errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { Rev } from '../../platform/types';
import type { SymbolEntry } from './nomenclature';
import { t } from '../../i18n';

export const SYMBOLS_PATH = '.litcius/symbols.json';

export interface SymbolFile {
  entries: SymbolEntry[];
  rev: Rev | null;
  /** why the file could not be read; it is then never overwritten */
  problem: string | null;
  /** other fields of the file, kept when saving */
  rest: Record<string, unknown>;
}

const field = (value: unknown): string => (typeof value === 'string' ? value : '');

export function parseSymbols(text: string): Pick<SymbolFile, 'entries' | 'rest'> {
  const { symbols, ...rest } = JSON.parse(text) as Record<string, unknown>;
  if (!Array.isArray(symbols)) throw new Error(t('no symbol list'));
  const entries = symbols.filter((s): s is Record<string, unknown> => typeof s === 'object' && s !== null).map((s, i): SymbolEntry => ({
    ...s,
    id: field(s.id) || `entry-${i}`,
    kind: s.kind === 'abbreviation' ? 'abbreviation' : 'symbol',
    symbol: field(s.symbol), name: field(s.name), meaning: field(s.meaning), unit: field(s.unit),
  }));
  return { entries, rest };
}

export async function loadSymbols(projectId: string): Promise<SymbolFile> {
  const empty: SymbolFile = { entries: [], rev: null, problem: null, rest: {} };
  let file;
  try {
    file = await backend().call('fsReadText', { projectId, path: SYMBOLS_PATH });
  } catch (e) {
    return errorCode(e) === 'notFound' ? empty : { ...empty, problem: t('Cannot read {path}: {error}', { path: SYMBOLS_PATH, error: errorMessage(e) }) };
  }
  try {
    return { ...empty, ...parseSymbols(file.text), rev: file.rev };
  } catch {
    return { ...empty, rev: file.rev, problem: t('{path} is not a valid symbol list and was left untouched.', { path: SYMBOLS_PATH }) };
  }
}

export async function saveSymbols(projectId: string, file: SymbolFile, entries: SymbolEntry[]): Promise<SymbolFile> {
  if (file.problem) throw new Error(file.problem);
  const text = `${JSON.stringify({ version: 1, ...file.rest, symbols: entries }, null, 2)}\n`;
  const { rev } = await backend().call('fsWriteText', { projectId, path: SYMBOLS_PATH, text, baseRev: file.rev });
  return { ...file, entries, rev };
}
