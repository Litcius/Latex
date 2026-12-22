/** Properties of the selected block; each field writes the smallest edit that says it. */
import {
  type Block, headingView, listView, parseEquation, parseFigure, parseTable, replaceEquation, replaceFigure, replaceTable,
  setHeading, splitLongtable, type TextEdit, toHeading, toList, toParagraph,
} from '@litcius/latex-model';
import { useState } from 'react';
import { Button } from '../../ui/controls';

export interface InspectorProps {
  block: Block | undefined;
  source: string;
  apply: (edits: TextEdit[]) => void;
  actions: { editSource: () => void; duplicate: () => void; remove: () => void; move: (by: 1 | -1) => void; showInPdf: () => void; openBuilder: () => void };
}

const LEVELS = [['1', 'Chapter'], ['2', 'Section'], ['3', 'Subsection'], ['4', 'Subsubsection'], ['5', 'Paragraph heading']] as const;

/** A field that writes when left or on Enter, not per keystroke. */
function TextField({ label, value, onCommit }: { label: string; value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <label className="field">
      <span>{label}</span>
      <input
        value={draft ?? value} spellCheck={false} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}

const cleanLabel = (v: string) => v.replace(/[\\{}%\s]/g, '');

/** Edits of a float or formula parsed from the block alone, moved to the document. */
const shifted = (edits: TextEdit[], by: number) => edits.map((e) => ({ from: e.from + by, to: e.to + by, insert: e.insert }));

function Properties({ block, source, apply }: { block: Block; source: string; apply: InspectorProps['apply'] }) {
  const text = source.slice(block.contentFrom, block.contentTo);
  const at = block.contentFrom;
  if (block.kind === 'section') {
    const h = headingView(source, block);
    if (!h) return null;
    return (
      <>
        <label className="field">
          <span>Level</span>
          <select value={h.level} onChange={(e) => apply(setHeading(source, block, { level: Number(e.target.value) }))}>
            {LEVELS.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={!h.starred} onChange={(e) => apply(setHeading(source, block, { starred: !e.target.checked }))} />
          Numbered
        </label>
        <TextField label="Label" value={h.label?.name ?? ''} onCommit={(v) => apply(setHeading(source, block, { label: cleanLabel(v) || null }))} />
        <Button onClick={() => apply(toParagraph(source, block))}>Turn into paragraph</Button>
      </>
    );
  }
  if (block.kind === 'paragraph') {
    return (
      <>
        <Button onClick={() => apply(toHeading(source, block, 2))}>Turn into heading</Button>
        <Button onClick={() => apply(toList(source, block, 'itemize'))}>Turn into bulleted list</Button>
        <Button onClick={() => apply(toList(source, block, 'enumerate'))}>Turn into numbered list</Button>
      </>
    );
  }
  if (block.kind === 'list') {
    const list = listView(source, block);
    return (
      <>
        {list && list.env !== 'description' && (
          <label className="field">
            <span>Style</span>
            <select value={list.env} onChange={(e) => apply(toList(source, block, e.target.value as 'itemize' | 'enumerate'))}>
              <option value="itemize">Bulleted</option>
              <option value="enumerate">Numbered</option>
            </select>
          </label>
        )}
        <Button onClick={() => apply(toParagraph(source, block))}>Turn into paragraphs</Button>
      </>
    );
  }
  if (block.kind === 'equation') {
    const parsed = parseEquation(text);
    if (!parsed.ok || parsed.model.delimiters !== 'env') return null;
    const m = parsed.model;
    const multi = m.rows.length > 1;
    const write = (patch: Partial<typeof m>) => apply(shifted(replaceEquation(text, m, { ...m, ...patch }), at));
    return (
      <>
        <label className="check">
          <input type="checkbox" checked={!m.starred} onChange={(e) => write({ starred: !e.target.checked })} />
          Numbered
        </label>
        {!multi && <TextField label="Label" value={m.label ?? ''} onCommit={(v) => write({ label: cleanLabel(v) || null })} />}
      </>
    );
  }
  if (block.kind === 'table') {
    const parsed = parseTable(text);
    if (!parsed.ok) return null;
    const view = splitLongtable(parsed.model);
    const float = view.model.float;
    if (!float) return <p className="hint">Caption, label and placement are set in the table builder.</p>;
    const write = (patch: Partial<typeof float>) => {
      const model = view.join({ ...view.model, float: { ...float, ...patch } }, view.caption, view.label);
      apply(shifted(replaceTable(text, parsed.model, model), at));
    };
    return (
      <>
        <TextField label="Label" value={float.label ?? ''} onCommit={(v) => write({ label: cleanLabel(v) || null })} />
        <TextField label="Placement" value={float.placement ?? ''} onCommit={(v) => write({ placement: v.replace(/[^htbpH!]/g, '') || null })} />
      </>
    );
  }
  if (block.kind === 'figure') {
    const parsed = parseFigure(text);
    if (!parsed.ok) return null;
    const m = parsed.model;
    const write = (patch: Partial<typeof m>) => apply(shifted(replaceFigure(text, m, { ...m, ...patch }), at));
    return (
      <>
        <TextField label="Label" value={m.label ?? ''} onCommit={(v) => write({ label: cleanLabel(v) || null })} />
        <TextField label="Placement" value={m.placement ?? ''} onCommit={(v) => write({ placement: v.replace(/[^htbpH!]/g, '') || null })} />
      </>
    );
  }
  if (block.kind === 'environment' && block.meta.env) return <p className="hint">Environment <code>{block.meta.env}</code>. Change its name or options in the source.</p>;
  return null;
}

const NAMES: Record<Block['kind'], string> = {
  preamble: 'Preamble', section: 'Heading', paragraph: 'Paragraph', list: 'List', equation: 'Equation', table: 'Table', figure: 'Figure',
  code: 'Code', comment: 'Comment', environment: 'Environment', raw: 'Source',
};

export function Inspector({ block, source, apply, actions }: InspectorProps) {
  return (
    <aside className="inspector" aria-label="Block inspector">
      {!block ? <p className="hint">Select a block to see its properties.</p> : (
        <>
          <h3>{NAMES[block.kind]}</h3>
          <Properties key={block.from} block={block} source={source} apply={apply} />
          {(block.kind === 'equation' || block.kind === 'table' || block.kind === 'figure') && (
            <Button onClick={actions.openBuilder}>Open builder</Button>
          )}
          <div className="inspector-actions">
            <Button onClick={actions.editSource}>Edit source</Button>
            <Button onClick={actions.showInPdf}>Show in PDF</Button>
            {block.kind !== 'preamble' && (
              <>
                <Button onClick={() => actions.move(-1)}>Move up</Button>
                <Button onClick={() => actions.move(1)}>Move down</Button>
                <Button onClick={actions.duplicate}>Duplicate</Button>
                <Button tone="danger" onClick={actions.remove}>Delete</Button>
              </>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
