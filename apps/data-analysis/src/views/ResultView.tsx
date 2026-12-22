import { useEffect, useState } from 'react';
import { t } from '../i18n';
import type { Artifact } from '../model';
import { explain } from '../lib/messages';
import { call, useApp } from '../state/app';
import { ArtifactHead } from './DatasetView';
import { Notice } from './shared';

const READABLE = ['numericalResult', 'statisticalModel', 'table'];

export function ResultView({ artifact }: { artifact: Artifact }) {
  const revision = useApp((s) => s.revision);
  const [content, setContent] = useState<{ id: string; text?: string; error?: string }>({ id: '' });
  useEffect(() => {
    if (!READABLE.includes(artifact.type)) return;
    let live = true;
    const id = artifact.artifactId;
    call('analysisRead', { artifactId: id }).then(
      (r) => live && setContent({ id, text: r.text }),
      (e: unknown) => live && setContent({ id, error: explain(e) }),
    );
    return () => { live = false; };
  }, [artifact.artifactId, artifact.type, revision]);
  const mine = content.id === artifact.artifactId;
  return (
    <div className="view">
      <ArtifactHead artifact={artifact} />
      <p className="hint">{t('Type: {type}', { type: artifact.type })}</p>
      {mine && content.error && <Notice tone="error">{content.error}</Notice>}
      {mine && content.text !== undefined && (
        <section className="file-preview view-body" aria-label={t('File content')}>
          <pre tabIndex={0}>{content.text}</pre>
        </section>
      )}
    </div>
  );
}
