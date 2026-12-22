import type { FileIndex, LabelKind, OutlineItem, SectionKind, SyntaxNode, SyntaxTree } from './types';
import { parse, walk } from './parser';
import {
  SECTION_LEVELS, EQUATION_ENVS, DEFINITION_COMMANDS, argText, groupArgs, optionalArgs, listItems, findFirst,
  followingLabel,
} from './nodes';

const insideDefinition = (ancestors: readonly SyntaxNode[]) =>
  ancestors.some((a) => a.type === 'command' && DEFINITION_COMMANDS.has(a.name!));

export function outline(input: SyntaxTree | string): OutlineItem[] {
  const tree = typeof input === 'string' ? parse(input) : input;
  const { source } = tree;
  const items: OutlineItem[] = [];
  let bodyEnd = source.length;
  walk(tree.root, (node, ancestors) => {
    if (node.type === 'environment' && node.name === 'document') bodyEnd = node.contentTo!;
    if (node.type !== 'command') return true;
    if (DEFINITION_COMMANDS.has(node.name!)) return false;
    if (node.name === 'appendix') {
      items.push({ kind: 'appendix', title: 'Appendix', level: 1, from: node.from, to: node.to, starred: false, label: null });
    }
    if (!Object.hasOwn(SECTION_LEVELS, node.name!)) return true;
    const title = groupArgs(node)[0];
    if (!title || insideDefinition(ancestors)) return true;
    const siblings = ancestors[ancestors.length - 1]!.children!;
    const inner = findFirst(title, (n) => n.type === 'command' && n.name === 'label');
    const label = inner ?? followingLabel(siblings, siblings.indexOf(node));
    let text = source.slice(title.contentFrom!, title.contentTo!);
    if (inner) text = text.replace(source.slice(inner.from, inner.to), '');
    items.push({
      kind: node.name as SectionKind,
      title: text.replace(/(?<!\\)%[^\n]*\n?/g, '').replace(/\s+/g, ' ').trim(),
      level: SECTION_LEVELS[node.name!]!,
      from: node.from,
      to: node.to,
      starred: !!node.star,
      label: label ? argText(source, groupArgs(label)[0]) : null,
    });
    return true;
  });
  // Each heading extends to the next one of the same or a higher rank.
  const open: OutlineItem[] = [];
  for (const item of items) {
    if (item.kind === 'appendix') continue;
    while (open.length && open[open.length - 1]!.level >= item.level) {
      const done = open.pop()!;
      done.to = done.from < bodyEnd ? Math.min(item.from, bodyEnd) : item.from;
    }
    open.push(item);
  }
  for (const item of open) item.to = item.from < bodyEnd ? bodyEnd : source.length;
  return items;
}

const REF_COMMANDS = new Set([
  'ref', 'eqref', 'cref', 'Cref', 'autoref', 'pageref', 'nameref', 'vref', 'Vref', 'vpageref', 'labelcref',
  'namecref', 'crefrange', 'Crefrange',
]);
export const CITE_COMMAND = /^(?:no|No)?[cC]ite(?:s|t|p|alt|alp|author|year|yearpar|title|date|url|num|text|field)?$|^(?:[pP]aren|[tT]ext|[aA]uto|[fF]oot|[sS]uper|[sS]mart|[fF]ull|[fF]ootfull)[cC]ites?(?:text)?$|^[aA]utocites$|^Cite(?:author)?$/;

function labelKind(ancestors: readonly SyntaxNode[], node: SyntaxNode): LabelKind {
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const a = ancestors[i]!;
    if (a.type === 'math') return 'equation';
    if (a.type === 'command' && Object.hasOwn(SECTION_LEVELS, a.name!)) return 'section';
    if (a.type !== 'environment') continue;
    const env = a.name!;
    if (EQUATION_ENVS.has(env)) return 'equation';
    if (/^(sub)?figure\*?$/.test(env)) return 'figure';
    if (/^(sub)?table\*?$|^longtable$|^tabular[*x]?$/.test(env)) return 'table';
    if (env !== 'document') return 'other';
    break;
  }
  const siblings = ancestors[ancestors.length - 1]?.children ?? [];
  for (let i = siblings.indexOf(node) - 1; i >= 0; i--) {
    const s = siblings[i]!;
    if (s.type === 'whitespace' || s.type === 'comment') continue;
    return s.type === 'command' && Object.hasOwn(SECTION_LEVELS, s.name!) ? 'section' : 'other';
  }
  return 'other';
}

