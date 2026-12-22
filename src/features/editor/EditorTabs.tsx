import { type ReactNode, useState } from 'react';
import { basename } from '../../lib/paths';
import { requestClose } from '../../state/closing';
import { activate, moveTab, useDocuments } from '../../state/documents';
import { setConfig } from '../../state/project';
import { rovingKeys } from '../../ui/controls';
import { Icon } from '../../ui/icons';
import { Menu } from '../../ui/Menu';
import { t } from '../../i18n';

/** `end` sits at the right of the tab row. */
export function EditorTabs({ end }: { end?: ReactNode }) {
  const docs = useDocuments((s) => s.docs);
  const activeId = useDocuments((s) => s.activeId);
  const [menu, setMenu] = useState<{ id: number; x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  if (docs.length === 0) return null;

  const closeOthers = async (id: number) => {
    for (const d of docs) if (d.id !== id) await requestClose(d.id);
  };

  return (
    <div className="editor-bar">
      <div
        className="editor-tabs" role="tablist" aria-label={t('Open files')}
        onKeyDown={(e) => rovingKeys(e, '[role=tab]')}
        onDragOver={(e) => dragging !== null && e.preventDefault()}
        onDrop={() => dragging !== null && moveTab(dragging, null)}
      >
        {docs.map((doc) => (
          <div
            key={doc.id} role="presentation" draggable
            className={`editor-tab ${doc.id === activeId ? 'is-active' : ''}`}
            onDragStart={() => setDragging(doc.id)}
            onDragEnd={() => setDragging(null)}
            onDrop={(e) => {
              e.stopPropagation();
              if (dragging !== null) moveTab(dragging, doc.id);
            }}
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => e.button === 1 && void requestClose(doc.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ id: doc.id, x: e.clientX, y: e.clientY });
            }}
          >
            <button
              type="button" role="tab" aria-selected={doc.id === activeId} title={doc.path}
              tabIndex={doc.id === activeId ? 0 : -1} onClick={() => activate(doc.id)}
              onKeyDown={(e) => e.key === 'Delete' && void requestClose(doc.id)}
            >
              {basename(doc.path)}
              {doc.deleted && <span className="tab-note">{' '}{t('(deleted)')}</span>}
              {doc.dirty && <span className="sr-only">{' '}{t('(unsaved)')}</span>}
            </button>
            <button
              type="button" tabIndex={-1} aria-hidden="true" className={`tab-close ${doc.dirty ? 'is-dirty' : ''}`}
              aria-label={t('Close {name}', { name: basename(doc.path) })} onClick={() => void requestClose(doc.id)}
            >
              <span className="tab-dot"><Icon name="dot" size={12} /></span>
              <span className="tab-x"><Icon name="close" size={12} /></span>
            </button>
          </div>
        ))}
        {menu && (
          <Menu
            x={menu.x} y={menu.y} label={t('Tab actions')} onClose={() => setMenu(null)}
            items={[
              { label: t('Close'), run: () => void requestClose(menu.id) },
              { label: t('Close others'), run: () => void closeOthers(menu.id) },
              ...(docs.find((d) => d.id === menu.id)?.path.endsWith('.tex')
                ? [{ label: t('Set as root document'), run: () => void setConfig({ rootDocument: docs.find((d) => d.id === menu.id)!.path }) }]
                : []),
            ]}
          />
        )}
      </div>
      {end && <div className="editor-bar-end">{end}</div>}
    </div>
  );
}
