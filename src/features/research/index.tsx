/** The Research Artifacts sidebar: the workspace's artifacts, and the provenance of one. */
import { showClaims } from '../../state/claims';
import { useState } from 'react';
import { t, tMessage } from '../../i18n';
import { insertArtifact, insertable } from '../../lib/researchInsert';
import type { ResearchArtifactSummary, ResearchStatus } from '../../platform/types';
import { provenanceAtCursor } from '../../state/provenance';
import { allowWorkspace, createWorkspace, inspect, loadResearch, setAccess, useResearch, isInterrupted, recoverPublications } from '../../state/research';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { ARTIFACT_DRAG } from './dragType';
import { Provenance } from './Provenance';
import { byType, COPY_STATES, StateBadge, typeLabel } from './labels';
import './research.css';

function Row({ artifact }: { artifact: ResearchArtifactSummary }) {
  const name = artifact.name ?? artifact.artifactId;
  const canInsert = insertable(artifact.path);
  return (
    <li
      className="artifact" data-testid={`artifact-${artifact.artifactId}`} draggable={canInsert}
      onDragStart={(e) => {
        e.dataTransfer.setData(ARTIFACT_DRAG, artifact.artifactId);
        e.dataTransfer.setData('text/plain', '');
        e.dataTransfer.effectAllowed = 'copy';
      }}
    >
      <div className="artifact-name">{name}</div>
      <div className="artifact-path">{artifact.path}</div>
      <StateBadge state={artifact.state} />
      {artifact.reasons.length > 0 && (
        <ul className="artifact-reasons">{artifact.reasons.map((r) => <li key={r}>{tMessage(r)}</li>)}</ul>
      )}
      <div className="row-actions">
        {canInsert && <Button aria-label={t('Insert {name}', { name })} onClick={() => void insertArtifact(artifact.artifactId)}>{t('Insert')}</Button>}
        <Button tone="quiet" aria-label={t('Provenance of {name}', { name })} onClick={() => inspect(artifact.artifactId)}>{t('Provenance')}</Button>
      </div>
    </li>
  );
}

function List({ status }: { status: ResearchStatus }) {
  const [query, setQuery] = useState('');
  const lastRefresh = useResearch((s) => s.lastRefresh);
  const wanted = query.trim().toLowerCase();
  const shown = status.artifacts.filter((a) => `${a.name ?? ''} ${a.artifactId} ${a.path}`.toLowerCase().includes(wanted));
  const types = [...new Set(shown.map((a) => a.type))].sort(byType);
  return (
    <>
      {status.publicationPending && !isInterrupted(status) && (
        <p className="banner banner-warning" role="status">{t('Results are being published. Builds wait until that is finished.')}</p>
      )}
      {status.artifacts.some((a) => a.state !== 'current' && a.state !== 'frozen') && (
        <p className="banner" role="status">
          {t('Some results are not current.')} <Button tone="quiet" onClick={() => showClaims()}>{t('See what it affects')}</Button>
        </p>
      )}
      {isInterrupted(status) && (
        <div className="banner banner-warning" role="status">
          <p>{t('A publication was interrupted. Builds wait until it is recovered.')}</p>
          <Button onClick={() => void recoverPublications()}>{t('Recover…')}</Button>
        </div>
      )}
      <Button onClick={() => useUi.getState().openDialog('si')}>{t('Supporting Information…')}</Button>
      <Button onClick={() => useUi.getState().openDialog('publication')}>{t('Publication snapshots…')}</Button>
      <Button onClick={() => useUi.getState().openDialog('readiness')}>{t('Check before submitting…')}</Button>
      <input type="search" className="research-search" aria-label={t('Search artifacts')} placeholder={t('Search artifacts')} value={query} onChange={(e) => setQuery(e.target.value)} />
      <p className="hint">{t('Drag an artifact into the editor, or use Insert to put it at the cursor.')}</p>
      {types.map((type) => (
        <section key={type}>
          <h3>{typeLabel(type)}</h3>
          <ul className="artifact-list" aria-label={typeLabel(type)}>
            {shown.filter((a) => a.type === type).map((a) => <Row key={a.artifactId} artifact={a} />)}
          </ul>
        </section>
      ))}
      {status.artifacts.length === 0 && <p className="empty">{t('This workspace has no artifacts yet. An artifact is listed once a manifest for it is in results/manifests.')}</p>}
      {status.artifacts.length > 0 && shown.length === 0 && <p className="empty">{t('No artifact matches the search.')}</p>}
      {status.links.length > 0 && (
        <section>
          <h3>{t('Linked copies')}</h3>
          <ul className="research-notes">
            {status.links.map((l) => <li key={l.path}><code>{l.path}</code>: {t(COPY_STATES[l.state])}</li>)}
          </ul>
        </section>
      )}
      {lastRefresh && (lastRefresh.updated.length > 0 || lastRefresh.skipped.length > 0) && (
        <section data-testid="last-refresh">
          <h3>{t('Last build')}</h3>
          <ul className="research-notes">
            {lastRefresh.updated.map((p) => <li key={p}>{t('Updated: {path}', { path: p })}</li>)}
            {lastRefresh.skipped.map((s) => <li key={s.path}>{t('Skipped: {path}. {reason}', { path: s.path, reason: tMessage(s.reason) })}</li>)}
          </ul>
        </section>
      )}
      {status.problems.length > 0 && (
        <section>
          <h3>{t('Problems in the workspace')}</h3>
          <ul className="research-notes">
            {status.problems.map((p, i) => <li key={i}>{p.path && <><code>{p.path}</code>: </>}{tMessage(p.message)}</li>)}
          </ul>
        </section>
      )}
    </>
  );
}

