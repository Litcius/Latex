/** Properties of the selection, and the list of connectors. */
import { Button, IconButton } from '../../ui/controls';
import type { Selection } from './Canvas';
import { plainEdge } from './ops';
import { type Arrow, type Diagram, type DNode, type Edge, type Fill, FILLS, isNodeEnd, type Route, type Shape, SHAPES, type Side } from './types';

type Change = (change: (d: Diagram) => Diagram, key?: string) => void;

const SIDES: Side[] = ['above', 'below', 'left', 'right'];

function NodeFields({ node, change }: { node: DNode; change: Change }) {
  const set = (patch: Partial<DNode>, key?: string) => change((d) => ({ ...d, nodes: d.nodes.map((n) => (n.id === node.id ? { ...n, ...patch } : n)) }), key);
  const size = (axis: 'w' | 'h', label: string) => (
    <label className="field">
      <span>{label}</span>
      <input
        type="number" min={0.25} max={20} step={0.25} value={node[axis]}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (v > 0 && v <= 20) set(node.shape === 'circle' ? { w: v, h: v } : { [axis]: v }, `size ${node.id}${axis}`);
        }}
      />
    </label>
  );
  return (
    <div className="props" role="group" aria-label="Selected shape">
      <label className="field field-wide">
        <span>Text (LaTeX, math in $…$)</span>
        <input value={node.text} spellCheck={false} onChange={(e) => set({ text: e.target.value }, `text ${node.id}`)} />
      </label>
      <label className="field">
        <span>Shape</span>
        <select value={node.shape} onChange={(e) => set({ shape: e.target.value as Shape, ...(e.target.value === 'circle' && { h: node.w }) })}>
          {SHAPES.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </label>
      <label className="field">
        <span>Fill</span>
        <select value={node.fill ?? ''} onChange={(e) => set({ fill: (e.target.value || null) as Fill | null })}>
          <option value="">None</option>
          {FILLS.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </label>
      {node.shape !== 'text' && size('w', node.shape === 'circle' ? 'Diameter (cm)' : 'Width (cm)')}
      {node.shape !== 'text' && node.shape !== 'circle' && size('h', 'Height (cm)')}
    </div>
  );
}

const endName = (d: Diagram, end: Edge['from']) => {
  if (!isNodeEnd(end)) return `(${end.x}, ${end.y})`;
  return d.nodes.find((n) => n.id === end.node)?.text || end.node;
};

function EdgeFields({ diagram, index, change }: { diagram: Diagram; index: number; change: Change }) {
  const edge = diagram.edges[index]!;
  const set = (patch: Partial<Edge>, key?: string) => change((d) => ({ ...d, edges: d.edges.map((e, i) => (i === index ? { ...e, ...patch } : e)) }), key);
  const label = (which: 'label' | 'endLabel', name: string) => (
    <>
      <label className="field">
        <span>{name}</span>
        <input
          value={edge[which]?.text ?? ''} spellCheck={false}
          onChange={(e) => set({ [which]: e.target.value ? { side: edge[which]?.side ?? 'above', text: e.target.value } : null }, `${which} ${index}`)}
        />
      </label>
      {edge[which] && (
        <label className="field">
          <span>{name} side</span>
          <select value={edge[which].side} onChange={(e) => set({ [which]: { ...edge[which]!, side: e.target.value as Side } })}>
            {SIDES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      )}
    </>
  );
  const point = (which: 'from' | 'to') => {
    const end = edge[which];
    if (isNodeEnd(end)) return null;
    return (['x', 'y'] as const).map((axis) => (
      <label className="field" key={which + axis}>
        <span>{which === 'from' ? 'Start' : 'End'} {axis}</span>
        <input type="number" step={0.25} value={end[axis]} onChange={(e) => set({ [which]: { ...end, [axis]: Number(e.target.value) || 0 } }, `${which}${axis}${index}`)} />
      </label>
    ));
  };
  return (
    <div className="props" role="group" aria-label="Selected connector">
      <label className="field">
        <span>Route</span>
        <select value={edge.route} onChange={(e) => set({ route: e.target.value as Route })}>
          <option value="straight">Straight</option><option value="hv">Across, then down</option>
          <option value="vh">Down, then across</option><option value="left">Curve left</option><option value="right">Curve right</option>
        </select>
      </label>
      <label className="field">
        <span>Arrow</span>
        <select value={edge.arrow} onChange={(e) => set({ arrow: e.target.value as Arrow })}>
          <option value="->">At end</option><option value="<-">At start</option><option value="<->">Both</option><option value="-">None</option>
        </select>
      </label>
      {point('from')}
      {point('to')}
      {label('label', 'Label')}
      {label('endLabel', 'End label')}
      <label><input type="checkbox" checked={edge.dashed} onChange={(e) => set({ dashed: e.target.checked })} /> Dashed</label>
    </div>
  );
}

export function Inspector({ diagram, selection, change, onSelect }: {
  diagram: Diagram; selection: Selection; change: Change; onSelect(next: Selection): void;
}) {
  const node = selection.nodes.length === 1 ? diagram.nodes.find((n) => n.id === selection.nodes[0]) : undefined;
  const [a, b] = selection.nodes;
  const connect = () => {
    change((d) => ({ ...d, edges: [...d.edges, plainEdge(a!, b!)] }));
    onSelect({ nodes: [], edge: diagram.edges.length });
  };
  return (
    <>
      <div className="tool-row">
        <Button disabled={selection.nodes.length !== 2} onClick={connect}>Connect the two selected</Button>
        <span className="hint">Shift selects several. Arrow keys move, Delete removes, Ctrl+Z undoes.</span>
      </div>
      {node && <NodeFields node={node} change={change} />}
      {selection.edge !== null && diagram.edges[selection.edge] && <EdgeFields diagram={diagram} index={selection.edge} change={change} />}
      {diagram.edges.length > 0 && (
        <ul className="diagram-edges" aria-label="Connectors">
          {diagram.edges.map((e, i) => (
            <li key={i}>
              <Button tone="quiet" aria-pressed={selection.edge === i} onClick={() => onSelect({ nodes: [], edge: i })}>
                {endName(diagram, e.from)} to {endName(diagram, e.to)}
              </Button>
              <IconButton
                icon="close" label={`Remove connector ${i + 1}`}
                onClick={() => { change((d) => ({ ...d, edges: d.edges.filter((_, n) => n !== i) })); onSelect({ nodes: [], edge: null }); }}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
