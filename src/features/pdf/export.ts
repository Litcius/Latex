import { errorMessage } from '../../platform/backend';
import { backend, platform } from '../../platform/platform';
import { projectId, useProject } from '../../state/project';
import { useUi } from '../../state/ui';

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
