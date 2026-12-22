/** Project images: locating, loading and copying them in. */
import { bytesToBase64, base64ToBytes } from '../../lib/base64';
import { basename, dirname, extension, joinPath } from '../../lib/paths';
import { errorCode } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { FileNode } from '../../platform/types';

export const IMAGE_TYPES = ['png', 'jpg', 'jpeg', 'pdf', 'svg'];
export const MAX_IMAGE = 30 * 1024 * 1024;

export function imagePaths(node: FileNode | null): string[] {
  if (!node) return [];
  if (node.kind === 'file') return IMAGE_TYPES.includes(extension(node.path)) ? [node.path] : [];
  return (node.children ?? []).flatMap(imagePaths);
}

/** The path to write in \includegraphics: relative to the folder of the root document. */
export function texPath(path: string, rootDir: string): string {
  if (!rootDir) return path;
  if (path.startsWith(`${rootDir}/`)) return path.slice(rootDir.length + 1);
  return '../'.repeat(rootDir.split('/').length) + path;
}

/** The project file an \includegraphics path names, trying the usual extensions. */
export function resolveImage(written: string, rootDir: string, files: string[]): string | null {
  const parts: string[] = [];
  for (const part of joinPath(rootDir, written).split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  const path = parts.join('/');
  return ['', '.pdf', '.png', '.jpg', '.jpeg'].map((e) => path + e).find((p) => files.includes(p)) ?? null;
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
  if (!IMAGE_TYPES.includes(extension(file.name))) throw new Error(`${file.name}: only PNG, JPEG, PDF and SVG images can be added.`);
  if (file.size > MAX_IMAGE) throw new Error(`${file.name} is larger than 30 MB.`);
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
  throw new Error(`There are already too many files named ${name}.`);
}

export const rootDir = (root: string | null): string => (root ? dirname(root) : '');
