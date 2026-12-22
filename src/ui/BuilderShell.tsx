/** The frame shared by the visual builders: dialog, source pane, packages and apply. */
import { type ReactNode, useEffect, useState } from 'react';
import { applyBuild, type BuildOutput, missingPackages, preambleSource } from '../lib/builderApply';
import { type BuilderRequest, closeBuilder, insertionNote } from '../state/builder';
import { revealSource } from '../state/editor';
import { confirmAction } from '../state/ui';
import { Button } from './controls';
import { Dialog } from './Dialog';
import './builder.css';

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
    if (!dirty || await confirmAction('Discard changes?', 'The changes made in this builder have not been applied.', 'Discard', true)) {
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
    <Dialog
      title={title} onClose={() => void close()} size="large" className="builder-dialog"
      footer={(
        <>
          <p className="builder-status hint" data-testid="builder-packages">
            {missing.length ? `Packages to be added: ${missing.join(', ')}` : 'No packages need to be added.'}
          </p>
          <Button onClick={() => void close()}>Cancel</Button>
          <Button tone="primary" disabled={!output || busy} onClick={() => void apply()}>
            {editing ? 'Apply changes' : 'Insert'}
          </Button>
        </>
      )}
    >
      {error && <p className="banner banner-error" role="alert">{error}</p>}
      {(problem || note) && <p className="builder-note" role="status">{problem || note}</p>}
      <div className="builder-main">
        <div className="builder-work">{children}</div>
        <aside className="builder-source" aria-label="Generated LaTeX">
          <h3>LaTeX</h3>
          <pre tabIndex={0} data-testid="builder-source">{source}</pre>
          <Button tone="quiet" onClick={() => void navigator.clipboard?.writeText(source)}>Copy</Button>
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
    <Dialog
      title={title} onClose={closeBuilder} size="small"
      footer={(
        <>
          <Button onClick={closeBuilder}>Close</Button>
          <Button tone="primary" data-autofocus onClick={edit}>Edit source</Button>
        </>
      )}
    >
      <p>This cannot be edited visually without risking its content: {reason}.</p>
      <p className="hint">The source is left exactly as it is.</p>
    </Dialog>
  );
}
