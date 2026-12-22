import { useEffect, useState } from 'react';
import { useDocuments } from '../state/documents';
import { useProject } from '../state/project';
import { sourceTexts } from '../state/sources';

/** Project sources, open buffers first, refreshed after edits, saves and tree changes. Null while loading. */
export function useSources(extensions: string): Map<string, string> | null {
  const tree = useProject((s) => s.tree);
  const revisions = useDocuments((s) => s.docs.map((d) => `${d.rev ?? ''}.${d.tick}`).join());
  const [texts, setTexts] = useState<Map<string, string> | null>(null);
  useEffect(() => {
    let cancelled = false;
    void sourceTexts(extensions.split(' ')).then((t) => !cancelled && setTexts(t));
    return () => {
      cancelled = true;
    };
  }, [tree, revisions, extensions]);
  return texts;
}
