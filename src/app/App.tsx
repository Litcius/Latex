import { lazy, Suspense, useEffect } from 'react';
import { chordOf, runChord } from '../commands/keybindings';
import { BuildConfigDialog, ToolchainDialog } from '../features/build';
import { ReportDialog } from '../features/report/ReportDialog';
import { CommandPalette, QuickOpen } from '../features/palette';
import { SettingsDialog, ShortcutsDialog } from '../features/settings';
import { ImportZipDialog, NewProjectDialog, Welcome } from '../features/welcome';
import { useProject } from '../state/project';
import { useSettings } from '../state/settings';
import { useUi } from '../state/ui';
import { QuestionHost, Toasts } from '../ui/Overlays';
import { useTheme } from '../ui/theme';
import { language, t } from '../i18n';
import { ErrorBoundary } from './ErrorBoundary';
import { UpdateNotice } from '../update';

// The editor and the PDF viewer are large; the welcome screen does without them.
const loadProjectView = () => import('./ProjectView');
const ProjectView = lazy(() => loadProjectView().then((m) => ({ default: m.ProjectView })));
const ProjectDialogs = lazy(() => loadProjectView().then((m) => ({ default: m.ProjectDialogs })));

const StatsDialog = lazy(() => import('../features/stats').then((m) => ({ default: m.StatsDialog })));

function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      // Dialogs own their keys, including while a shortcut is being recorded.
      if (target.closest('[role=dialog], [role=menu]')) return;
      const chord = chordOf(e);
      if (!chord || !(chord.includes('+') || /^F\d+$/.test(chord))) return;
      const inField = target.matches('input, textarea, select') && !target.closest('.monaco-editor');
      if (runChord(chord, useSettings.getState().keybindings, inField)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

function Dialogs() {
  const dialog = useUi((s) => s.dialog);
  const hasProject = useProject((s) => s.info !== null);
  switch (dialog) {
    case 'newProject': return <NewProjectDialog />;
    case 'importZip': return <ImportZipDialog />;
    case 'buildConfig': return hasProject ? <BuildConfigDialog /> : null;
    case 'toolchain': return <ToolchainDialog />;
    case 'report': return <ReportDialog />;
    case 'settings': return <SettingsDialog />;
    case 'shortcuts': return <ShortcutsDialog />;
    case 'palette': return <CommandPalette />;
    case 'quickOpen': return <QuickOpen />;
    case 'stats': return hasProject ? <Suspense fallback={null}><StatsDialog /></Suspense> : null;
    case 'si':
    case 'publication':
    case 'readiness':
    case 'zotero':
    case 'zoteroUpdate':
    case 'githubConnect':
    case 'syncConflicts':
      return hasProject ? <Suspense fallback={null}><ProjectDialogs dialog={dialog} /></Suspense> : null;
    case null: return null;
  }
}

/** Re-renders everything when the language setting changes. */
function useLanguage(): void {
  useSettings((s) => s.language);
  const current = language();
  useEffect(() => {
    document.documentElement.lang = current;
  }, [current]);
}

export function App() {
  return (
    <ErrorBoundary>
      <Screen />
    </ErrorBoundary>
  );
}

function Screen() {
  useLanguage();
  useTheme();
  useShortcuts();
  const hasProject = useProject((s) => s.info !== null);
  return (
    <>
      <UpdateNotice />
      {hasProject ? (
        <ErrorBoundary>
          <Suspense fallback={<p className="empty" role="status">{t('Opening the project…')}</p>}>
            <ProjectView />
          </Suspense>
        </ErrorBoundary>
      ) : <Welcome />}
      <Dialogs />
      <QuestionHost />
      <Toasts />
    </>
  );
}
