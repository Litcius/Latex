/** Where one artifact comes from and where it is used, as far as the manifests record it. */
import type { ReactNode } from 'react';
import { t, tMessage } from '../../i18n';
import { insertArtifact, insertable } from '../../lib/researchInsert';
import type { ResearchArtifact, ResearchRelated } from '../../platform/types';
import { inspect, useResearch } from '../../state/research';
import { Button } from '../../ui/controls';
import { shortHash, StateBadge, typeLabel } from './labels';

const notRecorded = () => <span className="unrecorded">{t('not recorded')}</span>;

const value = (v: unknown): ReactNode => {
  if (v === null || v === undefined || v === '') return notRecorded();
  return typeof v === 'object' ? <code>{JSON.stringify(v)}</code> : String(v);
};

const hash = (h: string | null) => (h ? <code title={h}>{shortHash(h)}</code> : notRecorded());

function Fields({ entries }: { entries: [string, ReactNode][] }) {
  return (
    <dl className="fields">
      {entries.map(([name, content]) => <div key={name}><dt>{name}</dt><dd>{content}</dd></div>)}
    </dl>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section><h3>{title}</h3>{children}</section>;
}

function Related({ list, none }: { list: ResearchRelated[]; none: string }) {
  if (!list.length) return <p className="hint">{none}</p>;
  return (
    <ul className="artifact-list">
      {list.map((r) => (
        <li key={r.artifactId} className="artifact">
          <Button tone="quiet" onClick={() => inspect(r.artifactId)}>{r.name ?? r.artifactId}</Button>
          <div className="artifact-path">{r.type ? typeLabel(r.type) : t('type not recorded')} · {r.direct ? t('direct') : t('indirect')}</div>
          {r.path && <div className="artifact-path">{r.path}</div>}
          <StateBadge state={r.state} />
        </li>
      ))}
    </ul>
  );
}

/** Upstream artifacts in the order of the chain: what was used directly first. */
const chain = (list: ResearchRelated[]) => [...list].sort((a, b) => Number(b.direct) - Number(a.direct));

const extra = (detail: ResearchArtifact, key: string): unknown =>
  (detail.manifest['generation'] as Record<string, unknown> | undefined)?.[key] ?? detail.manifest[key];

function Detail({ detail }: { detail: ResearchArtifact }) {
  const { generation } = detail;
  const name = detail.name ?? detail.artifactId;
  return (
    <>
      <h3 className="artifact-name">{name}</h3>
      <StateBadge state={detail.state} />
      {detail.reasons.length > 0 && <ul className="artifact-reasons">{detail.reasons.map((r) => <li key={r}>{tMessage(r)}</li>)}</ul>}
      {insertable(detail.path) && <Button aria-label={t('Insert {name}', { name })} onClick={() => void insertArtifact(detail.artifactId)}>{t('Insert')}</Button>}
      <Fields entries={[
        [t('Id'), detail.artifactId], [t('Type'), typeLabel(detail.type)], [t('File'), detail.path],
        [t('Recorded hash'), hash(detail.contentHash.recorded)], [t('Hash now'), hash(detail.contentHash.current)],
        [t('Previous version'), detail.previousOutput ? hash(detail.previousOutput.hash) : notRecorded()],
      ]} />
      <Section title={t('Comes from')}><Related list={chain(detail.upstream)} none={t('No upstream artifact is recorded.')} /></Section>
      <Section title={t('Inputs used and now')}>
        {detail.inputs.length === 0 ? <p className="hint">{t('No input is recorded.')}</p> : (
          <ul className="research-notes">
            {detail.inputs.map((i) => (
              <li key={i.artifactId}>
                <strong>{i.artifactId}</strong>
                <Fields entries={[
                  [t('Used'), hash(i.usedHash)], [t('Now'), hash(i.currentHash)],
                  [t('Since then'), i.changed === null ? notRecorded() : i.changed ? t('changed') : t('unchanged')],
                ]} />
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={t('Configuration and software')}>
        <Fields entries={[
          [t('Generator'), generation?.generator ? `${generation.generator.name} ${generation.generator.version ?? `(${t('version not recorded')})`}` : notRecorded()],
          [t('Software'), value(extra(detail, 'software'))], [t('Parameters'), value(extra(detail, 'parameters'))],
          [t('Configuration'), value(generation?.configuration)], [t('Validation'), value(detail.manifest['validation'])],
        ]} />
      </Section>
      <Section title={t('Units and uncertainty')}>
        {detail.values?.length ? (
          <ul className="research-notes">
            {detail.values.map((v) => (
              <li key={v.name}>
                <code>\{v.name}</code> = {v.value}
                <Fields entries={[[t('Unit'), value(v.unit)], [t('Uncertainty'), value(v.uncertainty)], [t('Samples'), value(v.sampleCount)]]} />
              </li>
            ))}
          </ul>
        ) : <Fields entries={[[t('Unit'), value(extra(detail, 'unit'))], [t('Uncertainty'), value(extra(detail, 'uncertainty'))]]} />}
      </Section>
      <Section title={t('Timestamps')}>
        <Fields entries={[
          [t('Created'), value(detail.manifest['createdAt'])], [t('Modified'), value(detail.manifest['modifiedAt'])],
          [t('Generated'), value(generation?.generatedAt)],
        ]} />
      </Section>
      <Section title={t('Used by')}><Related list={chain(detail.downstream)} none={t('No downstream use is recorded.')} /></Section>
      <details>
        <summary>{t('Whole manifest')}</summary>
        <pre tabIndex={0}>{JSON.stringify(detail.manifest, null, 2)}</pre>
      </details>
    </>
  );
}

export function Provenance() {
  const detail = useResearch((s) => s.detail);
  return (
    <div className="provenance" role="region" aria-label={t('Provenance')}>
      <Button tone="quiet" onClick={() => inspect(null)}>{t('Back to all artifacts')}</Button>
      {detail ? <Detail detail={detail} /> : <p className="empty" role="status">{t('Loading…')}</p>}
    </div>
  );
}
