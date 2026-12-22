import { type ReactNode, useState } from 'react';
import { basename, isValidName } from '../../lib/paths';
import { errorMessage } from '../../platform/backend';
import { backend, platform } from '../../platform/platform';
import { useGithub } from '../../state/github';
import { openProject } from '../../state/project';
import { connectRepository } from '../../state/sync';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { RepositoryFields, repositoryName } from '../github';

export const templates = [
  { id: 'blank', name: 'Blank', detail: 'An empty document' },
  { id: 'article', name: 'Article', detail: 'Sections, abstract and bibliography' },
  { id: 'report', name: 'Report', detail: 'Chapters and a table of contents' },
  { id: 'thesis', name: 'Thesis', detail: 'Multi-file book with front matter' },
  { id: 'lecture-notes', name: 'Lecture notes', detail: 'Theorems and examples' },
  { id: 'lab-report', name: 'Lab report', detail: 'Methods, data tables, figures' },
  { id: 'beamer', name: 'Beamer', detail: 'Presentation slides' },
] as const;

const PARENT_KEY = 'litcius.parentDir';
const close = () => useUi.getState().openDialog(null);

function PathField({ label, value, onChange, pick }: {
  label: string; value: string; onChange: (v: string) => void; pick: () => Promise<string | null>;
}) {
  // In HTTP mode there is no native picker: the path is typed directly.
  const native = platform().kind !== 'http';
  return (
    <div className="field-row">
      <label className="field">
        <span>{label}</span>
        <input value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
      </label>
      {native && <Button onClick={() => void pick().then((p) => p && onChange(p))}>Browse…</Button>}
    </div>
  );
}

function ProjectDialog({ title, action, ready, create, children }: {
  title: string; action: string; ready: boolean; create: () => Promise<boolean>; children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      if (await create()) close();
    } catch (e) {
      useUi.getState().notify(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={title} onClose={close}
      footer={(
        <>
          <Button onClick={close}>Cancel</Button>
          <Button tone="primary" disabled={!ready || busy} onClick={() => void submit()}>{action}</Button>
        </>
      )}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {children}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

export function NewProjectDialog() {
  const [name, setName] = useState('');
  const [parent, setParent] = useState(localStorage.getItem(PARENT_KEY) ?? '');
  const [template, setTemplate] = useState('article');
  const signedIn = useGithub((s) => s.auth?.account != null);
  const [github, setGithub] = useState(true);
  const [repo, setRepo] = useState<string | null>(null);
  const [isPrivate, setPrivate] = useState(true);
  const repoName = repo ?? repositoryName(name);
  const wantsRepo = signedIn && github;

  const create = async () => {
    localStorage.setItem(PARENT_KEY, parent);
    const created = await openProject(() => backend().call('projectCreate', { parent, name, template }));
    // After this dialog has closed: a failure reopens as "Connect to GitHub" with a retry.
    if (created && wantsRepo) {
      setTimeout(() => void connectRepository(repoName, isPrivate).then((ok) => {
        if (!ok) useUi.getState().openDialog('githubConnect');
      }), 0);
    }
    return created;
  };
  return (
    <ProjectDialog title="New project" action="Create project" ready={isValidName(name) && parent.trim() !== '' && (!wantsRepo || repoName !== '')} create={create}>
      <label className="field">
        <span>Project name</span>
        <input data-autofocus value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <PathField
        label="Create inside folder" value={parent} onChange={setParent}
        pick={() => platform().dialogs.pickDirectory('Choose where to create the project')}
      />
      <fieldset className="templates">
        <legend>Template</legend>
        {templates.map((t) => (
          <label key={t.id} className={template === t.id ? 'is-selected' : ''}>
            <input type="radio" name="template" value={t.id} checked={template === t.id} onChange={() => setTemplate(t.id)} />
            <span><strong>{t.name}</strong><span className="hint">{t.detail}</span></span>
          </label>
        ))}
      </fieldset>
      {signedIn && (
        <>
          <label className="check">
            <input type="checkbox" checked={github} onChange={(e) => setGithub(e.target.checked)} />
            Create GitHub repository
          </label>
          {github && <RepositoryFields name={repoName} onName={setRepo} isPrivate={isPrivate} onPrivate={setPrivate} />}
        </>
      )}
    </ProjectDialog>
  );
}

export function ImportZipDialog() {
  const [zipPath, setZipPath] = useState('');
  const [parent, setParent] = useState(localStorage.getItem(PARENT_KEY) ?? '');
  const [name, setName] = useState('');
  const setZip = (path: string) => {
    setZipPath(path);
    setName((n) => n || basename(path.replace(/\\/g, '/')).replace(/\.zip$/i, ''));
  };
  const create = async () => {
    localStorage.setItem(PARENT_KEY, parent);
    return openProject(() => backend().call('projectImportZip', { zipPath, parent, name }));
  };
  return (
    <ProjectDialog
      title="Import Overleaf ZIP" action="Import" create={create}
      ready={zipPath.trim() !== '' && parent.trim() !== '' && isValidName(name)}
    >
      <PathField
        label="ZIP file" value={zipPath} onChange={setZip}
        pick={() => platform().dialogs.pickFile('Choose the ZIP file', [{ name: 'ZIP archive', extensions: ['zip'] }])}
      />
      <PathField
        label="Create inside folder" value={parent} onChange={setParent}
        pick={() => platform().dialogs.pickDirectory('Choose where to create the project')}
      />
      <label className="field">
        <span>Project name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
    </ProjectDialog>
  );
}
