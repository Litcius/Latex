import { useEffect, useRef, useState } from 'react';
import type { SyncState, SyncStatus } from '../../platform/types';
import { startSignIn } from '../../state/github';
import { setSyncConfig, syncNow, useSync } from '../../state/sync';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { GithubLink } from './Link';
import { TimingFields } from './TimingFields';

export const stateLabels: Record<SyncState, string> = {
  disconnected: 'Not on GitHub',
  idle: 'Synced',
  pending: 'Changes to upload',
  syncing: 'Syncing…',
  offline: 'Offline, saved locally',
  authRequired: 'GitHub sign-in needed',
  conflict: 'Sync conflict',
  paused: 'Sync paused',
  error: 'Sync failed',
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
        <p>This project is only on this computer.</p>
        <Button onClick={() => open('githubConnect')}>Connect to GitHub…</Button>
      </>
    );
  }
  return (
    <>
      <p><strong>{stateLabels[status.state]}</strong>{status.branch && <span className="hint"> on {status.branch}</span>}</p>
      {status.message && <p className="hint">{status.message}</p>}
      {status.repoUrl && <GithubLink url={status.repoUrl} label="Open repository" />}
      <dl className="sync-facts">
        <dt>Commits to upload</dt><dd>{status.ahead}</dd>
        <dt>Last synced</dt><dd>{status.lastSyncedAt ? new Date(status.lastSyncedAt).toLocaleString() : 'Never'}</dd>
      </dl>
      {status.skipped.length > 0 && (
        <div>
          <p className="status-warning">Too large for GitHub and not uploaded:</p>
          <ul>{status.skipped.map((path) => <li key={path} className="mono">{path}</li>)}</ul>
        </div>
      )}
      {status.state === 'conflict' && <Button tone="primary" onClick={() => open('syncConflicts')}>Resolve conflicts…</Button>}
      {status.state === 'authRequired' && (
        <Button
          tone="primary"
          onClick={() => {
            open('settings');
            void startSignIn();
          }}
        >
          Sign in…
        </Button>
      )}
      <div className="row-actions">
        <Button disabled={status.state === 'syncing'} onClick={() => void syncNow()}>Sync now</Button>
        {config && (
          <Button onClick={() => void setSyncConfig({ auto: !config.auto })}>
            {config.auto ? 'Pause auto-sync' : 'Resume auto-sync'}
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
        data-testid="sync-state" onClick={() => setOpen(!open)}
      >
        {connecting ? 'Connecting to GitHub…' : stateLabels[status.state]}
        {!connecting && status.ahead > 0 && ` (${status.ahead})`}
      </button>
      {open && (
        <div className="sync-popover stack" role="dialog" aria-label="GitHub sync">
          <Details status={status} close={close} />
        </div>
      )}
    </div>
  );
}
