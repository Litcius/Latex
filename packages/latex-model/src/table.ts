import type {
  CellColor, ColumnSpec, ParseResult, Range, RenderOptions, SyntaxNode, TableCell, TableEnv, TableFloat, TableModel,
  TableRow, TableRule, TextEdit,
} from './types';
import { parse, walk } from './parser';
import { detectEol } from './edits';
import { argText, groupArgs, optionalArgs } from './nodes';
import { emptyCell, isBooktabs, endsInComment } from './tableOps';
export { endsInComment };

const TABULAR = new Set(['tabular', 'tabular*', 'tabularx', 'longtable']);
const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

/* ---------- column specification ---------- */

function balanced(s: string, at: number, open = '{', close = '}'): number {
  if (s[at] !== open) return -1;
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    if (s[i] === '\\') { i++; continue; }
    if (s[i] === open) depth++;
    else if (s[i] === close && --depth === 0) return i + 1;
  }
  return -1;
}

interface Spec { columns: ColumnSpec[]; vlines: number[] }

export function parseColumnSpec(spec: string): Spec | null {
  const columns: ColumnSpec[] = [];
  const vlines = [0];
  let before = '';
  let budget = 500;
  const read = (s: string, depth: number): boolean => {
    let i = 0;
    const group = (): string | null => {
      while (/\s/.test(s[i] ?? '')) i++;
      const end = balanced(s, i);
      if (end < 0) return null;
      const inner = s.slice(i + 1, end - 1);
      i = end;
      return inner;
    };
    while (i < s.length) {
      if (--budget < 0) return false;
      const c = s[i++]!;
      if (/\s/.test(c)) continue;
      if (c === '%') {
        while (i < s.length && s[i] !== '\n') i++;
      } else if (c === '|') vlines[vlines.length - 1]!++;
      else if (c === '>' || c === '@' || c === '!' || c === '<') {
        const inner = group();
        if (inner === null) return false;
        const token = `${c}{${inner}}`;
        const last = columns[columns.length - 1];
        if (c === '<') {
          if (!last) return false;
          last.after += token;
        } else before += token;
      } else if (c === '*') {
        const count = group();
        const body = group();
        const n = Number(count);
        if (body === null || !Number.isInteger(n) || n < 0 || n > 100 || depth > 4) return false;
        for (let k = 0; k < n; k++) if (!read(body, depth + 1)) return false;
      } else if ('lcrXSpmb'.includes(c)) {
        const column: ColumnSpec = { type: c as ColumnSpec['type'], before, after: '' };
        if (c === 'p' || c === 'm' || c === 'b') {
          const width = group();
          if (width === null) return false;
          column.width = width;
        } else if (c === 'S' && s[i] === '[') {
          const end = balanced(s, i, '[', ']');
          if (end < 0) return false;
          column.options = s.slice(i + 1, end - 1);
          i = end;
        }
        before = '';
        columns.push(column);
        vlines.push(0);
      } else return false;
    }
    return true;
  };
  if (!read(spec, 0) || !columns.length) return null;
  columns[columns.length - 1]!.after += before;
  return { columns, vlines };
}

export function renderColumnSpec(columns: readonly ColumnSpec[], vlines: readonly number[]): string {
  let out = '';
  columns.forEach((c, i) => {
    out += '|'.repeat(vlines[i] ?? 0) + c.before + c.type;
    if (c.width !== undefined && (c.type === 'p' || c.type === 'm' || c.type === 'b')) out += `{${c.width}}`;
    if (c.options !== undefined && c.type === 'S') out += `[${c.options}]`;
    out += c.after;
  });
  return out + '|'.repeat(vlines[columns.length] ?? 0);
}

/* ---------- cells ---------- */

/** The single command making up `text`, with its arguments, or null. */
function soleCommand(text: string, name: string): SyntaxNode | null {
  if (!text.startsWith('\\' + name)) return null;
  const nodes = parse(text).root.children!;
  const node = nodes[0]!;
  return nodes.length === 1 && node.type === 'command' && node.name === name && !node.star ? node : null;
}

const inner = (s: string, n: SyntaxNode) => s.slice(n.contentFrom!, n.contentTo!);

/** `trim`, keeping the space of a trailing control space `\\ `. */
function trimTex(raw: string): string {
  const out = raw.trim();
  const slashes = /\\*$/.exec(out)![0].length;
  return slashes % 2 && raw.trimEnd().length < raw.length ? `${out} ` : out;
}

