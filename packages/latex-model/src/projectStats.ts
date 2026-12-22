import type { DocumentStats } from './types';
import { index } from './outline';
import { documentStats } from './stats';

type Sources = ReadonlyMap<string, string>;

/** Resolves `.` and `..` segments. */
function normalize(path: string): string {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..' && out.length && out[out.length - 1] !== '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
}
const directory = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);

/** The root and every source it pulls in with \input, \include or \subfile, in reading order. */
export function documentClosure(files: Sources, root: string): string[] {
  const seen: string[] = [];
  const visit = (path: string) => {
    const text = files.get(path);
    if (text === undefined || seen.includes(path)) return;
    seen.push(path);
    for (const include of index(text, path).includes) {
      const candidates = [directory(root), directory(path), ''].flatMap((base) =>
        [include.path, `${include.path}.tex`].map((target) => normalize(base + target)));
      const found = candidates.find((c) => files.has(c) && /\.(tex|ltx|tikz)$/i.test(c));
      if (found) visit(found);
    }
  };
  visit(root);
  return seen;
}

/** Files that are compiled on their own: they declare a class and no other document includes them. */
export function documentRoots(files: Sources): string[] {
  const declared = [...files].filter(([path, text]) =>
    /\.(tex|ltx)$/i.test(path) && /^[^%\n]*\\documentclass(?!\s*(\[[^\]]*\])?\s*\{subfiles\})/m.test(text)).map(([path]) => path);
  const included = new Set(declared.flatMap((root) => documentClosure(files, root).slice(1)));
  return declared.filter((path) => !included.has(path));
}

export interface FileStats extends DocumentStats { path: string }
export interface ProjectStats { total: DocumentStats; files: FileStats[] }

/** Counts for one document, file by file; files the root does not include are left out. */
export function projectStats(files: Sources, root: string): ProjectStats {
  const total: DocumentStats = { words: 0, characters: 0, equations: 0, figures: 0, tables: 0, citations: 0 };
  const rows = documentClosure(files, root).map((path): FileStats => ({ path, ...documentStats(files.get(path)!) }));
  for (const row of rows) for (const key of Object.keys(total) as (keyof DocumentStats)[]) total[key] += row[key];
  return { total, files: rows };
}
