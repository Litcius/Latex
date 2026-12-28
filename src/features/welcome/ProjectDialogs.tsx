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
import { t, msg } from '../../i18n';

export const templates = [
  { id: 'blank', name: msg('Blank'), detail: msg('An empty document') },
  { id: 'article', name: msg('Article'), detail: msg('Sections, abstract and bibliography') },
  { id: 'report', name: msg('Report'), detail: msg('Chapters and a table of contents') },
  { id: 'thesis', name: msg('Thesis'), detail: msg('Multi-file book with front matter') },
  { id: 'lecture-notes', name: msg('Lecture notes'), detail: msg('Theorems and examples') },
  { id: 'lab-report', name: msg('Lab report'), detail: msg('Methods, data tables, figures') },
  { id: 'beamer', name: msg('Beamer'), detail: msg('Presentation slides') },
] as const;

const PARENT_KEY = 'litcius.parentDir';
const close = () => useUi.getState().openDialog(null);

function PathField({ id, label, value, onChange, pick }: {
  id: string; label: string; value: string; onChange: (v: string) => void; pick: () => Promise<string | null>;
}) {
  // In HTTP mode there is no native picker: the path is typed directly.
  const native = platform().kind !== 'http';
  return (
    <div className="field-row">
      <label className="field">
        <span>{label}</span>
        <input id={id} value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
      </label>
      {native && <Button id={`${id}-browse`} onClick={() => void pick().then((p) => p && onChange(p))}>{t('Browse…')}</Button>}
    </div>
  );
}

function ProjectDialog({ name, title, action, ready, create, children }: {
  name: 'new-project' | 'import-zip'; title: string; action: string; ready: boolean; create: () => Promise<boolean>; children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      // Opening a project has closed this dialog; another one may be open by now.
      if (await create() && ['newProject', 'importZip'].includes(useUi.getState().dialog ?? '')) close();
    } catch (e) {
      useUi.getState().notify(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      name={name} title={title} onClose={close}
      footer={(
        <>
          <Button id={`dialog-${name}-cancel`} onClick={close}>{t('Cancel')}</Button>
          <Button id={`dialog-${name}-ok`} tone="primary" disabled={!ready || busy} onClick={() => void submit()}>{action}</Button>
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
    <ProjectDialog name="new-project" title={t('New project')} action={t('Create project')} ready={isValidName(name) && parent.trim() !== '' && (!wantsRepo || repoName !== '')} create={create}>
      <label className="field">
        <span>{t('Project name')}</span>
        <input id="new-project-name" data-autofocus value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <PathField
        id="new-project-parent" label={t('Create inside folder')} value={parent} onChange={setParent}
        pick={() => platform().dialogs.pickDirectory(t('Choose where to create the project'))}
      />
      <fieldset className="templates">
        <legend>{t('Template')}</legend>
        {templates.map((item) => (
          <label key={item.id} className={template === item.id ? 'is-selected' : ''}>
            <input type="radio" id={`new-project-template-${item.id}`} name="template" value={item.id} checked={template === item.id} onChange={() => setTemplate(item.id)} />
            <span><strong>{t(item.name)}</strong><span className="hint">{t(item.detail)}</span></span>
          </label>
        ))}
      </fieldset>
      {signedIn && (
        <>
          <label className="check">
            <input id="new-project-github" type="checkbox" checked={github} onChange={(e) => setGithub(e.target.checked)} />
            {t('Create GitHub repository')}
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
      name="import-zip" title={t('Import Overleaf ZIP')} action={t('Import')} create={create}
      ready={zipPath.trim() !== '' && parent.trim() !== '' && isValidName(name)}
    >
      <PathField
        id="import-zip-file" label={t('ZIP file')} value={zipPath} onChange={setZip}
        pick={() => platform().dialogs.pickFile(t('Choose the ZIP file'), [{ name: t('ZIP archive'), extensions: ['zip'] }])}
      />
      <PathField
        id="import-zip-parent" label={t('Create inside folder')} value={parent} onChange={setParent}
        pick={() => platform().dialogs.pickDirectory(t('Choose where to create the project'))}
      />
      <label className="field">
        <span>{t('Project name')}</span>
        <input id="import-zip-name" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
    </ProjectDialog>
  );
}