export function parseCellContent(raw: string): TableCell {
  const cell = emptyCell();
  let text = trimTex(raw);
  const peelColor = () => {
    const m = /^\\cellcolor(?:\[([^\]{}]*)\])?\{([^{}]*)\}\s*/.exec(text);
    if (!m || cell.background) return;
    cell.background = m[1] === undefined ? { color: m[2]! } : { color: m[2]!, model: m[1] };
    text = text.slice(m[0].length);
  };
  const multi = soleCommand(text, 'multicolumn');
  if (multi && multi.args!.length === 3) {
    const [count, spec, body] = multi.args!;
    const n = Number(inner(text, count!).trim());
    if (Number.isInteger(n) && n >= 1) {
      cell.colspan = n;
      cell.multiSpec = inner(text, spec!);
      text = trimTex(inner(text, body!));
    }
  }
  peelColor();
  const row = soleCommand(text, 'multirow');
  if (row) {
    const args = row.args!;
    const groups = groupArgs(row);
    if (groups.length === 3 && args[args.length - 1] === groups[2] && args.filter((a) => a.type === 'optional').length
      === (args[0]!.type === 'optional' ? 1 : 0)) {
      const n = Number(inner(text, groups[0]!).trim());
      if (Number.isInteger(n) && n >= 1) {
        cell.rowspan = n;
        cell.multirowWidth = inner(text, groups[1]!);
        cell.multirowPos = args[0]!.type === 'optional' ? inner(text, args[0]!) : null;
        text = trimTex(inner(text, groups[2]!));
      }
    }
  }
  peelColor();
  const bold = soleCommand(text, 'textbf');
  if (bold?.args!.length === 1) {
    cell.bold = true;
    text = trimTex(inner(text, bold.args![0]!));
  }
  const italic = soleCommand(text, 'textit');
  if (italic?.args!.length === 1) {
    cell.italic = true;
    text = trimTex(inner(text, italic.args![0]!));
  }
  for (const kind of ['makecell', 'shortstack'] as const) {
    const node = soleCommand(text, kind);
    const groups = node ? groupArgs(node) : [];
    if (node && groups.length === 1 && node.args!.length <= 2) {
      const align = optionalArgs(node)[0];
      cell.multiline = kind;
      cell.multilineAlign = align ? inner(text, align) : null;
      text = trimTex(inner(text, groups[0]!));
      break;
    }
  }
  cell.content = text;
  return cell;
}

export const defaultMultiSpec = (model: TableModel, column: number, colspan: number): string =>
  '|'.repeat(column === 0 ? model.vlines[0] ?? 0 : 0) + 'c' + '|'.repeat(model.vlines[column + colspan] ?? 0);

export function renderCell(model: TableModel, cell: TableCell, column: number, eol = '\n'): string {
  const close = (s: string) => (endsInComment(s) ? s + eol : s);
  let text = cell.content;
  if (cell.multiline) {
    text = `\\${cell.multiline}${cell.multilineAlign === null ? '' : `[${cell.multilineAlign}]`}{${close(text)}}`;
  }
  if (cell.italic) text = `\\textit{${close(text)}}`;
  if (cell.bold) text = `\\textbf{${close(text)}}`;
  if (cell.background) {
    const { color, model: colorModel } = cell.background;
    text = `\\cellcolor${colorModel ? `[${colorModel}]` : ''}{${color}}${text}`;
  }
  if (cell.rowspan > 1) {
    text = `\\multirow${cell.multirowPos === null ? '' : `[${cell.multirowPos}]`}{${cell.rowspan}}{${cell.multirowWidth}}{${close(text)}}`;
  }
  if (cell.colspan > 1 || cell.multiSpec !== null) {
    const spec = cell.multiSpec ?? defaultMultiSpec(model, column, cell.colspan);
    text = `\\multicolumn{${cell.colspan}}{${spec}}{${close(text)}}`;
  }
  return text;
}

/* ---------- rows ---------- */

const RULES: [RegExp, (m: RegExpExecArray) => TableRule][] = [
  [/\\(hline|toprule|midrule|bottomrule|addlinespace)(?![a-zA-Z@])(?:\[([^\]{}]*)\])?/y,
    (m) => ({ kind: m[1] as TableRule['kind'], ...(m[2] !== undefined && { width: m[2] }) })],
  [/\\cline[ \t]*\{[ \t]*(\d+)[ \t]*-[ \t]*(\d+)[ \t]*\}/y,
    (m) => ({ kind: 'cline', start: Number(m[1]), end: Number(m[2]) })],
  [/\\cmidrule(?![a-zA-Z@])(?:\[([^\]{}]*)\])?(?:\(([lr{}.\w]*)\))?[ \t]*\{[ \t]*(\d+)[ \t]*-[ \t]*(\d+)[ \t]*\}/y,
    (m) => ({
      kind: 'cmidrule', start: Number(m[3]), end: Number(m[4]),
      ...(m[1] !== undefined && { width: m[1] }), ...(m[2] !== undefined && { trim: m[2] }),
    })],
  [/\\(endhead|endfirsthead|endfoot|endlastfoot)(?![a-zA-Z@])/y, (m) => ({ kind: m[1] as TableRule['kind'] })],
];

