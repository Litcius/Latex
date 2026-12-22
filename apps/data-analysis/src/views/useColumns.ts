import { useEffect, useState } from 'react';
import type { Columns } from '../lib/figure';
import { explain } from '../lib/messages';
import { call, log, useApp } from '../state/app';

/** The columns of several datasets, read again when the files may have changed. */
export function useColumns(ids: string[]): Record<string, Columns> {
  const revision = useApp((s) => s.revision);
  const [found, setFound] = useState<Record<string, Columns>>({});
  const key = [...new Set(ids)].sort().join('\n');
  useEffect(() => {
    let live = true;
    for (const id of key ? key.split('\n') : []) {
      call('analysisMetadata', { artifactId: id }).then(
        (info) => live && setFound((all) => ({
          ...all,
          [id]: { all: info.columns.map((c) => c.name), numeric: info.columns.filter((c) => c.type === 'number' || c.type === 'integer').map((c) => c.name) },
        })),
        (e: unknown) => log(`${id}: ${explain(e)}`, 'error'),
      );
    }
    return () => { live = false; };
  }, [key, revision]);
  return found;
}
