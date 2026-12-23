/** "Check before submitting": what researchValidate finds, each leading to where it can be looked at. */
import { useEffect, useState } from 'react';
import { msg, type MessageKey, t, tMessage } from '../../i18n';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { ReadinessReport } from '../../platform/types';
import { showClaims } from '../../state/claims';
import { saveAll } from '../../state/documents';
import { revealSource } from '../../state/editor';
import { projectId } from '../../state/project';
import { inspect } from '../../state/research';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import './publication.css';

type Issue = ReadinessReport['issues'][number];

const GROUPS: [Issue['severity'], MessageKey][] = [
  ['error', msg('Errors')], ['warning', msg('Warnings')], ['info', msg('Information')],
];
/** These carry the artifact and the reasons; the message is put together here. */
const STATES: Record<string, MessageKey> = {
  missing: msg('A result file is missing'),
  stale: msg('A result is out of date'),
  failed: msg('A computation failed'),
  processing: msg('A result is still being computed'),
  changedByHand: msg('A result file was changed by hand'),
  inconsistentGeneration: msg('Files of one publication do not belong together'),
  unverified: msg('A result cannot be verified'),
};
const NOT_CHECKED: Record<string, MessageKey> = {
  compilation: msg('whether the document compiles'),
  'unit consistency beyond missing units': msg('whether units agree (only missing units are found)'),
  'scientific correctness': msg('whether anything is scientifically right'),
};

function words(issue: Issue): string {
  const state = STATES[issue.code];
  if (state && issue.artifactId) {
    const reasons = issue.message.slice(issue.artifactId.length + 2).split('; ').filter(Boolean).map((r) => tMessage(r));
    return `${t(state)}: ${issue.artifactId}. ${reasons.join('; ')}`;
  }
  if (issue.code === 'claim' && issue.claimId) return t('A linked claim needs a look.');
  return tMessage(issue.message);
}

/** Where an issue can be looked at, if anywhere. */
function place(issue: Issue): { label: string; go: () => void } | null {
  const { projectFile, line, claimId, artifactId, code } = issue;
  const ui = useUi.getState();
  const leave = (go: () => void) => () => {
    ui.openDialog(null);
    go();
  };
  if (projectFile) return { label: t('Go to {place}', { place: `${projectFile}:${line ?? 1}` }), go: leave(() => void revealSource(projectFile, line ?? 1)) };
  if (claimId) return { label: t('Show the claim'), go: leave(() => showClaims(claimId)) };
  if (artifactId) return { label: t('Show the artifact'), go: leave(() => inspect(artifactId)) };
  if (code === 'interrupted') return { label: t('Show research artifacts'), go: leave(() => ui.setLayout({ sidebar: true, sidebarView: 'research' })) };
  if (code === 'supplementGap' || code === 'noSupplement') return { label: t('Open Supporting Information'), go: () => ui.openDialog('si') };
  if (code === 'snapshot') return { label: t('Open publication snapshots'), go: () => ui.openDialog('publication') };
  return null;
}

export function ReadinessDialog() {
  const [report, setReport] = useState<ReadinessReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => useUi.getState().openDialog(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      // the check reads the files, so what is on screen is saved first
      if (!(await saveAll())) throw new Error(t('Resolve unsaved files before checking.'));
      setReport(await backend().call('researchValidate', { projectId: projectId() }));
    } catch (e) {
      setError(tMessage(errorMessage(e)));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => void run(), []);
  const last = report?.lastReproducibilityCheck;

  return (
    <Dialog
      size="large" title={t('Check before submitting')} onClose={close}
      footer={(
        <>
          <Button onClick={close}>{t('Close')}</Button>
          <Button tone="primary" disabled={busy} onClick={() => void run()}>{t('Check again')}</Button>
        </>
      )}
    >
      <p className="hint">{t('This reads the files and records. It saves open files first and compiles nothing.')}</p>
      {error && <p className="banner banner-error" role="alert">{error}</p>}
      {busy && <p className="empty" role="status">{t('Checking…')}</p>}
      {report && !busy && (
        <>
          <p role="status"><strong>{report.ready ? t('No error was found. That does not mean the work is right.') : t('Errors were found.')}</strong></p>
          {GROUPS.map(([severity, title]) => {
            const issues = report.issues.filter((i) => i.severity === severity);
            return issues.length > 0 && (
              <section key={severity} aria-label={t(title)}>
                <h3>{t(title)} ({issues.length})</h3>
                <ul className="publication-list">
                  {issues.map((issue, i) => {
                    const at = place(issue);
                    return (
                      <li key={i}>
                        {words(issue)}
                        {issue.file && !issue.projectFile && <span className="hint"> {t('In {file}, outside this project.', { file: `${issue.file}:${issue.line ?? 1}` })}</span>}
                        {at && <> <Button tone="quiet" onClick={at.go}>{at.label}</Button></>}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          <h3>{t('Not checked')}</h3>
          <ul className="publication-list">{report.notChecked.map((n) => <li key={n}>{NOT_CHECKED[n] ? t(NOT_CHECKED[n]!) : n}</li>)}</ul>
          <p className="hint">{last
            ? t('Last reproducibility check (run in Data Analysis): {time}, {result}', { time: new Date(last.at).toLocaleString(), result: last.classification ?? '—' })
            : t('No reproducibility check is recorded. It is run in Data Analysis.')}
          </p>
        </>
      )}
    </Dialog>
  );
}
