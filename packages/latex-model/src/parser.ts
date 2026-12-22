import type { SyntaxNode, SyntaxTree, TextEdit, NodeType } from './types';
import { tokenize, type Token } from './lexer';
import { COMMAND_SIGNATURES, ENVIRONMENT_SIGNATURES } from './signatures';

interface Frame {
  node: SyntaxNode;
  /** token index where this frame's content must stop */
  end: number;
  /** argument shape still to be read, or null once the body has started */
  spec: string | null;
  k: number;
}

/** Index of the matching closer for every `{` and `[` token, or -1. */
function matchDelimiters(tokens: Token[]): Int32Array {
  const match = new Int32Array(tokens.length).fill(-1);
  const braces: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const kind = tokens[i]!.kind;
    if (kind === 'lbrace') braces.push(i);
    else if (kind === 'rbrace') {
      const open = braces.pop();
      if (open !== undefined) match[open] = i;
    }
  }
  // Brackets pair only within the same brace level and paragraph.
  const levels: number[][] = [[]];
  for (let i = 0; i < tokens.length; i++) {
    const kind = tokens[i]!.kind;
    if (kind === 'lbrace' && match[i]! >= 0) levels.push([]);
    else if (kind === 'rbrace' && levels.length > 1) levels.pop();
    else if (kind === 'lbrack') levels[levels.length - 1]!.push(i);
    else if (kind === 'rbrack') {
      const open = levels[levels.length - 1]!.pop();
      if (open !== undefined) match[open] = i;
    } else if (kind === 'par') levels[levels.length - 1]!.length = 0;
  }
  return match;
}

const LEAF: Partial<Record<Token['kind'], NodeType>> = {
  text: 'text', ws: 'whitespace', par: 'parbreak', comment: 'comment', lbrack: 'text', rbrack: 'text', trailing: 'raw',
};

