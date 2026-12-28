import { useState } from 'react';
import { Button, IconButton } from '../../../../src/ui/controls';
import { Icon } from '../../../../src/ui/icons';
import { Dialog } from '../../../../src/ui/Dialog';
import { UpdateSettings } from '../../../../src/update';
import { t } from '../i18n';
import { explain } from '../lib/messages';
import { platform } from '../platform/backend';
import { checkRuntime, forgetRecent, openWorkspace, setPython, useApp } from '../state/app';
import { Preferences } from './Preferences';
import { Notice, Text } from './shared';

function FolderDialog({ create, onClose }: { create: boolean; onClose: () => void }) {
  const [root, setRoot] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const title = create ? t('Create workspace') : t('Open workspace');
  const submit = async () => {
    if (!root.trim() || busy) return;
    setBusy(true);
    if (!(await openWorkspace(root.trim(), create ? { name: name.trim() } : undefined))) setBusy(false);
  };
  return (
    <Dialog
      name="analysis-workspace"
      title={title} onClose={onClose}
      footer={(
        <>
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button tone="primary" disabled={!root.trim() || busy} onClick={() => void submit()}>{create ? t('Create') : t('Open')}</Button>
        </>
      )}
    >
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="field-row">
          <Text label={t('Workspace folder')} value={root} onChange={setRoot} />
          {platform().kind === 'tauri' && <Button onClick={() => void platform().pickDirectory(title).then((p) => p && setRoot(p))}>{t('Browse…')}</Button>}
        </div>
        {create && <Text label={t('Workspace name (optional)')} value={name} onChange={setName} />}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

export function RuntimeNotice() {
  const runtime = useApp((s) => s.runtime);
  if (!runtime || runtime.available) return null;
  return (
    <Notice tone="error">
      <strong>{t('The Python runtime is not available, so data cannot be read or computed.')}</strong>
      <p>{runtime.problem && explain(runtime.problem)}</p>
      <p className="hint">{t('Install the runtime that comes with Litcius Data Analysis, or set the interpreter it should use, then check again.')}</p>
      <div className="row-actions">
        <Button onClick={() => void checkRuntime()}>{t('Check again')}</Button>
        <Button onClick={() => void platform().pickFile(t('Choose the Python interpreter')).then((p) => { if (p) void setPython(p); })}>{t('Choose the Python interpreter')}</Button>
      </div>
    </Notice>
  );
}

export function Welcome() {
  const [dialog, setDialog] = useState<'create' | 'open' | null>(null);
  const recent = useApp((s) => s.recent);
  return (
    <main className="welcome">
      <div className="welcome-inner">
        <header>
          <h1><span>Litcius</span> {t('Data Analysis')}</h1>
          <p className="hint">{t('Import measurements, record how they are processed and analysed, and publish numbers your manuscript can cite.')}</p>
        </header>
        <RuntimeNotice />
        <div className="welcome-columns">
          <section>
            <h2>{t('Start')}</h2>
            <button type="button" className="welcome-action" onClick={() => setDialog('create')}>
              <Icon name="folderPlus" />
              <span><strong>{t('New workspace')}</strong><span className="hint">{t('A folder for data, pipelines and results')}</span></span>
            </button>
            <button type="button" className="welcome-action" onClick={() => setDialog('open')}>
              <Icon name="files" />
              <span><strong>{t('Open a workspace')}</strong><span className="hint">{t('Including a Litcius TeX research folder')}</span></span>
            </button>
          </section>
          <section>
            <h2>{t('Recent')}</h2>
            {recent.length === 0 ? <p className="hint">{t('No recent workspaces')}</p> : (
              <ul className="list">
                {recent.map(({ root, name }) => (
                  <li key={root} className="recent-row">
                    <button type="button" className="list-row recent" onClick={() => void openWorkspace(root)}>
                      <strong className="ellipsis">{name}</strong><span className="ellipsis hint">{root}</span>
                    </button>
                    <IconButton icon="close" label={t('Remove {root} from recent', { root })} onClick={() => void forgetRecent(root)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <footer className="welcome-footer"><Preferences /></footer>
        <UpdateSettings />
      </div>
      {dialog && <FolderDialog create={dialog === 'create'} onClose={() => setDialog(null)} />}
    </main>
  );
}
