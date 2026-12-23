import { useBuild } from '../../state/build';
import { errorMessage } from '../../platform/backend';
import { backend, platform } from '../../platform/platform';
import { projectId, useProject } from '../../state/project';
import { useUi } from '../../state/ui';
import { t } from '../../i18n';

export async function exportPdf(): Promise<void> {
  const other = useBuild.getState().pdfDocument?.split('/').pop()?.replace(/\.tex$/i, '');
  const name = `${other ?? useProject.getState().info?.name ?? 'document'}.pdf`;
  try {
    const dest = await platform().dialogs.saveFile(t('Export PDF'), name, [{ name: 'PDF', extensions: ['pdf'] }]);
    if (!dest) return;
    await backend().call('buildExportPdf', { projectId: projectId(), dest });
    useUi.getState().notify(t('PDF exported to {path}', { path: dest }));
  } catch (e) {
    useUi.getState().notify(t('Export failed: {error}', { error: errorMessage(e) }), 'error');
  }
}
