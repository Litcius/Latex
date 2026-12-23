/** Reports a PDF export of a plot or diagram: the saved path, the compile error, or the trust question. */
import { t } from '../i18n';
import { compileErrorOf, errorMessage, isTrustRefusal } from '../platform/backend';
import { offerTrust } from './trust';
import { useUi } from './ui';

export async function reportPdfExport(run: () => Promise<string>, retry: () => void): Promise<void> {
  try {
    useUi.getState().notify(t('Saved {path}', { path: await run() }));
  } catch (e) {
    if (isTrustRefusal(e)) {
      if (await offerTrust(e)) retry();
      return;
    }
    useUi.getState().notify(t('Could not export: {error}', { error: compileErrorOf(e) ?? errorMessage(e) }), 'error');
  }
}
