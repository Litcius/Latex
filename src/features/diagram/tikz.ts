/** Diagram to TikZ, and back for exactly the statements that are generated here. */
import { texProblem } from '../../lib/drawn';
import { type Arrow, type Diagram, type DNode, type Edge, type End, FILLS, type Fill, isNodeEnd, type Label, type Route, type Shape, type Side } from './types';
import { t } from '../../i18n';

export const HEADER = '% litcius-diagram v1';

const num = (v: number) => String(Math.round(v * 1000) / 1000);
const cm = (v: number) => `${num(v)}cm`;
const GEOMETRIC: readonly Shape[] = ['diamond', 'ellipse', 'trapezium'];

function nodeOptions(n: DNode): string[] {
  if (n.shape === 'text') return [...(n.fill ? [`fill=${n.fill}`] : []), 'align=center'];
  const shape = n.shape === 'rounded' ? ['rectangle', 'rounded corners=8pt']
    : n.shape === 'trapezium' ? ['trapezium', 'trapezium left angle=70', 'trapezium right angle=110'] : [n.shape];
  return [
    'draw', ...shape, ...(n.fill ? [`fill=${n.fill}`] : []),
    ...(n.shape === 'circle' ? [`minimum size=${cm(n.w)}`] : [`minimum width=${cm(n.w)}`, `minimum height=${cm(n.h)}`]),
    'align=center',
  ];
}

const endText = (end: End) => (isNodeEnd(end) ? `(${end.node})` : `(${num(end.x)},${num(end.y)})`);
const labelText = (l: Label) => `node[${l.side}] {${l.text}}`;
const OPERATORS: Record<Route, string> = {
  straight: '--', hv: '-|', vh: '|-', left: 'to[bend left=30]', right: 'to[bend right=30]',
};

function drawLine(e: Edge): string {
  const options = [...(e.arrow === '-' ? [] : [e.arrow]), ...(e.dashed ? ['dashed'] : [])];
  return [
    `\\draw${options.length ? `[${options.join(', ')}]` : ''}`, endText(e.from), OPERATORS[e.route],
    ...(e.label ? [labelText(e.label)] : []), endText(e.to), ...(e.endLabel ? [labelText(e.endLabel)] : []),
  ].join(' ');
}

export function toTikz(d: Diagram): { code: string; packages: string[] } {
  const code = [
    HEADER,
    '\\begin{tikzpicture}',
    ...d.nodes.map((n) => `  \\node[${nodeOptions(n).join(', ')}] (${n.id}) at (${num(n.x)},${num(n.y)}) {${n.text}};`),
    ...d.edges.map((e) => `  ${drawLine(e)};`),
    '\\end{tikzpicture}',
  ].join('\n');
  const geometric = d.nodes.some((n) => GEOMETRIC.includes(n.shape));
  return { code, packages: ['tikz', ...(geometric ? ['tikzlibrary:shapes.geometric'] : [])] };
}

export function diagramProblem(d: Diagram): string | null {
  const texts = [...d.nodes.map((n) => n.text), ...d.edges.flatMap((e) => [e.label?.text ?? '', e.endLabel?.text ?? ''])];
  for (const text of texts) {
    const problem = texProblem(text);
    if (problem) return t('A label {problem}.', { problem });
  }
  return d.nodes.length || d.edges.length ? null : t('Add a shape to begin.');
}

/* ---------- reading back ---------- */

class Unsupported extends Error {}
const fail = (reason: string): never => { throw new Unsupported(reason); };

const NUMBER = '\\s*(-?(?:\\d+(?:\\.\\d+)?|\\.\\d+))\\s*';

class Reader {
  private at = 0;
  constructor(private readonly s: string) {}

  match(pattern: RegExp): RegExpExecArray | null {
    const sticky = new RegExp(`\\s*(?:${pattern.source})`, 'y');
    sticky.lastIndex = this.at;
    const found = sticky.exec(this.s);
    if (found) this.at = sticky.lastIndex;
    return found;
  }

  group(): string {
    if (!this.match(/\{/)) fail(t('a label without braces'));
    const start = this.at;
    for (let depth = 1; this.at < this.s.length; this.at++) {
      const c = this.s[this.at];
      if (c === '\\') this.at++;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) return this.s.slice(start, this.at++);
    }
    return fail(t('unbalanced braces'));
  }

  done = () => !this.s.slice(this.at).trim();
  rest = () => this.s.slice(this.at).trim();
}

const options = (text: string) => text.split(',').map((o) => o.trim().replace(/\s+/g, ' ')).filter(Boolean);

function length(value: string | undefined): number {
  const m = /^(\d+(?:\.\d+)?|\.\d+)cm$/.exec(value ?? '');
  return m ? Number(m[1]) : fail(t('a size not given in cm ({value})', { value: value ?? '?' }));
}

