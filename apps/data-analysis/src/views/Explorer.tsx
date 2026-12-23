import type { Artifact } from '../model';
import { Button } from '../../../../src/ui/controls';
import { msg, t } from '../i18n';
import { select, useApp } from '../state/app';
import { StateBadge } from './shared';

export const METADATA = 'datasetMetadata';
export const isDataset = (a: Artifact) => a.type === 'rawDataset' || a.type === 'processedDataset';
export const isPipeline = (a: Artifact) => a.type === 'analysisConfiguration' && !a.path.endsWith('.plot.json');
export const NEW_PIPELINE = ':new-pipeline';
export const NEW_FIGURE = ':new-figure';
export const NEW_TABLE = ':new-table';
/** A figure that the designer can open: the PDF with its recorded settings. */
export const isFigure = (a: Artifact, all: Artifact[]) => a.type === 'figure' && all.some((b) => b.artifactId === `${a.artifactId}-config`);

/** The settings, data and further formats that belong to a figure are reached through it. */
export const partOfFigure = (a: Pick<Artifact, 'artifactId'>, all: Artifact[]) => all.some((f) => isFigure(f, all) && ['config', 'data', 'svg', 'png', 'pgfplots'].some((s) => a.artifactId === `${f.artifactId}-${s}`));

const GROUPS = [
  { title: msg('Datasets'), match: isDataset, empty: msg('No datasets yet. Import a file to begin.') },
  { title: msg('Pipelines'), match: isPipeline, empty: msg('No pipelines yet.') },
  { title: msg('Figures'), match: isFigure, empty: msg('No figures yet.') },
  {
    title: msg('Results'), empty: msg('Nothing published yet.'),
    match: (a: Artifact, all: Artifact[]) => !isDataset(a) && !isPipeline(a) && a.type !== METADATA && !isFigure(a, all) && !partOfFigure(a, all),
  },
];

export function Explorer({ onImport }: { onImport: () => void }) {
  const status = useApp((s) => s.status)!;
  const selected = useApp((s) => s.selected);
  return (
    <nav className="explorer" aria-label={t('Workspace contents')}>
      <div className="explorer-actions">
        <Button icon="upload" tone="primary" disabled={status.readOnly} onClick={onImport}>{t('Import data')}</Button>
        <Button icon="filePlus" disabled={status.readOnly} onClick={() => select(NEW_PIPELINE)}>{t('New pipeline')}</Button>
        <Button icon="flask" disabled={status.readOnly} onClick={() => select(NEW_FIGURE)}>{t('New figure')}</Button>
      </div>
      {GROUPS.map((group) => {
        const items = status.artifacts.filter((a) => group.match(a, status.artifacts));
        return (
          <section key={group.title} aria-label={t(group.title)}>
            <h2>{t(group.title)}</h2>
            {items.length === 0 ? <p className="hint">{t(group.empty)}</p> : (
              <ul>
                {items.map((a) => (
                  <li key={a.artifactId}>
                    <button type="button" className="explorer-item" aria-current={selected === a.artifactId || undefined} onClick={() => select(a.artifactId)}>
                      <span className="ellipsis">{a.name ?? a.artifactId}</span>
                      <StateBadge state={a.state} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </nav>
  );
}
