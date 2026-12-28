import { useState } from 'react';
import { Account } from '../github';
import { bindingFor, chordLabel, chordOf, conflictFor } from '../../commands/keybindings';
import { commandList } from '../../commands/registry';
import { type LanguagePreference, type ThemePreference, useSettings } from '../../state/settings';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { UpdateSettings } from '../../update';
import { t, msg, type MessageKey } from '../../i18n';

const close = () => useUi.getState().openDialog(null);

/** Commits only values in range, so a number can be typed digit by digit. */
function NumberField({ id, label, value, min, max, step, disabled, onCommit }: {
  id: string; label: string; value: number; min: number; max: number; step?: number; disabled?: boolean; onCommit: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  return (
    <label className="field">
      <span>{label}</span>
      <input
        id={id} type="number" min={min} max={max} step={step} disabled={disabled} value={text}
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

const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

const checks: { key: 'wordWrap' | 'minimap' | 'lineNumbers' | 'autosave' | 'graphicPreviews'; label: MessageKey }[] = [
  { key: 'wordWrap', label: msg('Wrap long lines') },
  { key: 'lineNumbers', label: msg('Show line numbers') },
  { key: 'minimap', label: msg('Show minimap') },
  { key: 'autosave', label: msg('Save automatically') },
  { key: 'graphicPreviews', label: msg('Preview pictures in Visual mode') },
];

export function SettingsDialog() {
  const settings = useSettings();
  return (
    <Dialog name="settings"
      title={t('Settings')} size="small" onClose={close}
      footer={(
        <>
          <Button id="dialog-settings-shortcuts" onClick={() => useUi.getState().openDialog('shortcuts')}>{t('Keyboard shortcuts')}</Button>
          <span className="toolbar-spacer" />
          <Button id="dialog-settings-ok" tone="primary" onClick={close}>{t('Done')}</Button>
        </>
      )}
    >
      <label className="field">
        <span>{t('Theme')}</span>
        <select id="settings-theme" value={settings.theme} onChange={(e) => settings.update({ theme: e.target.value as ThemePreference })}>
          <option value="system">{t('Follow system')}</option>
          <option value="light">{t('Light')}</option>
          <option value="dark">{t('Dark')}</option>
        </select>
      </label>
      <label className="field">
        <span>{t('Language')}</span>
        <select id="settings-language" value={settings.language} onChange={(e) => settings.update({ language: e.target.value as LanguagePreference })}>
          <option value="system">{t('Follow system')}</option>
          <option value="en" lang="en">English</option>
          <option value="ko" lang="ko">한국어</option>
        </select>
      </label>
      <NumberField id="settings-font-size" label={t('Editor font size')} min={9} max={32} value={settings.fontSize} onCommit={(fontSize) => settings.update({ fontSize })} />
      {checks.map((c) => (
        <label key={c.key} className="check">
          <input id={`settings-${kebab(c.key)}`} type="checkbox" checked={settings[c.key]} onChange={(e) => settings.update({ [c.key]: e.target.checked })} />
          {t(c.label)}
        </label>
      ))}
      <label className="check">
        <input id="settings-qa-mode" type="checkbox" checked={settings.qaMode} aria-describedby="settings-qa-hint" onChange={(e) => settings.update({ qaMode: e.target.checked })} />
        {t('QA mode')}
      </label>
      <p id="settings-qa-hint" className="hint">{t('Lets a tester program on this computer read the project path, file names and parts of the document from a file.')}</p>
      <NumberField
        id="settings-autosave-delay-ms" label={t('Autosave delay (milliseconds)')} min={200} max={60000} step={100} disabled={!settings.autosave}
        value={settings.autosaveDelayMs} onCommit={(autosaveDelayMs) => settings.update({ autosaveDelayMs })}
      />
      <UpdateSettings />
      <section className="settings-section" aria-label={t('GitHub account')}>
        <h3>GitHub</h3>
        <p className="hint">{t('Optional. Keeps a copy of a project in your own GitHub repository.')}</p>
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
      setProblem(t('{chord} is already used by “{title}”. Remove that shortcut first.', { chord: chordLabel(chord), title: t(other.title) }));
    } else {
      update({ keybindings: { ...overrides, [id]: chord } });
      setProblem('');
    }
    setRecording(null);
  };

  return (
    <Dialog name="shortcuts"
      title={t('Keyboard shortcuts')} onClose={close}
      footer={(
        <>
          <Button id="dialog-shortcuts-reset" onClick={() => (update({ keybindings: {} }), setProblem(''))}>{t('Reset all')}</Button>
          <span className="toolbar-spacer" />
          <Button id="dialog-shortcuts-ok" tone="primary" onClick={close}>{t('Done')}</Button>
        </>
      )}
    >
      {problem && <p className="field-error" role="alert">{problem}</p>}
      <table className="table">
        <thead><tr><th>{t('Command')}</th><th>{t('Shortcut')}</th><th><span className="sr-only">{t('Actions')}</span></th></tr></thead>
        <tbody>
          {commandList.map((c) => {
            const chord = bindingFor(c, overrides);
            return (
              <tr key={c.id}>
                <td>{t(c.title)}</td>
                <td>
                  <button
                    type="button" className="chip" aria-label={t('{chord}: change shortcut for {title}', { chord: chord ? chordLabel(chord) : t('None'), title: t(c.title) })}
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
                    {recording === c.id ? t('Press keys…') : chord ? chordLabel(chord) : t('None')}
                  </button>
                </td>
                <td>
                  <Button tone="quiet" disabled={!chord} aria-label={t('Remove shortcut for {title}', { title: t(c.title) })} onClick={() => update({ keybindings: { ...overrides, [c.id]: '' } })}>
                    {t('Remove')}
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
