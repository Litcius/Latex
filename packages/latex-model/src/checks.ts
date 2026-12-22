import type { FileIndex, Issue, IssueCode, Range, SyntaxNode, SyntaxTree } from './types';
import { parse, walk } from './parser';
import { index } from './outline';
import { parseBib } from './bib';
import { DEFINITION_COMMANDS, argText, groupArgs } from './nodes';
import { graphicsPaths as graphicsPathsOf } from './figure';
import { documentClosure, documentRoots } from './projectStats';

export type ProjectFiles = ReadonlyMap<string, string> | readonly { path: string; text: string }[];
export interface CheckOptions {
  /** project-relative paths of all files, used to resolve images and includes */
  assets?: Iterable<string>;
  /** citation keys known from bibliographies that are not among the checked files */
  bibKeys?: Iterable<string>;
}

const IMAGE_EXTENSIONS = ['', '.pdf', '.png', '.jpg', '.jpeg', '.eps', '.PDF', '.PNG', '.JPG', '.JPEG'];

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

const DEF_LIKE = new Set(['def', 'gdef', 'edef', 'xdef']);

/** True when the node sits in the body of a macro or environment definition. */
function inDefinition(ancestors: readonly SyntaxNode[]): boolean {
  return ancestors.some((a, i) => {
    if (a.type === 'command') return DEFINITION_COMMANDS.has(a.name!);
    if (a.type !== 'group') return false;
    const siblings = ancestors[i - 1]?.children ?? [];
    for (let k = siblings.indexOf(a) - 1, steps = 0; k >= 0 && steps < 6; k--, steps++) {
      if (siblings[k]!.type === 'command' && DEF_LIKE.has(siblings[k]!.name!)) return true;
    }
    return false;
  });
}

function structureIssues(tree: SyntaxTree, report: (s: Issue['severity'], c: IssueCode, m: string, r: Range) => void): void {
  const { source } = tree;
  const stray = new Set<string>();
  const unclosed: SyntaxNode[] = [];
  walk(tree.root, (node, ancestors) => {
    const skip = () => inDefinition(ancestors);
    if (node.type === 'error') {
      if (skip()) return;
      const text = source.slice(node.from, node.to);
      if (node.name) {
        stray.add(node.name);
        report('error', 'mismatched-environment', `\\end{${node.name}} has no matching \\begin`, node);
      } else if (text === '{' || text === '}') report('error', 'unbalanced-brace', `Unbalanced "${text}"`, node);
      else report('error', 'unclosed-math', `Unexpected "${text}"`, node);
    } else if ((node.type === 'environment' || (node.type === 'verbatim' && node.closed === false)) && node.closed === false) {
      if (!skip()) unclosed.push(node);
    } else if (node.type === 'math' && node.closed === false && !skip()) {
      report('error', 'unclosed-math', `Math opened with ${node.delim} is never closed`, { from: node.from, to: node.from + node.delim!.length });
    }
  });
  for (const node of unclosed) {
    const range = { from: node.from, to: node.from + `\\begin{${node.name}}`.length };
    if (stray.size) report('error', 'mismatched-environment', `\\begin{${node.name}} is closed by a different \\end`, range);
    else report('error', 'unclosed-environment', `\\begin{${node.name}} is never closed`, range);
  }
}

