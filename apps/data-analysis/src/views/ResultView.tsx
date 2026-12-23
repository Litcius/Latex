import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { Button } from '../../../../src/ui/controls';
import type { Artifact } from '../model';
import type { RecordedJob } from '../platform/types';
import { explain } from '../lib/messages';
import { call, reopenResult, useApp } from '../state/app';
import { ArtifactHead } from './DatasetView';
import { Notice } from './shared';
import { TableDialog } from './TableDialog';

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
  // Which of the outputs of a computation this is does not matter: they share what was recorded.
  const [form, setForm] = useState<{ id: string; job: RecordedJob | null }>({ id: '', job: null });
  const [table, setTable] = useState(false);
  useEffect(() => {
    let live = true;
    const id = artifact.artifactId;
    call('analysisRecorded', { artifactId: id }).then(
      (r) => live && setForm({ id, job: r.job }),
      () => live && setForm({ id, job: null }),
    );
    return () => { live = false; };
  }, [artifact.artifactId, revision]);
  const job = form.id === artifact.artifactId ? form.job : null;
  const rows = job?.kind === 'table' && job.content.kind === 'rows' ? job : null;
  return (
    <div className="view">
      <ArtifactHead artifact={artifact}>
        {job && job.kind !== 'pipeline' && job.kind !== 'figure' && (
          <Button icon="history" onClick={() => (rows ? setTable(true) : void reopenResult(artifact.artifactId))}>{t('Open in its form')}</Button>
        )}
      </ArtifactHead>
      {table && rows && <TableDialog datasetId={rows.dataset} content={rows.content} initial={rows} onClose={() => setTable(false)} />}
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
