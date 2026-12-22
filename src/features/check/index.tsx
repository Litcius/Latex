import { checkProject, type Issue } from '@litcius/latex-model';
import { useCallback, useEffect, useState } from 'react';
import { useDocuments } from '../../state/documents';
import { revealSource } from '../../state/editor';
import { useProject } from '../../state/project';
import { filePaths, sourceTexts } from '../../state/sources';
import { IconButton } from '../../ui/controls';
import { Icon } from '../../ui/icons';

interface Located extends Issue { line: number }

async function runChecks(): Promise<Located[]> {
  const texts = await sourceTexts(['tex', 'sty', 'cls', 'bib']);
  return checkProject(texts, { assets: filePaths(useProject.getState().tree) }).map((issue) => ({
    ...issue,
    line: (texts.get(issue.path) ?? '').slice(0, issue.from).split('\n').length,
  }));
}

export function CheckPanel() {
  const tree = useProject((s) => s.tree);
  const [issues, setIssues] = useState<Located[] | null>(null);
  const run = useCallback(() => void runChecks().then(setIssues), []);
  // Re-check after saves as well as when files appear or disappear.
  const revisions = useDocuments((s) => s.docs.map((d) => d.rev ?? '').join());
  useEffect(run, [run, tree, revisions]);

  return (
    <div className="panel">
      <div className="panel-header">
        <h3>References check</h3>
        <IconButton icon="history" label="Check again" onClick={run} />
      </div>
      <p className="hint panel-note">Looks for missing references, citations and files without compiling.</p>
      <ul className="list">
        {issues?.map((issue, i) => (
          <li key={i}>
            <button
              type="button" className={`list-row problem problem-${issue.severity}`}
              onClick={() => void revealSource(issue.path, issue.line)}
            >
              <Icon name={issue.severity} size={14} />
              <span className="problem-text">
                <span>{issue.message}</span>
                <span className="list-meta">{issue.path}:{issue.line}</span>
              </span>
            </button>
          </li>
        ))}
        {issues?.length === 0 && <li className="empty">No problems found.</li>}
      </ul>
    </div>
  );
}
