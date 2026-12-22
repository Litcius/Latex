/** Properties of the selection, and the list of connectors. */
import { Button, IconButton } from '../../ui/controls';
import type { Selection } from './Canvas';
import { plainEdge } from './ops';
import { type Arrow, type Diagram, type DNode, type Edge, type Fill, FILLS, isNodeEnd, type Route, type Shape, SHAPES, type Side } from './types';
import { t } from '../../i18n';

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
    <div className="props" role="group" aria-label={t('Selected shape')}>
      <label className="field field-wide">
        <span>{t('Text (LaTeX, math in $…$)')}</span>
        <input value={node.text} spellCheck={false} onChange={(e) => set({ text: e.target.value }, `text ${node.id}`)} />
      </label>
      <label className="field">
        <span>{t('Shape')}</span>
        <select value={node.shape} onChange={(e) => set({ shape: e.target.value as Shape, ...(e.target.value === 'circle' && { h: node.w }) })}>
          {SHAPES.map(([value, name]) => <option key={value} value={value}>{t(name)}</option>)}
        </select>
      </label>
      <label className="field">
        <span>{t('Fill')}</span>
        <select value={node.fill ?? ''} onChange={(e) => set({ fill: (e.target.value || null) as Fill | null })}>
          <option value="">{t('None')}</option>
          {FILLS.map(([value, name]) => <option key={value} value={value}>{t(name)}</option>)}
        </select>
      </label>
      {node.shape !== 'text' && size('w', node.shape === 'circle' ? t('Diameter (cm)') : t('Width (cm)'))}
      {node.shape !== 'text' && node.shape !== 'circle' && size('h', t('Height (cm)'))}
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
          <span>{t('{name} side', { name })}</span>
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
        <span>{which === 'from' ? t('Start') : 'End'} {axis}</span>
        <input type="number" step={0.25} value={end[axis]} onChange={(e) => set({ [which]: { ...end, [axis]: Number(e.target.value) || 0 } }, `${which}${axis}${index}`)} />
      </label>
    ));
  };
  return (
    <div className="props" role="group" aria-label={t('Selected connector')}>
      <label className="field">
        <span>{t('Route')}</span>
        <select value={edge.route} onChange={(e) => set({ route: e.target.value as Route })}>
          <option value="straight">{t('Straight')}</option><option value="hv">{t('Across, then down')}</option>
          <option value="vh">{t('Down, then across')}</option><option value="left">{t('Curve left')}</option><option value="right">{t('Curve right')}</option>
        </select>
      </label>
      <label className="field">
        <span>{t('Arrow')}</span>
        <select value={edge.arrow} onChange={(e) => set({ arrow: e.target.value as Arrow })}>
          <option value="->">{t('At end')}</option><option value="<-">{t('At start')}</option><option value="<->">{t('Both')}</option><option value="-">{t('None')}</option>
        </select>
      </label>
      {point('from')}
      {point('to')}
      {label('label', t('Label'))}
      {label('endLabel', t('End label'))}
      <label><input type="checkbox" checked={edge.dashed} onChange={(e) => set({ dashed: e.target.checked })} />{' '}{t('Dashed')}</label>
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
        <Button disabled={selection.nodes.length !== 2} onClick={connect}>{t('Connect the two selected')}</Button>
        <span className="hint">{t('Shift selects several. Arrow keys move, Delete removes, Ctrl+Z undoes.')}</span>
      </div>
      {node && <NodeFields node={node} change={change} />}
      {selection.edge !== null && diagram.edges[selection.edge] && <EdgeFields diagram={diagram} index={selection.edge} change={change} />}
      {diagram.edges.length > 0 && (
        <ul className="diagram-edges" aria-label={t('Connectors')}>
          {diagram.edges.map((e, i) => (
            <li key={i}>
              <Button tone="quiet" aria-pressed={selection.edge === i} onClick={() => onSelect({ nodes: [], edge: i })}>
                {t('{from} to {to}', { from: endName(diagram, e.from), to: endName(diagram, e.to) })}
              </Button>
              <IconButton
                icon="close" label={t('Remove connector {n}', { n: i + 1 })}
                onClick={() => { change((d) => ({ ...d, edges: d.edges.filter((_, n) => n !== i) })); onSelect({ nodes: [], edge: null }); }}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
