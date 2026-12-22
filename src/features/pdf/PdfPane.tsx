import { errorMessage } from '../../platform/backend';
import { backend, platform } from '../../platform/platform';
import { compile, useBuild } from '../../state/build';
import { projectId, useProject } from '../../state/project';
import { syncForward, syncInverse, useSync } from '../../state/synctex';
import { useUi } from '../../state/ui';
import { Button, IconButton } from '../../ui/controls';
import { PdfView } from './PdfView';
import { printPdf } from './print';

export async function exportPdf(): Promise<void> {
  const name = `${useProject.getState().info?.name ?? 'document'}.pdf`;
  try {
    const dest = await platform().dialogs.saveFile('Export PDF', name, [{ name: 'PDF', extensions: ['pdf'] }]);
    if (!dest) return;
    await backend().call('buildExportPdf', { projectId: projectId(), dest });
    useUi.getState().notify(`PDF exported to ${dest}`);
  } catch (e) {
    useUi.getState().notify(`Export failed: ${errorMessage(e)}`, 'error');
  }
}

export function PdfPane() {
  const pdf = useBuild((s) => s.pdf);
  const stale = useBuild((s) => s.stale);
  const running = useBuild((s) => s.running);
  const { rects, nonce } = useSync();

  return (
    <section className="pdf-pane" aria-label="PDF preview">
      {stale && (
        <p className="banner banner-warning" role="status">
          Showing the last successful build. The latest compile did not produce a new PDF.
        </p>
      )}
      {pdf ? (
        <PdfView
          data={pdf.data} highlight={rects} highlightNonce={nonce}
          onInverse={(page, x, y) => void syncInverse(page, x, y)}
          actions={(
            <>
              <IconButton icon="syncForward" label="Show cursor position in PDF" onClick={() => void syncForward()} />
              <IconButton
                icon="print" label="Print"
                onClick={() => void printPdf(pdf.data).catch((e: unknown) =>
                  useUi.getState().notify(`Printing failed: ${errorMessage(e)}`, 'error'))}
              />
              <IconButton icon="download" label="Export PDF" onClick={() => void exportPdf()} />
            </>
          )}
        />
      ) : (
        <div className="pdf-empty">
          <p>No PDF yet.</p>
          <Button tone="primary" icon="play" disabled={running} onClick={() => void compile()}>Compile document</Button>
        </div>
      )}
    </section>
  );
}
