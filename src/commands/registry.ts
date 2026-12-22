import { exportPdf } from '../features/pdf/export';
import { newFile } from '../features/explorer';
import { platform } from '../platform/platform';
import { errorMessage } from '../platform/backend';
import { backend } from '../platform/platform';
import { cancelBuild, cleanBuild, compile, useBuild } from '../state/build';
import { requestClose } from '../state/closing';
import { activeDoc, reopenClosed, saveAll, saveDocument, useDocuments, activate } from '../state/documents';
import { type EditorAction, runEditorAction } from '../state/editor';
import { openNewBuilder, openVisualEditor } from '../state/builder';
import { closeProject, useProject } from '../state/project';
import { useSettings } from '../state/settings';
import { syncForward } from '../state/synctex';
import { type SidebarView, useUi } from '../state/ui';
import { isConnected, notifySaved, syncNow } from '../state/sync';

export interface Command {
  id: string;
  title: string;
  category: 'File' | 'Edit' | 'Insert' | 'Build' | 'View' | 'Go' | 'Project';
  key?: string;
  run: () => void;
  enabled?: () => boolean;
}

const hasProject = () => useProject.getState().info !== null;
const hasText = () => activeDoc()?.kind === 'text';
const ui = () => useUi.getState();

async function exportZip(): Promise<void> {
  const { info } = useProject.getState();
  if (!info) return;
  try {
    const dest = await platform().dialogs.saveFile('Export project as ZIP', `${info.name}.zip`, [{ name: 'ZIP', extensions: ['zip'] }]);
    if (!dest) return;
    if (!(await saveAll())) return ui().notify('Resolve unsaved files before exporting.', 'error');
    const { fileCount } = await backend().call('projectExportZip', { projectId: info.id, dest });
    ui().notify(`Exported ${fileCount} files to ${dest}`);
  } catch (e) {
    ui().notify(`Export failed: ${errorMessage(e)}`, 'error');
  }
}

function cycleTab(by: 1 | -1): void {
  const { docs, activeId } = useDocuments.getState();
  const next = docs[(docs.findIndex((d) => d.id === activeId) + by + docs.length) % docs.length];
  if (next) activate(next.id);
}

/** Ctrl+S commits and pushes at once, also when autosave already wrote the file. */
async function save(): Promise<void> {
  const doc = activeDoc();
  if (!doc) return;
  // A dirty buffer reports its own explicit save once the write succeeds.
  const reportsItself = doc.dirty && !doc.saving;
  if ((await saveDocument(doc.id, { explicit: true })) && !reportsItself) notifySaved(true);
}

async function saveEverything(): Promise<void> {
  if (await saveAll()) notifySaved(true);
}

const edit = (action: EditorAction, title: string, key?: string): Command => ({
  id: `edit.${action}`, title, category: 'Edit', key, enabled: hasText, run: () => runEditorAction(action),
});

const view = (id: SidebarView, title: string, key?: string): Command => ({
  id: `view.${id}`, title, category: 'View', key, enabled: hasProject,
  run: () => ui().setLayout({ sidebar: true, sidebarView: id }),
});