/** Collects the cross-reference information of one file. */
export function index(input: string | SyntaxTree, path: string): FileIndex {
  const tree = typeof input === 'string' ? parse(input) : input;
  const { source } = tree;
  const out: FileIndex = {
    path, labels: [], refs: [], citations: [], includes: [], graphics: [], bibliographies: [], packages: [],
    newcommands: [], newenvironments: [], environments: [],
  };
  walk(tree.root, (node, ancestors) => {
    if (node.type === 'environment') {
      out.environments.push({ name: node.name!, from: node.from, to: node.to, closed: !!node.closed });
      return true;
    }
    if (node.type !== 'command') return true;
    const name = node.name!;
    const range = { from: node.from, to: node.to };
    const groups = groupArgs(node);
    const first = groups[0];
    const siblings = () => ancestors[ancestors.length - 1]!.children!;
    const nextSibling = () => {
      const list = siblings();
      for (let i = list.indexOf(node) + 1; i < list.length; i++) if (list[i]!.type !== 'whitespace') return list[i]!;
      return undefined;
    };
    const usable = (value: string) => value !== '' && !value.includes('#');

    if (name === 'label') {
      const value = argText(source, first);
      if (usable(value)) out.labels.push({ name: value, kind: labelKind(ancestors, node), ...range });
    } else if (REF_COMMANDS.has(name)) {
      for (const arg of groups.slice(0, name.endsWith('range') ? 2 : 1)) {
        for (const item of listItems(source, arg)) {
          if (usable(item.value)) out.refs.push({ name: item.value, command: name, from: item.from, to: item.to });
        }
      }
    } else if (CITE_COMMAND.test(name)) {
      for (const arg of name.endsWith('s') ? groups : groups.slice(0, 1)) {
        for (const item of listItems(source, arg)) {
          if (usable(item.value) && item.value !== '*') {
            out.citations.push({ key: item.value, command: name, from: item.from, to: item.to });
          }
        }
      }
    } else if (name === 'input' || name === 'include' || name === 'subfile') {
      let value = argText(source, first);
      let to = node.to;
      if (!first && name === 'input') {
        const next = nextSibling();
        if (next?.type === 'text') {
          value = source.slice(next.from, next.to);
          to = next.to;
        }
      }
      if (usable(value) && !value.includes('\\')) out.includes.push({ path: value, command: name, from: node.from, to });
    } else if (name === 'includegraphics') {
      const value = argText(source, first);
      if (usable(value) && !value.includes('\\')) out.graphics.push({ path: value, ...range });
    } else if (name === 'bibliography' || name === 'addbibresource') {
      for (const item of listItems(source, first)) {
        out.bibliographies.push({ path: item.value, command: name, from: item.from, to: item.to });
      }
    } else if (name === 'usepackage' || name === 'RequirePackage') {
      const options = optionalArgs(node)[0];
      for (const item of listItems(source, first)) {
        out.packages.push({
          name: item.value, options: first && options && options.from < first.from ? argText(source, options) : null, ...range,
        });
      }
    } else if (DEFINITION_COMMANDS.has(name)) {
      const value = first?.type === 'command' ? '\\' + first.name : argText(source, first);
      const count = Number(argText(source, optionalArgs(node)[0])) || 0;
      if (value) {
        (name.endsWith('environment') ? out.newenvironments : out.newcommands).push({ name: value, args: count, ...range });
      }
    } else if (name === 'def' || name === 'gdef' || name === 'edef' || name === 'xdef') {
      const next = nextSibling();
      if (next?.type === 'command') out.newcommands.push({ name: '\\' + next.name, args: 0, from: node.from, to: next.to });
    }
    return true;
  });
  return out;
}