export function parse(source: string): SyntaxTree {
  const tokens = tokenize(source);
  const match = matchDelimiters(tokens);
  const n = tokens.length;
  const root: SyntaxNode = { type: 'root', from: 0, to: source.length, children: [] };
  const stack: Frame[] = [{ node: root, end: n, spec: null, k: 0 }];
  /** stack positions of group/optional frames, math frames and environments by name */
  const groups: number[] = [];
  const maths: number[] = [];
  const envs = new Map<string, number[]>();
  let i = 0;
  let pos = 0;
  /** token index of the control sequence being defined by \def or \let */
  let defined = -1;

  const add = (node: SyntaxNode) => stack[stack.length - 1]!.node.children!.push(node);
  const leaf = (type: NodeType, t: Token) => {
    add({ type, from: t.from, to: t.to });
    pos = t.to;
    i++;
  };
  /** Closes the top frame without its closer (commands, unterminated environments and math). */
  const popOpen = () => {
    const f = stack.pop()!;
    const node = f.node;
    node.to = pos;
    if (node.type === 'environment') {
      envs.get(node.name!)!.pop();
      node.contentFrom ??= pos;
      node.contentTo = pos;
      node.closed = false;
    } else if (node.type === 'math') {
      maths.pop();
      node.contentTo = pos;
      node.closed = false;
    }
  };
  const popTo = (index: number) => {
    while (stack.length > index + 1) popOpen();
  };
  const openMath = (t: Token, delim: string) => {
    const node: SyntaxNode = { type: 'math', from: t.from, to: t.to, delim, contentFrom: t.to, closed: true, children: [] };
    add(node);
    maths.push(stack.length);
    stack.push({ node, end: stack[stack.length - 1]!.end, spec: null, k: 0 });
    pos = t.to;
    i++;
  };
  const closeMath = (from: number, to: number) => {
    const node = stack.pop()!.node;
    maths.pop();
    node.contentTo = from;
    node.to = to;
    pos = to;
  };
  /** stack position of the innermost math frame not hidden behind a group, or -1 */
  const openMathIndex = (): number => {
    const m = maths.length ? maths[maths.length - 1]! : -1;
    return m > (groups.length ? groups[groups.length - 1]! : 0) ? m : -1;
  };

  const readArgument = (f: Frame) => {
    const spec = f.spec!;
    const code = spec[f.k];
    let j = i;
    while (j < f.end && (tokens[j]!.kind === 'ws' || tokens[j]!.kind === 'comment')) j++;
    const t = j < f.end ? tokens[j]! : null;
    const adjacent = j === i;
    const bracket = t?.kind === 'lbrack' && match[j]! >= 0 && match[j]! < f.end;
    const brace = t?.kind === 'lbrace' && match[j]! >= 0 && match[j]! < f.end;
    let take: 'optional' | 'group' | 'cs' | null = null;
    if (code === 'o' || code === 'q') {
      if (bracket && (code === 'o' || adjacent)) take = 'optional';
      f.k++;
      if (!take) return;
    } else if (code === 'm' || code === 'c') {
      if (brace) take = 'group';
      else if (code === 'c' && t?.kind === 'cs') take = 'cs';
      f.k = take ? f.k + 1 : spec.length;
    } else if (code === 'a' && adjacent) {
      if (bracket) take = 'optional';
      else if (brace) take = 'group';
      if (!take) f.k = spec.length;
    } else f.k = spec.length;

    if (!take) {
      if (f.node.type === 'environment') {
        f.spec = null;
        f.node.contentFrom = pos;
      } else popOpen();
      return;
    }
    while (i < j) leaf(LEAF[tokens[i]!.kind]!, tokens[i]!);
    const open = tokens[i]!;
    const node: SyntaxNode = take === 'cs'
      ? { type: 'command', from: open.from, to: open.to, name: open.name, star: !!open.star, args: [], children: [] }
      : { type: take, from: open.from, to: open.to, contentFrom: open.to, contentTo: open.to, children: [] };
    add(node);
    (f.node.args ??= []).push(node);
    if (take === 'cs') {
      pos = open.to;
      i++;
      return;
    }
    groups.push(stack.length);
    stack.push({ node, end: match[i]!, spec: null, k: 0 });
    pos = open.to;
    i++;
  };

  for (;;) {
    const f = stack[stack.length - 1]!;
    if (f.spec !== null) {
      if (f.k < f.spec.length) readArgument(f);
      else if (f.node.type === 'environment') {
        f.spec = null;
        f.node.contentFrom = pos;
      } else popOpen();
      continue;
    }
    if (i >= f.end) {
      const type = f.node.type;
      if (type === 'group' || type === 'optional') {
        // the frame's own closer
        const t = tokens[i]!;
        f.node.contentTo = t.from;
        f.node.to = t.to;
        stack.pop();
        groups.pop();
        pos = t.to;
        i++;
      } else if (stack.length > 1) popOpen();
      else break;
      continue;
    }
    const t = tokens[i]!;
    switch (t.kind) {
      case 'par': {
        const m = openMathIndex();
        if (m >= 0) popTo(m - 1);
        else leaf('parbreak', t);
        break;
      }
      case 'lbrace': {
        const close = match[i]!;
        if (close < 0 || close >= f.end) { leaf('error', t); break; }
        const node: SyntaxNode = { type: 'group', from: t.from, to: t.to, contentFrom: t.to, contentTo: t.to, children: [] };
        add(node);
        groups.push(stack.length);
        stack.push({ node, end: close, spec: null, k: 0 });
        pos = t.to;
        i++;
        break;
      }
      case 'rbrace':
        leaf('error', t);
        break;
      case 'dollar': {
        const delim = source.slice(t.from, t.to);
        const m = openMathIndex();
        if (m < 0) { openMath(t, delim); break; }
        const open = stack[m]!.node.delim;
        if (open === delim) {
          popTo(m);
          closeMath(t.from, t.to);
          i++;
        } else if (open === '$' && delim === '$$') {
          popTo(m);
          closeMath(t.from, t.from + 1);
          tokens[i] = { kind: 'dollar', from: t.from + 1, to: t.to, name: '' };
        } else leaf('error', t);
        break;
      }
      case 'cs': {
        const name = t.name;
        if (name === '(' || name === '[') {
          if (openMathIndex() < 0) openMath(t, '\\' + name);
          else leaf('error', t);
          break;
        }
        if (name === ')' || name === ']') {
          const m = openMathIndex();
          if (m >= 0 && stack[m]!.node.delim === (name === ')' ? '\\(' : '\\[')) {
            popTo(m);
            closeMath(t.from, t.to);
            i++;
          } else leaf('error', t);
          break;
        }
        const spec = i === defined ? '' : name === '\\' ? 'q' : /^[a-zA-Z@]/.test(name) ? COMMAND_SIGNATURES.get(name) ?? 'a' : '';
        if (name === 'def' || name === 'gdef' || name === 'edef' || name === 'xdef' || name === 'let') {
          let j = i + 1;
          while (tokens[j]?.kind === 'ws') j++;
          defined = j;
        }
        const node: SyntaxNode = { type: 'command', from: t.from, to: t.to, name, star: !!t.star, args: [], children: [] };
        add(node);
        pos = t.to;
        i++;
        if (spec !== '') stack.push({ node, end: f.end, spec, k: 0 });
        break;
      }
      case 'begin': {
        const node: SyntaxNode = {
          type: 'environment', from: t.from, to: t.to, name: t.name, closed: true, args: [], children: [],
        };
        add(node);
        let list = envs.get(t.name);
        if (!list) envs.set(t.name, (list = []));
        list.push(stack.length);
        stack.push({ node, end: f.end, spec: ENVIRONMENT_SIGNATURES.get(t.name) ?? 'a', k: 0 });
        pos = t.to;
        i++;
        break;
      }
      case 'end': {
        const list = envs.get(t.name);
        const at = list && list.length ? list[list.length - 1]! : -1;
        if (at > (groups.length ? groups[groups.length - 1]! : 0)) {
          popTo(at);
          const node = stack.pop()!.node;
          list!.pop();
          node.contentTo = t.from;
          node.to = t.to;
          pos = t.to;
          i++;
        } else {
          add({ type: 'error', from: t.from, to: t.to, name: t.name });
          pos = t.to;
          i++;
        }
        break;
      }
      case 'verbatim': {
        const node: SyntaxNode = { type: 'verbatim', from: t.from, to: t.to };
        if (t.name) {
          node.name = t.name;
          if (t.name !== 'verb' && t.name !== 'Verb') {
            node.closed = source.startsWith(`\\end{${t.name}}`, t.to - t.name.length - 6);
          }
        }
        add(node);
        pos = t.to;
        i++;
        break;
      }
      default:
        leaf(LEAF[t.kind]!, t);
    }
  }
  return { source, root };
}