export function renderRule(r: TableRule): string {
  const width = r.width === undefined ? '' : `[${r.width}]`;
  if (r.kind === 'cline') return `\\cline{${r.start}-${r.end}}`;
  if (r.kind === 'cmidrule') return `\\cmidrule${width}${r.trim === undefined ? '' : `(${r.trim})`}{${r.start}-${r.end}}`;
  return `\\${r.kind}${width}`;
}

interface Segment { from: number; to: number; cells: Range[]; newline: TableRow['newline'] | null; spacing: string | null }

/** Splits the body of a tabular environment at top level `&` and `\\`. */
function splitBody(source: string, env: SyntaxNode): Segment[] | string {
  const segments: Segment[] = [];
  let from = env.contentFrom!;
  let cellFrom = from;
  let cells: Range[] = [];
  const children = env.children!;
  for (let i = 0; i < children.length; i++) {
    const node = children[i]!;
    if (node.from < env.contentFrom!) continue;
    if (node.type === 'error' || ((node.type === 'math' || node.type === 'environment') && !node.closed)) {
      return 'unbalanced braces, math or environments in the table body';
    }
    if (node.type === 'text' && node.to - node.from === 1 && source[node.from] === '&') {
      cells.push({ from: cellFrom, to: node.from });
      cellFrom = node.to;
    } else if (node.type === 'command' && (node.name === '\\' || node.name === 'tabularnewline')) {
      cells.push({ from: cellFrom, to: node.from });
      let spacing: string | null = null;
      let to = node.to;
      const newline: TableRow['newline'] = node.name === '\\' ? (node.star ? '\\\\*' : '\\\\') : '\\tabularnewline';
      const optional = optionalArgs(node)[0];
      if (optional) spacing = source.slice(optional.contentFrom!, optional.contentTo!);
      else if (node.name === 'tabularnewline') {
        const m = /^\[([^\]\r\n{}]*)\]/.exec(source.slice(to, to + 80));
        if (m) {
          spacing = m[1]!;
          to += m[0].length;
          while (children[i + 1] && children[i + 1]!.to <= to) i++;
        }
      }
      segments.push({ from, to: node.from, cells, newline, spacing });
      from = cellFrom = to;
      cells = [];
    }
  }
  cells.push({ from: cellFrom, to: env.contentTo! });
  segments.push({ from, to: env.contentTo!, cells, newline: null, spacing: null });
  return segments;
}

interface Head { rules: TableRule[]; color: CellColor | null; comments: string[]; pos: number }

/** Reads rules, row colour and comments in front of a row's first cell. */
function readHead(source: string, from: number, to: number): Head {
  const head: Head = { rules: [], color: null, comments: [], pos: from };
  let pos = from;
  const at = (re: RegExp) => {
    re.lastIndex = pos;
    const m = re.exec(source);
    return m && pos + m[0].length <= to ? m : null;
  };
  outer: for (;;) {
    const space = at(/\s+/y);
    if (space) pos += space[0].length;
    const comment = at(/%[^\r\n]*/y);
    if (comment) {
      head.comments.push(comment[0]);
      pos += comment[0].length;
      continue;
    }
    for (const [re, make] of RULES) {
      const m = at(re);
      if (m) {
        head.rules.push(make(m));
        pos += m[0].length;
        continue outer;
      }
    }
    const color = at(/\\rowcolor(?:\[([^\]{}]*)\])?\{([^{}]*)\}/y);
    if (color && !head.color) {
      head.color = color[1] === undefined ? { color: color[2]! } : { color: color[2]!, model: color[1] };
      pos += color[0].length;
      continue;
    }
    break;
  }
  head.pos = pos;
  return head;
}

function trimRange(source: string, range: Range): Range {
  let { from, to } = range;
  while (from < to && /\s/.test(source[from]!)) from++;
  while (to > from && /\s/.test(source[to - 1]!)) to--;
  let slashes = 0;
  while (source[to - 1 - slashes] === '\\') slashes++;
  if (slashes % 2 && to < range.to) to++;
  if (from === to) {
    from = to = range.from + (range.to > range.from && /[ \t]/.test(source[range.from]!) ? 1 : 0);
  }
  return { from, to };
}

