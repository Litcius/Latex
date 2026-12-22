import { useEffect, useState } from 'react';
import { revealSource } from '../../state/editor';
import { useDocuments } from '../../state/documents';
import { useProject } from '../../state/project';
import { sourceTexts } from '../../state/sources';
import { type OutlineEntry, projectOutline } from './projectOutline';

export function OutlinePanel() {
  const root = useProject((s) => s.info?.config.rootDocument);
  const active = useDocuments((s) => s.docs.find((d) => d.id === s.activeId));
  const ticks = useDocuments((s) => s.docs.map((d) => `${d.id}:${d.tick}:${d.rev ?? ''}`).join());
  const tree = useProject((s) => s.tree);
  const [items, setItems] = useState<OutlineEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    void sourceTexts(['tex']).then((texts) => {
      if (cancelled) return;
      const main = projectOutline(texts, root ?? '');
      const inMain = !active || active.path === root || main.some((i) => i.path === active.path);
      setItems(inMain && main.length ? main : projectOutline(texts, active?.path ?? ''));
    });
    return () => {
      cancelled = true;
    };
  }, [root, active?.path, ticks, tree]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="panel">
      <div className="panel-header"><h3>Outline</h3></div>
      <nav className="list" aria-label="Document outline">
        {items.map((item) => (
          <button
            key={`${item.path}:${item.from}`} type="button" className="list-row outline-row"
            style={{ paddingLeft: 10 + Math.max(0, item.level - Math.min(...items.map((i) => i.level))) * 12 }}
            onClick={() => void revealSource(item.path, item.line)}
          >
            <span className="ellipsis">{item.title || `(untitled ${item.kind})`}</span>
          </button>
        ))}
        {items.length === 0 && <p className="empty">No sections yet. Add \section&#123;…&#125; to see them here.</p>}
      </nav>
    </div>
  );
}
