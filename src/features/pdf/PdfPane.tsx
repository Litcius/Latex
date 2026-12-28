import { errorMessage } from '../../platform/backend';
import { compile, useBuild } from '../../state/build';
import { setLayoutMode, useLayout } from '../../state/layout';
import { projectId } from '../../state/project';
import { PageOverlay } from '../layout/Overlay';
import { LayoutPanel } from '../layout/Panel';
import { provenanceAtPage } from '../../state/provenance';
import { syncForward, syncInverse, useSync } from '../../state/synctex';
import { useUi } from '../../state/ui';
import { Button, IconButton } from '../../ui/controls';
import { exportPdf } from './export';
import { PdfView } from './PdfView';
import { printPdf } from './print';
import { t } from '../../i18n';

export function PdfPane() {
  const pdf = useBuild((s) => s.pdf);
  const stale = useBuild((s) => s.stale);
  const running = useBuild((s) => s.running);
  const { rects, nonce } = useSync();
  // layout editing works on the main document; the PDF of another one must not be edited through it
  const other = useBuild((s) => s.pdfDocument);
  const layoutProject = useLayout((s) => s.project);
  const reveal = useLayout((s) => s.reveal);
  const editing = useLayout((s) => s.mode === 'edit') && layoutProject === projectId() && !other;

  return (
    <section className="pdf-pane" aria-label={t('PDF preview')}>
      {stale && (
        <p className="banner banner-warning" role="status">
          {t('Showing the last successful build. The latest compile did not produce a new PDF.')}
        </p>
      )}
      {pdf && other !== null && (
        <p className="banner" role="status">
          {t('This PDF is {document}, not the main document. Compile to return to the main document.', { document: other })}
        </p>
      )}
      {pdf ? (
        <PdfView
          ids="pdf"
          data={pdf.data} highlight={rects} highlightNonce={nonce}
          onInverse={(page, x, y) => void syncInverse(page, x, y)}
          onProvenance={(page, x, y) => void provenanceAtPage(page, x, y)}
          overlay={editing ? (page, scale) => <PageOverlay page={page} scale={scale} /> : undefined}
          reveal={editing ? reveal : null}
          actions={(
            <>
              <span className="layout-mode" role="group" aria-label={t('PDF mode')}>
                <Button id="pdf-mode-view" aria-pressed={!editing} onClick={() => setLayoutMode('view')}>{t('View|mode')}</Button>
                <Button id="pdf-mode-edit" aria-pressed={editing} disabled={other !== null} onClick={() => setLayoutMode('edit')}>
                  {t('Layout edit')} <span className="layout-experimental">{t('Experimental')}</span>
                </Button>
              </span>
              <IconButton id="pdf-sync" icon="syncForward" label={t('Show cursor position in PDF')} onClick={() => void syncForward()} />
              <IconButton id="pdf-print"
                icon="print" label={t('Print')}
                onClick={() => void printPdf(pdf.data).catch((e: unknown) =>
                  useUi.getState().notify(t('Printing failed: {error}', { error: errorMessage(e) }), 'error'))}
              />
              <IconButton id="pdf-export" icon="download" label={t('Export PDF')} onClick={() => void exportPdf()} />
            </>
          )}
        />
      ) : (
        <div className="pdf-empty">
          <p>{t('No PDF yet.')}</p>
          <Button id="pdf-compile" tone="primary" icon="play" disabled={running} onClick={() => void compile()}>{t('Compile document')}</Button>
        </div>
      )}
      {pdf && editing && (
        <>
          <p className="banner banner-warning" role="note">
            {t('Layout edit is experimental. Check the source and the PDF after each change.')}
          </p>
          <LayoutPanel />
        </>
      )}
    </section>
  );
}
