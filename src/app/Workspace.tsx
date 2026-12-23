import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import { ClaimsPanel } from '../features/claims';
import { LogPanel, ProblemsPanel } from '../features/build';
import { CheckPanel } from '../features/check';
import { EditorArea } from '../features/editor';
import { FileTree } from '../features/explorer';
import { HistoryPanel } from '../features/github/project';
import { OutlinePanel } from '../features/outline';
import { PdfPane } from '../features/pdf';
import { ReferencesPanel } from '../features/references';
import { SearchPanel } from '../features/search';
import { SnapshotsPanel } from '../features/snapshots';
import { SymbolsPanel } from '../features/symbols';
import { type BottomView, type SidebarView, useUi } from '../state/ui';
import { IconButton, TabList } from '../ui/controls';
import type { IconName } from '../ui/icons';
import { ResearchPanel } from '../features/research';
import { t, msg, type MessageKey } from '../i18n';

const views: { id: SidebarView; label: MessageKey; icon: IconName }[] = [
  { id: 'files', label: msg('Files'), icon: 'files' },
  { id: 'outline', label: msg('Outline'), icon: 'outline' },
  { id: 'search', label: msg('Search'), icon: 'search' },
  { id: 'check', label: msg('References and problems check'), icon: 'checklist' },
  { id: 'references', label: msg('Bibliography'), icon: 'book' },
  { id: 'symbols', label: msg('Symbols and nomenclature'), icon: 'sigma' },
  { id: 'research', label: msg('Research artifacts'), icon: 'flask' },
  { id: 'claims', label: msg('Impact and claims'), icon: 'link' },
  { id: 'snapshots', label: msg('Snapshots'), icon: 'history' },
  { id: 'history', label: msg('GitHub history'), icon: 'branch' },
];
const panels = { files: FileTree, outline: OutlinePanel, search: SearchPanel, check: CheckPanel, snapshots: SnapshotsPanel, history: HistoryPanel, references: ReferencesPanel, symbols: SymbolsPanel, research: ResearchPanel, claims: ClaimsPanel };
const bottomViews: { id: BottomView; label: MessageKey }[] = [{ id: 'problems', label: msg('Problems') }, { id: 'log', label: msg('Compiler log') }];

function useLayoutMemory(id: string, panelIds: string[]) {
  return useDefaultLayout({ id: `litcius.${id}`, panelIds, storage: localStorage });
}

export function Workspace() {
  const { sidebar, bottom, mode, sidebarView, bottomView, focusMode, setLayout } = useUi();
  const showSidebar = sidebar && !focusMode;
  const showBottom = bottom && !focusMode;
  const showPdf = mode === 'split' && !focusMode;
  const main = useLayoutMemory('main', showSidebar ? ['sidebar', 'center'] : ['center']);
  const stack = useLayoutMemory('stack', showBottom ? ['work', 'bottom'] : ['work']);
  const work = useLayoutMemory('work', showPdf ? ['editor', 'pdf'] : ['editor']);
  const SidebarPanel = panels[sidebarView];

  return (
    <main className="workspace">
      {!focusMode && (
        <TabList
          label={t('Sidebar views')} vertical className="activity-bar" tabs={views.map((v) => ({ ...v, label: t(v.label) }))}
          active={sidebar ? sidebarView : ('' as SidebarView)}
          onSelect={(id) => setLayout({ sidebar: true, sidebarView: id })}
        />
      )}
      <Group orientation="horizontal" defaultLayout={main.defaultLayout} onLayoutChanged={main.onLayoutChanged}>
        {showSidebar && (
          <Panel key="sidebar" id="sidebar" defaultSize="250px" minSize="180px" maxSize="45%" groupResizeBehavior="preserve-pixel-size">
            <div className="sidebar" role="tabpanel" id={`panel-${sidebarView}`} aria-labelledby={`tab-${sidebarView}`}>
              <SidebarPanel />
            </div>
          </Panel>
        )}
        {showSidebar && <Separator key="s1" className="separator" aria-label={t('Resize sidebar')} />}
        <Panel key="center" id="center" minSize="30%">
          <Group orientation="vertical" defaultLayout={stack.defaultLayout} onLayoutChanged={stack.onLayoutChanged}>
            <Panel key="work" id="work" minSize="25%">
              <Group orientation="horizontal" defaultLayout={work.defaultLayout} onLayoutChanged={work.onLayoutChanged}>
                <Panel key="editor" id="editor" minSize="240px"><EditorArea /></Panel>
                {showPdf && <Separator key="s2" className="separator" aria-label={t('Resize PDF preview')} />}
                {showPdf && <Panel key="pdf" id="pdf" defaultSize="48%" minSize="240px"><PdfPane /></Panel>}
              </Group>
            </Panel>
            {showBottom && <Separator key="s3" className="separator separator-row" aria-label={t('Resize bottom panel')} />}
            {showBottom && (
              <Panel key="bottom" id="bottom" defaultSize="28%" minSize="90px">
                <section className="bottom-panel" aria-label={t('Build output')}>
                  <div className="bottom-header">
                    <TabList label={t('Bottom panel')} className="bottom-tabs" tabs={bottomViews.map((v) => ({ ...v, label: t(v.label) }))} active={bottomView} onSelect={(id) => setLayout({ bottomView: id })} />
                    <span className="toolbar-spacer" />
                    <IconButton icon="close" label={t('Close panel')} onClick={() => setLayout({ bottom: false })} />
                  </div>
                  <div className="bottom-body" role="tabpanel" id={`panel-${bottomView}`} aria-labelledby={`tab-${bottomView}`}>
                    {bottomView === 'problems' ? <ProblemsPanel /> : <LogPanel />}
                  </div>
                </section>
              </Panel>
            )}
          </Group>
        </Panel>
      </Group>
    </main>
  );
}
