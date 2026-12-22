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

export async function openFolder(): Promise<void> {
  try {
    const root = await platform().dialogs.pickDirectory('Open a project folder');
    if (root) await openProject(() => backend().call('projectOpen', { root }));
  } catch (e) {
    useUi.getState().notify(`Cannot open the folder: ${errorMessage(e)}`, 'error');
  }
}

/** Quiet and collapsed unless asked for: the app is complete without an account. */
function GithubSection() {
  const signedIn = useGithub((s) => s.auth?.account != null);
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="welcome-github" aria-label="GitHub account">
      {signedIn || expanded ? <Account /> : (
        <Button tone="quiet" aria-expanded={false} onClick={() => setExpanded(true)}>Sync with GitHub (optional)…</Button>
      )}
    </section>
  );
}

function Action({ icon, title, detail, onClick }: { icon: IconName; title: string; detail: string; onClick: () => void }) {
  return (
    <button type="button" className="welcome-action" onClick={onClick}>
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
          <p className="hint">LaTeX writing and typesetting on your own computer. No account or network needed.</p>
        </header>
        <div className="welcome-columns">
          <section aria-labelledby="start">
            <h3 id="start">Start</h3>
            <Action icon="filePlus" title="New project" detail="From a template" onClick={() => open('newProject')} />
            <Action icon="files" title="Open folder" detail="Any folder with .tex files" onClick={() => void openFolder()} />
            <Action icon="archive" title="Import Overleaf ZIP" detail="Unpack a downloaded project" onClick={() => open('importZip')} />
          </section>
          <section aria-labelledby="recent">
            <h3 id="recent">Recent</h3>
            <ul className="list">
              {recents.map((r) => (
                <li key={r.root}>
                  <button
                    type="button" className="list-row recent"
                    onClick={() => void openProject(() => backend().call('projectOpen', { root: r.root }))}
                  >
                    <strong className="ellipsis">{r.name || basename(r.root)}</strong>
                    <span className="hint ellipsis">{r.root}</span>
                  </button>
                </li>
              ))}
              {recents.length === 0 && <li className="hint">Projects you open appear here.</li>}
            </ul>
          </section>
        </div>
        <GithubSection />
        <footer className="welcome-footer">
          <Button tone="quiet" icon="gear" onClick={() => open('settings')}>Settings</Button>
          <Button tone="quiet" icon="info" onClick={() => open('toolchain')}>Check TeX installation</Button>
          <span className="hint"><kbd>{labelFor(palette)}</kbd> all commands</span>
        </footer>
      </div>
    </main>
  );
}

export { ImportZipDialog, NewProjectDialog };
