import type {
  FigureItem, FigureModel, GraphicsOptions, ParseResult, Range, RenderOptions, SyntaxNode, TextEdit, WidthUnit,
} from './types';
import { parse, walk } from './parser';
import { applyEdits, detectEol } from './edits';
import { argText, blankComments, groupArgs, optionalArgs, findFirst } from './nodes';
import { editFloat, removeCommand, indentOf } from './table';

const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

export const emptyGraphicsOptions = (): GraphicsOptions => ({
  width: null, height: null, scale: null, angle: null, trim: null, clip: false, keepaspectratio: false, other: [],
});

/** Splits a key=value list at top level commas. */
function splitOptions(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  const clean = blankComments(text);
  for (let i = 0; i <= clean.length; i++) {
    const c = clean[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === undefined || (c === ',' && depth === 0)) {
      const part = clean.slice(start, i).trim();
      if (part) out.push(part);
      start = i + 1;
    }
  }
  return out;
}

/* `angle` comes before the sizes so a width given to a rotated image is its width on the page. */
const KEYS = ['angle', 'width', 'height', 'scale', 'trim', 'clip', 'keepaspectratio'] as const;
type Key = (typeof KEYS)[number];

const keyOf = (entry: string): { key: Key | null; value: string } => {
  const at = entry.indexOf('=');
  const key = (at < 0 ? entry : entry.slice(0, at)).trim() as Key;
  return { key: KEYS.includes(key) ? key : null, value: at < 0 ? '' : entry.slice(at + 1).trim() };
};

export function parseGraphicsOptions(text: string): GraphicsOptions {
  const options = emptyGraphicsOptions();
  for (const entry of splitOptions(text)) {
    const { key, value } = keyOf(entry);
    if (key === null) options.other.push(entry);
    else if (key === 'clip' || key === 'keepaspectratio') options[key] = value !== 'false';
    else if (key === 'width') {
      const m = /^(\d*\.?\d*)\s*\\(textwidth|linewidth|columnwidth)$/.exec(value);
      options.width = m && m[1] !== '.'
        ? { factor: m[1] ? Number(m[1]) : 1, of: m[2] as WidthUnit }
        : { length: value };
    } else options[key] = value.replace(/^\{(.*)\}$/s, '$1');
  }
  return options;
}

function entryFor(key: Key, o: GraphicsOptions): string | null {
  if (key === 'clip' || key === 'keepaspectratio') return o[key] ? key : null;
  if (key === 'width') {
    if (!o.width) return null;
    if ('length' in o.width) return `width=${o.width.length}`;
    const factor = Math.round(o.width.factor * 10000) / 10000;
    return `width=${factor === 1 ? '' : factor}\\${o.width.of}`;
  }
  return o[key] === null ? null : `${key}=${o[key]}`;
}

/** Renders options, keeping the order and spelling of unchanged entries of `previous`. */
export function renderGraphicsOptions(options: GraphicsOptions, previous = ''): string {
  const before = parseGraphicsOptions(previous);
  const done = new Set<Key>();
  const out: string[] = [];
  const unknown = new Set(options.other);
  for (const entry of splitOptions(previous)) {
    const { key } = keyOf(entry);
    if (key === null) {
      if (unknown.delete(entry)) out.push(entry);
      continue;
    }
    if (done.has(key)) continue;
    done.add(key);
    const next = entryFor(key, options);
    if (next !== null) out.push(entryFor(key, before) === next ? entry : next);
  }
  for (const key of KEYS) {
    const next = done.has(key) ? null : entryFor(key, options);
    if (next !== null) out.push(next);
  }
  return [...out, ...unknown].join(',');
}

const named = (n: SyntaxNode, name: string) => n.type === 'command' && n.name === name;

interface Parts { image: SyntaxNode | null; images: number; caption: SyntaxNode | null; label: SyntaxNode | null }

/** Image, caption and label inside one sub-figure. */
function parts(node: SyntaxNode): Parts {
  const out: Parts = { image: null, images: 0, caption: null, label: null };
  walk(node, (n) => {
    if (named(n, 'includegraphics')) { out.image ??= n; out.images++; }
    if (named(n, 'caption')) out.caption ??= n;
    if (named(n, 'label')) out.label ??= n;
  });
  return out;
}

