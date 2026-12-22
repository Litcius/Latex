import { useEffect, useState } from 'react';
import { revealSource } from '../../state/editor';
import { useDocuments } from '../../state/documents';
import { useProject } from '../../state/project';
import { sourceTexts } from '../../state/sources';
import { OutlineLinks } from '../research/OutlineLinks';
import { type OutlineEntry, projectOutline } from './projectOutline';
import { t, tMessage } from '../../i18n';

export function OutlinePanel() {
  const root = useProject((s) => s.info?.config.rootDocument);
  const active = useDocuments((s) => s.docs.find((d) => d.id === s.activeId));
  const ticks = useDocuments((s) => s.docs.map((d) => `${d.id}:${d.tick}:${d.rev ?? ''}`).join());
  const tree = useProject((s) => s.tree);
  const [items, setItems] = useState<OutlineEntry[]>([]);
  const [sources, setSources] = useState<ReadonlyMap<string, string>>(new Map());

  useEffect(() => {
    let cancelled = false;
    void sourceTexts(['tex']).then((texts) => {
      if (cancelled) return;
      const main = projectOutline(texts, root ?? '');
      const inMain = !active || active.path === root || main.some((i) => i.path === active.path);
      setItems(inMain && main.length ? main : projectOutline(texts, active?.path ?? ''));
      setSources(texts);
    });
    return () => {
      cancelled = true;
    };
  }, [root, active?.path, ticks, tree]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="panel">
      <div className="panel-header"><h2>{t('Outline')}</h2></div>
      <nav className="list" aria-label={t('Document outline')}>
        {items.map((item) => (
          <button
            key={`${item.path}:${item.from}`} type="button" className="list-row outline-row"
            style={{ paddingLeft: 10 + Math.max(0, item.level - Math.min(...items.map((i) => i.level))) * 12 }}
            onClick={() => void revealSource(item.path, item.line)}
          >
            <span className="ellipsis">{item.title || t('(untitled {kind})', { kind: tMessage(item.kind) })}</span>
          </button>
        ))}
        {items.length === 0 && <p className="empty">{t('No sections yet. Add \\section{…} to see them here.')}</p>}
      </nav>
      <OutlineLinks items={items} texts={sources} />
    </div>
  );
}
