import { useEffect } from 'react';
import { LinkDialog } from '../features/claims/LinkDialog';
import { RecoveryDialogs } from '../features/editor';
import { ConflictDialog, ConnectDialog } from '../features/github/project';
import { PublicationDialog } from '../features/publication/PublicationDialog';
import { ReadinessDialog } from '../features/publication/ReadinessDialog';
import { ZoteroCiteDialog } from '../features/zotero/CiteDialog';
import { ZoteroUpdateDialog } from '../features/zotero/UpdateDialog';
import { SiDialog } from '../features/si/SiDialog';
import { ValueChooser } from '../features/research/ValueChooser';
import { setupMonaco } from '../monaco/setup';
import { useUi } from '../state/ui';
import { Button } from '../ui/controls';
import { BuilderHost } from './BuilderHost';
import { StatusBar } from './StatusBar';
import { Toolbar } from './Toolbar';
import { Workspace } from './Workspace';
import { t } from '../i18n';

// Loaded before the first document opens: buffers are Monaco models.
setupMonaco();

export function ProjectDialogs({ dialog }: { dialog: 'githubConnect' | 'syncConflicts' | 'si' | 'publication' | 'readiness' | 'zotero' | 'zoteroUpdate' }) {
  if (dialog === 'zotero') return <ZoteroCiteDialog />;
  if (dialog === 'zoteroUpdate') return <ZoteroUpdateDialog />;
  if (dialog === 'readiness') return <ReadinessDialog />;
  if (dialog === 'publication') return <PublicationDialog />;
  if (dialog === 'si') return <SiDialog />;
  return dialog === 'githubConnect' ? <ConnectDialog /> : <ConflictDialog />;
}

export function ProjectView() {
  const focusMode = useUi((s) => s.focusMode);

  useEffect(() => {
    if (focusMode) void document.documentElement.requestFullscreen?.().catch(() => undefined);
    else if (document.fullscreenElement) void document.exitFullscreen();
  }, [focusMode]);

  return (
    <>
      <div className={`app ${focusMode ? 'is-focus' : ''}`}>
        {!focusMode && <Toolbar />}
        <Workspace />
        {!focusMode && <StatusBar />}
        {focusMode && (
          <Button id="focus-exit" className="focus-exit" onClick={() => useUi.getState().toggleFocusMode()}>{t('Exit writing mode')}</Button>
        )}
      </div>
      <BuilderHost />
      <RecoveryDialogs />
      <ValueChooser />
      <LinkDialog />
    </>
  );
}