const content = (source: string, n: SyntaxNode | null | undefined) =>
  n ? source.slice(n.contentFrom!, n.contentTo!) : null;

function parseImage(source: string, node: SyntaxNode): { path: string; options: GraphicsOptions } {
  const optional = optionalArgs(node);
  return {
    path: argText(source, groupArgs(node)[0]),
    options: optional.length === 1 ? parseGraphicsOptions(content(source, optional[0])!) : emptyGraphicsOptions(),
  };
}

function parseItem(source: string, node: SyntaxNode): FigureItem {
  const src = { from: node.from, to: node.to };
  const base = { width: null, caption: null, label: null, breakAfter: false, src };
  if (named(node, 'includegraphics')) return { kind: 'image', ...parseImage(source, node), ...base };
  const p = parts(node);
  const image = p.image ? parseImage(source, p.image) : { path: '', options: emptyGraphicsOptions() };
  const label = p.label ? argText(source, groupArgs(p.label)[0]) : null;
  if (node.type === 'environment') {
    const width = groupArgs(node)[0];
    return {
      kind: 'subfigure', ...image, ...base, label,
      width: width ? content(source, width) : null,
      caption: p.caption ? content(source, groupArgs(p.caption)[0]) : null,
    };
  }
  const optional = optionalArgs(node);
  return { kind: 'subfloat', ...image, ...base, label, caption: content(source, optional[optional.length - 1]) };
}

export function parseFigure(source: string, range?: Range): ParseResult<FigureModel> {
  let found: SyntaxNode | null = null;
  walk(parse(source).root, (n) => {
    if (found) return false;
    if (range && (n.to <= range.from || n.from >= Math.max(range.to, range.from + 1))) return false;
    if (n.type === 'environment' && (n.name === 'figure' || n.name === 'figure*')) found = n;
    return !found;
  });
  const env = found as SyntaxNode | null;
  if (!env) return fail('no figure environment found');
  if (!env.closed) return fail('unterminated figure environment');
  const itemNodes: SyntaxNode[] = [];
  const captions: SyntaxNode[] = [];
  let label: SyntaxNode | null = null;
  let centering: SyntaxNode | null = null;
  walk(env, (n) => {
    if ((n.type === 'environment' && n.name === 'subfigure') || named(n, 'subfloat') || named(n, 'includegraphics')) {
      itemNodes.push(n);
      return false;
    }
    if (named(n, 'caption')) { captions.push(n); return false; }
    if (named(n, 'label')) label ??= n;
    if (named(n, 'centering')) centering ??= n;
    return true;
  });
  if (captions.length > 1) return fail('the figure has several captions');
  if (itemNodes.some((n) => n.type === 'environment' && (!n.closed || parts(n).images > 1))) {
    return fail('a sub-figure holds several images');
  }
  const items = itemNodes.map((n) => parseItem(source, n));
  let gap: string | null = null;
  let rowGap: string | null = null;
  items.forEach((item, i) => {
    const next = items[i + 1];
    if (!next) return;
    const between = blankComments(source.slice(item.src!.to, next.src!.from));
    item.breakAfter = BREAK.test(between);
    if (item.breakAfter) rowGap ??= /\\\\\[([^\]]*)\]/.exec(between)?.[1] ?? null;
    else gap ??= GAP.exec(between)?.[0] ?? null;
  });
  const caption = captions[0];
  const text = caption ? groupArgs(caption)[0] : undefined;
  if (caption && !text) return fail('caption without text');
  const placement = env.args!.find((a) => a.type === 'optional');
  const l = label as SyntaxNode | null;
  const c = centering as SyntaxNode | null;
  const range2 = (n: SyntaxNode | null | undefined) => (n ? { from: n.from, to: n.to } : null);
  return {
    ok: true,
    model: {
      env: env.name as FigureModel['env'],
      placement: content(source, placement),
      centering: c !== null,
      raggedLeft: env.children!.some((n) => named(n, 'raggedleft')),
      items,
      gap: gap ?? HFILL,
      rowGap,
      caption: content(source, text),
      shortCaption: content(source, caption ? optionalArgs(caption)[0] : undefined),
      label: l ? argText(source, groupArgs(l)[0]) : null,
      captionPosition: caption && items.length && caption.from < items[0]!.src!.from ? 'top' : 'bottom',
      source: {
        from: env.from, to: env.to, text: source.slice(env.from, env.to),
        begin: { from: env.from, to: env.from + `\\begin{${env.name}}`.length },
        placement: range2(placement), end: { from: env.contentTo!, to: env.to },
        centering: range2(c), caption: range2(caption), label: range2(l), parsed: '',
      },
    },
  };
}

