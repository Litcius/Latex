/** Newer releases, for both applications: told about, and installed only when asked. */
import { create } from 'zustand';
import { version as VERSION } from '../../package.json';
import { useSettings } from '../state/settings';

export { VERSION };

export interface Update { version: string; date: string; url: string }
export interface Progress { received: number; total: number | null }
/** Downloads, verifies and installs; present only where the installation can replace itself. */
export interface Installer {
  available: () => Promise<boolean>;
  download: (version: string, progress: (p: Progress) => void) => Promise<void>;
  cancel: () => Promise<void>;
  /** Installs what was downloaded and restarts. */
  apply: () => Promise<void>;
}
export interface UpdateHost {
  check: () => Promise<Update | null>;
  open?: (url: string) => void;
  install?: Installer;
  /** Saves everything before installing; a reason, already translated, when it must not happen now. */
  prepare?: () => Promise<string | null>;
}
/** `error.detail.reason` of the backend. */
export type Reason = 'off' | 'offline' | 'service' | 'reply' | 'unsigned' | 'signature' | 'install' | 'invalid' | 'cancelled';

const KEY = 'litcius.updates';
const DAY = 24 * 60 * 60 * 1000;
const PAGES = 'https://github.com/Litcius/Latex/releases/';

/** `current` is the version that asked: another one starts afresh. */
interface Kept { checkedAt?: number; current?: string; found?: Update | null; skipped?: string }

function load(): Kept {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}) as Kept;
  } catch {
    return {};
  }
}

const keep = (patch: Kept) => localStorage.setItem(KEY, JSON.stringify({ ...load(), ...patch }));

interface State {
  found: Update | null;
  /** hidden until the next start */
  dismissed: boolean;
  /** of the check the user asked for */
  manual: 'idle' | 'checking' | 'done' | Reason;
  installable: boolean;
  phase: 'idle' | 'downloading' | 'installing';
  progress: Progress | null;
  /** why it was not installed: a reason of the backend, or `blocked` with its text */
  problem: { reason: Reason } | { blocked: string } | null;
}

export const initial: State = {
  found: null, dismissed: false, manual: 'idle', installable: false, phase: 'idle', progress: null, problem: null,
};
export const useUpdates = create<State>()(() => ({ ...initial }));

let host: UpdateHost | null = null;

const reasonOf = (e: unknown): Reason | undefined => (e as { detail?: { reason?: Reason } } | null)?.detail?.reason;

async function ask(): Promise<Update | null> {
  if (!host) throw new Error('no update host');
  const found = await host.check();
  keep({ checkedAt: Date.now(), current: VERSION, found });
  return found;
}

/** At start, once the window is up. Says nothing when it cannot check. */
export function startUpdateCheck(to: UpdateHost, delay = 3000): void {
  host = to;
  void to.install?.available().then((installable) => useUpdates.setState({ installable }), () => undefined);
  setTimeout(() => {
    if (!useSettings.getState().checkUpdates) return;
    const kept = load();
    const age = Date.now() - (kept.checkedAt ?? 0);
    const show = (found: Update | null) => {
      if (found && found.version !== load().skipped) useUpdates.setState({ found });
    };
    if (kept.current === VERSION && age >= 0 && age < DAY) show(kept.found ?? null);
    else void ask().then(show, () => undefined);
  }, delay);
}

export async function checkNow(): Promise<void> {
  const { manual, phase } = useUpdates.getState();
  if (manual === 'checking' || phase !== 'idle') return;
  useUpdates.setState({ manual: 'checking' });
  try {
    const found = await ask();
    // Asking again brings a skipped version back.
    keep({ skipped: undefined });
    useUpdates.setState({ found, dismissed: false, manual: 'done', problem: null });
  } catch (e) {
    useUpdates.setState({ manual: reasonOf(e) ?? 'offline' });
  }
}

/** Downloads, saves the user's work, installs, restarts. Any failure leaves this version running. */
export async function updateNow(update: Update): Promise<void> {
  const install = host?.install;
  if (!install || useUpdates.getState().phase !== 'idle') return;
  useUpdates.setState({ phase: 'downloading', progress: null, problem: null });
  try {
    await install.download(update.version, (progress) => useUpdates.setState({ progress }));
    // Cancelling after the last byte still cancels.
    if (useUpdates.getState().phase !== 'downloading') return;
    useUpdates.setState({ phase: 'installing' });
    const blocked = await host?.prepare?.();
    if (blocked) {
      useUpdates.setState({ phase: 'idle', problem: { blocked } });
      return;
    }
    await install.apply();
  } catch (e) {
    const reason = reasonOf(e) ?? 'install';
    useUpdates.setState({ phase: 'idle', problem: reason === 'cancelled' ? null : { reason } });
  }
}

export function cancelUpdate(): void {
  if (useUpdates.getState().phase !== 'downloading') return;
  useUpdates.setState({ phase: 'idle' });
  void host?.install?.cancel().catch(() => undefined);
}

export function openPage(update: Update): void {
  if (update.url.startsWith(PAGES)) host?.open?.(update.url);
}

export function skipVersion(update: Update): void {
  keep({ skipped: update.version });
  useUpdates.setState({ found: null, problem: null });
}

export const dismissNotice = () => useUpdates.setState({ dismissed: true });
