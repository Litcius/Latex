import { useState } from 'react';
import { useGithub } from '../../state/github';
import { useProject } from '../../state/project';
import { connectRepository, useSync } from '../../state/sync';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { Account } from './Account';
import { repositoryName } from './names';
import { RepositoryFields } from './RepositoryFields';

const close = () => useUi.getState().openDialog(null);

export function ConnectDialog() {
  const info = useProject((s) => s.info);
  const signedIn = useGithub((s) => s.auth?.account != null);
  const { connecting, connectError } = useSync();
  const [name, setName] = useState(() => repositoryName(info?.name ?? ''));
  const [isPrivate, setPrivate] = useState(true);
  const ready = signedIn && name.trim() !== '' && !connecting;

  const submit = async () => {
    if (!ready) return;
    if (await connectRepository(name.trim(), isPrivate)) {
      close();
      useUi.getState().notify('The project is now on GitHub.');
    }
  };

  return (
    <Dialog
      title="Connect to GitHub" onClose={close}
      footer={(
        <>
          <Button onClick={close}>{connectError ? 'Keep it local' : 'Cancel'}</Button>
          <Button tone="primary" disabled={!ready} onClick={() => void submit()}>
            {connecting ? 'Uploading…' : connectError ? 'Try again' : 'Create repository and upload'}
          </Button>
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
        <p>
          The whole project folder <span className="mono">{info?.root}</span> will be uploaded to a new repository in your
          account. Build output is left out. Your local files stay where they are.
        </p>
        {connectError && (
          <p className="field-error" role="alert">The project is safe on this computer, but GitHub failed: {connectError}</p>
        )}
        {!signedIn && <Account />}
        <RepositoryFields name={name} onName={setName} isPrivate={isPrivate} onPrivate={setPrivate} />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
