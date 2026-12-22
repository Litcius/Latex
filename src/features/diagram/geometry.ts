/** Where connectors meet shapes and how they run, for the canvas. */
import { type Diagram, type DNode, type Edge, type End, isNodeEnd } from './types';

export interface Point { x: number; y: number }

const nodeOf = (d: Diagram, end: End) => (isNodeEnd(end) ? d.nodes.find((n) => n.id === end.node) : undefined);

/** The point where the ray from the node's centre towards `to` leaves its outline. */
export function border(n: DNode, to: Point): Point {
  const dx = to.x - n.x;
  const dy = to.y - n.y;
  if (!dx && !dy) return { x: n.x, y: n.y };
  const a = Math.abs(dx) / (n.w / 2);
  const b = Math.abs(dy) / (n.h / 2);
  const t = n.shape === 'circle' || n.shape === 'ellipse' ? 1 / Math.hypot(a, b)
    : n.shape === 'diamond' ? 1 / (a + b) : 1 / Math.max(a, b);
  return { x: n.x + dx * t, y: n.y + dy * t };
}

export interface Path { points: Point[]; control: Point | null; middle: Point }

export function route(d: Diagram, e: Edge): Path {
  const from = nodeOf(d, e.from);
  const to = nodeOf(d, e.to);
  const a: Point = from ?? (e.from as Point);
  const b: Point = to ?? (e.to as Point);
  const corner = e.route === 'hv' ? { x: b.x, y: a.y } : e.route === 'vh' ? { x: a.x, y: b.y } : null;
  let control: Point | null = null;
  if (e.route === 'left' || e.route === 'right') {
    const side = e.route === 'left' ? 0.27 : -0.27;
    control = { x: (a.x + b.x) / 2 - (b.y - a.y) * side, y: (a.y + b.y) / 2 + (b.x - a.x) * side };
  }
  const start = from ? border(from, corner ?? control ?? b) : a;
  const end = to ? border(to, corner ?? control ?? a) : b;
  const points = corner ? [start, corner, end] : [start, end];
  const middle = control ? { x: (start.x + 2 * control.x + end.x) / 4, y: (start.y + 2 * control.y + end.y) / 4 }
    : corner ?? { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
  return { points, control, middle };
}
