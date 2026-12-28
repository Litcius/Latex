/** A readable screen instead of a blank window when drawing the interface fails. */
import { Component, type ErrorInfo, type ReactNode, useEffect, useState } from 'react';
import { errorMessage } from '../platform/backend';
import { flushAll, useDocuments } from '../state/documents';
import { leaveProject } from '../state/project';
import { useUi } from '../state/ui';
import { useCrash } from '../state/crash';
import { Button } from '../ui/controls';
import { t } from '../i18n';

type Saving = 'saving' | 'saved' | 'unsaved';

function ErrorScreen({ details, onHome }: { details: string; onHome: () => void }) {
  const [saving, setSaving] = useState<Saving>('saving');
  const [copied, setCopied] = useState(false);
  const unsaved = useDocuments((s) => s.docs.filter((d) => d.dirty).map((d) => d.path).join(', '));

  // The documents live outside the views, so they can still be saved, as on leaving a project.
  const save = async () => {
    const ok = await flushAll().catch(() => false);
    setSaving(ok ? 'saved' : 'unsaved');
    return ok;
  };
  useEffect(() => void save(), []);
  // for the QA status file, which is written outside React
  useEffect(() => {
    useCrash.setState({ error: details.split('\n')[0] ?? '' });
    return () => useCrash.setState({ error: null });
  }, [details]);

  /** Saves first. What cannot be saved is given up only by pressing again. */
  const leave = (go: () => void) => async () => {
    const warned = saving === 'unsaved';
    if ((await save()) || warned) go();
  };
  const home = () => {
    useUi.setState({ dialog: null, questions: [] });
    void leaveProject().finally(onHome);
  };

  return (
    <main className="error-screen" role="alert">
      <h1>{t('Something went wrong')}</h1>
      <p>{t('Litcius TeX could not draw this screen. Files that were already saved are not affected.')}</p>
      <p role="status">
        {saving === 'saving' && t('Saving unsaved text…')}
        {saving === 'saved' && t('No text is waiting to be saved.')}
        {saving === 'unsaved' && t('Not saved: {files}. A recovery copy is attempted and offered when the project is opened again. If that fails too, the text is lost on leaving, so press a button again only to go on.', { files: unsaved })}
      </p>
      <div className="error-actions">
        <Button id="error-home" tone="primary" disabled={saving === 'saving'} onClick={() => void leave(home)()}>{t('Return to the start screen')}</Button>
        <Button id="error-reload" disabled={saving === 'saving'} onClick={() => void leave(() => location.reload())()}>{t('Reload')}</Button>
        <Button id="error-copy" onClick={() => void navigator.clipboard?.writeText(details).then(() => setCopied(true), () => undefined)}>
          {copied ? t('Copied') : t('Copy error text')}
        </Button>
      </div>
      <textarea id="error-text" readOnly aria-label={t('Error text')} rows={12} value={details} />
    </main>
  );
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { details: string | null }> {
  override state: { details: string | null } = { details: null };

  static getDerivedStateFromError(error: unknown) {
    return { details: (error instanceof Error && error.stack) || errorMessage(error) };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    this.setState({
      details: `${errorMessage(error)}\n${(error instanceof Error && error.stack) || ''}\n${info.componentStack ?? ''}`,
    });
  }

  override render() {
    const { details } = this.state;
    if (details === null) return this.props.children;
    return <ErrorScreen details={details} onHome={() => this.setState({ details: null })} />;
  }
}
