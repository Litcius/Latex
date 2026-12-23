/** The Impact and claims sidebar: what changed results affect, and the review of linked text. */
import { useEffect } from 'react';
import { t, tMessage } from '../../i18n';
import type { ClaimInfo } from '../../platform/types';
import { isLeftover, loadClaims, startLink, useClaims } from '../../state/claims';
import { useResearch } from '../../state/research';
import { Button } from '../../ui/controls';
import { Icon } from '../../ui/icons';
import { ClaimDetail } from './ClaimDetail';
import { ImpactSection } from './ImpactSection';
import { GROUPS, groupOf } from './labels';
import '../research/research.css';
import './claims.css';

function Row({ claim }: { claim: ClaimInfo }) {
  return (
    <li>
      <button type="button" className="claim-row" data-testid="claim-row" onClick={() => useClaims.setState({ selected: claim.claimId })}>
        <span className="claim-quote">{claim.anchor.quote}</span>
        {isLeftover(claim) && <span className="claim-leftover">{t('Left by an undone link? Open to remove it.')}</span>}
        <span className="hint">{claim.evidence.map((e) => e.valueName ?? e.artifactId).join(', ')}</span>
      </button>
    </li>
  );
}

function Body() {
  const { claims, problems, impact, error, selected } = useClaims();
  if (error) {
    return (
      <>
        <p className="banner banner-error" role="alert">{t('Cannot read the claims: {error}', { error: tMessage(error) })}</p>
        <Button onClick={() => void loadClaims()}>{t('Try again')}</Button>
      </>
    );
  }
  const current = claims.find((c) => c.claimId === selected);
  if (current) return <ClaimDetail claim={current} />;
  return (
    <>
      {impact && <ImpactSection report={impact} />}
      <section aria-label={t('Claims')}>
        <h3>{t('Claims')}</h3>
        {claims.length === 0 && <p className="empty">{t('No text is linked to evidence yet. Select a sentence or paragraph, then choose Link to evidence.')}</p>}
        {GROUPS.map((group) => {
          const list = claims.filter((c) => groupOf(c) === group.id);
          if (!list.length) return null;
          return (
            <section key={group.id} aria-label={t(group.title)}>
              <h4><Icon name={group.icon} size={12} /> {t(group.title)} ({list.length})</h4>
              <ul className="claim-list">{list.map((c) => <Row key={c.claimId} claim={c} />)}</ul>
            </section>
          );
        })}
        {problems.length > 0 && (
          <>
            <h4>{t('Problems in the workspace')}</h4>
            <ul className="research-notes">{problems.map((p, i) => <li key={i}><code>{p.path}</code>: {tMessage(p.message)}</li>)}</ul>
          </>
        )}
      </section>
    </>
  );
}

export function ClaimsPanel() {
  const status = useResearch((s) => s.status);
  const granted = status?.workspace?.access === 'granted';
  useEffect(() => {
    if (granted) void loadClaims();
  }, [granted]);
  return (
    <div className="panel">
      <div className="panel-header">
        <h2>{t('Impact and claims')}</h2>
        {granted && <Button tone="quiet" onClick={() => startLink()}>{t('Link to evidence')}</Button>}
        {granted && <Button tone="quiet" onClick={() => void loadClaims()}>{t('Refresh')}</Button>}
      </div>
      <div className="research-body">
        {granted ? <Body /> : <p>{t('Claims and change impact need a research workspace. See the Research artifacts view.')}</p>}
      </div>
    </div>
  );
}
