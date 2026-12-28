import { create } from 'zustand';

export type ThemePreference = 'system' | 'light' | 'dark';
export type LanguagePreference = 'system' | 'en' | 'ko';
export interface Settings {
  theme: ThemePreference;
  language: LanguagePreference;
  fontSize: number;
  wordWrap: boolean;
  minimap: boolean;
  lineNumbers: boolean;
  autosave: boolean;
  autosaveDelayMs: number;
  /** Ask GitHub once a day whether there is a newer release. */
  checkUpdates: boolean;
  /** Draw TikZ, chemfig and the like in Visual mode. */
  graphicPreviews: boolean;
  /** Publish what the app shows to a file a tester program reads. */
  qaMode: boolean;
  /** Command id to chord; overrides the default binding. Empty string unbinds. */
  keybindings: Record<string, string>;
}

export const defaultSettings: Settings = {
  theme: 'system', language: 'system', fontSize: 14, wordWrap: true, minimap: false, lineNumbers: true,
  autosave: true, autosaveDelayMs: 1200, keybindings: {},
  checkUpdates: true,
  graphicPreviews: true,
  qaMode: false,
};

const KEY = 'litcius.settings';

function load(): Settings {
  try {
    return { ...defaultSettings, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>) };
  } catch {
    return defaultSettings;
  }
}

export const useSettings = create<Settings & { update: (patch: Partial<Settings>) => void }>()((set, get) => ({
  ...load(),
  update: (patch) => {
    set(patch);
    const { update: _update, ...values } = get();
    localStorage.setItem(KEY, JSON.stringify(values));
  },
}));
