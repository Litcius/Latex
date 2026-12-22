import { useState } from 'react';
import { Account } from '../github';
import { bindingFor, chordLabel, chordOf, conflictFor } from '../../commands/keybindings';
import { commandList } from '../../commands/registry';
import { type ThemePreference, useSettings } from '../../state/settings';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';

const close = () => useUi.getState().openDialog(null);

/** Commits only values in range, so a number can be typed digit by digit. */
function NumberField({ label, value, min, max, step, disabled, onCommit }: {
  label: string; value: number; min: number; max: number; step?: number; disabled?: boolean; onCommit: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number" min={min} max={max} step={step} disabled={disabled} value={text}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (n >= min && n <= max) onCommit(n);
        }}
        onBlur={() => setText(String(value))}
      />
    </label>
  );
}

const checks: { key: 'wordWrap' | 'minimap' | 'lineNumbers' | 'autosave'; label: string }[] = [
  { key: 'wordWrap', label: 'Wrap long lines' },
  { key: 'lineNumbers', label: 'Show line numbers' },
  { key: 'minimap', label: 'Show minimap' },
  { key: 'autosave', label: 'Save automatically' },
];

export function SettingsDialog() {
  const settings = useSettings();
  return (
    <Dialog
      title="Settings" size="small" onClose={close}
      footer={(
        <>
          <Button onClick={() => useUi.getState().openDialog('shortcuts')}>Keyboard shortcuts</Button>
          <span className="toolbar-spacer" />
          <Button tone="primary" onClick={close}>Done</Button>
        </>
      )}
    >
      <label className="field">
        <span>Theme</span>
        <select value={settings.theme} onChange={(e) => settings.update({ theme: e.target.value as ThemePreference })}>
          <option value="system">Follow system</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      <NumberField label="Editor font size" min={9} max={32} value={settings.fontSize} onCommit={(fontSize) => settings.update({ fontSize })} />
      {checks.map((c) => (
        <label key={c.key} className="check">
          <input type="checkbox" checked={settings[c.key]} onChange={(e) => settings.update({ [c.key]: e.target.checked })} />
          {c.label}
        </label>
      ))}
      <NumberField
        label="Autosave delay (milliseconds)" min={200} max={60000} step={100} disabled={!settings.autosave}
        value={settings.autosaveDelayMs} onCommit={(autosaveDelayMs) => settings.update({ autosaveDelayMs })}
      />
      <section className="settings-section" aria-label="GitHub account">
        <h3>GitHub</h3>
        <p className="hint">Optional. Keeps a copy of a project in your own GitHub repository.</p>
        <Account />
      </section>
    </Dialog>
  );
}

export function ShortcutsDialog() {
  const overrides = useSettings((s) => s.keybindings);
  const update = useSettings((s) => s.update);
  const [recording, setRecording] = useState<string | null>(null);
  const [problem, setProblem] = useState('');

  const assign = (id: string, chord: string) => {
    const other = conflictFor(chord, id, overrides);
    if (other) {
      setProblem(`${chordLabel(chord)} is already used by “${other.title}”. Remove that shortcut first.`);
    } else {
      update({ keybindings: { ...overrides, [id]: chord } });
      setProblem('');
    }
    setRecording(null);
  };

  return (
    <Dialog
      title="Keyboard shortcuts" onClose={close}
      footer={(
        <>
          <Button onClick={() => (update({ keybindings: {} }), setProblem(''))}>Reset all</Button>
          <span className="toolbar-spacer" />
          <Button tone="primary" onClick={close}>Done</Button>
        </>
      )}
    >
      {problem && <p className="field-error" role="alert">{problem}</p>}
      <table className="table">
        <thead><tr><th>Command</th><th>Shortcut</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {commandList.map((c) => {
            const chord = bindingFor(c, overrides);
            return (
              <tr key={c.id}>
                <td>{c.title}</td>
                <td>
                  <button
                    type="button" className="chip" aria-label={`Change shortcut for ${c.title}`}
                    data-recording={recording === c.id || undefined}
                    onClick={() => setRecording(c.id)} onBlur={() => setRecording(null)}
                    onKeyDown={(e) => {
                      if (recording !== c.id) return;
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.key === 'Escape') return setRecording(null);
                      const next = chordOf(e.nativeEvent);
                      // A bare printable key would make typing impossible.
                      if (next && (next.includes('+') || /^F\d+$/.test(next))) assign(c.id, next);
                    }}
                  >
                    {recording === c.id ? 'Press keys…' : chord ? chordLabel(chord) : 'None'}
                  </button>
                </td>
                <td>
                  <Button tone="quiet" disabled={!chord} aria-label={`Remove shortcut for ${c.title}`} onClick={() => update({ keybindings: { ...overrides, [c.id]: '' } })}>
                    Remove
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Dialog>
  );
}
