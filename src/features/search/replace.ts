import { buildPattern, findInText, replaceAll, type SearchOptions, type TextHit } from '../../lib/search';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import { findDoc, getBuffer, saveDocument } from '../../state/documents';
import { projectId } from '../../state/project';
import { invalidateSources, sourceTexts } from '../../state/sources';

export const SEARCHABLE = ['tex', 'bib', 'sty', 'cls', 'bst', 'txt', 'md', 'tikz', 'csv', 'dat', 'json', 'yaml'];

export interface FileHits { path: string; hits: TextHit[] }

export async function searchProject(query: string, options: SearchOptions, replacement: string): Promise<FileHits[]> {
  if (!query) return [];
  const pattern = buildPattern(query, options);
  const texts = await sourceTexts(SEARCHABLE);
  return [...texts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, text]) => ({ path, hits: findInText(text, pattern, replacement, options.regex) }))
    .filter((f) => f.hits.length > 0);
}

/** Replaces in open buffers (undoable) and writes closed files against the revision read. */
export async function replaceInFiles(
  paths: string[], query: string, options: SearchOptions, replacement: string,
): Promise<{ changed: number; failed: string[] }> {
  const pattern = buildPattern(query, options);
  let changed = 0;
  const failed: string[] = [];
  for (const path of paths) {
    try {
      const doc = findDoc(path);
      const buffer = doc && getBuffer(doc.id);
      if (doc && buffer) {
        const next = replaceAll(buffer.getText(), pattern, replacement, options.regex);
        if (next === buffer.getText()) continue;
        buffer.replaceAll(next);
        if (!(await saveDocument(doc.id))) failed.push(path);
      } else {
        const file = await backend().call('fsReadText', { projectId: projectId(), path });
        const next = replaceAll(file.text, pattern, replacement, options.regex);
        if (next === file.text) continue;
        await backend().call('fsWriteText', {
          projectId: projectId(), path, text: next, baseRev: file.rev, encoding: file.encoding,
        });
        invalidateSources([path]);
      }
      changed++;
    } catch (e) {
      failed.push(`${path}: ${errorMessage(e)}`);
    }
  }
  return { changed, failed };
}
