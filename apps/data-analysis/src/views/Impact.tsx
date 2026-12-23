/**
 * What a change reaches: the artifacts built on it, their values before and now, and where the
 * manuscript writes them. Only what the dependency graph and the text say; nothing is guessed.
 */
import { useEffect, useState } from 'react';
import { Button } from '../../../../src/ui/controls';
import { msg, t, type MessageKey } from '../i18n';
import { explain } from '../lib/messages';
import { show } from '../lib/values';
import type { ImpactReport, ImpactValue } from '../platform/types';
import { call, select, useApp } from '../state/app';
import { partOfFigure } from './Explorer';
import { Notice, StateBadge } from './shared';

const PLACES: Record<ImpactReport['occurrences'][number]['kind'], MessageKey> = {
  input: msg('Included file'), figure: msg('Figure'), macro: msg('Value in the text'), caption: msg('Value in a caption'), reference: msg('Cross-reference'),
};
const CLAIMS: Partial<Record<ImpactReport['claims'][number]['state'], MessageKey>> = {
  reviewRequired: msg('Review needed'), evidenceMissing: msg('Evidence missing'), evidenceConflict: msg('Evidence in conflict'),
  automaticallyUpdated: msg('Regenerated; linked values are the same'),
};

/** Shortened for reading; the digits as recorded are in the tooltip. */
const rounded = (text: string) => (Number.isFinite(Number(text)) ? show(Number(text)) : text);
function Value({ value, uncertainty, unit }: { value?: string; uncertainty?: string; unit?: string }) {
  if (value === undefined) return '—';
  return <span title={uncertainty ? `${value} ± ${uncertainty}` : value}>{rounded(value)}{uncertainty ? ` ± ${rounded(uncertainty)}` : ''}{unit ? ` ${unit}` : ''}</span>;
}

function change(v: ImpactValue): string {
  if (v.changed === false) return t('Same');
  if (v.difference !== undefined) return `${show(v.difference)}${v.relativeDifference === undefined ? '' : ` (${show(v.relativeDifference * 100)} %)`}`;
  return v.changed ? t('Changed') : '—';
}

function Artifact({ artifact, places }: { artifact: ImpactReport['artifacts'][number]; places: ImpactReport['occurrences'] }) {
  const { previous } = artifact;
  return (
    <section className="impact-artifact" aria-label={artifact.name ?? artifact.artifactId}>
      <div className="view-head">
        <h3><button type="button" className="link" onClick={() => void select(artifact.artifactId)}>{artifact.name ?? artifact.artifactId}</button></h3>
        <StateBadge state={artifact.state} />
        <span className="hint mono ellipsis">{artifact.path}</span>
      </div>
      {artifact.state !== 'current' && <p>{t('Not regenerated yet: what is shown as current is the output of the last run.')}</p>}
      <p>
        {artifact.contentChanged === null ? t('Whether the file changed is not known.') : artifact.contentChanged ? t('The file is different from the previous generation.') : t('The file is the same as in the previous generation.')}
      </p>
      {!previous.available && (
        <Notice tone="info">
          {previous.reason === 'notKept'
            ? t('The previous generation was not kept, so there are no previous values to compare.')
            : t('The previous generation cannot be read, so there are no previous values to compare.')}
        </Notice>
      )}
      {artifact.values.length > 0 && (
        <div className="table-scroll" tabIndex={0} role="group" aria-label={t('Values of {name}', { name: artifact.artifactId })}>
          <table className="table">
            <thead><tr><th>{t('Quantity')}</th><th>{t('Previous')}</th><th>{t('Current')}</th><th>{t('Difference')}</th></tr></thead>
            <tbody>
              {artifact.values.map((v) => (
                <tr key={`${v.kind}-${v.name}`}>
                  <th scope="row" className="mono">{v.name}</th>
                  <td><Value value={v.previous} uncertainty={v.previousUncertainty} unit={v.unit} /></td>
                  <td><Value value={v.current} uncertainty={v.currentUncertainty} unit={v.unit} /></td>
                  <td>{change(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {places.length > 0 && (
        <ul className="places" aria-label={t('Places in the manuscript using {name}', { name: artifact.artifactId })}>
          {places.map((p, i) => (
            <li key={i}><span className="mono">{p.file}:{p.line}</span> {p.section && <span className="hint">{p.section}</span>} {t(PLACES[p.kind])} <code>{p.text}</code></li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Impact() {
  const changed = useApp((s) => s.impactOf);
  const revision = useApp((s) => s.revision);
  const all = useApp((s) => s.status!.artifacts);
  const [report, setReport] = useState<ImpactReport | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setProblem(null);
    call('analysisImpact', changed ? { changed } : {}).then(
      (r) => live && setReport(r),
      (e: unknown) => live && setProblem(explain(e)),
    );
    return () => { live = false; };
  }, [changed, revision]);
  const claims = report?.claims.filter((c) => CLAIMS[c.state]) ?? [];
  return (
    <div className="view">
      <div className="view-head">
        <h2>{t('What the change affects')}</h2>
        <span className="toolbar-spacer" />
        <Button onClick={() => void select(null)}>{t('Close')}</Button>
      </div>
      {problem && <Notice tone="error">{problem}</Notice>}
      {!report && !problem && <p className="empty" role="status">{t('Reading what depends on the change…')}</p>}
      {report && (
        <div className="view-body impact" tabIndex={0} role="region" aria-label={t('Impact report')}>
          {report.artifacts.length === 0 && <p>{t('Nothing has changed that other results depend on.')}</p>}
          <p className="hint">{t('Places are found from what the manuscript includes and cites. Text that only paraphrases a number is not found. Nothing is rewritten.')}</p>
          {/* a figure's settings and data are listed only if the manuscript itself uses them */}
          {report.artifacts.filter((a) => !partOfFigure(a, all) || report.occurrences.some((o) => o.artifactId === a.artifactId)).map((a) => <Artifact key={a.artifactId} artifact={a} places={report.occurrences.filter((o) => o.artifactId === a.artifactId)} />)}
          {report.artifacts.length > 0 && report.occurrences.length === 0 && <p>{t('No place in a manuscript of this workspace uses them.')}</p>}
          {claims.length > 0 && (
            <section aria-label={t('Linked claims')}>
              <h3>{t('Linked claims')}</h3>
              <ul className="places">
                {claims.map((c) => (
                  <li key={c.claimId}><strong>{t(CLAIMS[c.state]!)}</strong> <span className="mono">{c.anchor.path}{c.anchor.line ? `:${c.anchor.line}` : ''}</span> <q>{c.anchor.quote}</q></li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
