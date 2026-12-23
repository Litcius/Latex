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
    </>
  );
}

export function LayoutPanel() {
  const rev = useBuild((s) => s.pdf?.rev);
  const { loading, reason, error, elements, selected } = useLayout();
  const staleFiles = useStaleFiles();
  useEffect(() => {
    void loadLayout();
  }, [rev]);
  const element = elements.find((e) => e.id === selected);
  const stale = staleFiles.length > 0;
  const status = loading ? t('Finding figures…')
    : reason === 'error' ? t('Cannot find the figures: {error}', { error: error! })
      : reason ? t(REASONS[reason])
        : stale ? t(REASONS.stale)
          : elements.length ? t('Figures found: {count}', { count: elements.length }) : t('No figures were found.');
  return (
    <section className="layout-panel" aria-label={t('Layout inspector')}>
      <div className="layout-bar">
        <p role="status">{status}</p>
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
      {element && <Details element={element} stale={staleFiles.includes(element.file)} />}
    </section>
  );
}
