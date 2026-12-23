/** Layout Edit mode: its state, the list of figures and the inspector of the selected one. */
import { useEffect, useState } from 'react';
import { artifactsIn } from '../../lib/researchRefs';
import { backend } from '../../platform/platform';
import { useBuild } from '../../state/build';
import { getBuffer, findDoc } from '../../state/documents';
import { revealSource } from '../../state/editor';
import { loadLayout, selectElement, useLayout } from '../../state/layout';
import { projectId } from '../../state/project';
import { granted, showFound, useResearch } from '../../state/research';
import { Button } from '../../ui/controls';
import { msg, t } from '../../i18n';
import { editFigure, redoLayout, renameLabel, resizeFigure, undoLayout } from './apply';
import { type Alignment, alignmentOf, type Edits, resetSize, setAlignment, setCaption, setPlacement, setWidth } from './edit';
import type { FigureElement, Reason } from './model';
import { elementName } from './names';
import { useStaleFiles } from './Overlay';
import './layout.css';

const REASONS = {
  noBuild: msg('Compile the document to edit its layout.'),
  stale: msg('The source changed after the last compile. Compile again to edit the layout.'),
  engine: msg('Layout editing is not available with Tectonic.'),
  notTrusted: msg('Trust this project to find the figure positions.'),
  toolMissing: msg('The TeX tools needed to find the figures are missing.'),
  failed: msg('The figure positions could not be determined for this document.'),
  differs: msg('This document is laid out differently when positions are recorded, so layout editing is turned off.'),
  cancelled: msg('Finding the figures was interrupted by a build.'),
} as const;

const UNSUPPORTED = {
  macro: msg('It is produced by a macro or another environment, not written here.'),
  ambiguous: msg('Several figures share these lines.'),
  repeated: msg('The same source produces several figures.'),
  mismatch: msg('The pictures on the page do not match those written in the figure.'),
  transformed: msg('Its pictures are scaled or rotated by a surrounding command.'),
  rotated: msg('It is on a rotated page.'),
} as const satisfies Record<Reason, string>;