function readNode(r: Reader): DNode {
  const head = r.match(new RegExp(`\\[([^\\]]*)\\]\\s*\\(([A-Za-z][A-Za-z0-9_-]*)\\)\\s*at\\s*\\(${NUMBER},${NUMBER}\\)`))
    ?? fail(t('a node not written as \\node[…] (name) at (x,y) {shape}', { shape: '{…}' }));
  const values = new Map(options(head[1]!).map((o) => {
    const [key = '', ...value] = o.split('=');
    return [key.trim(), value.join('=').trim()];
  }));
  const take = (key: string) => {
    const value = values.get(key);
    values.delete(key);
    return value;
  };
  const flag = (key: string) => take(key) !== undefined;
  take('align');
  const fill = take('fill');
  if (fill !== undefined && !FILLS.some(([f]) => f === fill)) fail(t('the fill colour {name}', { name: fill }));
  let shape: Shape = 'text';
  let w = 1.5;
  let h = 0.75;
  if (flag('draw')) {
    const rounded = take('rounded corners');
    if (flag('rectangle')) shape = rounded === undefined ? 'rectangle' : 'rounded';
    else shape = (['circle', 'ellipse', 'diamond', 'trapezium'] as const).find(flag) ?? fail(t('a node shape the builder does not draw'));
    if (rounded !== undefined && (shape !== 'rounded' || rounded !== '8pt')) fail(t('custom rounded corners'));
    if (shape === 'trapezium' && (take('trapezium left angle') !== '70' || take('trapezium right angle') !== '110')) fail(t('custom trapezium angles'));
    if (shape === 'circle') w = h = length(take('minimum size'));
    else {
      w = length(take('minimum width'));
      h = length(take('minimum height'));
    }
  }
  const unknown = values.keys().next();
  if (!unknown.done) fail(t('the node option “{name}”', { name: unknown.value }));
  const text = r.group();
  if (!r.done()) fail(t('extra text after a node'));
  return { id: head[2]!, shape, x: Number(head[3]), y: Number(head[4]), w, h, text, fill: (fill as Fill | undefined) ?? null };
}

function readEnd(r: Reader): End {
  const point = r.match(new RegExp(`\\(${NUMBER},${NUMBER}\\)`));
  if (point) return { x: Number(point[1]), y: Number(point[2]) };
  const name = r.match(/\(([A-Za-z][A-Za-z0-9_-]*)\)/) ?? fail(t('a line the builder cannot follow ({text})', { text: r.rest().slice(0, 30) }));
  return { node: name[1]! };
}

function readLabel(r: Reader): Label | null {
  if (!r.match(/node(?![A-Za-z])/)) return null;
  const side = r.match(/\[\s*(above|below|left|right)\s*\]/) ?? fail(t('a label placement other than above, below, left or right'));
  return { side: side[1] as Side, text: r.group() };
}

function readDraw(r: Reader): Edge {
  let arrow: Arrow = '-';
  let dashed = false;
  for (const o of options(r.match(/\[([^\]]*)\]/)?.[1] ?? '')) {
    if (o === '->' || o === '<-' || o === '<->') arrow = o;
    else if (o === 'dashed') dashed = true;
    else fail(t('the line option “{name}”', { name: o }));
  }
  const from = readEnd(r);
  const op = r.match(/(--|-\||\|-|to\s*\[\s*bend (left|right)=30\s*\])/) ?? fail(t('a path other than a single connection'));
  const route: Route = op[2] ? (op[2] as 'left' | 'right') : op[1] === '-|' ? 'hv' : op[1] === '|-' ? 'vh' : 'straight';
  const label = readLabel(r);
  const to = readEnd(r);
  const endLabel = readLabel(r);
  if (!r.done()) fail(t('a path with more than one segment'));
  return { from, to, route, arrow, dashed, label, endLabel };
}

/** Splits at semicolons outside braces. */
function statements(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\\') i++;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === ';' && !depth) {
      out.push(body.slice(start, i));
      start = i + 1;
    }
  }
  if (body.slice(start).trim()) fail(t('a command without a closing semicolon'));
  return out;
}

export function fromTikz(code: string): Diagram | { reason: string } {
  try {
    const text = code.replace(/^[ \t]*% litcius-diagram v1[ \t]*\r?\n/, '');
    if (/(^|[^\\])%/.test(text)) return { reason: t('it contains comments, which would be lost') };
    const outer = /^\s*\\begin\{tikzpicture\}([\s\S]*)\\end\{tikzpicture\}\s*$/.exec(text) ?? fail(t('it is not a single tikzpicture'));
    const body = outer[1]!;
    if (body.trimStart().startsWith('[')) return { reason: t('the tikzpicture has options of its own') };
    const nodes: DNode[] = [];
    const edges: Edge[] = [];
    for (const statement of statements(body)) {
      const r = new Reader(statement);
      if (r.match(/\\node(?![A-Za-z])/)) nodes.push(readNode(r));
      else if (r.match(/\\draw(?![A-Za-z])/)) edges.push(readDraw(r));
      else fail(t('it uses {command} besides \\node and \\draw', { command: /\\[A-Za-z]+/.exec(statement)?.[0] ?? '?' }));
    }
    const ids = new Set(nodes.map((n) => n.id));
    if (ids.size !== nodes.length) return { reason: t('two nodes share a name') };
    const missing = edges.flatMap((e) => [e.from, e.to]).find((end) => isNodeEnd(end) && !ids.has(end.node));
    if (missing) return { reason: t('a line refers to a node or coordinate defined elsewhere') };
    return { nodes, edges };
  } catch (e) {
    if (e instanceof Unsupported) return { reason: e.message };
    throw e;
  }
}
