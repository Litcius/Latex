/** What changed results affect: values, figures and tables, and their places in the manuscript. */
import { msg, type MessageKey, t } from '../../i18n';
import type { ImpactReport } from '../../platform/types';
import { revealSource } from '../../state/editor';
import { inspect, useResearch } from '../../state/research';
import { StateBadge } from '../research/labels';
import { amount } from './labels';

type Affected = ImpactReport['artifacts'][number];

const KINDS: Record<ImpactReport['occurrences'][number]['kind'], MessageKey> = {
  input: msg('included file'), figure: msg('figure'), macro: msg('value'), caption: msg('value in a caption'), reference: msg('reference'),
};

function Values({ artifact }: { artifact: Affected }) {
  // with no earlier generation there is nothing to set beside the current values
  const changed = artifact.previous.available ? artifact.values.filter((v) => v.changed !== false) : [];
  if (!changed.length) return null;
  return (
    <ul className="research-notes">
      {changed.map((v) => (
        <li key={v.name}>
          <strong>{v.name}</strong>
          <div>{t('Before')}: {amount(v.previous, v.previousUncertainty, v.unit) || t('not available')}</div>
          <div>{t('Now')}: {amount(v.current, v.currentUncertainty, v.unit) || t('not available')}</div>
        </li>
      ))}
    </ul>
  );
}

function Item({ artifact, report }: { artifact: Affected; report: ImpactReport }) {
  const places = report.occurrences.filter((o) => o.artifactId === artifact.artifactId);
  const name = artifact.name ?? artifact.artifactId;
  return (
    <li className="artifact" data-testid={`impact-${artifact.artifactId}`}>
      <button type="button" className="claim-place artifact-name" onClick={() => inspect(artifact.artifactId)}>{name}</button>
      <StateBadge state={artifact.state} />
      <p className="hint">
        {artifact.contentChanged === null ? t('Whether the file changed is unknown.')
          : artifact.contentChanged ? t('The file changed.') : t('The file is the same.')}
      </p>
      {!artifact.previous.available && (
        <p className="hint">
          {artifact.previous.reason === 'notKept'
            ? t('The previous generation was not kept, so there is nothing to compare with.')
            : t('The previous generation cannot be read, so there is nothing to compare with.')}
        </p>
      )}
      <Values artifact={artifact} />
      {places.length > 0 && (
        <ul className="research-notes" aria-label={t('Places in the manuscript using {name}', { name })}>
          {places.map((p, i) => (
            <li key={i}>
              <button type="button" className="claim-place" disabled={!p.projectFile} onClick={() => p.projectFile && void revealSource(p.projectFile, p.line)}>
                {t(KINDS[p.kind])}: {p.file}:{p.line}{p.section ? ` (${p.section})` : ''}
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function ImpactSection({ report }: { report: ImpactReport }) {
  const status = useResearch((s) => s.status);
  return (
    <section aria-label={t('Changed results')}>
      <h3>{t('Changed results')}</h3>
      {report.artifacts.length === 0 && <p className="empty">{t('No artifact has changed.')}</p>}
      <ul className="artifact-list">{report.artifacts.map((a) => <Item key={a.artifactId} artifact={a} report={report} />)}</ul>
      {report.artifacts.length > 0 && report.occurrences.length === 0 && <p className="hint">{t('The manuscript does not use any of them by name.')}</p>}
      {status?.publicationPending && <p className="banner banner-warning">{t('Results are being published. Builds wait until that is finished.')}</p>}
    </section>
  );
}
