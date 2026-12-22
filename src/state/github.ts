import { create } from 'zustand';
import { errorMessage } from '../platform/backend';
import { backend } from '../platform/platform';
import type { DeviceCode, GithubAuth } from '../platform/types';
import { useUi } from './ui';
import { t } from '../i18n';

export type SignIn =
  | { step: 'idle' }
  | { step: 'starting' }
  | { step: 'code'; code: DeviceCode; deadline: number; problem: string | null }
  | { step: 'expired' | 'denied' }
  | { step: 'failed'; message: string };

interface GithubState {
  /** Null until the backend has answered once. */
  auth: GithubAuth | null;
  signIn: SignIn;
}

export const useGithub = create<GithubState>()(() => ({ auth: null, signIn: { step: 'idle' } }));

let timer: ReturnType<typeof setTimeout> | undefined;
let attempt = 0;

const set = (signIn: SignIn) => useGithub.setState({ signIn });

export async function loadAuth(): Promise<void> {
  try {
    useGithub.setState({ auth: await backend().call('githubAuthStatus', {}) });
  } catch {
    // Without an answer the app simply behaves as signed out.
    useGithub.setState({ auth: { account: null, deviceFlowAvailable: false } });
  }
}

export function cancelSignIn(): void {
  attempt++;
  clearTimeout(timer);
  set({ step: 'idle' });
}

async function poll(mine: number, code: DeviceCode, deadline: number): Promise<void> {
  if (mine !== attempt) return;
  if (Date.now() >= deadline) return set({ step: 'expired' });
  let problem: string | null = null;
  try {
    const { state } = await backend().call('githubDevicePoll', {});
    if (mine !== attempt) return;
    if (state === 'authorized') {
      await loadAuth();
      return set({ step: 'idle' });
    }
    if (state !== 'pending') return set({ step: state });
  } catch (e) {
    problem = errorMessage(e);
  }
  if (mine !== attempt) return;
  set({ step: 'code', code, deadline, problem });
  timer = setTimeout(() => void poll(mine, code, deadline), Math.max(1, code.intervalSecs) * 1000);
}

export async function startSignIn(): Promise<void> {
  cancelSignIn();
  const mine = attempt;
  set({ step: 'starting' });
  try {
    const code = await backend().call('githubDeviceStart', {});
    if (mine !== attempt) return;
    const deadline = Date.now() + code.expiresInSecs * 1000;
    set({ step: 'code', code, deadline, problem: null });
    timer = setTimeout(() => void poll(mine, code, deadline), Math.max(1, code.intervalSecs) * 1000);
  } catch (e) {
    if (mine === attempt) set({ step: 'failed', message: errorMessage(e) });
  }
}

/** Returns an error message, or null on success. The token is never kept here. */
export async function signInWithToken(token: string): Promise<string | null> {
  try {
    const auth = await backend().call('githubSetToken', { token });
    cancelSignIn();
    useGithub.setState({ auth });
    return null;
  } catch (e) {
    return errorMessage(e);
  }
}

export async function signOut(): Promise<void> {
  try {
    await backend().call('githubSignOut', {});
    await loadAuth();
  } catch (e) {
    useUi.getState().notify(t('Cannot sign out: {error}', { error: errorMessage(e) }), 'error');
  }
}