/** Reassembles the source by walking the tree. */
export function print(tree: SyntaxTree): string {
  const { source } = tree;
  const out: string[] = [];
  let pos = 0;
  const stack: { node: SyntaxNode; next: number }[] = [{ node: tree.root, next: 0 }];
  while (stack.length) {
    const top = stack[stack.length - 1]!;
    const children = top.node.children;
    if (children && top.next < children.length) {
      stack.push({ node: children[top.next++]!, next: 0 });
      const child = stack[stack.length - 1]!.node;
      if (child.from > pos) { out.push(source.slice(pos, child.from)); pos = child.from; }
    } else {
      if (top.node.to > pos) { out.push(source.slice(pos, top.node.to)); pos = top.node.to; }
      stack.pop();
    }
  }
  return out.join('');
}

/** Pre-order traversal without recursion. Return false to skip a node's children. */
export function walk(node: SyntaxNode, visit: (node: SyntaxNode, ancestors: readonly SyntaxNode[]) => boolean | void): void {
  const ancestors: SyntaxNode[] = [];
  const next: number[] = [];
  if (visit(node, ancestors) === false) return;
  ancestors.push(node);
  next.push(0);
  while (ancestors.length) {
    const top = ancestors[ancestors.length - 1]!;
    const i = next[next.length - 1]!;
    const child = top.children?.[i];
    if (!child) {
      ancestors.pop();
      next.pop();
      continue;
    }
    next[next.length - 1] = i + 1;
    if (visit(child, ancestors) !== false && child.children) {
      ancestors.push(child);
      next.push(0);
    }
  }
}

const PLAIN = /^[^\\%{}[\]$& \t\r\n]*$/;
const VERBATIM_TRIGGER = /\\(url|path|nolinkurl|lstinline|mintinline|verb|Verb|href)/;

/** Copies the tree, moving every offset at or after `at` by `delta`. */
function shift(root: SyntaxNode, at: number, delta: number, grown: SyntaxNode): SyntaxNode {
  const copies = new Map<SyntaxNode, SyntaxNode>();
  const order: SyntaxNode[] = [];
  walk(root, (node) => {
    order.push(node);
  });
  const move = (v: number) => (v >= at ? v + delta : v);
  for (let i = order.length - 1; i >= 0; i--) {
    const node = order[i]!;
    const copy: SyntaxNode = { ...node };
    // `at` is the old end of the edited leaf: only that leaf and later offsets move.
    if (node !== grown && node.from >= at) copy.from = node.from + delta;
    copy.to = move(node.to);
    if (node.contentFrom !== undefined) copy.contentFrom = node.contentFrom >= at ? node.contentFrom + delta : node.contentFrom;
    if (node.contentTo !== undefined) copy.contentTo = move(node.contentTo);
    if (node.children) copy.children = node.children.map((c) => copies.get(c)!);
    if (node.args) copy.args = node.args.map((c) => copies.get(c)!);
    copies.set(node, copy);
  }
  return copies.get(root)!;
}

/**
 * Parses `newSource`, reusing `tree` when a single edit only changes plain characters inside one
 * text leaf; otherwise parses from scratch. The result always equals `parse(newSource)`.
 */
export function reparse(tree: SyntaxTree, newSource: string, edits: readonly TextEdit[]): SyntaxTree {
  const e = edits.length === 1 ? edits[0]! : null;
  const old = tree.source;
  if (!e || !PLAIN.test(e.insert) || e.from < 0 || e.to < e.from || e.to > old.length
    || newSource.length !== old.length + e.insert.length - (e.to - e.from)
    || newSource !== old.slice(0, e.from) + e.insert + old.slice(e.to)) return parse(newSource);
  let node = tree.root;
  while (node.children) {
    let lo = 0;
    let hi = node.children.length - 1;
    let found: SyntaxNode | null = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const c = node.children[mid]!;
      if (c.from >= e.from) hi = mid - 1;
      else if (c.to < e.to) lo = mid + 1;
      else { found = c; break; }
    }
    if (!found) return parse(newSource);
    node = found;
  }
  const lineStart = old.lastIndexOf('\n', node.from) + 1;
  if (node.type !== 'text' || !PLAIN.test(old.slice(node.from, node.to))
    || VERBATIM_TRIGGER.test(old.slice(lineStart, node.from))) return parse(newSource);
  const root = shift(tree.root, node.to, e.insert.length - (e.to - e.from), node);
  root.from = 0;
  root.to = newSource.length;
  return { source: newSource, root };
}