const BREAK = /\\\\|\\newline(?![a-zA-Z])|\\par(?![a-zA-Z])|\n[ \t\r]*\n/;

/* ---------- render ---------- */

const renderImage = (item: FigureItem) => {
  const options = renderGraphicsOptions(item.options);
  return `\\includegraphics${options ? `[${options}]` : ''}{${item.path}}`;
};

function renderItem(item: FigureItem, indent: string, eol: string): string {
  if (item.kind === 'image') return renderImage(item);
  const label = item.label === null ? '' : `\\label{${item.label}}`;
  if (item.kind === 'subfloat') return `\\subfloat[${item.caption ?? ''}${label}]{${renderImage(item)}}`;
  const lines = [`\\begin{subfigure}{${item.width ?? '0.48\\textwidth'}}`, `${indent}\\centering`, indent + renderImage(item)];
  if (item.caption !== null) lines.push(`${indent}\\caption{${item.caption}}`);
  if (label) lines.push(indent + label);
  lines.push('\\end{subfigure}');
  return lines.join(eol);
}

const HFILL = '\\hfill';
const rowBreak = (model: FigureModel) => (model.rowGap ? `\\\\[${model.rowGap}]` : '\\\\');
const GAP = /\\hfill(?![a-zA-Z])|\\qquad(?![a-zA-Z])|\\quad(?![a-zA-Z])|\\hspace\*?\{[^{}]*\}/;

export function renderFigure(model: FigureModel, opts: RenderOptions = {}): string {
  const indent = opts.indent ?? '  ';
  const eol = opts.eol ?? '\n';
  const about: string[] = [];
  if (model.caption !== null) {
    about.push(`\\caption${model.shortCaption === null ? '' : `[${model.shortCaption}]`}{${model.caption}}`);
  }
  if (model.label !== null) about.push(`\\label{${model.label}}`);
  const items: string[] = [];
  model.items.forEach((item, i) => {
    items.push(renderItem(item, indent, eol));
    if (i < model.items.length - 1) items.push(item.breakAfter ? rowBreak(model) : model.gap ?? HFILL);
  });
  const body = [...(model.centering ? ['\\centering'] : model.raggedLeft ? ['\\raggedleft'] : []),
    ...(model.captionPosition === 'top' ? [...about, ...items] : [...items, ...about])];
  const indented = body.map((b) => indent + b.split(eol).join(eol + indent));
  return [`\\begin{${model.env}}${model.placement === null ? '' : `[${model.placement}]`}`, ...indented, `\\end{${model.env}}`]
    .join(eol);
}

/** The folders of the last \graphicspath in `source`, as written (usually ending in "/"). */
export function graphicsPaths(source: string): string[] {
  let out: string[] = [];
  walk(parse(source).root, (n) => {
    if (!named(n, 'graphicspath')) return;
    out = (groupArgs(n)[0]?.children ?? []).filter((g) => g.type === 'group').map((g) => argText(source, g)).filter(Boolean);
  });
  return out;
}

export function requiredFigurePackages(model: FigureModel): string[] {
  const out = new Set<string>();
  if (model.items.length) out.add('graphicx');
  for (const item of model.items) {
    if (item.kind === 'subfigure') out.add('subcaption');
    if (item.kind === 'subfloat') out.add('subfig');
  }
  return [...out];
}

/* ---------- replace ---------- */

