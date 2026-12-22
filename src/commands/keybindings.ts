import { useSettings } from '../state/settings';
import { type Command, commandList } from './registry';

const isMac = () => typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);

type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** Canonical chord such as `Mod+Shift+P`; `Mod` is Cmd on macOS and Ctrl elsewhere. */
export function chordOf(e: KeyLike, mac = isMac()): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'Dead'].includes(e.key)) return null;
  let key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  // Alt and Shift change the produced character; bind the physical key instead.
  if (/^Key[A-Z]$/.test(e.code) && (e.altKey || e.shiftKey)) key = e.code.slice(3);
  if (/^Digit\d$/.test(e.code) && (e.altKey || e.shiftKey)) key = e.code.slice(5);
  if (key === ' ') key = 'Space';
  const parts: string[] = [];
  if (mac ? e.metaKey : e.ctrlKey) parts.push('Mod');
  if (mac && e.ctrlKey) parts.push('Ctrl');
  if (!mac && e.metaKey) parts.push('Meta');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  return [...parts, key].join('+');
}

const platformChord = (chord: string, mac = isMac()) => (mac ? chord : chord.replace(/^Ctrl\+/, 'Mod+'));

export function bindingFor(command: Command, overrides: Record<string, string>): string {
  return platformChord(overrides[command.id] ?? command.key ?? '');
}

export function chordLabel(chord: string, mac = isMac()): string {
  return chord.replace('Mod', mac ? 'Cmd' : 'Ctrl');
}

export const labelFor = (command: Command): string =>
  chordLabel(bindingFor(command, useSettings.getState().keybindings));

/** The command, other than `id`, already bound to `chord`. */
export function conflictFor(chord: string, id: string, overrides: Record<string, string>): Command | undefined {
  return commandList.find((c) => c.id !== id && bindingFor(c, overrides) === chord);
}

/** `inField`: focus is in a form field, where editor commands must not apply. */
export function runChord(chord: string, overrides: Record<string, string>, inField = false): boolean {
  const command = commandList.find((c) => bindingFor(c, overrides) === chord);
  if (!command || command.enabled?.() === false || (inField && command.category === 'Edit')) return false;
  command.run();
  return true;
}
