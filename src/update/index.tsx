import { msg, t, type MessageKey } from '../i18n';
import { useSettings } from '../state/settings';
import { Button, IconButton } from '../ui/controls';
import {
  cancelUpdate, checkNow, dismissNotice, openPage, type Reason, skipVersion, type Update, updateNow, useUpdates, VERSION,
} from './store';
import './update.css';

const reasons: Record<Reason, MessageKey> = {
  off: msg('Update checks are turned off in this build or environment.'),
  offline: msg('GitHub could not be reached. Check the network connection and try again.'),
  service: msg('GitHub did not give the list of releases. Try again later.'),
  reply: msg('The list of releases could not be read. Try again later.'),
  unsigned: msg('This release has no signed update for this installation.'),
  signature: msg('The download did not pass the signature check and was not installed.'),
  install: msg('The update could not be installed.'),
  invalid: msg('The update could not be installed.'),
  cancelled: msg('The download was cancelled.'),
};

/** What can be done about a newer version, the same in the notice and in the settings. */
function Actions({ found, ids }: { found: Update; ids: string }) {
  const { installable, phase, progress, problem } = useUpdates();
  if (phase === 'downloading') {
    const done = progress?.total ? Math.floor((progress.received * 100) / progress.total) : null;
    return (
      <>
        <progress aria-label={t('Downloading the update')} max={100} value={done ?? undefined} />
        {done !== null && <span className="hint">{done}%</span>}
        <Button id={`${ids}-cancel`} tone="quiet" onClick={cancelUpdate}>{t('Cancel')}</Button>
      </>
    );
  }
  if (phase === 'installing') return <span className="hint">{t('Installing…')}</span>;
  const page = !installable || problem !== null;
  return (
    <>
      {problem && <span className="update-problem">{'blocked' in problem ? problem.blocked : t(reasons[problem.reason])}</span>}
      {installable && <Button id={`${ids}-now`} tone="primary" onClick={() => void updateNow(found)}>{t('Update now')}</Button>}
      {page && <Button id={`${ids}-page`} tone="quiet" onClick={() => openPage(found)}>{t('Open download page')}</Button>}
      {!page && <Button id={`${ids}-notes`} tone="quiet" onClick={() => openPage(found)}>{t('Release notes')}</Button>}
    </>
  );
}

/** A line above the work, never over it. */
export function UpdateNotice() {
  useSettings((s) => s.language);
  const found = useUpdates((s) => (s.dismissed ? null : s.found));
  const busy = useUpdates((s) => s.phase !== 'idle');
  return (
    <div role="status" className="update-status">
      {found && (
        <div id="update-notice" className="update-notice">
          <span title={found.date}>{t('{version} is available', { version: found.version })}</span>
          <Actions found={found} ids="update" />
          {!busy && (
            <>
              <Button id="update-skip" tone="quiet" onClick={() => skipVersion(found)}>{t('Skip this version')}</Button>
              <span className="update-end"><IconButton id="update-dismiss" icon="close" label={t('Dismiss update notice')} onClick={dismissNotice} /></span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function UpdateSettings() {
  const enabled = useSettings((s) => s.checkUpdates);
  const update = useSettings((s) => s.update);
  const manual = useUpdates((s) => s.manual);
  const found = useUpdates((s) => s.found);
  return (
    <section className="update-settings" aria-label={t('Updates')}>
      <label className="check">
        <input id="settings-check-updates" type="checkbox" checked={enabled} onChange={(e) => update({ checkUpdates: e.target.checked })} />
        {t('Check for updates automatically')}
      </label>
      <p className="hint">{t('Asks GitHub at most once a day. Nothing about you or your work is sent, and nothing is downloaded until you ask.')}</p>
      <p className="update-row">
        <span>{t('Version {version}', { version: VERSION })}</span>
        <Button id="settings-update-check" disabled={manual === 'checking'} onClick={() => void checkNow()}>{t('Check now')}</Button>
      </p>
      <div role="status">
        {manual === 'checking' && <p className="hint">{t('Checking for updates…')}</p>}
        {manual === 'done' && !found && <p className="hint">{t('No newer version for this computer.')}</p>}
        {manual === 'done' && found && (
          <p className="update-row">
            <span>{t('{version} is available', { version: found.version })}</span>
            <Actions found={found} ids="settings-update" />
          </p>
        )}
        {manual !== 'idle' && manual !== 'checking' && manual !== 'done' && <p className="hint">{t(reasons[manual])}</p>}
      </div>
    </section>
  );
}
