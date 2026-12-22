/** Recently used formulas, personal snippets and the project's `.litcius/equations.json`. */
import { errorCode } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { Rev } from '../../platform/types';
import { t } from '../../i18n';

export interface Snippet { name: string; latex: string }

export const LIBRARY_PATH = '.litcius/equations.json';
const RECENT = 'litcius.equation.recent';
const SNIPPETS = 'litcius.equation.snippets';

const snippets = (value: unknown): Snippet[] => (Array.isArray(value) ? value : [])
  .filter((s): s is Snippet => typeof s?.name === 'string' && typeof s?.latex === 'string' && s.latex.length < 20000)
  .slice(0, 500);

function stored(key: string): Snippet[] {
  try {
    return snippets(JSON.parse(localStorage.getItem(key) ?? '[]'));
  } catch {
    return [];
  }
}

export const recent = (): Snippet[] => stored(RECENT);
export function addRecent(latex: string): void {
  const text = latex.trim();
  if (!text || text.length > 2000) return;
  const next = [{ name: text, latex: text }, ...recent().filter((s) => s.latex !== text)].slice(0, 10);
  localStorage.setItem(RECENT, JSON.stringify(next));
}

export const userSnippets = (): Snippet[] => stored(SNIPPETS);
export const saveUserSnippets = (list: Snippet[]): void => localStorage.setItem(SNIPPETS, JSON.stringify(list));

export interface Library {
  equations: Snippet[];
  /** why the file could not be read; it is then never overwritten */
  problem: string | null;
  rev: Rev | null;
  /** other fields of the file, kept when saving */
  rest: Record<string, unknown>;
}

export async function loadLibrary(projectId: string): Promise<Library> {
  const empty: Library = { equations: [], problem: null, rev: null, rest: {} };
  let file;
  try {
    file = await backend().call('fsReadText', { projectId, path: LIBRARY_PATH });
  } catch (e) {
    return errorCode(e) === 'notFound' ? empty : { ...empty, problem: t('The project equation library cannot be read.') };
  }
  try {
    const data = JSON.parse(file.text) as unknown;
    if (Array.isArray(data)) return { ...empty, equations: snippets(data), rev: file.rev };
    const { equations, ...rest } = data as Record<string, unknown>;
    return { ...empty, equations: snippets(equations), rest, rev: file.rev };
  } catch {
    return { ...empty, rev: file.rev, problem: t('{path} is not valid JSON and was left untouched.', { path: LIBRARY_PATH }) };
  }
}

export async function saveLibrary(projectId: string, library: Library, equations: Snippet[]): Promise<Library> {
  if (library.problem) throw new Error(library.problem);
  const text = `${JSON.stringify({ version: 1, ...library.rest, equations }, null, 2)}\n`;
  const { rev } = await backend().call('fsWriteText', { projectId, path: LIBRARY_PATH, text, baseRev: library.rev });
  return { ...library, equations, rev };
}
