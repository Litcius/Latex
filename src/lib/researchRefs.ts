/** Finding the artifacts a stretch of LaTeX refers to; only the backend says which are linked. */
import { projectId } from '../state/project';
import { backend } from '../platform/platform';

const FILE_COMMAND = /\\(?:input|include|includegraphics)\s*(?:\[[^\]]*\])?\s*\{([^{}]+)\}/g;
const MACRO = /\\([A-Za-z]+)/g;
const MAX_LOOKUPS = 40;

/** 1-based line and UTF-16 column of an offset. */
export function positionOf(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset).split('\n');
  return { line: before.length, column: before[before.length - 1]!.length + 1 };
}

const uncommented = (text: string): string => text.replace(/(^|[^\\])%[^\n]*/g, (all, lead: string) => lead + ' '.repeat(all.length - lead.length));

/** Ids of the artifacts referenced between `from` and `to`, in order of appearance. */
export async function artifactsIn(path: string, text: string, from: number, to: number): Promise<string[]> {
  const part = uncommented(text).slice(from, to);
  const id = projectId();
  const call = backend();
  const found: string[] = [];
  const add = (artifact: string | null) => {
    if (artifact && !found.includes(artifact)) found.push(artifact);
  };
  const references = [...part.matchAll(FILE_COMMAND)].map((m) => m[1]!.trim());
  for (const reference of [...new Set(references)].slice(0, MAX_LOOKUPS)) {
    add((await call.call('researchLocate', { projectId: id, reference })).artifactId);
  }
  // one position per macro name, and the start of the stretch for a figure's label
  const seen = new Map<string, number>();
  for (const m of part.matchAll(MACRO)) if (!seen.has(m[1]!)) seen.set(m[1]!, from + m.index + 1);
  for (const offset of [from + 1, ...seen.values()].slice(0, MAX_LOOKUPS)) {
    add((await call.call('researchLocate', { projectId: id, path, ...positionOf(text, offset), text })).artifactId);
  }
  return found;
}
