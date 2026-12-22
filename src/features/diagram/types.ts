export type Shape = 'rectangle' | 'rounded' | 'circle' | 'ellipse' | 'diamond' | 'trapezium' | 'text';
export interface DNode {
  id: string;
  shape: Shape;
  /** centre, in cm, y upwards */
  x: number;
  y: number;
  w: number;
  h: number;
  /** LaTeX */
  text: string;
  fill: Fill | null;
}
export type Fill = 'blue!12' | 'orange!18' | 'green!12' | 'gray!15';
export type End = { node: string } | { x: number; y: number };
export type Route = 'straight' | 'hv' | 'vh' | 'left' | 'right';
export type Arrow = '->' | '<-' | '<->' | '-';
export type Side = 'above' | 'below' | 'left' | 'right';
export interface Label { text: string; side: Side }
export interface Edge {
  from: End;
  to: End;
  route: Route;
  arrow: Arrow;
  dashed: boolean;
  /** beside the middle of the connector */
  label: Label | null;
  /** past its end, as used for coordinate axes */
  endLabel: Label | null;
}
export interface Diagram { nodes: DNode[]; edges: Edge[] }

export const SHAPES: readonly [Shape, string][] = [
  ['rectangle', 'Process'], ['rounded', 'Start / end'], ['diamond', 'Decision'], ['trapezium', 'Input / output'],
  ['circle', 'Circle'], ['ellipse', 'Ellipse'], ['text', 'Text label'],
];
export const FILLS: readonly [Fill, string, string][] = [
  ['blue!12', 'Blue', '#e4effb'], ['orange!18', 'Orange', '#fde6d6'], ['green!12', 'Green', '#e0f1e3'], ['gray!15', 'Grey', '#ececec'],
];
export const GRID = 0.25;
export const isNodeEnd = (end: End): end is { node: string } => 'node' in end;
