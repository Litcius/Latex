/** The drawing surface: select, drag and move shapes with pointer or keyboard. */
import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';
import { TexText } from '../../lib/svgText';
import { type Point, route } from './geometry';
import { snap } from './ops';
import { type Diagram, type DNode, FILLS, GRID, isNodeEnd, type Label, SHAPES } from './types';
import { t } from '../../i18n';

export type Selection = { nodes: string[]; edge: number | null };

const PX = 48; // per cm
const OFFSET: Record<Label['side'], [number, number, 'middle' | 'start' | 'end']> = {
  above: [0, -6, 'middle'], below: [0, 15, 'middle'], left: [-6, 4, 'end'], right: [6, 4, 'start'],
};

function view(d: Diagram) {
  const xs = [-4, 4, ...d.nodes.flatMap((n) => [n.x - n.w / 2, n.x + n.w / 2])];
  const ys = [-4, 2, ...d.nodes.flatMap((n) => [n.y - n.h / 2, n.y + n.h / 2])];
  for (const e of d.edges) for (const end of [e.from, e.to]) if (!isNodeEnd(end)) { xs.push(end.x); ys.push(end.y); }
  const left = Math.min(...xs) - 1;
  const top = Math.max(...ys) + 1;
  return { left, top, width: (Math.max(...xs) + 1 - left) * PX, height: (top - Math.min(...ys) + 1) * PX };
}

function Outline({ node, w, h }: { node: DNode; w: number; h: number }) {
  const fill = FILLS.find(([f]) => f === node.fill)?.[2] ?? '#ffffff';
  const props = { fill: node.shape === 'text' && !node.fill ? 'transparent' : fill, stroke: node.shape === 'text' ? 'none' : '#1a1a1a' };
  if (node.shape === 'circle' || node.shape === 'ellipse') return <ellipse className="shape" rx={w / 2} ry={h / 2} {...props} />;
  if (node.shape === 'diamond') return <path className="shape" d={`M0 ${-h / 2}L${w / 2} 0L0 ${h / 2}L${-w / 2} 0Z`} {...props} />;
  if (node.shape === 'trapezium') return <path className="shape" d={`M${-w / 2 + h / 4} ${-h / 2}H${w / 2 + h / 8}L${w / 2 - h / 4} ${h / 2}H${-w / 2 - h / 8}Z`} {...props} />;
  return <rect className="shape" x={-w / 2} y={-h / 2} width={w} height={h} rx={node.shape === 'rounded' ? 10 : 0} {...props} />;
}