/** The text of one existing item with the differences between `a` and `b` applied. */
function updateItem(text: string, a: FigureItem, b: FigureItem, eol: string): string {
  if (a.kind !== b.kind) return renderItem(b, '  ', eol);
  const root = parse(text).root;
  const node = root.children![0]!;
  const edits: TextEdit[] = [];
  const image = findFirst(node, (n) => named(n, 'includegraphics'));
  if (image) {
    const group = groupArgs(image)[0];
    if (group && a.path !== b.path) edits.push({ from: group.contentFrom!, to: group.contentTo!, insert: b.path });
    if (JSON.stringify(a.options) !== JSON.stringify(b.options)) {
      const optional = optionalArgs(image)[0];
      const rendered = renderGraphicsOptions(b.options, optional ? content(text, optional)! : '');
      const insert = rendered ? `[${rendered}]` : '';
      if (optional) edits.push({ from: optional.from, to: optional.to, insert });
      else if (group) edits.push({ from: group.from, to: group.from, insert });
    }
  } else if (a.path !== b.path) return renderItem(b, '  ', eol);
  if (a.kind === 'subfloat' && (a.caption !== b.caption || a.label !== b.label)) {
    const optional = optionalArgs(node);
    const target = optional[optional.length - 1];
    const label = b.label === null || b.caption?.includes('\\label') ? '' : `\\label{${b.label}}`;
    let caption = b.caption ?? '';
    if (a.label !== b.label && a.label !== null) {
      caption = caption.replace(`\\label{${a.label}}`, b.label === null ? '' : `\\label{${b.label}}`);
    }
    const insert = `[${caption}${caption.includes('\\label') ? '' : label}]`;
    if (target) edits.push({ from: target.from, to: target.to, insert });
    else edits.push({ from: '\\subfloat'.length, to: '\\subfloat'.length, insert });
  }
  if (a.kind === 'subfigure') {
    const p = parts(node);
    const width = groupArgs(node)[0];
    if (width && a.width !== b.width) {
      edits.push({ from: width.contentFrom!, to: width.contentTo!, insert: b.width ?? '\\linewidth' });
    }
    const end = node.contentTo!;
    const add = (line: string) => edits.push({ from: end, to: end, insert: `  ${line}${eol}` });
    if (a.caption !== b.caption) {
      const group = p.caption ? groupArgs(p.caption)[0] : undefined;
      if (b.caption === null) { if (p.caption) edits.push(removeCommand(text, p.caption)); }
      else if (group) edits.push({ from: group.contentFrom!, to: group.contentTo!, insert: b.caption });
      else add(`\\caption{${b.caption}}`);
    }
    if (a.label !== b.label) {
      if (b.label === null) { if (p.label) edits.push(removeCommand(text, p.label)); }
      else if (p.label) edits.push({ from: p.label.from, to: p.label.to, insert: `\\label{${b.label}}` });
      else add(`\\label{${b.label}}`);
    }
  }
  return applyEdits(text, edits);
}

