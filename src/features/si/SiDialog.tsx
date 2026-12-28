/** Supporting Information: choose and order the content, look, then write (crates/si). */
import { useEffect, useState } from 'react';
import { t, tMessage } from '../../i18n';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { SiPlan, SiReport } from '../../platform/types';
import { compile } from '../../state/build';
import { openDocument, saveAll } from '../../state/documents';
import { projectId, refreshTree } from '../../state/project';
import { useResearch } from '../../state/research';
import { confirmAction, useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { ReportView } from './ReportView';
import { SectionList } from './SectionList';
import './si.css';

export function SiDialog() {
  const status = useResearch((s) => s.status);
  const [report, setReport] = useState<SiReport | null>(null);
  const [plan, setPlan] = useState<SiPlan | null>(null);
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [overwrite, setOverwrite] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => useUi.getState().openDialog(null);
  const workspace = status?.workspace;
  const readOnly = !!workspace?.readOnly;
  // the document's paths start at the workspace folder, so only a project opened there can build it
  const inSubfolder = !!workspace?.projectPath;

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(tMessage(errorMessage(e)));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void attempt(async () => {
      const read = await backend().call('researchSi', { projectId: projectId() });
      setReport(read);
      setPlan(read.plan);
    });
  }, []);

  const change = (next: SiPlan) => {
    setPlan(next);
    setDirty(true);
    setPreview(null);
  };

  /** What is on screen is saved first: the backend reads the files. */
  const prepare = async () => {
    if (!(await saveAll())) throw new Error(t('Resolve unsaved files before generating.'));
    if (dirty && plan) await backend().call('researchSiSave', { projectId: projectId(), plan });
    setDirty(false);
  };

  const look = () => attempt(async () => {
    await prepare();
    const { text, ...next } = await backend().call('researchSiGenerate', { projectId: projectId(), overwrite, preview: true });
    setReport(next);
    setPreview(text ?? '');
  });

  const generate = async () => {
    if (overwrite.length && !(await confirmAction(
      t('Replace your edits?'),
      t('What you changed inside the chosen sections is lost. Text you wrote after a section is kept.'),
      t('Replace'), true,
    ))) return;
    await attempt(async () => {
      await prepare();
      const next = await backend().call('researchSiGenerate', { projectId: projectId(), overwrite });
      setReport(next);
      setOverwrite([]);
      setPreview(null);
      await refreshTree();
      useUi.getState().notify(t('Written: {path}', { path: next.path }));
    });
  };

  const open = (path: string) => {
    close();
    void openDocument(path);
  };
  const build = (path: string) => {
    close();
    void compile(path);
  };
  const path = report?.exists ? report.projectPath : null;

  return (
    <Dialog name="si"
      size="large" title={t('Supporting Information')} onClose={close}
      footer={(
        <>
          <Button id="dialog-si-cancel" onClick={close}>{t('Close')}</Button>
          {path && <Button disabled={busy} onClick={() => open(path)}>{t('Open document')}</Button>}
          {path && !inSubfolder && <Button disabled={busy} onClick={() => build(path)}>{t('Compile it')}</Button>}
          <Button id="dialog-si-preview" disabled={!plan || busy || readOnly} onClick={() => void look()}>{t('Preview')}</Button>
          <Button id="dialog-si-ok" tone="primary" disabled={!plan || busy || readOnly} onClick={() => void generate()}>{t('Generate')}</Button>
        </>
      )}
    >
      {error && <p className="banner banner-error" role="alert">{error}</p>}
      {readOnly && <p className="banner banner-warning">{t('This workspace is read-only.')}</p>}
      {inSubfolder && (
        <p className="banner banner-warning">
          {t('This project is a folder inside the workspace, so it cannot compile the Supporting Information. To compile it, open the workspace folder {root}.', { root: workspace.root })}
        </p>
      )}
      {!plan && !error && <p className="empty" role="status">{t('Loading…')}</p>}
      {plan && report && (
        <>
          <p className="hint">{t('Preview saves your choice of content. The document is written only when you choose Generate.')}</p>
          <SectionList plan={plan} artifacts={status?.artifacts ?? []} onChange={change} />
          {preview !== null && (
            <section aria-labelledby="si-preview">
              <h3 id="si-preview">{t('Preview of {path}', { path: report.path })}</h3>
              <pre className="si-preview mono" tabIndex={0}>{preview}</pre>
            </section>
          )}
          <ReportView report={report} overwrite={overwrite} onOverwrite={(ids) => { setOverwrite(ids); setPreview(null); }} />
        </>
      )}
    </Dialog>
  );
}
