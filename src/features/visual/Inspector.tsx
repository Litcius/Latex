/** Properties of the selected block; each field writes the smallest edit that says it. */
import { useResearch } from '../../state/research';
import {
  type Block, headingView, listView, parseEquation, parseFigure, parseTable, replaceEquation, replaceFigure, replaceTable,
  setHeading, splitLongtable, type TextEdit, toHeading, toList, toParagraph,
} from '@litcius/latex-model';
import { useState } from 'react';
import { Button } from '../../ui/controls';
import { t, msg, type MessageKey } from '../../i18n';

export interface InspectorProps {
  block: Block | undefined;
  /** stays the same while the block moves or is edited */
  blockId: string;
  source: string;
  apply: (edits: TextEdit[]) => void;
  actions: { editSource: () => void; duplicate: () => void; remove: () => void; move: (by: 1 | -1) => void; showInPdf: () => void; provenance: () => void; link: () => void; openBuilder: () => void };
}

const LEVELS = [['1', msg('Chapter')], ['2', msg('Section')], ['3', msg('Subsection')], ['4', msg('Subsubsection')], ['5', msg('Paragraph heading')]] as const;

/** What is being typed into a field, kept by block so that redrawing the panel does not lose it. */
interface Unfinished { text: string; /** the block as it was when typing began */ stamp: string }
const unfinished = new Map<string, Unfinished>();

/**
 * A field that writes when left or on Enter, not per keystroke. If the block was changed from
 * outside meanwhile, leaving the field does not write: the text stays for the user to decide.
 */
function TextField({ id, stamp, label, value, onCommit }: { id: string; stamp: string; label: string; value: string; onCommit: (v: string) => void }) {
  const [, setVersion] = useState(0);
  const draft = unfinished.get(id);
  const keep = (next: Unfinished | null) => {
    if (next) unfinished.set(id, next);
    else unfinished.delete(id);
    setVersion((v) => v + 1);
  };
  const commit = () => {
    const now = unfinished.get(id);
    keep(null);
    if (now && now.text !== value) onCommit(now.text);
  };
  const changed = !!draft && draft.stamp !== stamp;
  return (
    <label className="field">
      <span>{label}</span>
      <input
        value={draft?.text ?? value} spellCheck={false}
        onChange={(e) => keep({ text: e.target.value, stamp: draft?.stamp ?? stamp })}
        onBlur={() => !changed && commit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') keep(null);
        }}
      />
      {changed && <span className="hint">{t('Changed outside. Enter applies your text, Escape discards it.')}</span>}
    </label>
  );
}

const cleanLabel = (v: string) => v.replace(/[\\{}%\s]/g, '');

/** Edits of a float or formula parsed from the block alone, moved to the document. */
const shifted = (edits: TextEdit[], by: number) => edits.map((e) => ({ from: e.from + by, to: e.to + by, insert: e.insert }));

