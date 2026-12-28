import { labelFor } from '../../commands/keybindings';
import { commandList } from '../../commands/registry';
import { basename } from '../../lib/paths';
import { errorMessage } from '../../platform/backend';
import { openDocument } from '../../state/documents';
import { useProject } from '../../state/project';
import { filePaths } from '../../state/sources';
import { useUi } from '../../state/ui';
import { Picker } from './Picker';
import { t } from '../../i18n';

const close = () => useUi.getState().openDialog(null);

export function CommandPalette() {
  const items = commandList
    .filter((c) => c.id !== 'go.palette' && c.enabled?.() !== false)
    .map((c) => ({ id: c.id, label: `${t(c.category)}: ${t(c.title)}`, search: `${c.category} ${c.title}`, detail: labelFor(c), run: c.run }));
  return <Picker name="palette" title={t('Command palette')} placeholder={t('Type a command')} items={items} onClose={close} />;
}

export function QuickOpen() {
  const tree = useProject((s) => s.tree);
  const items = filePaths(tree).map((path) => ({
    id: path,
    label: path,
    detail: basename(path),
    run: () => void openDocument(path).catch((e: unknown) =>
      useUi.getState().notify(t('Cannot open {path}: {error}', { path, error: errorMessage(e) }), 'error')),
  }));
  return <Picker name="quick-open" title={t('Open file')} placeholder={t('File name')} items={items} onClose={close} />;
}
