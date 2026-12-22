import { BackendError } from './backend';
import type {
  Commit, ConflictSides, DeviceState, GithubAuth, OpArgs, OpResult, Resolution, SyncConfig, SyncStatus,
} from './types';

type GithubOp =
  | 'githubAuthStatus' | 'githubDeviceStart' | 'githubDevicePoll' | 'githubSetToken' | 'githubSignOut'
  | 'syncConnect' | 'syncStatus' | 'syncNow' | 'syncNotifySaved' | 'syncSetConfig' | 'syncGetConfig'
  | 'syncConflictRead' | 'syncConflictResolve' | 'gitLog' | 'gitReadFile';

export type GithubHandlers = { [N in GithubOp]: (args: OpArgs<N>) => OpResult<N> };

export function disconnectedStatus(): SyncStatus {
  return {
    projectId: 'mem', state: 'disconnected', repoUrl: null, branch: null, ahead: 0,
    lastSyncedAt: null, message: null, conflicts: [], skipped: [],
  };
}

/** The GitHub side of the in-memory backend: just enough state to drive the UI in tests. */
export class MemoryGithub {
  auth: GithubAuth = { account: null, deviceFlowAvailable: true };
  deviceState: DeviceState = 'authorized';
  status: SyncStatus = disconnectedStatus();
  config: SyncConfig = { auto: true, quietSecs: 20, maxWaitSecs: 120 };
  repos = new Set<string>();
  conflicts = new Map<string, ConflictSides>();
  resolved: Resolution[] = [];
  commits: Commit[] = [];
  oldFiles = new Map<string, string>();

  private signIn(): void {
    this.auth = { ...this.auth, account: { login: 'octo', avatarUrl: null, persistent: true } };
  }

  private requireAccount(): void {
    if (!this.auth.account) {
      throw new BackendError('invalidInput', 'Sign in to GitHub first.', { reason: 'authRequired' });
    }
  }

  handlers: GithubHandlers = {
    githubAuthStatus: () => this.auth,
    githubDeviceStart: () => ({
      userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device', expiresInSecs: 900, intervalSecs: 1,
    }),
    githubDevicePoll: () => {
      if (this.deviceState === 'authorized') this.signIn();
      return { state: this.deviceState };
    },
    githubSetToken: ({ token }) => {
      if (!token.startsWith('gh')) throw new BackendError('invalidInput', 'GitHub rejected the token.');
      this.signIn();
      return this.auth;
    },
    githubSignOut: () => {
      this.auth = { ...this.auth, account: null };
      return null;
    },
    syncConnect: ({ repoName }) => {
      this.requireAccount();
      if (this.repos.has(repoName)) throw new BackendError('exists', `A repository named ${repoName} already exists.`);
      this.repos.add(repoName);
      this.status = { ...this.status, state: 'idle', repoUrl: `https://github.com/octo/${repoName}`, branch: 'main' };
      return this.status;
    },
    syncStatus: () => this.status,
    syncNow: () => {
      this.requireAccount();
      return this.status;
    },
    syncNotifySaved: () => null,
    syncSetConfig: ({ config }) => {
      this.config = config;
      if (this.status.state !== 'disconnected') this.status = { ...this.status, state: config.auto ? 'idle' : 'paused' };
      return config;
    },
    syncGetConfig: () => this.config,
    syncConflictRead: ({ path }) => this.conflicts.get(path) ?? { base: null, ours: null, theirs: null },
    syncConflictResolve: ({ resolutions }) => {
      this.resolved = resolutions;
      this.status = { ...this.status, state: 'idle', conflicts: [] };
      return this.status;
    },
    gitLog: () => this.commits,
    gitReadFile: ({ commit, path }) => {
      const text = this.oldFiles.get(`${commit}:${path}`);
      if (text === undefined) throw new BackendError('notFound', `${path} is not in that version.`);
      return { text };
    },
  };
}
