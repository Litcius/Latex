/** Edits of a diagram as plain functions. */
import { type Diagram, type DNode, type Edge, GRID, isNodeEnd, type Shape } from './types';

export const snap = (v: number) => Math.round(v / GRID) * GRID;

const freeId = (d: Diagram) => {
  for (let i = 1; ; i++) if (!d.nodes.some((n) => n.id === `n${i}`)) return `n${i}`;
};

/** A new shape below what is already there. */
export function addNode(d: Diagram, shape: Shape): { diagram: Diagram; id: string } {
  const id = freeId(d);
  const w = shape === 'circle' ? 1.5 : shape === 'diamond' || shape === 'trapezium' ? 3 : 2.5;
  const h = shape === 'circle' || shape === 'diamond' ? 1.5 : 1;
  const low = d.nodes.length ? Math.min(...d.nodes.map((n) => n.y - n.h / 2)) : null;
  const x = d.nodes.length ? d.nodes[d.nodes.length - 1]!.x : 0;
  const y = low === null ? 0 : snap(low - 0.75 - h / 2);
  const text = shape === 'text' ? 'Label' : shape === 'diamond' ? 'Test?' : 'Step';
  return { id, diagram: { ...d, nodes: [...d.nodes, { id, shape, x, y, w, h, text, fill: null }] } };
}

export const plainEdge = (from: string, to: string): Edge =>
  ({ from: { node: from }, to: { node: to }, route: 'straight', arrow: '->', dashed: false, label: null, endLabel: null });

export function addAxes(d: Diagram): Diagram {
  const axis = (x: number, y: number, text: string, side: 'right' | 'above'): Edge => ({
    from: { x: 0, y: 0 }, to: { x, y }, route: 'straight', arrow: '->', dashed: false, label: null, endLabel: { text, side },
  });
  return { ...d, edges: [...d.edges, axis(5, 0, '$x$', 'right'), axis(0, 4, '$y$', 'above')] };
}

export const move = (d: Diagram, ids: ReadonlySet<string>, dx: number, dy: number): Diagram => ({
  ...d, nodes: d.nodes.map((n) => (ids.has(n.id) ? { ...n, x: snap(n.x + dx), y: snap(n.y + dy) } : n)),
});

export const removeNodes = (d: Diagram, ids: ReadonlySet<string>): Diagram => ({
  nodes: d.nodes.filter((n) => !ids.has(n.id)),
  edges: d.edges.filter((e) => ![e.from, e.to].some((end) => isNodeEnd(end) && ids.has(end.node))),
});

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'spreadX' | 'spreadY';

export function align(d: Diagram, ids: ReadonlySet<string>, how: Alignment): Diagram {
  const chosen = d.nodes.filter((n) => ids.has(n.id));
  if (chosen.length < 2) return d;
  const horizontal = how === 'left' || how === 'center' || how === 'right' || how === 'spreadX';
  const key = horizontal ? 'x' : 'y';
  const size = horizontal ? 'w' : 'h';
  const low = Math.min(...chosen.map((n) => n[key] - n[size] / 2));
  const high = Math.max(...chosen.map((n) => n[key] + n[size] / 2));
  let place: (n: DNode) => number;
  if (how === 'spreadX' || how === 'spreadY') {
    const order = [...chosen].sort((a, b) => a[key] - b[key]);
    const first = order[0]![key];
    const step = (order[order.length - 1]![key] - first) / (order.length - 1);
    place = (n) => first + order.indexOf(n) * step;
  } else if (how === 'center' || how === 'middle') place = () => (low + high) / 2;
  else if (how === 'left' || how === 'bottom') place = (n) => low + n[size] / 2;
  else place = (n) => high - n[size] / 2;
  return { ...d, nodes: d.nodes.map((n) => (ids.has(n.id) ? { ...n, [key]: Math.round(place(n) * 1000) / 1000 } : n)) };
}
