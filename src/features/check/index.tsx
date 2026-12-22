import { checkProject, type Issue, type QuickFix, quickFix } from '@litcius/latex-model';
import { useCallback, useEffect, useState } from 'react';
import { useDocuments } from '../../state/documents';
import { revealSource } from '../../state/editor';
import { useProject } from '../../state/project';
import { filePaths, sourceTexts } from '../../state/sources';
import { editFile } from '../../lib/editFiles';
import { Button, IconButton } from '../../ui/controls';
import { Icon } from '../../ui/icons';
import { t, tMessage } from '../../i18n';

interface Located extends Issue { line: number; fix: QuickFix | null }

async function runChecks(): Promise<Located[]> {
  const texts = await sourceTexts(['tex', 'sty', 'cls', 'bib']);
  return checkProject(texts, { assets: filePaths(useProject.getState().tree) }).map((issue) => ({
    ...issue,
    line: (texts.get(issue.path) ?? '').slice(0, issue.from).split('\n').length,
    fix: quickFix(issue, texts),
  }));
}

/** Recomputed against the buffer as it is now, so a stale list cannot damage the file. */
async function applyFix(issue: Located): Promise<void> {
  const current = (await runChecks()).find((i) => i.code === issue.code && i.path === issue.path && i.message === issue.message);
  if (current?.fix) await editFile(current.fix.path, () => current.fix!.edits);
}

export function CheckPanel() {
  const tree = useProject((s) => s.tree);
  const [issues, setIssues] = useState<Located[] | null>(null);
  const run = useCallback(() => void runChecks().then(setIssues), []);
  // Re-check after saves as well as when files appear or disappear.
  const revisions = useDocuments((s) => s.docs.map((d) => `${d.rev ?? ''}.${d.tick}`).join());
  useEffect(run, [run, tree, revisions]);

  return (
    <div className="panel">
      <div className="panel-header">
        <h2>{t('References check')}</h2>
        <IconButton icon="history" label={t('Check again')} onClick={run} />
      </div>
      <p className="hint panel-note">{t('Looks for missing references, citations and files without compiling.')}</p>
      <ul className="list">
        {issues?.map((issue, i) => (
          <li key={i}>
            <button
              type="button" className={`list-row problem problem-${issue.severity}`}
              onClick={() => void revealSource(issue.path, issue.line)}
            >
              <Icon name={issue.severity} size={14} />
              <span className="problem-text">
                <span>{tMessage(issue.message)}</span>
                <span className="list-meta">{issue.path}:{issue.line}</span>
              </span>
            </button>
            {issue.fix && (
              <Button className="quick-fix" onClick={() => void applyFix(issue).then(run)}>{tMessage(issue.fix.title)}</Button>
            )}
          </li>
        ))}
        {issues?.length === 0 && <li className="empty">{t('No problems found.')}</li>}
      </ul>
    </div>
  );
}
