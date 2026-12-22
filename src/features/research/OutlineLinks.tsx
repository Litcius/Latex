/** The research artifacts the document refers to, under the sections that refer to them. */
import { useEffect, useState } from 'react';
import { t } from '../../i18n';
import { artifactsIn } from '../../lib/researchRefs';
import { inspect, useResearch } from '../../state/research';
import type { OutlineEntry } from '../outline/projectOutline';

interface Group { key: string; title: string; ids: string[] }

export function OutlineLinks({ items, texts }: { items: OutlineEntry[]; texts: ReadonlyMap<string, string> }) {
  const status = useResearch((s) => s.status);
  const granted = status?.workspace?.access === 'granted';
  const [groups, setGroups] = useState<Group[]>([]);

  useEffect(() => {
    if (!granted) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const paths = [...new Set(items.map((i) => i.path))];
      const stretches = (paths.length ? paths : [...texts.keys()]).flatMap((path) => {
        const starts = items.filter((i) => i.path === path);
        const length = texts.get(path)?.length ?? 0;
        // what stands before the first heading, then each heading up to the next
        return [{ path, from: 0, to: starts[0]?.from ?? length, title: path },
          ...starts.map((s, n) => ({ path, from: s.from, to: starts[n + 1]?.from ?? length, title: s.title }))];
      });
      void (async () => {
        const found: Group[] = [];
        for (const s of stretches) {
          const ids = await artifactsIn(s.path, texts.get(s.path) ?? '', s.from, s.to);
          if (ids.length) found.push({ key: `${s.path}:${s.from}`, title: s.title, ids });
        }
        if (!cancelled) setGroups(found);
      })().catch(() => undefined); // the outline itself does not depend on this
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [granted, items, texts, status]);

  if (!granted || !groups.length) return null;
  return (
    <nav className="list" aria-label={t('Research artifacts in the document')}>
      <h3 className="outline-linked">{t('Research artifacts in the document')}</h3>
      {groups.map((g) => g.ids.map((id) => {
        const name = status.artifacts.find((a) => a.artifactId === id)?.name ?? id;
        return (
          <button key={`${g.key}:${id}`} type="button" className="list-row outline-row" onClick={() => inspect(id)}>
            <span className="ellipsis">{g.title}: {name}</span>
          </button>
        );
      }))}
    </nav>
  );
}