function Body() {
  const { status, error, selected, found } = useResearch();
  if (error) {
    return (
      <>
        <p className="banner banner-error" role="alert">{t('Cannot read the research workspace: {error}', { error: tMessage(error) })}</p>
        <Button onClick={() => void loadResearch()}>{t('Try again')}</Button>
      </>
    );
  }
  if (!status) return <p className="empty" role="status">{t('Loading…')}</p>;
  if (!status.workspace) {
    return (
      <>
        <p>{t('This folder is not a research workspace. Nothing in it has been changed.')}</p>
        <p className="hint">{t('A workspace records where figures, tables and numbers come from, so they can be inserted and kept up to date.')}</p>
        <Button onClick={() => void createWorkspace()}>{t('Make this folder a research workspace…')}</Button>
      </>
    );
  }
  const { workspace } = status;
  if (workspace.access === 'required') {
    return (
      <>
        <p>{t('A workspace was found in a parent folder. It is not read until you allow it.')}</p>
        <p><code className="research-root">{workspace.root}</code></p>
        <Button tone="primary" onClick={() => void allowWorkspace(workspace.root)}>{t('Review access…')}</Button>
      </>
    );
  }
  if (selected) return <Provenance />;
  return (
    <>
      {found?.length === 0 && <p className="banner" role="status">{t('No artifact is linked here.')}</p>}
      {found && found.length > 1 && (
        <section className="research-found" role="status">
          <h3>{t('Artifacts linked here')}</h3>
          {found.map((id) => <Button key={id} onClick={() => inspect(id)}>{status.artifacts.find((a) => a.artifactId === id)?.name ?? id}</Button>)}
        </section>
      )}
      <List status={status} />
      {workspace.relation === 'parent' && (
        <div className="research-access">
          <p className="hint">{t('Using the workspace in {root}', { root: workspace.root })}</p>
          <Button tone="quiet" onClick={() => void setAccess(workspace.root, false)}>{t('Withdraw access')}</Button>
        </div>
      )}
    </>
  );
}

export function ResearchPanel() {
  const granted = useResearch((s) => s.status?.workspace?.access === 'granted');
  return (
    <div className="panel">
      <div className="panel-header">
        <h2>{t('Research artifacts')}</h2>
        {granted && <Button tone="quiet" onClick={() => void provenanceAtCursor()}>{t('At cursor')}</Button>}
        {granted && <Button tone="quiet" onClick={() => void loadResearch()}>{t('Refresh')}</Button>}
      </div>
      <div className="research-body"><Body /></div>
    </div>
  );
}
