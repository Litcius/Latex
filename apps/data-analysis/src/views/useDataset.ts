import { useEffect, useState } from 'react';
import type { OpResult } from '../platform/types';
import { explain } from '../lib/messages';
import { call, useApp } from '../state/app';

/** Row count and columns of a dataset, read again when the workspace changes. */
export function useDataset(artifactId: string | null) {
  const revision = useApp((s) => s.revision);
  const [state, setState] = useState<{ key: string; info?: OpResult<'analysisMetadata'>; error?: string }>({ key: '' });
  const key = `${artifactId}\n${revision}`;
  useEffect(() => {
    if (!artifactId) return;
    let live = true;
    call('analysisMetadata', { artifactId }).then(
      (info) => live && setState({ key, info }),
      (e: unknown) => live && setState({ key, error: explain(e) }),
    );
    return () => { live = false; };
  }, [artifactId, key]);
  const fresh = state.key.split('\n')[0] === String(artifactId);
  return { info: fresh ? state.info : undefined, error: fresh ? state.error : undefined, revision };
}
