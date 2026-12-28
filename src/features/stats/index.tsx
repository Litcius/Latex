import { checkProject, type ProjectStats, projectStats } from '@litcius/latex-model';
import { useMemo, useState } from 'react';
import { rootPath } from '../../lib/builderApply';
import { useSources } from '../../lib/useSources';
import { useDocuments } from '../../state/documents';
import { useProject } from '../../state/project';
import { filePaths } from '../../state/sources';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import './stats.css';
import { t, msg, type MessageKey } from '../../i18n';

const columns: [keyof ProjectStats['total'], MessageKey][] = [
  ['words', msg('Words')], ['characters', msg('Characters')], ['equations', msg('Equations')],
  ['figures', msg('Figures')], ['tables', msg('Tables')], ['citations', msg('Citations')],
];

export function StatsDialog() {
  const texts = useSources('tex ltx sty cls bib');
  const active = useDocuments((s) => s.docs.find((d) => d.id === s.activeId)?.path);
  const tree = useProject((s) => s.tree);
  const [chosen, setChosen] = useState<string | null>(null);
  const root = chosen ?? rootPath() ?? active ?? '';
  const stats = useMemo(() => (texts ? projectStats(texts, root) : null), [texts, root]);
  const warnings = useMemo(() => {
    if (!texts || !stats) return 0;
    const members = new Set(stats.files.map((f) => f.path));
    return checkProject(texts, { assets: filePaths(tree) }).filter((i) => i.severity !== 'info' && members.has(i.path)).length;
  }, [texts, stats, tree]);
  const close = () => useUi.getState().openDialog(null);
  const roots = [...(texts?.keys() ?? [])].filter((p) => /\.(tex|ltx)$/i.test(p)).sort();

  return (
    <Dialog name="stats" title={t('Document statistics')} onClose={close} footer={<Button id="dialog-stats-ok" tone="primary" onClick={close}>{t('Done')}</Button>}>
      <label className="field">
        <span>{t('Document (with everything it includes)')}</span>
        <select value={root} onChange={(e) => setChosen(e.target.value)}>
          {roots.map((p) => <option key={p}>{p}</option>)}
        </select>
      </label>
      {stats ? (
        <>
          <dl className="stats-totals">
            {columns.map(([key, label]) => (
              <div key={key}><dt>{t(label)}</dt><dd data-testid={`stat-${key}`}>{stats.total[key].toLocaleString()}</dd></div>
            ))}
            <div><dt>{t('Warnings')}</dt><dd data-testid="stat-warnings">{warnings}</dd></div>
          </dl>
          <table className="table">
            <thead><tr><th>{t('File')}</th>{columns.map(([key, label]) => <th key={key}>{t(label)}</th>)}</tr></thead>
            <tbody>
              {stats.files.map((f) => <tr key={f.path}><td>{f.path}</td>{columns.map(([key]) => <td key={key}>{f[key].toLocaleString()}</td>)}</tr>)}
            </tbody>
          </table>
          <p className="hint">{t('Counts are estimates from the source: generated text and macros of your own are not expanded.')}</p>
        </>
      ) : <p className="empty">{t('Counting…')}</p>}
    </Dialog>
  );
}
