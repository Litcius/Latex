import { exportPdf } from '../features/pdf/export';
import { showClaimAtCursor, startLink } from '../state/claims';
import { granted, useResearch } from '../state/research';
import { provenanceAtCursor } from '../state/provenance';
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
import { checkNow } from '../update/store';
import { t, msg, type MessageKey } from '../i18n';

export interface Command {
  id: string;
  title: MessageKey;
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
    const dest = await platform().dialogs.saveFile(t('Export project as ZIP'), `${info.name}.zip`, [{ name: 'ZIP', extensions: ['zip'] }]);
    if (!dest) return;
    if (!(await saveAll())) return ui().notify(t('Resolve unsaved files before exporting.'), 'error');
    const { fileCount } = await backend().call('projectExportZip', { projectId: info.id, dest });
    ui().notify(t('Exported {n} files to {path}', { n: fileCount, path: dest }));
  } catch (e) {
    ui().notify(t('Export failed: {error}', { error: errorMessage(e) }), 'error');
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

const edit = (action: EditorAction, title: MessageKey, key?: string): Command => ({
  id: `edit.${action}`, title, category: msg('Edit'), key, enabled: hasText, run: () => runEditorAction(action),
});

const view = (id: SidebarView, title: MessageKey, key?: string): Command => ({
  id: `view.${id}`, title, category: msg('View'), key, enabled: hasProject,
  run: () => ui().setLayout({ sidebar: true, sidebarView: id }),
});

export const commandList: Command[] = [
  {
    id: 'file.save', title: msg('Save'), category: msg('File'), key: 'Mod+S', enabled: hasText,
    run: () => void save(),
  },
  { id: 'file.saveAll', title: msg('Save all'), category: msg('File'), key: 'Mod+Alt+S', enabled: hasProject, run: () => void saveEverything() },
  { id: 'file.new', title: msg('New file'), category: msg('File'), key: 'Mod+Alt+N', enabled: hasProject, run: () => void newFile('') },
  {
    id: 'file.close', title: msg('Close tab'), category: msg('File'), key: 'Mod+W', enabled: () => activeDoc() !== undefined,
    run: () => void requestClose(useDocuments.getState().activeId!),
  },
  { id: 'file.reopen', title: msg('Reopen closed tab'), category: msg('File'), key: 'Mod+Shift+T', enabled: hasProject, run: () => void reopenClosed() },
  { id: 'go.quickOpen', title: msg('Open file by name'), category: msg('Go'), key: 'Mod+P', enabled: hasProject, run: () => ui().openDialog('quickOpen') },
  { id: 'go.palette', title: msg('Show all commands'), category: msg('Go'), key: 'Mod+Shift+P', run: () => ui().openDialog('palette') },
  { id: 'go.nextTab', title: msg('Next tab'), category: msg('Go'), key: 'Ctrl+PageDown', enabled: hasProject, run: () => cycleTab(1) },
  { id: 'go.previousTab', title: msg('Previous tab'), category: msg('Go'), key: 'Ctrl+PageUp', enabled: hasProject, run: () => cycleTab(-1) },
  { ...edit('definition', msg('Go to definition'), 'F12'), category: msg('Go') },
  { ...edit('references', msg('Find references'), 'Shift+F12'), category: msg('Go') },
  { id: 'go.sync', title: msg('Show cursor position in PDF (SyncTeX)'), category: msg('Go'), key: 'Ctrl+Alt+J', enabled: hasText, run: () => void syncForward() },
  edit('find', msg('Find in file')),
  edit('format', msg('Format document'), 'Shift+Alt+F'),
  edit('comment', msg('Toggle comment'), 'Mod+/'),
  edit('bold', msg('Bold selection'), 'Mod+B'),
  edit('italic', msg('Italic selection'), 'Mod+I'),
  edit('math', msg('Wrap selection in math'), 'Mod+Shift+M'),
  { id: 'insert.table', title: msg('Insert table (visual builder)'), category: msg('Insert'), key: 'Mod+Alt+T', enabled: hasText, run: () => openNewBuilder('table') },
  { id: 'insert.equation', title: msg('Insert equation (visual builder)'), category: msg('Insert'), key: 'Mod+Alt+E', enabled: hasText, run: () => openNewBuilder('equation') },
  { id: 'insert.figure', title: msg('Insert figure (figure designer)'), category: msg('Insert'), key: 'Mod+Alt+F', enabled: hasText, run: () => openNewBuilder('figure') },
  { id: 'insert.plot', title: msg('Insert plot (plot builder)'), category: msg('Insert'), enabled: hasText, run: () => openNewBuilder('plot') },
  { id: 'insert.diagram', title: msg('Insert diagram (diagram builder)'), category: msg('Insert'), enabled: hasText, run: () => openNewBuilder('diagram') },
  { id: 'edit.visual', title: msg('Edit visually'), category: msg('Edit'), key: 'Mod+Alt+V', enabled: hasText, run: () => openVisualEditor() },
  { id: 'insert.zotero', title: msg('Cite from Zotero'), category: msg('Insert'), key: 'Mod+Alt+C', enabled: hasText, run: () => ui().openDialog('zotero') },
  { id: 'build.compile', title: msg('Compile'), category: msg('Build'), key: 'Mod+Enter', enabled: hasProject, run: () => void compile() },
  { id: 'build.cancel', title: msg('Cancel compile'), category: msg('Build'), enabled: () => useBuild.getState().running, run: () => void cancelBuild() },
  { id: 'build.clean', title: msg('Clean build files'), category: msg('Build'), enabled: hasProject, run: () => void cleanBuild() },
  { id: 'build.settings', title: msg('Build settings'), category: msg('Build'), enabled: hasProject, run: () => ui().openDialog('buildConfig') },
  { id: 'build.toolchain', title: msg('Check TeX installation'), category: msg('Build'), run: () => ui().openDialog('toolchain') },
  { id: 'build.exportPdf', title: msg('Export PDF'), category: msg('Build'), enabled: () => useBuild.getState().pdf !== null, run: () => void exportPdf() },
  view('files', msg('Show files')),
  view('outline', msg('Show outline'), 'Mod+Shift+O'),
  view('search', msg('Search in project'), 'Mod+Shift+F'),
  view('check', msg('Show references and problems check')),
  view('snapshots', msg('Show snapshots')),
  view('history', msg('Show GitHub history')),
  view('references', msg('Show bibliography')),
  view('symbols', msg('Show symbols and nomenclature')),
  view('research', msg('Show research artifacts')),
  view('claims', msg('Show impact and claims')),
  { id: 'research.link', title: msg('Link to evidence'), category: msg('Edit'), key: 'Mod+Alt+K', enabled: hasText, run: () => startLink() },
  { id: 'research.claim', title: msg('Show the claim at the cursor'), category: msg('Go'), enabled: hasText, run: () => showClaimAtCursor() },
  { id: 'research.si', title: msg('Supporting Information…'), category: msg('Project'), enabled: () => hasProject() && granted(useResearch.getState().status), run: () => ui().openDialog('si') },
  { id: 'research.publication', title: msg('Publication snapshots…'), category: msg('Project'), enabled: () => hasProject() && granted(useResearch.getState().status), run: () => ui().openDialog('publication') },
  { id: 'research.readiness', title: msg('Check before submitting…'), category: msg('Project'), enabled: () => hasProject() && granted(useResearch.getState().status), run: () => ui().openDialog('readiness') },
  { id: 'research.provenance', title: msg('Show provenance at cursor'), category: msg('Go'), key: 'Mod+Alt+P', enabled: hasText, run: () => void provenanceAtCursor() },
  { id: 'view.stats', title: msg('Document statistics'), category: msg('View'), enabled: hasProject, run: () => ui().openDialog('stats') },
  { id: 'github.connect', title: msg('Connect to GitHub'), category: msg('Project'), enabled: () => hasProject() && !isConnected(), run: () => ui().openDialog('githubConnect') },
  { id: 'github.syncNow', title: msg('Sync with GitHub now'), category: msg('Project'), enabled: isConnected, run: () => void syncNow() },
  { id: 'view.sidebar', title: msg('Toggle sidebar'), category: msg('View'), key: 'Mod+Shift+B', enabled: hasProject, run: () => ui().setLayout({ sidebar: !ui().sidebar }) },
  { id: 'view.panel', title: msg('Toggle bottom panel'), category: msg('View'), key: 'Mod+J', enabled: hasProject, run: () => ui().setLayout({ bottom: !ui().bottom }) },
  { id: 'view.source', title: msg('Source mode'), category: msg('View'), enabled: hasProject, run: () => ui().setLayout({ mode: 'source' }) },
  { id: 'view.visual', title: msg('Visual mode'), category: msg('View'), key: 'Mod+Alt+Shift+V', enabled: hasProject, run: () => ui().setLayout({ mode: 'visual' }) },
  {
    id: 'view.splitEditor', title: msg('Split mode: switch between source and visual editor'), category: msg('View'), enabled: hasProject,
    run: () => ui().setLayout({ mode: 'split', editor: ui().editor === 'visual' ? 'source' : 'visual' }),
  },
  { id: 'view.split', title: msg('Split mode (source and PDF)'), category: msg('View'), enabled: hasProject, run: () => ui().setLayout({ mode: 'split' }) },
  { id: 'view.focus', title: msg('Toggle writing mode'), category: msg('View'), key: 'Mod+Alt+Z', enabled: hasProject, run: () => ui().toggleFocusMode() },
  { id: 'view.settings', title: msg('Settings'), category: msg('View'), key: 'Mod+,', run: () => ui().openDialog('settings') },
  { id: 'view.checkUpdates', title: msg('Check for updates'), category: msg('View'), run: () => { ui().openDialog('settings'); void checkNow(); } },
  { id: 'help.report', title: msg('Report a problem'), category: msg('Project'), run: () => ui().openDialog('report') },
  { id: 'view.shortcuts', title: msg('Keyboard shortcuts'), category: msg('View'), run: () => ui().openDialog('shortcuts') },
  {
    id: 'view.theme', title: msg('Switch light / dark theme'), category: msg('View'),
    run: () => useSettings.getState().update({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' }),
  },
  { id: 'project.exportZip', title: msg('Export project as ZIP'), category: msg('Project'), enabled: hasProject, run: () => void exportZip() },
  { id: 'project.close', title: msg('Close project'), category: msg('Project'), enabled: hasProject, run: () => void closeProject() },
];