export function checkProject(files: ProjectFiles, options: CheckOptions = {}): Issue[] {
  const list: { path: string; text: string }[] = Array.isArray(files)
    ? [...(files as readonly { path: string; text: string }[])]
    : [...(files as ReadonlyMap<string, string>)].map(([path, text]) => ({ path, text }));
  const issues: Issue[] = [];
  const add = (path: string, severity: Issue['severity'], code: IssueCode, message: string, r: Range) =>
    issues.push({ severity, code, message, path, from: r.from, to: r.to });

  const assets = options.assets ? new Set([...options.assets].map(normalize)) : null;
  const known = new Set([...(assets ?? []), ...list.map((f) => normalize(f.path))]);
  const texts: { path: string; index: FileIndex }[] = [];
  const roots: string[] = [];
  const graphicsPaths: string[] = [''];
  const bibKeys = new Set<string>(options.bibKeys ?? []);
  const bibEntries: { path: string; key: string; from: number; to: number }[] = [];
  let haveBib = options.bibKeys !== undefined;
  let citeAll = false;

  for (const file of list) {
    if (/\.bib$/i.test(file.path)) {
      haveBib = true;
      const bib = parseBib(file.text);
      const seen = new Set<string>();
      for (const e of bib.entries) {
        const range = { from: e.from, to: e.from + e.type.length + e.key.length + 2 };
        if (seen.has(e.key)) add(file.path, 'error', 'duplicate-bib-key', `Duplicate bibliography key "${e.key}"`, range);
        seen.add(e.key);
        bibKeys.add(e.key);
        bibEntries.push({ path: file.path, key: e.key, ...range });
      }
      continue;
    }
    if (!/\.(tex|ltx|sty|cls|tikz)$/i.test(file.path)) continue;
    const tree = parse(file.text);
    const isSource = !/\.(sty|cls)$/i.test(file.path);
    if (isSource) structureIssues(tree, (s, c, m, r) => add(file.path, s, c, m, r));
    texts.push({ path: file.path, index: index(tree, file.path) });
    walk(tree.root, (n) => {
      if (n.type !== 'command') return;
      if (n.name === 'documentclass') roots.push(directory(file.path));
      else if (n.name === 'nocite' && argText(file.text, groupArgs(n)[0]) === '*') citeAll = true;
      else if (n.name === 'bibitem') {
        const key = argText(file.text, groupArgs(n)[0]);
        if (key) { bibKeys.add(key); haveBib = true; }
      }
    });
    for (const dir of graphicsPathsOf(file.text)) graphicsPaths.push(dir);
  }

  const resolve = (from: string, target: string, extensions: string[], prefixes: string[]): boolean => {
    const bases = new Set([...roots, directory(from), '']);
    for (const base of bases) {
      for (const prefix of prefixes) {
        for (const ext of extensions) if (known.has(normalize(base + prefix + target + ext))) return true;
      }
    }
    return false;
  };

  // Labels live per compiled document: two roots may use the same name.
  const sources = new Map(list.map((f) => [f.path, f.text]));
  const documents = documentRoots(sources).map((root) => new Set(documentClosure(sources, root)));
  for (const t of texts) if (!documents.some((d) => d.has(t.path))) documents.push(new Set([t.path]));
  const labelsOf = documents.map(() => new Set<string>());
  const repeated = new Set<string>();
  documents.forEach((members, d) => {
    for (const { path, index: ix } of texts) {
      if (!members.has(path)) continue;
      for (const l of ix.labels) {
        const where = `${path}:${l.from}`;
        if (labelsOf[d]!.has(l.name) && !repeated.has(where)) {
          repeated.add(where);
          add(path, 'error', 'duplicate-label', `Label "${l.name}" is defined more than once`, l);
        }
        labelsOf[d]!.add(l.name);
      }
    }
  });
  // A file no document includes (a fragment, a style) may rely on labels from anywhere.
  const everyLabel = new Set(texts.flatMap((t) => t.index.labels.map((l) => l.name)));
  const rootSet = new Set(documentRoots(sources));
  const visible = (path: string, name: string) => {
    const mine = documents.flatMap((members, d) => (members.has(path) ? [d] : []));
    const orphan = mine.every((d) => ![...documents[d]!].some((p) => rootSet.has(p)));
    return orphan ? everyLabel.has(name) : mine.some((d) => labelsOf[d]!.has(name));
  };
  const referenced = new Set<string>();
  const cited = new Set<string>();
  const externalBib = texts.some((t) => t.index.bibliographies.length > 0);
  for (const { path, index: ix } of texts) {
    for (const r of ix.refs) {
      referenced.add(r.name);
      if (!visible(path, r.name)) add(path, 'error', 'undefined-ref', `Reference to undefined label "${r.name}"`, r);
    }
    for (const c of ix.citations) {
      cited.add(c.key);
      // without any readable bibliography we cannot tell whether a key exists
      if (!bibKeys.has(c.key) && (haveBib || !externalBib)) {
        add(path, 'error', 'missing-citation', `No bibliography entry for "${c.key}"`, c);
      }
    }
    for (const inc of ix.includes) {
      const extensions = inc.path.endsWith('.tex') ? [''] : ['.tex', ''];
      if (!resolve(path, inc.path, extensions, [''])) add(path, 'error', 'missing-include', `File "${inc.path}" was not found`, inc);
    }
    if (assets) {
      for (const g of ix.graphics) {
        if (!resolve(path, g.path, IMAGE_EXTENSIONS, graphicsPaths)) {
          add(path, 'error', 'missing-image', `Image "${g.path}" was not found`, g);
        }
      }
    }
  }
  for (const { path, index: ix } of texts) {
    for (const l of ix.labels) {
      if (!referenced.has(l.name)) add(path, 'info', 'unused-label', `Label "${l.name}" is never referenced`, l);
    }
  }
  if (!citeAll && texts.length) {
    for (const e of bibEntries) {
      if (!cited.has(e.key)) add(e.path, 'info', 'unused-bib-entry', `Bibliography entry "${e.key}" is never cited`, e);
    }
  }
  return issues;
}
