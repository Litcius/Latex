/** Project images: locating, loading and copying them in. */
import { graphicsPaths, index } from '@litcius/latex-model';
import { preambleSource } from '../../lib/builderApply';
import { bytesToBase64, base64ToBytes } from '../../lib/base64';
import { basename, dirname, extension, joinPath } from '../../lib/paths';
import { errorCode } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { FileNode } from '../../platform/types';
import { t } from '../../i18n';

export const IMAGE_TYPES = ['png', 'jpg', 'jpeg', 'pdf', 'svg'];
export const MAX_IMAGE = 30 * 1024 * 1024;

export function imagePaths(node: FileNode | null): string[] {
  if (!node) return [];
  if (node.kind === 'file') return IMAGE_TYPES.includes(extension(node.path)) ? [node.path] : [];
  return (node.children ?? []).flatMap(imagePaths);
}

/** Resolves `.` and `..` in a project path. */
function normalize(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/**
 * The project file an \includegraphics path names: beside the root document first, then in the
 * \graphicspath folders, trying the usual extensions.
 */
export function resolveImage(written: string, rootDir: string, files: string[], dirs: string[] = []): string | null {
  for (const dir of ['', ...dirs]) {
    const path = normalize(joinPath(rootDir, dir + written));
    const found = ['', '.pdf', '.png', '.jpg', '.jpeg'].map((e) => path + e).find((p) => files.includes(p));
    if (found) return found;
  }
  return null;
}

/** The path to write in \includegraphics: relative to the root document, or shorter through \graphicspath. */
export function texPath(path: string, rootDir: string, files: string[] = [], dirs: string[] = []): string {
  let best = !rootDir ? path
    : path.startsWith(`${rootDir}/`) ? path.slice(rootDir.length + 1)
      : '../'.repeat(rootDir.split('/').length) + path;
  for (const dir of dirs) {
    const base = normalize(joinPath(rootDir, dir));
    const short = base && path.startsWith(`${base}/`) ? path.slice(base.length + 1) : null;
    // only when TeX would find this very file under the short name
    if (short && short.length < best.length && resolveImage(short, rootDir, files, dirs) === path) best = short;
  }
  return best;
}

/** \graphicspath as the preamble of the document sets it, directly or in a file it inputs. */
export async function documentGraphicsPaths(
  path: string, text: string, rootDir: string, read: (path: string) => Promise<string | null>,
): Promise<string[]> {
  const preamble = await preambleSource(path, text);
  if (!preamble) return graphicsPaths(text);
  const head = preamble.text.split(/^[^%\n]*\\begin\{document\}/m)[0]!;
  const direct = graphicsPaths(head);
  if (direct.length) return direct;
  for (const include of index(head, preamble.path).includes) {
    const name = include.path.endsWith('.tex') ? include.path : `${include.path}.tex`;
    const found = graphicsPaths((await read(normalize(joinPath(rootDir, name)))) ?? '');
    if (found.length) return found;
  }
  return [];
}

export async function readImage(projectId: string, path: string): Promise<Uint8Array<ArrayBuffer>> {
  return base64ToBytes((await backend().call('fsReadBinary', { projectId, path })).base64);
}

/** A name TeX has no trouble with. */
export function safeName(name: string): string {
  const ext = extension(name);
  const stem = basename(name).slice(0, ext ? -(ext.length + 1) : undefined)
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${stem || 'image'}${ext ? `.${ext}` : ''}`;
}

/** Copies a file into `figures/` beside the root document without overwriting anything. */
export async function addImage(projectId: string, file: File, rootDir: string): Promise<string> {
  if (!IMAGE_TYPES.includes(extension(file.name))) throw new Error(t('{name}: only PNG, JPEG, PDF and SVG images can be added.', { name: file.name }));
  if (file.size > MAX_IMAGE) throw new Error(t('{name} is larger than 30 MB.', { name: file.name }));
  const base64 = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
  const name = safeName(file.name);
  const ext = extension(name);
  const stem = name.slice(0, -(ext.length + 1));
  const folder = joinPath(rootDir, 'figures');
  for (let i = 1; i < 200; i++) {
    const path = joinPath(folder, i === 1 ? name : `${stem}-${i}.${ext}`);
    try {
      await backend().call('fsWriteBinary', { projectId, path, base64, overwrite: false });
      return path;
    } catch (e) {
      if (errorCode(e) !== 'exists') throw e;
    }
  }
  throw new Error(t('There are already too many files named {name}.', { name }));
}

export const rootDir = (root: string | null): string => (root ? dirname(root) : '');