export const commandList: Command[] = [
  {
    id: 'file.save', title: 'Save', category: 'File', key: 'Mod+S', enabled: hasText,
    run: () => void save(),
  },
  { id: 'file.saveAll', title: 'Save all', category: 'File', key: 'Mod+Alt+S', enabled: hasProject, run: () => void saveEverything() },
  { id: 'file.new', title: 'New file', category: 'File', key: 'Mod+Alt+N', enabled: hasProject, run: () => void newFile('') },
  {
    id: 'file.close', title: 'Close tab', category: 'File', key: 'Mod+W', enabled: () => activeDoc() !== undefined,
    run: () => void requestClose(useDocuments.getState().activeId!),
  },
  { id: 'file.reopen', title: 'Reopen closed tab', category: 'File', key: 'Mod+Shift+T', enabled: hasProject, run: () => void reopenClosed() },
  { id: 'go.quickOpen', title: 'Open file by name', category: 'Go', key: 'Mod+P', enabled: hasProject, run: () => ui().openDialog('quickOpen') },
  { id: 'go.palette', title: 'Show all commands', category: 'Go', key: 'Mod+Shift+P', run: () => ui().openDialog('palette') },
  { id: 'go.nextTab', title: 'Next tab', category: 'Go', key: 'Ctrl+PageDown', enabled: hasProject, run: () => cycleTab(1) },
  { id: 'go.previousTab', title: 'Previous tab', category: 'Go', key: 'Ctrl+PageUp', enabled: hasProject, run: () => cycleTab(-1) },
  { ...edit('definition', 'Go to definition', 'F12'), category: 'Go' },
  { ...edit('references', 'Find references', 'Shift+F12'), category: 'Go' },
  { id: 'go.sync', title: 'Show cursor position in PDF (SyncTeX)', category: 'Go', key: 'Ctrl+Alt+J', enabled: hasText, run: () => void syncForward() },
  edit('find', 'Find in file'),
  edit('format', 'Format document', 'Shift+Alt+F'),
  edit('comment', 'Toggle comment', 'Mod+/'),
  edit('bold', 'Bold selection', 'Mod+B'),
  edit('italic', 'Italic selection', 'Mod+I'),
  edit('math', 'Wrap selection in math', 'Mod+M'),
  { id: 'insert.table', title: 'Insert table (visual builder)', category: 'Insert', key: 'Mod+Alt+T', enabled: hasText, run: () => openNewBuilder('table') },
  { id: 'insert.equation', title: 'Insert equation (visual builder)', category: 'Insert', key: 'Mod+Alt+E', enabled: hasText, run: () => openNewBuilder('equation') },
  { id: 'insert.figure', title: 'Insert figure (figure designer)', category: 'Insert', key: 'Mod+Alt+F', enabled: hasText, run: () => openNewBuilder('figure') },
  { id: 'insert.plot', title: 'Insert plot (plot builder)', category: 'Insert', enabled: hasText, run: () => openNewBuilder('plot') },
  { id: 'insert.diagram', title: 'Insert diagram (diagram builder)', category: 'Insert', enabled: hasText, run: () => openNewBuilder('diagram') },
  { id: 'edit.visual', title: 'Edit visually', category: 'Edit', key: 'Mod+Alt+V', enabled: hasText, run: () => openVisualEditor() },
  { id: 'build.compile', title: 'Compile', category: 'Build', key: 'Mod+Enter', enabled: hasProject, run: () => void compile() },
  { id: 'build.cancel', title: 'Cancel compile', category: 'Build', enabled: () => useBuild.getState().running, run: () => void cancelBuild() },
  { id: 'build.clean', title: 'Clean build files', category: 'Build', enabled: hasProject, run: () => void cleanBuild() },
  { id: 'build.settings', title: 'Build settings', category: 'Build', enabled: hasProject, run: () => ui().openDialog('buildConfig') },
  { id: 'build.toolchain', title: 'Check TeX installation', category: 'Build', run: () => ui().openDialog('toolchain') },
  { id: 'build.exportPdf', title: 'Export PDF', category: 'Build', enabled: () => useBuild.getState().pdf !== null, run: () => void exportPdf() },
  view('files', 'Show files'),
  view('outline', 'Show outline', 'Mod+Shift+O'),
  view('search', 'Search in project', 'Mod+Shift+F'),
  view('check', 'Show references and problems check'),
  view('snapshots', 'Show snapshots'),
  view('history', 'Show GitHub history'),
  view('references', 'Show bibliography'),
  view('symbols', 'Show symbols and nomenclature'),
  { id: 'view.stats', title: 'Document statistics', category: 'View', enabled: hasProject, run: () => ui().openDialog('stats') },
  { id: 'github.connect', title: 'Connect to GitHub', category: 'Project', enabled: () => hasProject() && !isConnected(), run: () => ui().openDialog('githubConnect') },
  { id: 'github.syncNow', title: 'Sync with GitHub now', category: 'Project', enabled: isConnected, run: () => void syncNow() },
  { id: 'view.sidebar', title: 'Toggle sidebar', category: 'View', key: 'Mod+Shift+B', enabled: hasProject, run: () => ui().setLayout({ sidebar: !ui().sidebar }) },
  { id: 'view.panel', title: 'Toggle bottom panel', category: 'View', key: 'Mod+J', enabled: hasProject, run: () => ui().setLayout({ bottom: !ui().bottom }) },
  { id: 'view.source', title: 'Source mode', category: 'View', enabled: hasProject, run: () => ui().setLayout({ mode: 'source' }) },
  { id: 'view.visual', title: 'Visual mode', category: 'View', key: 'Mod+Alt+Shift+V', enabled: hasProject, run: () => ui().setLayout({ mode: 'visual' }) },
  {
    id: 'view.splitEditor', title: 'Split mode: switch between source and visual editor', category: 'View', enabled: hasProject,
    run: () => ui().setLayout({ mode: 'split', editor: ui().editor === 'visual' ? 'source' : 'visual' }),
  },
  { id: 'view.split', title: 'Split mode (source and PDF)', category: 'View', enabled: hasProject, run: () => ui().setLayout({ mode: 'split' }) },
  { id: 'view.focus', title: 'Toggle writing mode', category: 'View', key: 'Mod+Alt+Z', enabled: hasProject, run: () => ui().toggleFocusMode() },
  { id: 'view.settings', title: 'Settings', category: 'View', key: 'Mod+,', run: () => ui().openDialog('settings') },
  { id: 'view.shortcuts', title: 'Keyboard shortcuts', category: 'View', run: () => ui().openDialog('shortcuts') },
  {
    id: 'view.theme', title: 'Switch light / dark theme', category: 'View',
    run: () => useSettings.getState().update({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' }),
  },
  { id: 'project.exportZip', title: 'Export project as ZIP', category: 'Project', enabled: hasProject, run: () => void exportZip() },
  { id: 'project.close', title: 'Close project', category: 'Project', enabled: hasProject, run: () => void closeProject() },
];
