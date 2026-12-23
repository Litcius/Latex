/** What differs between a snapshot and another state. It says what changed, not whether it is right. */
import type { ReactNode } from 'react';
import { t, type MessageKey, msg } from '../../i18n';
import type { DiffFile, DiffLine, DiffValue, ResearchDiff } from '../../platform/types';
import { CAUSES, CHANGES } from './words';

const value = (v: DiffValue | null) => (v ? [v.value, v.uncertainty && `± ${v.uncertainty}`, v.unit].filter(Boolean).join(' ') : '—');
const shown = (v: unknown) => (v === undefined || v === null ? '—' : JSON.stringify(v));

function Lines({ lines }: { lines: DiffLine[] | null | undefined }) {
  if (lines === undefined) return null;
  if (lines === null) return <p className="hint">{t('Not compared line by line: the content is not kept, was altered or is too long.')}</p>;
  return (
    <details>
      <summary>{t('Changed lines: {count}', { count: lines.length })}</summary>
      <pre className="publication-lines mono" tabIndex={0}>{lines.map((l) => `${l.sign} ${l.line}: ${l.text}`).join('\n')}</pre>
    </details>
  );
}

function FileEntry({ file }: { file: DiffFile }) {
  const d = file.detail;
  return (
    <li>
      <code>{file.path}</code> {t(CHANGES[file.change])}
      {file.cause && <p className="hint">{t(CAUSES[file.cause])}</p>}
      {d === null && <p className="hint">{t('Cells not compared: the content is not kept or was altered.')}</p>}
      {d && (
        <>
          <p>{t('Rows: {before} before, {after} after.', { before: d.rowsBefore, after: d.rowsAfter })}
            {d.addedColumns.length > 0 && ` ${t('Added columns: {names}.', { names: d.addedColumns.join(', ') })}`}
            {d.removedColumns.length > 0 && ` ${t('Removed columns: {names}.', { names: d.removedColumns.join(', ') })}`}
          </p>
          {d.examples.length > 0 && (
            <ul>
              {d.examples.map((x) => (
                <li key={`${x.row}:${x.column}`}>{t('Row {row}, {column}: {before} → {after}', { row: x.row, column: x.column, before: x.before ?? '—', after: x.after ?? '—' })}</li>
              ))}
            </ul>
          )}
        </>
      )}
      <Lines lines={file.lines} />
    </li>
  );
}

function Group({ title, count, children }: { title: MessageKey; count: number; children: ReactNode }) {
  if (!count) return null;
  return (
    <section>
      <h4>{t(title)}</h4>
      <ul className="publication-list">{children}</ul>
    </section>
  );
}

const FILE_GROUPS = [
  ['datasets', msg('Data')], ['figures', msg('Figures')], ['tables', msg('Tables')],
  ['manuscript', msg('Manuscript')], ['supplementary', msg('Supporting Information')], ['other', msg('Other files')],
] as const;

export function DiffView({ diff }: { diff: ResearchDiff }) {
  const { results, processing, parameters, claims, environment, dependencies } = diff;
  const software = environment.added.length + environment.removed.length;
  const links = dependencies.added.length + dependencies.removed.length;
  const none = !results.length && !processing.length && !parameters.length && !claims.length && !software && !links
    && FILE_GROUPS.every(([key]) => !diff[key].length);
  if (none) return <p role="status">{t('No difference was found in what is compared.')}</p>;
  return (
    <>
      <p className="hint">{t('This describes what changed, not whether a result is right.')}</p>
      <Group title={msg('Values')} count={results.length}>
        {results.map((r) => (
          <li key={`${r.path}:${r.name}`}>
            <strong>{r.name}</strong>: {value(r.before)} → {value(r.after)}
            {r.difference !== null && ` (${t('difference {value}', { value: r.difference })})`}
            <p className="hint">{t(CAUSES[r.cause])}</p>
          </li>
        ))}
      </Group>
      <Group title={msg('Processing steps')} count={processing.length}>
        {processing.map((p) => (
          <li key={`${p.path}:${p.step ?? ''}`}>
            <code>{p.path}</code>{p.step && ` ${p.step}`} {t(CHANGES[p.change])}
            {p.step ? <p className="hint mono">{shown(p.before)} → {shown(p.after)}</p> : <Lines lines={p.lines} />}
          </li>
        ))}
      </Group>
      <Group title={msg('Methods and parameters')} count={parameters.length}>
        {parameters.map((p) => (
          <li key={p.artifactId}><code>{p.artifactId}</code><p className="hint mono">{shown(p.before)} → {shown(p.after)}</p></li>
        ))}
      </Group>
      {FILE_GROUPS.map(([key, title]) => (
        <Group key={key} title={title} count={diff[key].length}>
          {diff[key].map((f) => <FileEntry key={f.path} file={f} />)}
        </Group>
      ))}
      <Group title={msg('Claims')} count={claims.length}>
        {claims.map((c) => <li key={c.claimId}>{c.quote ?? c.claimId}: {t(CHANGES[c.change])}</li>)}
      </Group>
      <Group title={msg('Software')} count={software}>
        {environment.added.map((s) => <li key={`+${s}`}>{s} {t(CHANGES.added)}</li>)}
        {environment.removed.map((s) => <li key={`-${s}`}>{s} {t(CHANGES.removed)}</li>)}
      </Group>
      <Group title={msg('What depends on what')} count={links}>
        {dependencies.added.map(([a, b]) => <li key={`+${a}>${b}`}>{a} → {b} {t(CHANGES.added)}</li>)}
        {dependencies.removed.map(([a, b]) => <li key={`-${a}>${b}`}>{a} → {b} {t(CHANGES.removed)}</li>)}
      </Group>
    </>
  );
}
