export const basename = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
export const dirname = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export const joinPath = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name);
export const extension = (path: string): string => {
  const name = basename(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

/** True when `path` is `ancestor` or lies inside it. */
export const isWithin = (path: string, ancestor: string): boolean =>
  ancestor === '' || path === ancestor || path.startsWith(`${ancestor}/`);

/** Rewrites `path` when `from` (file or directory) was renamed to `to`. */
export const remapPath = (path: string, from: string, to: string): string =>
  isWithin(path, from) ? to + path.slice(from.length) : path;

export type FileKind = 'text' | 'image' | 'pdf' | 'binary';

const TEXT = new Set([
  'tex', 'bib', 'sty', 'cls', 'bst', 'txt', 'md', 'json', 'yaml', 'yml', 'toml', 'csv', 'tsv', 'dat', 'log',
  'aux', 'toc', 'bbl', 'blg', 'out', 'lof', 'lot', 'tikz', 'pgf', 'def', 'cfg', 'clo', 'ldf', 'ins', 'dtx',
  'ist', 'gls', 'nav', 'snm', 'py', 'r', 'm', 'sh', 'xml', 'svg', 'gitignore', 'latexmkrc',
]);
const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']);

export function fileKind(path: string): FileKind {
  const ext = extension(path) || basename(path).replace(/^\./, '').toLowerCase();
  if (IMAGE.has(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  if (TEXT.has(ext) || /^(readme|license|makefile)$/i.test(basename(path))) return 'text';
  return 'binary';
}

export const isValidName = (name: string): boolean =>
  name.trim() !== '' && name !== '.' && name !== '..' && !/[/\\\0]/.test(name);
