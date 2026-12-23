import { useEffect, useState } from 'react';
import { Button, TabList } from '../../../../src/ui/controls';
import { tMessage } from '../../../../src/i18n';
import { t } from '../i18n';
import type { Artifact } from '../model';
import { regenerate, useApp } from '../state/app';
import { AnalysisPanel } from './AnalysisPanel';
import { DataGrid } from './DataGrid';
import { MetadataEditor } from './MetadataEditor';
import { Notice, StateBadge } from './shared';
import { TableDialog } from './TableDialog';
import { useDataset } from './useDataset';

export function ArtifactHead({ artifact, children }: { artifact: Artifact; children?: React.ReactNode }) {
  return (
    <>
      <div className="view-head">
        <h2>{artifact.name ?? artifact.artifactId}</h2>
        <StateBadge state={artifact.state} />
        <span className="hint mono ellipsis">{artifact.path}</span>
        <span className="toolbar-spacer" />
        {artifact.regenerable && artifact.state !== 'current' && <Button icon="history" onClick={() => void regenerate(artifact.artifactId)}>{t('Regenerate')}</Button>}
        {children}
      </div>
      {artifact.reasons.length > 0 && (
        <Notice tone={artifact.state === 'current' ? 'info' : artifact.state === 'stale' ? 'warning' : 'error'}>
          {artifact.reasons.map((r) => <p key={r}>{tMessage(r)}</p>)}
          {artifact.state === 'failed' && <p>{t('The files of the last successful run are kept.')}</p>}
        </Notice>
      )}
    </>
  );
}

type Tab = 'data' | 'columns' | 'analysis';

export function DatasetView({ artifact, onNewVersion }: { artifact: Artifact; onNewVersion: () => void }) {
  const [tab, setTab] = useState<Tab>('data');
  const { info, error, revision } = useDataset(artifact.artifactId);
  const [table, setTable] = useState(false);
  const readOnly = useApp((s) => s.status!.readOnly);
  const reopen = useApp((s) => (s.reopen?.job.kind !== 'pipeline' && s.reopen?.job.kind !== 'figure' && s.reopen?.job.dataset === artifact.artifactId ? s.reopen : null));
  useEffect(() => { if (reopen) setTab('analysis'); }, [reopen]);
  return (
    <div className="view">
      <ArtifactHead artifact={artifact}>
        <Button icon="checklist" disabled={readOnly || !info} onClick={() => setTable(true)}>{t('Publish as table…')}</Button>
        {artifact.type === 'rawDataset' && <Button icon="upload" onClick={onNewVersion}>{t('Import new version…')}</Button>}
      </ArtifactHead>
      <TabList<Tab>
        className="view-tabs" label={t('Dataset views')} active={tab} onSelect={setTab}
        tabs={[{ id: 'data', label: t('Data') }, { id: 'columns', label: t('Columns and units') }, { id: 'analysis', label: t('Analysis') }]}
      />
      {table && <TableDialog datasetId={artifact.artifactId} content={{ kind: 'rows' }} onClose={() => setTable(false)} />}
      {error && <Notice tone="error">{error}</Notice>}
      {!info && !error && <p className="empty" role="status">{t('Reading the dataset…')}</p>}
      {/* Both stay mounted so that results and the position in the grid survive a change of tab. */}
      {info && (
        <>
          <div role="tabpanel" id="panel-data" aria-labelledby="tab-data" className="view-body" hidden={tab !== 'data'}>
            <DataGrid artifactId={artifact.artifactId} columns={info.columns} total={info.rows} revision={revision} label={t('Data of {name}', { name: artifact.artifactId })} />
          </div>
          <div role="tabpanel" id="panel-columns" aria-labelledby="tab-columns" className="view-body" hidden={tab !== 'columns'}>
            <MetadataEditor info={info} editable={artifact.type === 'rawDataset'} />
          </div>
          <div role="tabpanel" id="panel-analysis" aria-labelledby="tab-analysis" className="view-body" hidden={tab !== 'analysis'}>
            <AnalysisPanel key={reopen?.seq ?? 0} datasetId={artifact.artifactId} columns={info.columns} reopen={reopen} />
          </div>
        </>
      )}
    </div>
  );
}