function Properties({ block, source, apply, id }: { block: Block; source: string; apply: InspectorProps['apply']; id: string }) {
  const text = source.slice(block.contentFrom, block.contentTo);
  const at = block.contentFrom;
  const field = (name: string) => ({ id: `${id}:${name}`, stamp: text });
  if (block.kind === 'section') {
    const h = headingView(source, block);
    if (!h) return null;
    return (
      <>
        <label className="field">
          <span>{t('Level')}</span>
          <select value={h.level} onChange={(e) => apply(setHeading(source, block, { level: Number(e.target.value) }))}>
            {LEVELS.map(([v, name]) => <option key={v} value={v}>{t(name)}</option>)}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={!h.starred} onChange={(e) => apply(setHeading(source, block, { starred: !e.target.checked }))} />
          {t('Numbered')}
        </label>
        <TextField {...field('label')} label={t('Label')} value={h.label?.name ?? ''} onCommit={(v) => apply(setHeading(source, block, { label: cleanLabel(v) || null }))} />
        <Button onClick={() => apply(toParagraph(source, block))}>{t('Turn into paragraph')}</Button>
      </>
    );
  }
  if (block.kind === 'paragraph') {
    return (
      <>
        <Button onClick={() => apply(toHeading(source, block, 2))}>{t('Turn into heading')}</Button>
        <Button onClick={() => apply(toList(source, block, 'itemize'))}>{t('Turn into bulleted list')}</Button>
        <Button onClick={() => apply(toList(source, block, 'enumerate'))}>{t('Turn into numbered list')}</Button>
      </>
    );
  }
  if (block.kind === 'list') {
    const list = listView(source, block);
    return (
      <>
        {list && list.env !== 'description' && (
          <label className="field">
            <span>{t('Style')}</span>
            <select value={list.env} onChange={(e) => apply(toList(source, block, e.target.value as 'itemize' | 'enumerate'))}>
              <option value="itemize">{t('Bulleted')}</option>
              <option value="enumerate">{t('Numbered')}</option>
            </select>
          </label>
        )}
        <Button onClick={() => apply(toParagraph(source, block))}>{t('Turn into paragraphs')}</Button>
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
          {t('Numbered')}
        </label>
        {!multi && <TextField {...field('label')} label={t('Label')} value={m.label ?? ''} onCommit={(v) => write({ label: cleanLabel(v) || null })} />}
      </>
    );
  }
  if (block.kind === 'table') {
    const parsed = parseTable(text);
    if (!parsed.ok) return null;
    const view = splitLongtable(parsed.model);
    const float = view.model.float;
    if (!float) return <p className="hint">{t('Caption, label and placement are set in the table builder.')}</p>;
    const write = (patch: Partial<typeof float>) => {
      const model = view.join({ ...view.model, float: { ...float, ...patch } }, view.caption, view.label);
      apply(shifted(replaceTable(text, parsed.model, model), at));
    };
    return (
      <>
        <TextField {...field('label')} label={t('Label')} value={float.label ?? ''} onCommit={(v) => write({ label: cleanLabel(v) || null })} />
        <TextField {...field('placement')} label={t('Placement')} value={float.placement ?? ''} onCommit={(v) => write({ placement: v.replace(/[^htbpH!]/g, '') || null })} />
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
        <TextField {...field('label')} label={t('Label')} value={m.label ?? ''} onCommit={(v) => write({ label: cleanLabel(v) || null })} />
        <TextField {...field('placement')} label={t('Placement')} value={m.placement ?? ''} onCommit={(v) => write({ placement: v.replace(/[^htbpH!]/g, '') || null })} />
      </>
    );
  }
  if (block.kind === 'environment' && block.meta.env) return <p className="hint">{t('Environment')}{' '}<code>{block.meta.env}</code>{t('. Change its name or options in the source.')}</p>;
  return null;
}

const NAMES: Record<Block['kind'], MessageKey> = {
  preamble: msg('Preamble'), section: msg('Heading'), paragraph: msg('Paragraph'), list: msg('List'), equation: msg('Equation'), table: msg('Table'), figure: msg('Figure'),
  code: msg('Code'), comment: msg('Comment'), environment: msg('Environment'), raw: msg('Source'),
};

export function Inspector({ block, blockId, source, apply, actions }: InspectorProps) {
  const researching = useResearch((s) => s.status?.workspace?.access === 'granted');
  return (
    <aside className="inspector" aria-label={t('Block inspector')}>
      {!block ? <p className="hint">{t('Select a block to see its properties.')}</p> : (
        <>
          <h2>{t(NAMES[block.kind])}</h2>
          <Properties key={blockId} id={blockId} block={block} source={source} apply={apply} />
          {(block.kind === 'equation' || block.kind === 'table' || block.kind === 'figure') && (
            <Button onClick={actions.openBuilder}>{t('Open builder')}</Button>
          )}
          <div className="inspector-actions">
            <Button onClick={actions.editSource}>{t('Edit source')}</Button>
            <Button onClick={actions.showInPdf}>{t('Show in PDF')}</Button>
            {researching && <Button onClick={actions.provenance}>{t('Show provenance')}</Button>}
            {researching && block.kind !== 'preamble' && <Button onClick={actions.link}>{t('Link to evidence')}</Button>}
            {block.kind !== 'preamble' && (
              <>
                <Button onClick={() => actions.move(-1)}>{t('Move up')}</Button>
                <Button onClick={() => actions.move(1)}>{t('Move down')}</Button>
                <Button onClick={actions.duplicate}>{t('Duplicate')}</Button>
                <Button tone="danger" onClick={actions.remove}>{t('Delete')}</Button>
              </>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
