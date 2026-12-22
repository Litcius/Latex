import { type BibFile, type FileIndex, index, parseBib } from '@litcius/latex-model';
import { backend } from '../platform/platform';
import type { FileNode } from '../platform/types';
import { extension, isWithin } from '../lib/paths';
import { findDoc, getBuffer } from './documents';
import { useProject } from './project';

/** Read-through cache of project sources; open buffers always win over disk. */
const disk = new Map<string, string>();
const indexes = new Map<string, { text: string; index: FileIndex }>();
const bibs = new Map<string, { text: string; bib: BibFile }>();
let cachedProject = '';

export function invalidateSources(paths: string[]): void {
  if (paths.length === 0) return disk.clear();
  for (const key of [...disk.keys()]) if (paths.some((p) => isWithin(key, p))) disk.delete(key);
}

export function filePaths(node: FileNode | null): string[] {
  if (!node) return [];
  if (node.kind === 'file') return [node.path];
  return (node.children ?? []).flatMap(filePaths);
}

export async function sourceTexts(extensions: string[]): Promise<Map<string, string>> {
  const { info, tree } = useProject.getState();
  const result = new Map<string, string>();
  if (!info) return result;
  if (info.id !== cachedProject) {
    cachedProject = info.id;
    disk.clear();
    indexes.clear();
    bibs.clear();
  }
  await Promise.all(filePaths(tree).filter((p) => extensions.includes(extension(p))).map(async (path) => {
    const doc = findDoc(path);
    const buffer = doc && getBuffer(doc.id);
    let text = buffer?.getText() ?? disk.get(path);
    if (text === undefined) {
      try {
        text = (await backend().call('fsReadText', { projectId: info.id, path })).text;
        disk.set(path, text);
      } catch {
        return; // Unreadable files are simply not indexed.
      }
    }
    result.set(path, text);
  }));
  return result;
}

export interface ProjectIndex { files: FileIndex[]; bibliography: { path: string; bib: BibFile }[] }

export async function projectIndex(): Promise<ProjectIndex> {
  const texts = await sourceTexts(['tex', 'sty', 'cls', 'bib']);
  const files: FileIndex[] = [];
  const bibliography: ProjectIndex['bibliography'] = [];
  for (const [path, text] of texts) {
    if (extension(path) === 'bib') {
      let cached = bibs.get(path);
      if (cached?.text !== text) bibs.set(path, (cached = { text, bib: parseBib(text) }));
      bibliography.push({ path, bib: cached.bib });
    } else {
      let cached = indexes.get(path);
      if (cached?.text !== text) indexes.set(path, (cached = { text, index: index(text, path) }));
      files.push(cached.index);
    }
  }
  return { files, bibliography };
}
