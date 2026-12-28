import { useEffect, useRef, useState } from 'react';
import type { SyncState, SyncStatus } from '../../platform/types';
import { startSignIn } from '../../state/github';
import { setSyncConfig, syncNow, useSync } from '../../state/sync';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { GithubLink } from './Link';
import { TimingFields } from './TimingFields';
import { t, msg, type MessageKey } from '../../i18n';

export const stateLabels: Record<SyncState, MessageKey> = {
  disconnected: msg('Not on GitHub'),
  idle: msg('Synced'),
  pending: msg('Changes to upload'),
  syncing: msg('Syncing…'),
  offline: msg('Offline, saved locally'),
  authRequired: msg('GitHub sign-in needed'),
  conflict: msg('Sync conflict'),
  paused: msg('Sync paused'),
  error: msg('Sync failed'),
};

const tone = (state: SyncState): string =>
  state === 'conflict' || state === 'error' ? 'status-error'
    : state === 'offline' || state === 'authRequired' || state === 'paused' ? 'status-warning' : '';

function Details({ status, close }: { status: SyncStatus; close: () => void }) {
  const config = useSync((s) => s.config);
  const openDialog = useUi((s) => s.openDialog);
  const open = (dialog: 'githubConnect' | 'syncConflicts' | 'settings') => {
    close();
    openDialog(dialog);
  };
  if (status.state === 'disconnected') {
    return (
      <>
        <p>{t('This project is only on this computer.')}</p>
        <Button onClick={() => open('githubConnect')}>{t('Connect to GitHub…')}</Button>
      </>
    );
  }
  return (
    <>
      <p><strong>{t(stateLabels[status.state])}</strong>{status.branch && <span className="hint"> {t('on {branch}', { branch: status.branch })}</span>}</p>
      {status.message && <p className="hint">{status.message}</p>}
      {status.repoUrl && <GithubLink url={status.repoUrl} label={t('Open repository')} />}
      <dl className="sync-facts">
        <dt>{t('Commits to upload')}</dt><dd>{status.ahead}</dd>
        <dt>{t('Last synced')}</dt><dd>{status.lastSyncedAt ? new Date(status.lastSyncedAt).toLocaleString() : t('Never')}</dd>
      </dl>
      {status.skipped.length > 0 && (
        <div>
          <p className="status-warning">{t('Too large for GitHub and not uploaded:')}</p>
          <ul>{status.skipped.map((path) => <li key={path} className="mono">{path}</li>)}</ul>
        </div>
      )}
      {status.state === 'conflict' && <Button tone="primary" onClick={() => open('syncConflicts')}>{t('Resolve conflicts…')}</Button>}
      {status.state === 'authRequired' && (
        <Button
          tone="primary"
          onClick={() => {
            open('settings');
            void startSignIn();
          }}
        >
          {t('Sign in…')}
        </Button>
      )}
      <div className="row-actions">
        <Button disabled={status.state === 'syncing'} onClick={() => void syncNow()}>{t('Sync now')}</Button>
        {config && (
          <Button onClick={() => void setSyncConfig({ auto: !config.auto })}>
            {config.auto ? t('Pause auto-sync') : t('Resume auto-sync')}
          </Button>
        )}
      </div>
      {config && <TimingFields config={config} />}
    </>
  );
}

/** Status bar entry for GitHub sync, opening a small panel with the details. */
export function SyncStatusItem() {
  const status = useSync((s) => s.status);
  const connecting = useSync((s) => s.connecting);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', outside);
    root.current?.querySelector<HTMLElement>('.sync-popover button')?.focus();
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);

  if (!status) return null;
  const close = () => setOpen(false);
  return (
    <div
      ref={root} className="sync-item"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        e.stopPropagation();
        close();
        toggle.current?.focus();
      }}
    >
      <button
        ref={toggle} type="button" className={tone(status.state)} aria-haspopup="dialog" aria-expanded={open}
        id="status-sync" data-testid="sync-state" onClick={() => setOpen(!open)}
      >
        {connecting ? t('Connecting to GitHub…') : t(stateLabels[status.state])}
        {!connecting && status.ahead > 0 && ` (${status.ahead})`}
      </button>
      {open && (
        <div className="sync-popover stack" role="dialog" aria-label={t('GitHub sync')}>
          <Details status={status} close={close} />
        </div>
      )}
    </div>
  );
}