/** Minimal edits turning the figure parsed from `source` as `original` into `next`. */
export function replaceFigure(source: string, original: FigureModel, next: FigureModel): TextEdit[] {
  const src = original.source;
  if (!src || source.slice(src.from, src.to) !== src.text) {
    throw new Error('replaceFigure: the model was not parsed from this source');
  }
  const eol = detectEol(source);
  const old = original.items;
  const originalOf = (item: FigureItem) => old.find((o) => o.src!.from === item.src?.from);
  const kept = next.items.filter(originalOf);
  const keptSet = new Set(kept.map((i) => i.src!.from));
  const slots = old.filter((o) => keptSet.has(o.src!.from));
  const edits: TextEdit[] = [];
  const lineIndent = (at: number) => indentOf(source, at);
  const textOf = (item: FigureItem, at: number): string => {
    const o = originalOf(item);
    const rewritten = !o || o.kind !== item.kind;
    const text = o ? updateItem(source.slice(o.src!.from, o.src!.to), o, item, eol) : renderItem(item, '  ', eol);
    return rewritten ? text.split(eol).join(eol + lineIndent(at)) : text;
  };
  // Existing items are written back into the existing positions, in their new order.
  slots.forEach((slot, k) => {
    const text = textOf(kept[k]!, slot.src!.from);
    if (text !== source.slice(slot.src!.from, slot.src!.to)) edits.push({ ...slot.src!, insert: text });
  });
  for (const item of old) {
    if (keptSet.has(item.src!.from)) continue;
    const following = /^[ \t]*(?:\\hfill|\\quad|\\qquad|\\\\)(?![a-zA-Z])/.exec(source.slice(item.src!.to));
    edits.push(removeCommand(source, { from: item.src!.from, to: item.src!.to + (following?.[0].length ?? 0) }));
  }
  const gapNow = next.gap ?? HFILL;
  // New items go after the slot of the nearest preceding existing item.
  let slot = -1;
  const additions = new Map<number, FigureItem[]>();
  for (const item of next.items) {
    if (originalOf(item)) slot++;
    else additions.set(slot, [...(additions.get(slot) ?? []), item]);
  }
  for (const [after, list] of additions) {
    const anchor = after >= 0 ? slots[after]!.src!.to : slots[0]?.src!.from ?? Math.min(src.caption?.from ?? src.end.from, src.end.from);
    const indent = slots.length ? lineIndent(slots[0]!.src!.from) : lineIndent(anchor) || lineIndent(src.from) + '  ';
    const texts = list.map((i) => renderItem(i, '  ', eol).split(eol).join(eol + indent));
    const between = (i: FigureItem) => (i.breakAfter ? rowBreak(next) : gapNow);
    const separated = texts.map((t, i) => t + (i < texts.length - 1 ? `${eol}${indent}${between(list[i]!)}` : ''));
    const joined = separated.join(eol + indent);
    let insert: string;
    if (after >= 0) {
      const before = next.items[next.items.indexOf(list[0]!) - 1]!;
      insert = `${eol}${indent}${between(before)}${eol}${indent}${joined}`;
    } else if (slots.length) insert = `${joined}${eol}${indent}${between(list[list.length - 1]!)}${eol}${indent}`;
    else insert = `${joined}${eol}${lineIndent(anchor)}`;
    edits.push({ from: anchor, to: anchor, insert });
  }
  // Row breaks and gaps between items that stay neighbours.
  for (let k = 0; k + 1 < slots.length; k++) {
    const item = kept[k]!;
    // the text between two slots stays where it is, so compare with what that place held
    const was = slots[k]!;
    if (item.breakAfter === was.breakAfter) {
      const changed = item.breakAfter
        ? (next.rowGap ?? null) !== (original.rowGap ?? null)
        : gapNow !== (original.gap ?? HFILL);
      if (!changed) continue;
      const from = slots[k]!.src!.to;
      const between = source.slice(from, slots[k + 1]!.src!.from);
      const found = (item.breakAfter ? /\\\\(\[[^\]]*\])?/ : GAP).exec(between);
      if (found) {
        edits.push({ from: from + found.index, to: from + found.index + found[0].length, insert: item.breakAfter ? rowBreak(next) : gapNow });
      } else if (!item.breakAfter) edits.push({ from, to: from, insert: gapNow });
      continue;
    }
    const from = slots[k]!.src!.to;
    const to = slots[k + 1]!.src!.from;
    if (edits.some((e) => e.from >= from && e.from <= to && e.to <= to && e.from !== e.to)) continue;
    const gap = source.slice(from, to);
    const indent = lineIndent(to);
    const insert = item.breakAfter
      ? `${eol}${indent}\\\\${gap.replace(/[ \t]*\\hfill[ \t]*/g, '')}`
      : gap.replace(/\\\\(\[[^\]]*\])?|\\newline(?![a-zA-Z])|\\par(?![a-zA-Z])/g, '\\hfill')
        .replace(/(\r?\n)[ \t]*(?=\r?\n)/g, '');
    edits.push({ from, to, insert });
  }
  const body = old.length
    ? { from: old[0]!.src!.from, to: old[old.length - 1]!.src!.to }
    : { from: src.end.from, to: src.end.from };
  edits.push(...editFloat(source, src, original, next, body, eol));
  if (!!original.raggedLeft !== !!next.raggedLeft) {
    const found = /\\raggedleft(?![a-zA-Z])/.exec(src.text);
    if (!next.raggedLeft && found) {
      edits.push(removeCommand(source, { from: src.from + found.index, to: src.from + found.index + found[0].length }));
    } else if (next.raggedLeft) {
      const at = src.placement?.to ?? src.begin.to;
      edits.push({ from: at, to: at, insert: `${eol}${indentOf(source, body.from) || '  '}\\raggedleft` });
    }
  }
  return edits.sort((a, b) => a.from - b.from || a.to - b.to);
}