function parseRows(source: string, segments: Segment[], ncols: number, model: TableModel, eol: string): string | null {
  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s]!;
    const first = seg.cells[0]!;
    let start = first.from;
    const previous = model.rows[model.rows.length - 1];
    if (previous) {
      const m = /^[ \t]*(%[^\r\n]*)/.exec(source.slice(start, first.to));
      if (m) {
        previous.trailing = m[1]!;
        start += m[0].length;
      }
    }
    const head = readHead(source, start, first.to);
    if (!seg.newline && seg.cells.length === 1 && !source.slice(head.pos, first.to).trim()) {
      if (head.color) return 'row colour without a row';
      model.bottomRules = head.rules;
      model.bottomText = head.comments.join(eol);
      break;
    }
    const cells: TableCell[] = [];
    let total = 0;
    for (let c = 0; c < seg.cells.length; c++) {
      const range = trimRange(source, c === 0 ? { from: head.pos, to: seg.cells[0]!.to } : seg.cells[c]!);
      let text = source.slice(range.from, range.to);
      if (c === 0 && /^\{\}[[*]/.test(text)) text = text.slice(2);
      const cell = parseCellContent(text);
      cell.src = range;
      total += cell.colspan;
      cells.push(cell);
    }
    if (total > ncols) return `row ${model.rows.length + 1} has more cells than the ${ncols} columns`;
    for (; total < ncols; total++) cells.push({ ...emptyCell(), implicit: true });
    model.rows.push({
      cells, rulesAbove: head.rules, leading: head.comments.join(eol), trailing: '', spacing: seg.spacing,
      newline: seg.newline ?? '\\\\', terminated: seg.newline !== null, color: head.color,
    });
  }
  return markCovered(model);
}

/** Flags the cells lying under a multirow; returns a reason when spans are inconsistent. */
function markCovered(model: TableModel): string | null {
  const columns = model.rows.map((row) => {
    let col = 0;
    return row.cells.map((cell) => {
      const at = col;
      col += cell.colspan;
      return at;
    });
  });
  for (let r = 0; r < model.rows.length; r++) {
    for (let k = 0; k < model.rows[r]!.cells.length; k++) {
      const cell = model.rows[r]!.cells[k]!;
      if (cell.rowspan <= 1) continue;
      if (cell.covered) return 'overlapping multirow cells';
      if (r + cell.rowspan > model.rows.length) return 'multirow extends past the last row';
      const left = columns[r]![k]!;
      const right = left + cell.colspan;
      for (let below = r + 1; below < r + cell.rowspan; below++) {
        for (let j = 0; j < model.rows[below]!.cells.length; j++) {
          const other = model.rows[below]!.cells[j]!;
          const a = columns[below]![j]!;
          const b = a + other.colspan;
          if (b <= left || a >= right) continue;
          if (a < left || b > right || other.covered || other.rowspan > 1) return 'overlapping multirow cells';
          other.covered = true;
        }
      }
    }
  }
  return null;
}

/* ---------- parse ---------- */

function outermostTabular(root: SyntaxNode, range?: Range): { env: SyntaxNode; float: SyntaxNode | null } | null {
  let found: { env: SyntaxNode; float: SyntaxNode | null } | null = null;
  walk(root, (node, ancestors) => {
    if (found) return false;
    if (range && (node.to <= range.from || node.from >= Math.max(range.to, range.from + 1))) return false;
    if (node.type === 'environment' && TABULAR.has(node.name!)) {
      const float = [...ancestors].reverse().find((a) => a.type === 'environment' && /^table\*?$/.test(a.name!)) ?? null;
      found = { env: node, float };
      return false;
    }
    return true;
  });
  return found;
}

function parseFloat(source: string, float: SyntaxNode, env: SyntaxNode): ParseResult<{
  float: TableFloat; source: NonNullable<NonNullable<TableModel['source']>['float']>;
}> {
  const captions: SyntaxNode[] = [];
  let label: SyntaxNode | null = null;
  let centering: SyntaxNode | null = null;
  let tabulars = 0;
  let subfloats = false;
  walk(float, (node) => {
    if (node.type === 'environment' && TABULAR.has(node.name!)) { tabulars++; return false; }
    if (node.type === 'environment' && node.name === 'subtable') subfloats = true;
    if (node.type !== 'command') return true;
    if (node.name === 'caption') { captions.push(node); return false; }
    if (node.name === 'label') label ??= node;
    if (node.name === 'centering') centering ??= node;
    if (node.name === 'subfloat') subfloats = true;
    return true;
  });
  if (tabulars > 1 || subfloats) return fail('the float holds several tables');
  if (captions.length > 1) return fail('the float has several captions');
  const caption = captions[0];
  const placement = float.args!.find((a) => a.type === 'optional' && a.from <= float.contentFrom!);
  const text = caption ? groupArgs(caption)[0] : undefined;
  if (caption && !text) return fail('caption without text');
  const short = caption ? optionalArgs(caption)[0] : undefined;
  const range = (n: SyntaxNode | null | undefined) => (n ? { from: n.from, to: n.to } : null);
  const l = label as SyntaxNode | null;
  const c = centering as SyntaxNode | null;
  const beginName = `\\begin{${float.name}}`;
  return {
    ok: true,
    model: {
      float: {
        env: float.name as TableFloat['env'],
        placement: placement ? source.slice(placement.contentFrom!, placement.contentTo!) : null,
        centering: c !== null,
        caption: text ? source.slice(text.contentFrom!, text.contentTo!) : null,
        shortCaption: short ? source.slice(short.contentFrom!, short.contentTo!) : null,
        label: l ? argText(source, groupArgs(l)[0]) : null,
        captionPosition: caption && caption.from > env.from ? 'bottom' : 'top',
      },
      source: {
        from: float.from, to: float.to, text: source.slice(float.from, float.to),
        begin: { from: float.from, to: float.from + beginName.length },
        end: { from: float.contentTo!, to: float.to },
        placement: range(placement), caption: range(caption), label: range(l), centering: range(c),
      },
    },
  };
}

