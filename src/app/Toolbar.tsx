import { useState } from 'react';
import { labelFor } from '../commands/keybindings';
import { commandList } from '../commands/registry';
import { BuildControls } from '../features/build';
import { closeProject, useProject } from '../state/project';
import { useUi, type ViewMode } from '../state/ui';
import { Menu } from '../ui/Menu';
import { rovingKeys } from '../ui/controls';
import { IconButton } from '../ui/controls';
import { t, msg, type MessageKey } from '../i18n';

const modes: { id: ViewMode; label: MessageKey }[] = [
  { id: 'source', label: msg('Source') }, { id: 'visual', label: msg('Visual') }, { id: 'split', label: msg('Split') },
];
const INSERT = ['insert.table', 'insert.equation', 'insert.figure', 'insert.plot', 'insert.diagram', 'edit.visual'];

function InsertMenu() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const items = INSERT.map((id) => {
    const command = commandList.find((c) => c.id === id)!;
    return { label: t(command.title), hint: labelFor(command) || undefined, run: command.run };
  });
  return (
    <>
      <button id="toolbar-insert"
        type="button" className="btn btn-quiet" aria-haspopup="menu" aria-expanded={at !== null}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt({ x: box.left, y: box.bottom + 2 });
        }}
      >
        {t('Insert')}
      </button>
      {at && <Menu {...at} label={t('Insert')} items={items} onClose={() => setAt(null)} />}
    </>
  );
}

const hint = (id: string) => {
  const command = commandList.find((c) => c.id === id)!;
  const key = labelFor(command);
  return key ? `${t(command.title)} (${key})` : t(command.title);
};

export function Toolbar() {
  const name = useProject((s) => s.info?.name);
  const trusted = useProject((s) => s.info?.trusted);
  const { sidebar, bottom, mode, setLayout, toggleFocusMode, openDialog } = useUi();
  return (
    <header className="toolbar">
      <IconButton id="toolbar-home" icon="home" label={t('Close project and return to the start screen')} onClick={() => void closeProject()} />
      <IconButton id="toolbar-sidebar" icon="sidebar" label={hint('view.sidebar')} pressed={sidebar} onClick={() => setLayout({ sidebar: !sidebar })} />
      <h1 className="project-name ellipsis">{name}</h1>
      {trusted && <span className="badge">{t('trusted')}</span>}
      <span className="toolbar-spacer" />
      <InsertMenu />
      <span className="toolbar-rule" />
      <div className="segmented" role="radiogroup" aria-label={t('View mode')} onKeyDown={(e) => rovingKeys(e, '[role=radio]')}>
        {modes.map((m) => (
          <button
            key={m.id} id={`toolbar-mode-${m.id}`} type="button" role="radio" aria-checked={mode === m.id} tabIndex={mode === m.id ? 0 : -1}
            onClick={() => setLayout({ mode: m.id })}
          >
            {t(m.label)}
          </button>
        ))}
      </div>
      <IconButton id="toolbar-focus" icon="focus" label={hint('view.focus')} onClick={toggleFocusMode} />
      <span className="toolbar-rule" />
      <BuildControls />
      <span className="toolbar-rule" />
      <IconButton id="toolbar-panel" icon="panelBottom" label={hint('view.panel')} pressed={bottom} onClick={() => setLayout({ bottom: !bottom })} />
      <IconButton id="toolbar-search" icon="search" label={hint('go.quickOpen')} onClick={() => openDialog('quickOpen')} />
      <IconButton id="toolbar-settings" icon="gear" label={hint('view.settings')} onClick={() => openDialog('settings')} />
    </header>
  );
}
