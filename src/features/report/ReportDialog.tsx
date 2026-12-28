/** "Report a problem": shows the whole report to edit, copy or save. Nothing is sent. */
import { useEffect, useState } from 'react';
import { version } from '../../../package.json';
import { buildReport } from '../../lib/report';
import { errorMessage } from '../../platform/backend';
import { backend, platform } from '../../platform/platform';
import { useBuild } from '../../state/build';
import { useProject } from '../../state/project';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { t } from '../../i18n';
import './report.css';

export function ReportDialog() {
  const [text, setText] = useState<string | null>(null);
  const close = () => useUi.getState().openDialog(null);
  const notify = useUi.getState().notify;

  useEffect(() => {
    const { result, log, problem } = useBuild.getState();
    const input = {
      version, userAgent: navigator.userAgent, lastError: useUi.getState().lastError,
      buildProblem: problem, build: result, log: result?.log ?? log, root: useProject.getState().info?.root ?? null,
    };
    void backend().call('toolchainDetect', {}).catch(() => null)
      .then((toolchain) => setText(buildReport({ ...input, toolchain })));
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text ?? '');
      notify(t('{what} copied.', { what: t('Report') }));
    } catch {
      notify(t('Cannot copy. Select the text and copy it yourself.'), 'error');
    }
  };
  const save = async () => {
    try {
      const dest = await platform().dialogs.saveFile(t('Save the report'), 'litcius-report.txt', [{ name: 'Text', extensions: ['txt'] }]);
      if (!dest) return;
      await backend().call('reportSave', { dest, text: text ?? '' });
      notify(t('Report saved to {path}', { path: dest }));
    } catch (e) {
      notify(t('Export failed: {error}', { error: errorMessage(e) }), 'error');
    }
  };

  return (
    <Dialog name="report"
      size="large" title={t('Report a problem')} onClose={close}
      footer={(
        <>
          <Button id="dialog-report-cancel" onClick={close}>{t('Close')}</Button>
          <Button id="dialog-report-save" disabled={text === null} onClick={() => void save()}>{t('Save as file…')}</Button>
          <Button id="dialog-report-ok" tone="primary" disabled={text === null} onClick={() => void copy()}>{t('Copy')}</Button>
        </>
      )}
    >
      <p>{t('Nothing is sent. Read the text, remove what you do not want to share, then copy or save it and send it yourself. File names can remain.')}</p>
      {text === null
        ? <p className="empty" role="status">{t('Collecting…')}</p>
        : <textarea className="report-text mono" aria-label={t('Report')} value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} />}
    </Dialog>
  );
}
