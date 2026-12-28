/** The frame shared by the visual builders: dialog, source pane, packages and apply. */
import { type ReactNode, useEffect, useState } from 'react';
import { applyBuild, type BuildOutput, missingPackages, preambleSource } from '../lib/builderApply';
import { type BuilderRequest, closeBuilder, insertionNote } from '../state/builder';
import { revealSource } from '../state/editor';
import { confirmAction } from '../state/ui';
import { Button } from './controls';
import { Dialog } from './Dialog';
import './builder.css';
import { t, tMessage } from '../i18n';

function useMissing(request: BuilderRequest, packages: string[]): string[] {
  const [preamble, setPreamble] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void preambleSource(request.path, request.text).then((p) => live && setPreamble(p?.text ?? null));
    return () => {
      live = false;
    };
  }, [request]);
  return missingPackages(preamble, packages);
}

export function BuilderShell({ request, title, output, source, problem, dirty, children }: {
  request: BuilderRequest;
  title: string;
  /** what Apply would write; null while the content cannot be applied */
  output: BuildOutput | null;
  /** the generated LaTeX */
  source: string;
  /** why the content cannot be applied, or a warning about it */
  problem?: string | null;
  dirty: boolean;
  children: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const missing = useMissing(request, output?.packages ?? []);
  const editing = request.object !== null;
  const note = insertionNote(request, output?.block ?? true);

  const close = async () => {
    if (!dirty || await confirmAction(t('Discard changes?'), t('The changes made in this builder have not been applied.'), t('Discard'), true)) {
      closeBuilder();
    }
  };
  const apply = async () => {
    if (!output || busy) return;
    setBusy(true);
    const result = await applyBuild(request, output);
    setBusy(false);
    if (result.ok) closeBuilder();
    else setError(result.reason);
  };

  return (
    <Dialog name={request.kind}
      title={title} onClose={() => void close()} size="large" className="builder-dialog"
      footer={(
        <>
          <p className="builder-status hint" data-testid="builder-packages">
            {missing.length ? t('Packages to be added: {packages}', { packages: missing.join(', ') }) : t('No packages need to be added.')}
          </p>
          <Button id={`dialog-${request.kind}-cancel`} onClick={() => void close()}>{t('Cancel')}</Button>
          <Button id={`dialog-${request.kind}-ok`} tone="primary" disabled={!output || busy} onClick={() => void apply()}>
            {editing ? t('Apply changes') : t('Insert')}
          </Button>
        </>
      )}
    >
      {error && <p className="banner banner-error" role="alert">{error}</p>}
      {(problem || note) && <p className="builder-note" role="status">{problem || note}</p>}
      <div className="builder-main">
        <div className="builder-work">{children}</div>
        <aside className="builder-source" aria-label={t('Generated LaTeX')}>
          <h3>LaTeX</h3>
          <pre tabIndex={0} data-testid="builder-source">{source}</pre>
          <Button tone="quiet" onClick={() => void navigator.clipboard?.writeText(source)}>{t('Copy')}</Button>
        </aside>
      </div>
    </Dialog>
  );
}

export function Unsupported({ request, title, reason }: { request: BuilderRequest; title: string; reason: string }) {
  const edit = () => {
    const before = request.text.slice(0, request.object?.from ?? request.cursor).split('\n');
    closeBuilder();
    void revealSource(request.path, before.length, before[before.length - 1]!.length + 1);
  };
  return (
    <Dialog name={request.kind}
      title={title} onClose={closeBuilder} size="small"
      footer={(
        <>
          <Button id={`dialog-${request.kind}-cancel`} onClick={closeBuilder}>{t('Close')}</Button>
          <Button id={`dialog-${request.kind}-ok`} tone="primary" data-autofocus onClick={edit}>{t('Edit source')}</Button>
        </>
      )}
    >
      <p>{t('This cannot be edited visually without risking its content: {reason}.', { reason: tMessage(reason) })}</p>
      <p className="hint">{t('The source is left exactly as it is.')}</p>
    </Dialog>
  );
}
