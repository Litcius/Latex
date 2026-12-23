/** One claim: the passage and its evidence side by side, and what the user may do about it. */
import { t, tMessage } from '../../i18n';
import type { ClaimInfo, FilePlace } from '../../platform/types';
import { isLeftover, markReviewed, relinkAt, removeClaim, startLink, useClaims } from '../../state/claims';
import { revealSource } from '../../state/editor';
import { inspect } from '../../state/research';
import { Button } from '../../ui/controls';
import { seenAmount, UNRESOLVED } from './labels';

const show = (place: FilePlace) => {
  if (place.projectFile) void revealSource(place.projectFile, place.line);
};

function Places({ claim }: { claim: ClaimInfo }) {
  const { markers = [], candidates = [], reason } = claim.anchor;
  return (
    <section aria-label={t('Recover the link')}>
      <h3>{t('Recover the link')}</h3>
      <p>{reason && t(UNRESOLVED[reason])}</p>
      <p className="hint">{t('A link is never moved by guesswork. Choose where it belongs.')}</p>
      {markers.length > 0 && (
        <>
          <h4>{t('Markers that remain')}</h4>
          <ul className="research-notes">
            {markers.map((m) => (
              <li key={`${m.file}:${m.line}`}>
                <button type="button" className="claim-place" disabled={!m.projectFile} onClick={() => show(m)}>{m.file}:{m.line}</button>
              </li>
            ))}
          </ul>
        </>
      )}
      <h4>{t('Where the quoted text stands now')}</h4>
      {candidates.length === 0 && <p className="hint">{t('The quoted text was not found. Select the text in the editor, then link the selection.')}</p>}
      <ul className="research-notes">
        {candidates.map((c) => (
          <li key={`${c.file}:${c.line}`} className="claim-candidate">
            <button type="button" className="claim-place" disabled={!c.projectFile} onClick={() => show(c)}>{c.file}:{c.line}</button>
            {c.projectFile && <Button aria-label={t('Link here: {place}', { place: `${c.file}:${c.line}` })} onClick={() => void relinkAt(claim, c.projectFile!, c.line)}>{t('Link here')}</Button>}
          </li>
        ))}
      </ul>
      <Button onClick={() => startLink(undefined, claim.claimId)}>{t('Link the selected text instead')}</Button>
    </section>
  );
}

function Leftover({ claim }: { claim: ClaimInfo }) {
  const undone = useClaims((s) => s.made.includes(claim.claimId));
  return (
    <div className="banner banner-warning" role="status">
      <p>
        {undone
          ? t('This link was undone. Its record is still saved, because undo only reaches the text.')
          : t('Both markers are gone and the claim was never reviewed. This is what an undone link leaves behind.')}
      </p>
      <Button tone="primary" onClick={() => void removeClaim(claim)}>{t('Remove the leftover record')}</Button>
      <p className="hint">{t('If you meant to keep the link, redo, or restore it below.')}</p>
    </div>
  );
}

export function ClaimDetail({ claim }: { claim: ClaimInfo }) {
  const { anchor } = claim;
  const resolved = anchor.status === 'resolved';
  // the backend refuses to record a review over conflicting evidence
  const reviewable = resolved && claim.stateHash !== null && !['reviewed', 'unchanged', 'evidenceConflict'].includes(claim.state);
  return (
    <section className="claim-detail" aria-label={t('Claim')}>
      <Button tone="quiet" onClick={() => useClaims.setState({ selected: null })}>{t('Back to all claims')}</Button>
      <blockquote>{anchor.quote}</blockquote>
      {claim.note && <p className="hint">{claim.note}</p>}
      {resolved && anchor.projectPath && (
        <button type="button" className="claim-place" onClick={() => void revealSource(anchor.projectPath!, anchor.line ?? 1)}>
          {t('Show in manuscript: {place}', { place: `${anchor.path}:${anchor.line}` })}
        </button>
      )}
      {isLeftover(claim) && <Leftover claim={claim} />}
      {!resolved && <Places claim={claim} />}
      {/* the lost link is explained above */}
      {claim.reasons.length > 0 && <ul className="artifact-reasons">{claim.reasons.filter((r) => !r.startsWith('the link to the text is ')).map((r) => <li key={r}>{tMessage(r)}</li>)}</ul>}
      <h3>{t('Evidence')}</h3>
      {claim.evidence.map((e) => (
        <div key={`${e.artifactId}:${e.valueName ?? ''}`} className="claim-evidence">
          <button type="button" className="claim-place" onClick={() => inspect(e.artifactId)}>{e.artifactId}{e.valueName ? ` \u2013 ${e.valueName}` : ''}</button>
          <dl>
            <dt>{claim.reviewedAt ? t('At the last review') : t('When linked')}</dt>
            <dd>{seenAmount(e.previous) || t('not recorded')}</dd>
            <dt>{t('Now')}</dt>
            <dd>{e.current ? seenAmount(e.current) : t('not available')}</dd>
          </dl>
        </div>
      ))}
      {claim.reviewedAt && (
        <p role="status">{t('Last reviewed: {time}', { time: new Date(claim.reviewedAt).toLocaleString() })}</p>
      )}
      {claim.state === 'evidenceConflict' && (
        <p className="hint">{t('It can be marked as reviewed once the conflict in the evidence is resolved.')}</p>
      )}
      <div className="row-actions">
        {reviewable && <Button tone="primary" onClick={() => void markReviewed(claim)}>{t('Mark as reviewed')}</Button>}
        {!isLeftover(claim) && <Button tone="quiet" onClick={() => void removeClaim(claim)}>{t('Remove link')}</Button>}
      </div>
    </section>
  );
}
