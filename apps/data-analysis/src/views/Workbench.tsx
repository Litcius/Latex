import { useState } from 'react';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { tMessage } from '../../../../src/i18n';
import { Button, IconButton } from '../../../../src/ui/controls';
import { Dialog } from '../../../../src/ui/Dialog';
import { t } from '../i18n';
import { explain } from '../lib/messages';
import { cancel, closeWorkspace, IMPACT, PUBLICATION, recover, refresh, regenerate, select, useApp } from '../state/app';
import { DatasetView } from './DatasetView';
import { Explorer, isDataset, isFigure, isPipeline, NEW_FIGURE, NEW_PIPELINE } from './Explorer';
import { FigureDesigner } from './FigureDesigner';
import { Impact } from './Impact';
import { ImportWizard } from './ImportWizard';
import { LogPanel } from './LogPanel';
import { PipelineEditor } from './PipelineEditor';
import { Preferences } from './Preferences';
import { Publication } from './Publication';
import { ResultView } from './ResultView';
import { Notice } from './shared';
import { RuntimeNotice } from './Welcome';

const workspaceName = (status: { name: string | null; root: string }) => status.name || status.root.split(/[\\/]/).filter(Boolean).pop() || status.root;

function Main({ onImport }: { onImport: (update?: string) => void }) {
  const selected = useApp((s) => s.selected);
  const all = useApp((s) => s.status!.artifacts);
  const artifact = useApp((s) => s.status!.artifacts.find((a) => a.artifactId === s.selected));
  if (selected === NEW_PIPELINE) return <PipelineEditor key={selected} artifactId={selected} />;
  if (selected === IMPACT) return <Impact />;
  if (selected === PUBLICATION) return <Publication />;
  if (selected === NEW_FIGURE) return <FigureDesigner key={selected} />;
  if (!artifact) return <Overview onImport={() => onImport()} />;
  if (isDataset(artifact)) return <DatasetView key={artifact.artifactId} artifact={artifact} onNewVersion={() => onImport(artifact.artifactId)} />;
  if (isPipeline(artifact)) return <PipelineEditor key={artifact.artifactId} artifactId={artifact.artifactId} />;
  if (isFigure(artifact, all)) return <FigureDesigner key={artifact.artifactId} artifact={artifact} />;
  return <ResultView key={artifact.artifactId} artifact={artifact} />;
}

function Overview({ onImport }: { onImport: () => void }) {
  const status = useApp((s) => s.status)!;
  return (
    <div className="view">
      <h2>{workspaceName(status)}</h2>
      {status.artifacts.length === 0 ? (
        <>
          <p className="hint">{t('This workspace is empty. Import a measurement file to begin.')}</p>
          <p><Button tone="primary" icon="upload" disabled={status.readOnly} onClick={onImport}>{t('Import data')}</Button></p>
        </>
      ) : <p className="hint">{t('Select a dataset, pipeline or result on the left.')}</p>}
      {status.problems.map((p) => <Notice key={p.path + p.message} tone="warning">{p.path}: {tMessage(p.message)}</Notice>)}
    </div>
  );
}

function RegenerationReport() {
  const result = useApp((s) => s.regenerated);
  if (!result || (!result.failed.length && !result.skipped.length)) return null;
  const close = () => useApp.setState({ regenerated: null });
  return (
    <Dialog name="analysis-regenerated" title={t('Not everything was regenerated')} onClose={close} footer={<Button tone="primary" onClick={close}>{t('Close')}</Button>}>
      <p>{t('{count} artifacts were regenerated.', { count: result.regenerated.length })}</p>
      {result.failed.map((f) => (
        <Notice key={f.artifactId} tone="error">
          <strong className="mono">{f.artifactId}</strong><p>{explain(f.error)}</p><p>{t('The files of the last successful run are kept.')}</p>
        </Notice>
      ))}
      {result.skipped.map((s) => <Notice key={s.artifactId} tone="info"><strong className="mono">{s.artifactId}</strong><p>{s.reason}</p></Notice>)}
    </Dialog>
  );
}

function StatusBar() {
  const operations = useApp((s) => s.operations);
  const artifacts = useApp((s) => s.status!.artifacts);
  const stale = artifacts.filter((a) => a.state !== 'current' && a.state !== 'frozen' && a.state !== 'unknown').length;
  return (
    <footer className="status-bar">
      <span role="status">{stale ? t('{n} artifacts need attention', { n: stale }) : t('Everything is current')}</span>
      <span className="toolbar-spacer" />
      {operations.map((o) => (
        <span key={o.requestId} className="operation">
          <span role="status">{o.label}{o.cancelling ? ` – ${t('cancelling…')}` : o.progress?.stage ? ` – ${o.progress.stage}` : ''}</span>
          <progress aria-label={o.label} {...(o.progress?.total ? { value: o.progress.done ?? 0, max: o.progress.total } : {})} />
          <button type="button" className="btn" disabled={o.cancelling} onClick={() => void cancel(o.requestId)}>{t('Cancel {name}', { name: o.label })}</button>
        </span>
      ))}
    </footer>
  );
}

export function Workbench() {
  const status = useApp((s) => s.status)!;
  const busy = useApp((s) => s.operations.length > 0);
  const [importing, setImporting] = useState<{ update?: string } | null>(null);
  const [showLog, setShowLog] = useState(true);
  const stale = status.artifacts.some((a) => a.regenerable && a.state !== 'current');
  const open = (update?: string) => setImporting({ update });
  return (
    <div className="app">
      <header className="toolbar">
        <IconButton icon="home" label={t('Close workspace and return to the start screen')} onClick={() => void closeWorkspace()} />
        <h1 className="project-name ellipsis">{workspaceName(status)}</h1>
        <span className="title-path ellipsis" title={status.root}>{status.root}</span>
        {status.readOnly && <span className="badge">{t('Read only')}</span>}
        <span className="toolbar-spacer" />
        <Button icon="history" disabled={busy || status.readOnly || !stale} onClick={() => void regenerate()}>{t('Regenerate all')}</Button>
        <Button icon="outline" onClick={() => { useApp.setState({ impactOf: null }); void select(IMPACT); }}>{t('Impact')}</Button>
        <Button icon="check" onClick={() => void select(PUBLICATION)}>{t('Before submitting')}</Button>
        <Button icon="search" onClick={() => void refresh()}>{t('Check for changes')}</Button>
        <IconButton icon="panelBottom" label={t('Toggle log panel')} pressed={showLog} onClick={() => setShowLog((v) => !v)} />
        <Preferences />
      </header>
      <RuntimeNotice />
      {status.publicationPending && (
        <Notice tone="warning">
          {t('An earlier publication was interrupted.')} <Button onClick={() => void recover()}>{t('Recover')}</Button>
        </Notice>
      )}
      <main className="workspace">
        <Group orientation="horizontal">
          <Panel defaultSize="22%" minSize="180px" maxSize="45%">
            <Explorer onImport={() => open()} />
          </Panel>
          <Separator className="separator" aria-label={t('Resize explorer')} />
          <Panel minSize="40%">
            <Group orientation="vertical">
              <Panel minSize="30%">
                <div className="main">
                  <Main onImport={open} />
                </div>
              </Panel>
              {showLog && <Separator className="separator separator-row" aria-label={t('Resize log panel')} />}
              {showLog && <Panel defaultSize="18%" minSize="60px"><LogPanel /></Panel>}
            </Group>
          </Panel>
        </Group>
      </main>
      <StatusBar />
      {importing && <ImportWizard update={importing.update} onClose={() => setImporting(null)} />}
      <RegenerationReport />
    </div>
  );
}
