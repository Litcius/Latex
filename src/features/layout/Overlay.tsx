/** Outlines over the figures of one page. */
import { useDocuments } from '../../state/documents';
import { selectElement, useLayout } from '../../state/layout';
import { revealSource } from '../../state/editor';
import { t } from '../../i18n';
import { elementName, isStale } from './names';

export function PageOverlay({ page, scale }: { page: number; scale: number }) {
  const elements = useLayout((s) => s.elements);
  const selected = useLayout((s) => s.selected);
  const stale = useStaleFiles();
  const style = (b: { x: number; y: number; width: number; height: number }) =>
    ({ left: b.x * scale, top: b.y * scale, width: b.width * scale, height: b.height * scale });
  return elements.flatMap((element) => element.boxes.filter((b) => b.page === page).map((box, i) => {
    const active = element.id === selected;
    const state = element.reason ? 'is-unsupported' : stale.includes(element.file) ? 'is-stale' : '';
    return (
      <span key={`${element.id}:${i}`}>
        <button
          type="button" className={`layout-box ${state}`} aria-pressed={active} data-element={element.id}
          aria-label={t('{name}, {file} line {line}', { name: elementName(element), file: element.file, line: element.line })}
          style={style(box)}
          onClick={(e) => {
            e.stopPropagation();
            selectElement(element.id);
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            void revealSource(element.file, element.line, 1);
          }}
          onKeyDown={(e) => e.key === 'Escape' && selectElement(null)}
        />
        {active && [...element.graphics.flatMap((g) => g.boxes), ...element.captions]
          .filter((b) => b.page === page)
          .map((b, j) => <span key={j} className="layout-part" style={style(b)} />)}
      </span>
    );
  }));
}

/** Files that no longer hold the compiled text. */
export function useStaleFiles(): string[] {
  const revs = useLayout((s) => s.revs);
  const joined = useStale(revs);
  return joined ? joined.split('\n') : [];
}

const useStale = (revs: Record<string, string>) =>
  useDocuments((s) => s.docs.filter((d) => isStale(d, revs)).map((d) => d.path).join('\n'));
