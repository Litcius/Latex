import { useEffect, useState } from 'react';
import { labelFor } from '../../commands/keybindings';
import { commandList } from '../../commands/registry';
import { basename } from '../../lib/paths';
import { errorMessage } from '../../platform/backend';
import { backend, platform } from '../../platform/platform';
import { useGithub } from '../../state/github';
import { loadRecents, openProject, useProject } from '../../state/project';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Icon, type IconName } from '../../ui/icons';
import { Account } from '../github';
import { ImportZipDialog, NewProjectDialog } from './ProjectDialogs';
import { TexNeeded } from '../build';
import { t } from '../../i18n';

export async function openFolder(): Promise<void> {
  try {
    const root = await platform().dialogs.pickDirectory(t('Open a project folder'));
    if (root) await openProject(() => backend().call('projectOpen', { root }));
  } catch (e) {
    useUi.getState().notify(t('Cannot open the folder: {error}', { error: errorMessage(e) }), 'error');
  }
}

/** Quiet and collapsed unless asked for: the app is complete without an account. */
function GithubSection() {
  const signedIn = useGithub((s) => s.auth?.account != null);
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="welcome-github" aria-label={t('GitHub account')}>
      {signedIn || expanded ? <Account /> : (
        <Button id="welcome-github" tone="quiet" aria-expanded={false} onClick={() => setExpanded(true)}>{t('Sync with GitHub (optional)…')}</Button>
      )}
    </section>
  );
}

function Action({ id, icon, title, detail, onClick }: { id: string; icon: IconName; title: string; detail: string; onClick: () => void }) {
  return (
    <button id={id} type="button" className="welcome-action" onClick={onClick}>
      <Icon name={icon} size={20} />
      <span><strong>{title}</strong><span className="hint">{detail}</span></span>
    </button>
  );
}

export function Welcome() {
  const recents = useProject((s) => s.recents);
  const busy = useProject((s) => s.busy);
  const open = useUi((s) => s.openDialog);
  useEffect(() => void loadRecents(), []);
  const palette = commandList.find((c) => c.id === 'go.palette')!;
  return (
    <main className="welcome">
      <div className="welcome-inner" aria-busy={busy}>
        <header>
          <h1>Litcius <span>TeX</span></h1>
          <p className="hint">{t('LaTeX writing and typesetting on your own computer. No account or network needed.')}</p>
        </header>
        <TexNeeded />
        <div className="welcome-columns">
          <section aria-labelledby="start">
            <h2 id="start">{t('Start')}</h2>
            <Action id="welcome-new" icon="filePlus" title={t('New project')} detail={t('From a template')} onClick={() => open('newProject')} />
            <Action id="welcome-open" icon="files" title={t('Open folder')} detail={t('Any folder with .tex files')} onClick={() => void openFolder()} />
            <Action id="welcome-import" icon="archive" title={t('Import Overleaf ZIP')} detail={t('Unpack a downloaded project')} onClick={() => open('importZip')} />
          </section>
          <section aria-labelledby="recent">
            <h2 id="recent">{t('Recent')}</h2>
            <ul className="list">
              {recents.map((r, index) => (
                <li key={r.root}>
                  <button
                    id={`welcome-recent-${index}`} type="button" className="list-row recent"
                    onClick={() => void openProject(() => backend().call('projectOpen', { root: r.root }))}
                  >
                    <strong className="ellipsis">{r.name || basename(r.root)}</strong>
                    <span className="hint ellipsis">{r.root}</span>
                  </button>
                </li>
              ))}
              {recents.length === 0 && <li className="hint">{t('Projects you open appear here.')}</li>}
            </ul>
          </section>
        </div>
        <GithubSection />
        <footer className="welcome-footer">
          <Button id="welcome-settings" tone="quiet" icon="gear" onClick={() => open('settings')}>{t('Settings')}</Button>
          <Button id="welcome-toolchain" tone="quiet" icon="info" onClick={() => open('toolchain')}>{t('Check TeX installation')}</Button>
          <Button id="welcome-report" tone="quiet" icon="warning" onClick={() => open('report')}>{t('Report a problem')}</Button>
          <span className="hint"><kbd>{labelFor(palette)}</kbd>{' '}{t('all commands')}</span>
        </footer>
      </div>
    </main>
  );
}

export { ImportZipDialog, NewProjectDialog };