/** Parses the first tabular-like environment in `range` (or in the whole source). */
export function parseTable(source: string, range?: Range): ParseResult<TableModel> {
  const tree = parse(source);
  const found = outermostTabular(tree.root, range);
  if (!found) return fail('no tabular environment found');
  const { env, float } = found;
  if (!env.closed) return fail('unterminated table environment');
  const name = env.name as TableEnv;
  const needsWidth = name === 'tabular*' || name === 'tabularx';
  const groups = groupArgs(env);
  if (groups.length !== (needsWidth ? 2 : 1)) return fail('missing column specification');
  const specNode = groups[groups.length - 1]!;
  if (env.args![env.args!.length - 1] !== specNode) return fail('unexpected table arguments');
  const specText = source.slice(specNode.contentFrom!, specNode.contentTo!);
  const spec = parseColumnSpec(specText);
  if (!spec) return fail(`unsupported column specification: ${specText}`);
  const position = optionalArgs(env)[0];
  const model: TableModel = {
    env: name,
    width: needsWidth ? source.slice(groups[0]!.contentFrom!, groups[0]!.contentTo!) : null,
    position: position ? source.slice(position.contentFrom!, position.contentTo!) : null,
    columns: spec.columns,
    vlines: spec.vlines,
    rows: [],
    bottomRules: [],
    bottomText: '',
    float: null,
  };
  const segments = splitBody(source, env);
  if (typeof segments === 'string') return fail(segments);
  const problem = parseRows(source, segments, spec.columns.length, model, detectEol(source));
  if (problem) return fail(problem);
  let floatSource: NonNullable<TableModel['source']>['float'] = null;
  if (float) {
    const parsed = parseFloat(source, float, env);
    if (!parsed.ok) return parsed;
    model.float = parsed.model.float;
    floatSource = parsed.model.source;
  }
  model.source = {
    env: { from: env.from, to: env.to },
    text: source.slice(env.from, env.to),
    spec: { from: specNode.contentFrom!, to: specNode.contentTo! },
    specText,
    float: floatSource,
    parsed: '',
  };
  return { ok: true, model };
}

/* ---------- render ---------- */