export function Canvas({ diagram, selection, svgRef, onSelect, onMove, onDelete, onUndo, onRedo }: {
  diagram: Diagram;
  selection: Selection;
  svgRef: React.RefObject<SVGSVGElement | null>;
  onSelect(next: Selection): void;
  onMove(ids: string[], dx: number, dy: number, key: string): void;
  onDelete(): void;
  onUndo(): void;
  onRedo(): void;
}) {
  const [drag, setDrag] = useState<{ ids: string[]; from: Point; done: Point; key: string; frame: ReturnType<typeof view> } | null>(null);
  const drags = useRef(0);
  const frame = drag?.frame ?? view(diagram);
  const sx = (x: number) => (x - frame.left) * PX;
  const sy = (y: number) => (frame.top - y) * PX;
  const selected = new Set(selection.nodes);

  const choose = (id: string, add: boolean) => {
    const nodes = add ? (selected.has(id) ? selection.nodes.filter((n) => n !== id) : [...selection.nodes, id])
      : selected.has(id) ? selection.nodes : [id];
    onSelect({ nodes, edge: null });
    return nodes;
  };
  const down = (event: PointerEvent<SVGGElement>, id: string) => {
    event.stopPropagation();
    const add = event.shiftKey || event.ctrlKey || event.metaKey;
    const ids = choose(id, add);
    if (!ids.includes(id)) return;
    event.currentTarget.focus();
    svgRef.current?.setPointerCapture?.(event.pointerId);
    setDrag({ ids, from: { x: event.clientX, y: event.clientY }, done: { x: 0, y: 0 }, key: `drag${++drags.current}`, frame });
  };
  const moveTo = (event: PointerEvent<SVGSVGElement>) => {
    if (!drag || !svgRef.current) return;
    const scale = svgRef.current.getBoundingClientRect().width / frame.width || 1;
    const x = snap((event.clientX - drag.from.x) / scale / PX);
    const y = snap(-(event.clientY - drag.from.y) / scale / PX);
    if (x === drag.done.x && y === drag.done.y) return;
    onMove(drag.ids, x - drag.done.x, y - drag.done.y, drag.key);
    setDrag({ ...drag, done: { x, y } });
  };
  const keys = (event: KeyboardEvent) => {
    const step = event.shiftKey ? GRID * 4 : GRID;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (arrows[event.key] && selection.nodes.length) onMove(selection.nodes, ...arrows[event.key]!, `keys ${selection.nodes.join()}`);
    else if (key === 'delete' || key === 'backspace') onDelete();
    else if (command && key === 'a') onSelect({ nodes: diagram.nodes.map((n) => n.id), edge: null });
    else if (command && key === 'z' && !event.shiftKey) onUndo();
    else if (command && (key === 'y' || key === 'z')) onRedo();
    else if (key === 'escape' && (selection.nodes.length || selection.edge !== null)) onSelect({ nodes: [], edge: null });
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div className="diagram-stage" onKeyDown={keys}>
      <svg
        ref={svgRef} width={frame.width} height={frame.height} viewBox={`0 0 ${frame.width} ${frame.height}`}
        xmlns="http://www.w3.org/2000/svg" role="group" aria-label={t('Diagram canvas')} tabIndex={0}
        fontFamily="'Latin Modern Roman', 'Computer Modern', Georgia, serif" fontSize="14" fill="#1a1a1a"
        onPointerDown={() => onSelect({ nodes: [], edge: null })} onPointerMove={moveTo} onPointerUp={() => setDrag(null)}
      >
        <defs>
          <pattern id="diagram-grid" width={PX / 2} height={PX / 2} patternUnits="userSpaceOnUse" x={sx(0) % (PX / 2)} y={sy(0) % (PX / 2)}>
            <circle cx={1} cy={1} r={0.8} fill="#c4c4c4" />
          </pattern>
          <marker id="diagram-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
            <path d="M0 0L10 5L0 10L3 5Z" fill="#1a1a1a" />
          </marker>
        </defs>
        <rect width={frame.width} height={frame.height} fill="#ffffff" />
        <rect className="grid" width={frame.width} height={frame.height} fill="url(#diagram-grid)" />
        {diagram.edges.map((e, i) => {
          const path = route(diagram, e);
          const [a, b] = [path.points[0]!, path.points[path.points.length - 1]!];
          const line = path.control
            ? `M${sx(a.x)} ${sy(a.y)}Q${sx(path.control.x)} ${sy(path.control.y)} ${sx(b.x)} ${sy(b.y)}`
            : `M${path.points.map((p) => `${sx(p.x)} ${sy(p.y)}`).join('L')}`;
          const label = (l: Label, at: Point) => {
            const [dx, dy, anchor] = OFFSET[l.side];
            return <TexText value={l.text} x={sx(at.x) + dx} y={sy(at.y) + dy} textAnchor={anchor} />;
          };
          return (
            <g key={i} data-edge={i} onPointerDown={(event) => { event.stopPropagation(); onSelect({ nodes: [], edge: i }); }}>
              <path d={line} fill="none" stroke="transparent" strokeWidth={12} />
              <path
                className={selection.edge === i ? 'connector selected' : 'connector'} d={line} fill="none" stroke="#1a1a1a"
                strokeWidth={1.3} strokeDasharray={e.dashed ? '6 4' : undefined}
                markerStart={e.arrow === '<-' || e.arrow === '<->' ? 'url(#diagram-arrow)' : undefined}
                markerEnd={e.arrow === '->' || e.arrow === '<->' ? 'url(#diagram-arrow)' : undefined}
              />
              {e.label && label(e.label, path.middle)}
              {e.endLabel && label(e.endLabel, b)}
            </g>
          );
        })}
        {diagram.nodes.map((n) => (
          <g
            key={n.id} className="diagram-node" data-node={n.id} transform={`translate(${sx(n.x)} ${sy(n.y)})`}
            role="button" tabIndex={0} aria-pressed={selected.has(n.id)}
            aria-label={`${t(SHAPES.find(([s]) => s === n.shape)![1])} ${n.id}: ${n.text || t('empty')}`}
            onPointerDown={(event) => down(event, n.id)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              choose(n.id, event.shiftKey);
            }}
          >
            <Outline node={n} w={n.w * PX} h={n.h * PX} />
            {selected.has(n.id) && <rect className="selection" x={-n.w * PX / 2 - 5} y={-n.h * PX / 2 - 5} width={n.w * PX + 10} height={n.h * PX + 10} fill="none" stroke="#2563c9" strokeDasharray="4 3" />}
            {n.text.split('\\\\').map((line, i, all) => <TexText key={i} value={line} y={5 + (i - (all.length - 1) / 2) * 17} textAnchor="middle" />)}
          </g>
        ))}
      </svg>
    </div>
  );
}