function Artifacts({ element }: { element: FigureElement }) {
  const status = useResearch((s) => s.status);
  const [ids, setIds] = useState<string[]>([]);
  const linked = granted(status);
  useEffect(() => {
    let cancelled = false;
    setIds([]);
    const doc = findDoc(element.file);
    const open = doc && getBuffer(doc.id)?.getText();
    if (!linked || !element.range) return;
    const { from, to } = element.range;
    void (async () => {
      const text = open ?? (await backend().call('fsReadText', { projectId: projectId(), path: element.file })).text;
      const found = await artifactsIn(element.file, text, from, to);
      if (!cancelled) setIds(found);
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [element, linked]);
  if (!ids.length) return null;
  return (
    <>
      <dt>{t('Research artifact')}</dt>
      <dd>
        {ids.map((id) => {
          const artifact = status?.artifacts.find((a) => a.artifactId === id);
          return (
            <Button key={id} tone="quiet" onClick={() => showFound([id])}>
              {artifact?.name ?? artifact?.path ?? id}
            </Button>
          );
        })}
      </dd>
    </>
  );
}

/** A text field whose value is written only when asked. */
function Field({ label, value, multiline, onApply }: { label: string; value: string; multiline?: boolean; onApply: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const Input = multiline ? 'textarea' : 'input';
  return (
    <form
      className="layout-field"
      onSubmit={(e) => {
        e.preventDefault();
        onApply(draft);
      }}
    >
      <label>{label}<Input value={draft} onChange={(e) => setDraft(e.target.value)} /></label>
      <Button type="submit" disabled={draft === value}>{t('Apply')}</Button>
    </form>
  );
}

const PLACEMENTS = ['', 'htbp', 't', 'b', 'p', 'ht', '!ht', '!htbp'];
const ALIGN = { left: msg('Left'), center: msg('Center'), right: msg('Right') } as const;

/** The changes offered for a figure that was matched with certainty. */
function Editor({ element }: { element: FigureElement }) {
  const applying = useLayout((s) => s.busy);
  const busy = useBuild((s) => s.running) || applying;
  const keepRatio = useLayout((s) => s.keepRatio);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    const doc = findDoc(element.file);
    const open = doc && getBuffer(doc.id)?.getText();
    if (open !== undefined) setText(open);
    else void backend().call('fsReadText', { projectId: projectId(), path: element.file }).then((r) => setText(r.text), () => {});
  }, [element]);
  const source = element.range && { ...element, ...element.range };
  if (!source) return null;
  const change = (make: (text: string) => Edits, placement?: boolean) => void editFigure(element, make, { placement });
  const many = element.graphics.length > 1;
  return (
    <fieldset className="layout-edit" disabled={busy}>
      <legend>{t('Edit')}</legend>
      {element.graphics.map((g, i) => (
        <div key={i} className="layout-field">
          <Field
            label={many ? t('Width of {path}', { path: g.path }) : t('Width')} value={g.width ?? ''}
            onApply={(v) => change((now) => setWidth(now, g, v))}
          />
          <Button onClick={() => change((now) => resetSize(now, g))}>{t('Original size')}</Button>
          {g.boxes[0] && g.widths && (
            <>
              <Button aria-label={t('Smaller: {path}', { path: g.path })} onClick={() => void resizeFigure(element, i, 0.9, 0.9)}>−</Button>
              <Button aria-label={t('Larger: {path}', { path: g.path })} onClick={() => void resizeFigure(element, i, 1.1, 1.1)}>+</Button>
            </>
          )}
        </div>
      ))}
      <label className="layout-field">
        <input type="checkbox" checked={keepRatio} onChange={(e) => useLayout.setState({ keepRatio: e.target.checked })} />
        {t('Keep the aspect ratio while dragging')}
      </label>
      <label className="layout-field">
        {t('Placement')}
        <select
          value={element.placement ?? ''}
          onChange={(e) => {
            // read now: the edit runs after React has put the old value back
            const value = e.target.value;
            change((now) => setPlacement(now, source, value), true);
          }}
        >
          {[...new Set([element.placement ?? '', ...PLACEMENTS])].map((p) => <option key={p} value={p}>{p || t('Default')}</option>)}
        </select>
      </label>
      <p className="layout-hint">{t('Placement letters are preferences (here, top, bottom, float page). LaTeX decides where the figure fits.')}</p>
      <label className="layout-field">
        {t('Alignment')}
        <select
          value={(text !== null && alignmentOf(text, source)) || ''}
          onChange={(e) => {
            const value = (e.target.value || null) as Alignment | null;
            change((now) => setAlignment(now, source, value));
          }}
        >
          <option value="">{t('Not set')}</option>
          {(Object.keys(ALIGN) as Alignment[]).map((a) => <option key={a} value={a}>{t(ALIGN[a])}</option>)}
        </select>
      </label>
      <Field label={t('Caption')} value={element.caption ?? ''} multiline onApply={(v) => change((now) => setCaption(now, source, v))} />
      <Field label={t('Label')} value={element.label ?? ''} onApply={(v) => void renameLabel(element, v.trim())} />
    </fieldset>
  );
}

function Details({ element, stale }: { element: FigureElement; stale: boolean }) {
  const pages = [...new Set(element.boxes.map((b) => b.page))].join(', ');
  return (
    <>
      {element.reason && (
        <p className="layout-warning">{t('Unsupported: edit this figure in the source.')} {t(UNSUPPORTED[element.reason])}</p>
      )}
      <dl className="layout-details">
        <dt>{t('Type')}</dt>
        <dd>{elementName(element)}</dd>
        <dt>{t('Source')}</dt>
        <dd><Button tone="quiet" onClick={() => void revealSource(element.file, element.line, 1)}>{element.file}:{element.line}</Button></dd>
        <dt>{t('Label')}</dt>
        <dd>{element.label ?? '–'}</dd>
        <dt>{t('Placement')}</dt>
        <dd>{element.placement ?? t('Default')}</dd>
        <dt>{t('Width')}</dt>
        <dd>{element.graphics.map((g, i) => <code key={i}>{g.path}: {g.width ?? t('Not set')}</code>)}</dd>
        <dt>{t('Page and span')}</dt>
        <dd>{t('Page {pages}', { pages })}, {element.env === 'figure*' ? t('Page width') : t('Column width|span')}</dd>
        {!element.reason && !stale && <Artifacts element={element} />}
      </dl>
      {!element.reason && !stale && <Editor key={element.id} element={element} />}
    </>
  );
}

export function LayoutPanel() {
  const rev = useBuild((s) => s.pdf?.rev);
  const { loading, reason, error, elements, selected, busy, notice, failed, past, future } = useLayout();
  const staleFiles = useStaleFiles();
  const running = useBuild((s) => s.running);
  useEffect(() => {
    void loadLayout();
  }, [rev]);
  const element = elements.find((e) => e.id === selected);
  const stale = staleFiles.length > 0;
  const status = busy ? t('Applying the change…')
    : loading ? t('Finding figures…')
    : reason === 'error' ? t('Cannot find the figures: {error}', { error: error! })
      : reason ? t(REASONS[reason])
        : stale ? t(REASONS.stale)
          : elements.length ? t('Figures found: {count}', { count: elements.length }) : t('No figures were found.');
  return (
    <section className="layout-panel" aria-label={t('Layout inspector')}>
      <div className="layout-bar">
        <p role="status">{status}</p>
        <Button onClick={() => void undoLayout()} disabled={busy || running || !past.length}>{t('Undo')}</Button>
        <Button onClick={() => void redoLayout()} disabled={busy || running || !future.length}>{t('Redo')}</Button>
        {(reason === 'cancelled' || reason === 'failed') && <Button onClick={() => void loadLayout()}>{t('Retry')}</Button>}
        {elements.length > 0 && (
          <label>
            {t('Figure')}
            <select value={selected ?? ''} onChange={(e) => selectElement(e.target.value || null, true)}>
              <option value="">{t('None selected')}</option>
              {elements.map((e) => (
                <option key={e.id} value={e.id}>{t('{name}, {file} line {line}', { name: elementName(e), file: e.file, line: e.line })}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {failed && (
        <p className="layout-warning" role="alert">
          {t('The document did not compile after the change. The last PDF is still shown.')}{' '}
          <Button onClick={() => void undoLayout()} disabled={busy || running || !past.length}>{t('Revert the change')}</Button>
        </p>
      )}
      {notice.length > 0 && <ul className="layout-notice" aria-live="polite">{notice.map((n) => <li key={n}>{n}</li>)}</ul>}
      {element && <Details element={element} stale={staleFiles.includes(element.file)} />}
    </section>
  );
}