function renderRowCells(model: TableModel, row: TableRow, eol: string): string {
  let last = row.cells.length;
  while (last > 1) {
    const cell = row.cells[last - 1]!;
    if (!cell.implicit || cell.content || cell.bold || cell.italic || cell.background || cell.colspan > 1) break;
    last--;
  }
  let column = 0;
  let out = '';
  for (let k = 0; k < last; k++) {
    const cell = row.cells[k]!;
    let text = renderCell(model, cell, column, eol);
    if (k === 0 && /^[[*]/.test(text)) text = '{}' + text;
    if (k > 0) out += out === '' || out.endsWith(eol) || out.endsWith(' ') ? '& ' : ' & ';
    out += text;
    if (endsInComment(text)) out += eol;
    column += cell.colspan;
  }
  return out;
}

function renderTabular(model: TableModel, indent: string, eol: string): string {
  let args = '';
  if (model.env === 'tabular*' || model.env === 'tabularx') args += `{${model.width ?? '\\linewidth'}}`;
  if (model.position !== null) args += `[${model.position}]`;
  args += `{${renderColumnSpec(model.columns, model.vlines)}}`;
  const lines = [`\\begin{${model.env}}${args}`];
  const comments = (text: string) => {
    for (const line of text.split(/\r\n|\r|\n/)) if (line.trim()) lines.push(indent + line.trim());
  };
  model.rows.forEach((row, r) => {
    comments(row.leading);
    for (const rule of row.rulesAbove) lines.push(indent + renderRule(rule));
    if (row.color) {
      lines.push(`${indent}\\rowcolor${row.color.model ? `[${row.color.model}]` : ''}{${row.color.color}}`);
    }
    const cells = renderRowCells(model, row, eol);
    const last = r === model.rows.length - 1;
    const needsBreak = row.terminated || !last || model.bottomRules.length > 0 || cells === '';
    let line = indent + cells;
    if (needsBreak) {
      line += `${cells && !cells.endsWith(eol) ? ' ' : ''}${row.newline}${row.spacing === null ? '' : `[${row.spacing}]`}`;
    }
    if (row.trailing) line += ` ${row.trailing}`;
    lines.push(line);
  });
  for (const rule of model.bottomRules) lines.push(indent + renderRule(rule));
  comments(model.bottomText);
  lines.push(`\\end{${model.env}}`);
  return lines.join(eol);
}

const renderCaption = (f: { caption: string | null; shortCaption: string | null }) =>
  `\\caption${f.shortCaption === null ? '' : `[${f.shortCaption}]`}{${f.caption}}`;

export function renderTable(model: TableModel, opts: RenderOptions = {}): string {
  const indent = opts.indent ?? '  ';
  const eol = opts.eol ?? '\n';
  const f = model.float;
  if (!f) return renderTabular(model, indent, eol);
  const tabular = indent + renderTabular(model, indent, eol).split(eol).join(eol + indent);
  const about: string[] = [];
  if (f.caption !== null) about.push(indent + renderCaption(f));
  if (f.label !== null) about.push(`${indent}\\label{${f.label}}`);
  const lines = [`\\begin{${f.env}}${f.placement === null ? '' : `[${f.placement}]`}`];
  if (f.centering) lines.push(indent + '\\centering');
  if (f.captionPosition === 'top') lines.push(...about, tabular);
  else lines.push(tabular, ...about);
  lines.push(`\\end{${f.env}}`);
  return lines.join(eol);
}

/* ---------- replace ---------- */

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Removes a command, taking its whole line when nothing else is on it. */
export function removeCommand(source: string, range: Range): TextEdit {
  let { from, to } = range;
  let a = from;
  while (a > 0 && (source[a - 1] === ' ' || source[a - 1] === '\t')) a--;
  let b = to;
  while (source[b] === ' ' || source[b] === '\t') b++;
  const startsLine = a === 0 || source[a - 1] === '\n';
  const newline = /^(\r\n|\n|\r)/.exec(source.slice(b, b + 2));
  if (startsLine && newline) {
    from = a;
    to = b + newline[0].length;
  }
  return { from, to, insert: '' };
}

export const indentOf = (source: string, at: number): string => {
  const start = source.lastIndexOf('\n', at - 1) + 1;
  return /^[ \t]*/.exec(source.slice(start, at))![0];
};

/** `written` with only the content replaced, when nothing else about the cell changed. */
function withContent(written: string, a: TableCell, b: TableCell): string | null {
  const rest = (c: TableCell) => ({ ...c, content: '', src: undefined, implicit: undefined });
  // a comment needs the line end that only rendering the cell afresh provides
  if (!a.content || !b.content || endsInComment(b.content) || !same(rest(a), rest(b))) return null;
  const at = written.lastIndexOf(a.content);
  return at < 0 ? null : written.slice(0, at) + b.content + written.slice(at + a.content.length);
}

function bodyEdits(source: string, original: TableModel, next: TableModel, eol: string): TextEdit[] {
  const src = original.source!;
  const full = (): TextEdit[] => {
    const base = indentOf(source, src.env.from);
    const text = renderTabular(next, '  ', eol).split(eol).join(eol + base);
    return [{ from: src.env.from, to: src.env.to, insert: text }];
  };
  if (original.env !== next.env || original.width !== next.width || original.position !== next.position
    || original.rows.length !== next.rows.length || !same(original.bottomRules, next.bottomRules)
    || original.bottomText !== next.bottomText) return full();
  const edits: TextEdit[] = [];
  for (let r = 0; r < next.rows.length; r++) {
    const a = original.rows[r]!;
    const b = next.rows[r]!;
    if (!same(a.rulesAbove, b.rulesAbove) || !same(a.color, b.color) || a.leading !== b.leading
      || a.trailing !== b.trailing || a.spacing !== b.spacing || a.newline !== b.newline
      || a.terminated !== b.terminated || a.cells.length !== b.cells.length) return full();
    let column = 0;
    /* Cells past the last `&` of a row are written after its last cell instead of laying the table out again. */
    let written = a.cells.length - 1;
    while (written > 0 && !a.cells[written]!.src) written--;
    let filled = written;
    for (let k = written + 1; k < b.cells.length; k++) if (b.cells[k]!.content || !same(a.cells[k], b.cells[k])) filled = k;
    let appended = '';
    for (let k = 0, at = 0; k <= filled; k++) {
      if (k > written) {
        const cell = renderCell(next, b.cells[k]!, at, eol);
        appended += cell ? ` & ${cell}` : ' &';
      }
      at += b.cells[k]!.colspan;
    }
    if (appended) {
      const last = a.cells[written]!.src;
      if (!last || endsInComment(source.slice(last.from, last.to)) || endsInComment(appended)) return full();
    }
    for (let k = 0; k <= written; k++) {
      const before = renderCell(original, a.cells[k]!, column, eol);
      const after = renderCell(next, b.cells[k]!, column, eol);
      column += b.cells[k]!.colspan;
      const tail = k === written ? appended : '';
      const range = a.cells[k]!.src;
      if (before === after) {
        if (tail) edits.push({ from: range!.to, to: range!.to, insert: tail });
        continue;
      }
      if (!range || a.cells[k]!.colspan !== b.cells[k]!.colspan) return full();
      let insert = withContent(source.slice(range.from, range.to).replace(k === 0 ? /^\{\}(?=[[*])/ : /^$/, ''), a.cells[k]!, b.cells[k]!) ?? after;
      if (k === 0 && /^[[*]/.test(insert)) insert = '{}' + insert;
      // a cell written as `{}[..]` keeps its guard when replaced
      // the space of a replaced control space `\\ ` still separates what follows
      if (/(?:^|[^\\])(?:\\\\)*\\\s$/.test(source.slice(range.from, range.to)) && !/\s$/.test(insert)) insert += ' ';
      if (insert) {
        // padding is for a cell that was empty; a written cell keeps the spacing around it
        const empty = range.from === range.to;
        const glued = /^[a-zA-Z]/.test(insert) && /\\[a-zA-Z]+$/.test(source.slice(Math.max(0, range.from - 40), range.from));
        // new text must not run into the `\hline` before it
        if (glued || (empty && source[range.from - 1] === '&')) insert = ' ' + insert;
        const following = source[range.to] ?? '';
        if (endsInComment(insert) && following !== '\n' && following !== '\r') insert += eol;
        else if (empty && (following === '&' || following === '\\')) insert += ' ';
      }
      edits.push({ from: range.from, to: range.to, insert: insert + tail });
    }
  }
  const spec = renderColumnSpec(next.columns, next.vlines);
  if (spec !== renderColumnSpec(original.columns, original.vlines)) {
    edits.push({ from: src.spec.from, to: src.spec.to, insert: spec });
  }
  return edits;
}

export interface FloatRanges {
  begin: Range; end: Range; placement: Range | null; caption: Range | null; label: Range | null; centering: Range | null;
}
export type FloatMeta = Omit<TableFloat, 'env'> & { env: string };

/** Rewrites only what changed inside `\\caption[..]{..}`, keeping the line breaks between its arguments. */
function captionArgumentEdits(source: string, range: Range, a: FloatMeta, b: FloatMeta): TextEdit[] | null {
  const node = parse(source.slice(range.from, range.to)).root.children![0]!;
  if (node.type !== 'command') return null;
  const edits: TextEdit[] = [];
  const replace = (arg: SyntaxNode | undefined, insert: string) => {
    if (!arg) return false;
    edits.push({ from: range.from + arg.contentFrom!, to: range.from + arg.contentTo!, insert });
    return true;
  };
  if (a.caption !== b.caption && !replace(groupArgs(node)[0], b.caption!)) return null;
  if (a.shortCaption !== b.shortCaption && !replace(optionalArgs(node)[0], b.shortCaption!)) return null;
  return edits;
}

/** Targeted edits for the float-level commands. `body` is the content the caption sits above or below. */
export function editFloat(source: string, f: FloatRanges, a: FloatMeta, b: FloatMeta, body: Range, eol: string): TextEdit[] {
  const edits: TextEdit[] = [];
  const insert = (at: number, text: string) => edits.push({ from: at, to: at, insert: text });
  const base = indentOf(source, body.from);
  if (a.env !== b.env) {
    edits.push({ from: f.begin.from, to: f.begin.to, insert: `\\begin{${b.env}}` });
    edits.push({ from: f.end.from, to: f.end.to, insert: `\\end{${b.env}}` });
  }
  if (a.placement !== b.placement) {
    const text = b.placement === null ? '' : `[${b.placement}]`;
    if (f.placement) edits.push({ ...f.placement, insert: text });
    else insert(f.begin.to, text);
  }
  if (a.centering !== b.centering) {
    if (f.centering) edits.push(removeCommand(source, f.centering));
    else insert(f.placement?.to ?? f.begin.to, eol + base + '\\centering');
  }
  const moved = a.captionPosition !== b.captionPosition;
  const caption = b.caption === null ? null : renderCaption(b);
  const label = b.label === null ? null : `\\label{${b.label}}`;
  const added: string[] = [];
  const update = (range: Range | null, unchanged: boolean, text: string | null) => {
    if (range && !moved && text !== null) {
      if (!unchanged) edits.push({ from: range.from, to: range.to, insert: text });
      return;
    }
    if (range) edits.push(removeCommand(source, range));
    if (text !== null) added.push(text);
  };
  const inArguments = f.caption && !moved && b.caption !== null && a.caption !== null
    && (a.shortCaption === null) === (b.shortCaption === null)
    ? captionArgumentEdits(source, f.caption, a, b) : null;
  if (inArguments) edits.push(...inArguments);
  else update(f.caption, a.caption === b.caption && a.shortCaption === b.shortCaption, caption);
  // a label written inside the caption argument is edited through the caption
  update(f.label, a.label === b.label, label);
  if (added.length) {
    const anchor = !moved && added.length === 1 && added[0] === label ? f.caption : null;
    if (anchor) insert(anchor.to, eol + base + added[0]);
    else if (b.captionPosition === 'bottom') insert(body.to, added.map((l) => eol + base + l).join(''));
    else insert(body.from, added.map((l) => l + eol + base).join(''));
  }
  return edits;
}

function floatEdits(source: string, original: TableModel, next: TableModel, eol: string): TextEdit[] {
  const src = original.source!;
  const a = original.float;
  const b = next.float;
  const f = src.float;
  if (a && b) return editFloat(source, f!, a, b, src.env, eol);
  const base = indentOf(source, src.env.from);
  if (b) {
    const about: string[] = [];
    if (b.caption !== null) about.push(renderCaption(b));
    if (b.label !== null) about.push(`\\label{${b.label}}`);
    const head = [`\\begin{${b.env}}${b.placement === null ? '' : `[${b.placement}]`}`];
    if (b.centering) head.push('\\centering');
    const tail: string[] = [];
    (b.captionPosition === 'top' ? head : tail).push(...about);
    return [
      { from: src.env.from, to: src.env.from, insert: head.join(eol + base) + eol + base },
      { from: src.env.to, to: src.env.to, insert: [...tail, `\\end{${b.env}}`].map((l) => eol + base + l).join('') },
    ];
  }
  if (!a) return [];
  // Removing the float keeps everything in it that the model does not own.
  const begin = { from: f!.begin.from, to: f!.placement?.to ?? f!.begin.to };
  return [begin, f!.centering, f!.caption, f!.label, f!.end]
    .filter((r): r is Range => r !== null)
    .filter((r) => !(r === f!.label && f!.caption && r.from >= f!.caption.from && r.to <= f!.caption.to))
    .map((r) => removeCommand(source, r));
}

/** Minimal edits turning the table parsed from `source` as `original` into `next`. */
export function replaceTable(source: string, original: TableModel, next: TableModel): TextEdit[] {
  const src = original.source;
  if (!src || source.slice(src.env.from, src.env.to) !== src.text
    || (src.float && source.slice(src.float.from, src.float.to) !== src.float.text)) {
    throw new Error('replaceTable: the model was not parsed from this source');
  }
  const eol = detectEol(source);
  return [...bodyEdits(source, original, next, eol), ...floatEdits(source, original, next, eol)]
    .sort((x, y) => x.from - y.from || x.to - y.to);
}

export function requiredPackages(model: TableModel): string[] {
  const packages = new Set<string>();
  const rules = [...model.rows.flatMap((r) => r.rulesAbove), ...model.bottomRules];
  if (isBooktabs(model) || rules.some((r) => r.kind === 'addlinespace')) packages.add('booktabs');
  if (model.env === 'tabularx') packages.add('tabularx');
  if (model.env === 'longtable') packages.add('longtable');
  for (const c of model.columns) {
    if (c.type === 'm' || c.type === 'b' || /[<>!]\{/.test(c.before + c.after)) packages.add('array');
    if (c.type === 'S') packages.add('siunitx');
    if (c.type === 'X') packages.add('tabularx');
  }
  let colored = false;
  for (const row of model.rows) {
    if (row.color) colored = true;
    for (const cell of row.cells) {
      if (cell.background) colored = true;
      if (cell.rowspan > 1) packages.add('multirow');
      if (cell.multiline === 'makecell' || cell.content.includes('\\makecell')) packages.add('makecell');
    }
  }
  if (colored) {
    packages.add('xcolor');
    packages.add('colortbl');
  }
  return [...packages];
}
