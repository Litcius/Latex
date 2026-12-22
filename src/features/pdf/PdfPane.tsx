import { errorMessage } from '../../platform/backend';
import { compile, useBuild } from '../../state/build';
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

  return (
    <section className="pdf-pane" aria-label={t('PDF preview')}>
      {stale && (
        <p className="banner banner-warning" role="status">
          {t('Showing the last successful build. The latest compile did not produce a new PDF.')}
        </p>
      )}
      {pdf ? (
        <PdfView
          data={pdf.data} highlight={rects} highlightNonce={nonce}
          onInverse={(page, x, y) => void syncInverse(page, x, y)}
          onProvenance={(page, x, y) => void provenanceAtPage(page, x, y)}
          actions={(
            <>
              <IconButton icon="syncForward" label={t('Show cursor position in PDF')} onClick={() => void syncForward()} />
              <IconButton
                icon="print" label={t('Print')}
                onClick={() => void printPdf(pdf.data).catch((e: unknown) =>
                  useUi.getState().notify(t('Printing failed: {error}', { error: errorMessage(e) }), 'error'))}
              />
              <IconButton icon="download" label={t('Export PDF')} onClick={() => void exportPdf()} />
            </>
          )}
        />
      ) : (
        <div className="pdf-empty">
          <p>{t('No PDF yet.')}</p>
          <Button tone="primary" icon="play" disabled={running} onClick={() => void compile()}>{t('Compile document')}</Button>
        </div>
      )}
    </section>
  );
}
