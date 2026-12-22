import { useEffect } from 'react';
import { chordOf, runChord } from '../commands/keybindings';
import { BuildConfigDialog, ToolchainDialog } from '../features/build';
import { RecoveryDialogs } from '../features/editor';
import { CommandPalette, QuickOpen } from '../features/palette';
import { SettingsDialog, ShortcutsDialog } from '../features/settings';
import { ImportZipDialog, NewProjectDialog, Welcome } from '../features/welcome';
import { useProject } from '../state/project';
import { useSettings } from '../state/settings';
import { useUi } from '../state/ui';
import { Button } from '../ui/controls';
import { QuestionHost, Toasts } from '../ui/Overlays';
import { useTheme } from '../ui/theme';
import { BuilderHost } from './BuilderHost';
import { StatusBar } from './StatusBar';
import { Toolbar } from './Toolbar';
import { Workspace } from './Workspace';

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
    case 'settings': return <SettingsDialog />;
    case 'shortcuts': return <ShortcutsDialog />;
    case 'palette': return <CommandPalette />;
    case 'quickOpen': return <QuickOpen />;
    case null: return null;
  }
}

export function App() {
  useTheme();
  useShortcuts();
  const hasProject = useProject((s) => s.info !== null);
  const focusMode = useUi((s) => s.focusMode);

  useEffect(() => {
    if (focusMode) void document.documentElement.requestFullscreen?.().catch(() => undefined);
    else if (document.fullscreenElement) void document.exitFullscreen();
  }, [focusMode]);

  return (
    <>
      {hasProject ? (
        <div className={`app ${focusMode ? 'is-focus' : ''}`}>
          {!focusMode && <Toolbar />}
          <Workspace />
          {!focusMode && <StatusBar />}
          {focusMode && (
            <Button className="focus-exit" onClick={() => useUi.getState().toggleFocusMode()}>Exit writing mode</Button>
          )}
        </div>
      ) : <Welcome />}
      <Dialogs />
      <BuilderHost />
      <RecoveryDialogs />
      <QuestionHost />
      <Toasts />
    </>
  );
}
