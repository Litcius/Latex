/** Diagram builder: shapes and connectors to readable TikZ. */
import { useMemo, useRef, useState } from 'react';
import type { BuildOutput } from '../../lib/builderApply';
import { drawingEdits, locateDrawing, wrapDrawing, type Wrapper } from '../../lib/drawn';
import { exportDrawing } from '../../lib/exportDrawing';
import { errorMessage } from '../../platform/backend';
import type { BuilderRequest } from '../../state/builder';
import { useUi } from '../../state/ui';
import { BuilderShell, Unsupported } from '../../ui/BuilderShell';
import { Button } from '../../ui/controls';
import { Canvas, type Selection } from './Canvas';
import { Inspector } from './Inspector';
import { addAxes, addNode, align, type Alignment, move, removeNodes } from './ops';
import { diagramProblem, fromTikz, toTikz } from './tikz';
import { type Diagram, SHAPES } from './types';
import { useHistory } from './useHistory';
import './diagram.css';

interface Base { diagram: Diagram; at: Wrapper | null }

const ALIGN: [Alignment, string][] = [
  ['left', 'Left edges'], ['center', 'Centres (vertical line)'], ['right', 'Right edges'], ['top', 'Top edges'],
  ['middle', 'Middles (horizontal line)'], ['bottom', 'Bottom edges'], ['spreadX', 'Spread across'], ['spreadY', 'Spread down'],
];

function load(request: BuilderRequest): Base | { reason: string } {
  const { object, text } = request;
  if (!object) return { diagram: { nodes: [], edges: [] }, at: null };
  const at = locateDrawing(text.slice(object.from, object.to));
  if ('reason' in at) return at;
  const diagram = fromTikz(at.code);
  return 'reason' in diagram ? diagram : { diagram, at };
}

export default function DiagramBuilder({ request }: { request: BuilderRequest }) {
  const base = useMemo(() => load(request), [request]);
  if ('reason' in base) return <Unsupported request={request} title="Diagram builder" reason={base.reason} />;
  return <Builder request={request} base={base} />;
}

function Builder({ request, base }: { request: BuilderRequest; base: Base }) {
  const history = useHistory(base.diagram);
  const diagram = history.value;
  const [selection, setSelection] = useState<Selection>({ nodes: [], edge: null });
  const [caption, setCaption] = useState(base.at?.caption?.value ?? '');
  const [label, setLabel] = useState(base.at?.label?.value ?? '');
  const svg = useRef<SVGSVGElement>(null);
  const chosen = new Set(selection.nodes);

  const problem = diagramProblem(diagram);
  const changed = diagram !== base.diagram;
  const dirty = changed || caption !== (base.at?.caption?.value ?? '') || label !== (base.at?.label?.value ?? '');
  const made = toTikz(diagram);
  // an untouched drawing keeps its own spelling
  const code = base.at && !changed ? base.at.code : made.code;
  const source = base.at && !base.at.figure ? code : wrapDrawing(code, caption, label);
  let output: BuildOutput | null = null;
  if (!problem) {
    const object = request.object;
    output = object
      ? { block: true, packages: made.packages, edits: drawingEdits(request.text.slice(object.from, object.to), object.from, base.at!, code, caption, label) }
      : { block: true, packages: made.packages, insert: source };
  }

  const remove = () => {
    if (selection.edge !== null) history.set((d) => ({ ...d, edges: d.edges.filter((_, i) => i !== selection.edge) }));
    else history.set((d) => (chosen.size ? removeNodes(d, chosen) : d));
    setSelection({ nodes: [], edge: null });
  };
  const add = (shape: (typeof SHAPES)[number][0]) => {
    const next = addNode(diagram, shape);
    history.set(() => next.diagram);
    setSelection({ nodes: [next.id], edge: null });
  };
  const save = async (type: 'svg' | 'png') => {
    if (!svg.current) return;
    const copy = svg.current.cloneNode(true) as SVGSVGElement;
    copy.querySelectorAll('.grid, .selection').forEach((e) => e.remove());
    try {
      useUi.getState().notify(`Saved ${await exportDrawing(copy, 'diagram', type)}`);
    } catch (e) {
      useUi.getState().notify(`Could not export: ${errorMessage(e)}`, 'error');
    }
  };

  return (
    <BuilderShell
      request={request} title="Diagram builder" output={output} source={source} dirty={dirty}
      problem={dirty || request.object ? problem : null}
    >
      <div className="tool-row" role="toolbar" aria-label="Add shapes">
        <div className="tool-group">
          {SHAPES.map(([shape, name], i) => <Button key={shape} data-autofocus={i === 0 || undefined} onClick={() => add(shape)}>{name}</Button>)}
          <Button onClick={() => history.set(addAxes)}>Axes</Button>
        </div>
      </div>
      <div className="tool-row" role="toolbar" aria-label="Arrange">
        <div className="tool-group">
          <Button disabled={!history.canUndo} onClick={history.undo}>Undo</Button>
          <Button disabled={!history.canRedo} onClick={history.redo}>Redo</Button>
          <Button disabled={!chosen.size && selection.edge === null} onClick={remove}>Delete</Button>
        </div>
        <div className="tool-group">
          <label>
            Align
            <select
              value="" disabled={chosen.size < 2}
              onChange={(e) => history.set((d) => align(d, chosen, e.target.value as Alignment))}
            >
              <option value="">{chosen.size < 2 ? 'Select two or more' : 'Choose…'}</option>
              {ALIGN.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
          </label>
        </div>
        <div className="tool-group">
          <Button disabled={Boolean(problem)} onClick={() => void save('svg')}>Export SVG</Button>
          <Button disabled={Boolean(problem)} onClick={() => void save('png')}>Export PNG</Button>
        </div>
      </div>
      <Canvas
        diagram={diagram} selection={selection} svgRef={svg} onSelect={setSelection} onDelete={remove}
        onMove={(ids, dx, dy, key) => history.set((d) => move(d, new Set(ids), dx, dy), key)}
        onUndo={history.undo} onRedo={history.redo}
      />
      <Inspector diagram={diagram} selection={selection} change={history.set} onSelect={setSelection} />
      {(!base.at || base.at.figure) && (
        <div className="props">
          <label className="field field-wide"><span>Caption</span><input value={caption} onChange={(e) => setCaption(e.target.value)} /></label>
          <label className="field"><span>Label</span><input value={label} placeholder="fig:diagram" onChange={(e) => setLabel(e.target.value)} /></label>
        </div>
      )}
    </BuilderShell>
  );
}
