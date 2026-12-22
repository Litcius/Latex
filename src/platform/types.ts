/** Wire types of docs/architecture/ipc-contract.md. */
export type Rev = string;
export type Engine = 'pdflatex' | 'xelatex' | 'lualatex' | 'tectonic';
export type Encoding = 'utf-8' | 'utf-8-bom' | 'latin1';
export type ErrorCode =
  | 'notFound' | 'exists' | 'conflict' | 'invalidPath' | 'notTrusted'
  | 'invalidInput' | 'toolMissing' | 'cancelled' | 'io';

export interface FileNode { path: string; name: string; kind: 'file' | 'dir'; size: number; children?: FileNode[] }
export interface BuildConfig {
  rootDocument: string | null; engine: Engine; useLatexmk: boolean; extraArgs: string[];
  buildDir: string; timeoutSecs: number; autoCompile: boolean; shellEscape: boolean;
}
export interface ProjectInfo {
  id: string; root: string; name: string; trusted: boolean; config: BuildConfig; rootCandidates: string[];
}
export interface TextFile { path: string; text: string; rev: Rev; encoding: Encoding }
export interface Diagnostic {
  severity: 'error' | 'warning' | 'info'; message: string; file: string | null; line: number | null;
  source: 'latex' | 'bibtex' | 'biber' | 'engine'; hint: string | null; context: string | null;
}
export interface BuildResult {
  buildId: string; status: 'success' | 'failed' | 'cancelled' | 'timeout'; durationMs: number;
  pdfAvailable: boolean; pdfRev: Rev | null; diagnostics: Diagnostic[]; log: string; command: string;
}
export interface Toolchain {
  tools: { name: string; path: string | null; version: string | null }[];
  distribution: string | null;
}
export interface Snapshot {
  id: string; createdAt: string; label: string | null; reason: 'manual' | 'auto' | 'beforeRestore'; fileCount: number;
}
export interface RecoveryEntry { path: string; text: string; baseRev: Rev | null; savedAt: string; diskRev: Rev | null }
export interface SearchHit { path: string; line: number; column: number; length: number; preview: string }
export interface RecentProject { root: string; name: string; openedAt: string }
export interface SyncRect { page: number; x: number; y: number; width: number; height: number }
export interface SourceLocation { path: string; line: number; column: number }

export interface GithubAccount { login: string; avatarUrl: string | null; persistent: boolean }
export interface GithubAuth { account: GithubAccount | null; deviceFlowAvailable: boolean }
export interface DeviceCode { userCode: string; verificationUri: string; expiresInSecs: number; intervalSecs: number }
export type DeviceState = 'pending' | 'authorized' | 'expired' | 'denied';
export type SyncState =
  | 'disconnected' | 'idle' | 'pending' | 'syncing' | 'offline' | 'authRequired' | 'conflict' | 'paused' | 'error';
export interface SyncStatus {
  projectId: string; state: SyncState; repoUrl: string | null; branch: string | null; ahead: number;
  lastSyncedAt: string | null; message: string | null; conflicts: string[]; skipped: string[];
}
export interface SyncConfig { auto: boolean; quietSecs: number; maxWaitSecs: number }
export interface Commit { id: string; shortId: string; message: string; author: string; time: string }
export interface ConflictSides { base: string | null; ours: string | null; theirs: string | null }
export interface Resolution { path: string; choice: 'ours' | 'theirs' | 'merged'; text?: string }

type P = { projectId: string };
type PP = P & { path: string };

export interface Operations {
  projectOpen: [{ root: string }, ProjectInfo];
  projectCreate: [{ parent: string; name: string; template: string }, ProjectInfo];
  projectImportZip: [{ zipPath: string; parent: string; name: string }, ProjectInfo];
  projectExportZip: [P & { dest: string }, { fileCount: number }];
  projectClose: [P, null];
  projectRecent: [Record<string, never>, RecentProject[]];
  projectSetConfig: [P & { config: BuildConfig }, ProjectInfo];
  projectSetTrust: [P & { trusted: boolean }, ProjectInfo];
  fsTree: [P, FileNode];
  fsReadText: [PP, TextFile];
  fsReadBinary: [PP, { base64: string; rev: Rev }];
  fsWriteText: [PP & { text: string; baseRev: Rev | null; encoding?: Encoding }, { rev: Rev }];
  fsWriteBinary: [PP & { base64: string; overwrite: boolean }, { rev: Rev }];
  fsCreateDir: [PP, null];
  fsDelete: [PP, null];
  fsDuplicate: [PP, { path: string }];
  fsRename: [P & { from: string; to: string }, null];
  searchProject: [
    P & { query: string; regex: boolean; caseSensitive: boolean; wholeWord: boolean },
    { hits: SearchHit[]; truncated: boolean },
  ];
  snapshotCreate: [P & { label: string | null }, Snapshot];
  snapshotList: [P, Snapshot[]];
  snapshotReadFile: [P & { id: string; path: string }, { text: string }];
  snapshotFiles: [P & { id: string }, string[]];
  snapshotRestore: [P & { id: string }, null];
  recoverySave: [PP & { text: string; baseRev: Rev | null }, null];
  recoveryList: [P, RecoveryEntry[]];
  recoveryDiscard: [PP, null];
  toolchainDetect: [Record<string, never>, Toolchain];
  buildRun: [P, BuildResult];
  buildCancel: [P, null];
  buildReadPdf: [P, { base64: string; rev: Rev }];
  buildExportPdf: [P & { dest: string }, null];
  buildClean: [P, null];
  buildStandalone: [P & { source: string; name: string }, { base64: string; log: string }];
  synctexForward: [PP & { line: number; column: number }, SyncRect[]];
  synctexInverse: [P & { page: number; x: number; y: number }, SourceLocation | null];
  referenceLookupDoi: [{ doi: string }, { bibtex: string }];
  githubAuthStatus: [Record<string, never>, GithubAuth];
  githubDeviceStart: [Record<string, never>, DeviceCode];
  githubDevicePoll: [Record<string, never>, { state: DeviceState }];
  githubSetToken: [{ token: string }, GithubAuth];
  githubSignOut: [Record<string, never>, null];
  syncConnect: [P & { repoName: string; private: boolean }, SyncStatus];
  syncStatus: [P, SyncStatus];
  syncNow: [P, SyncStatus];
  syncNotifySaved: [P & { manual: boolean }, null];
  syncSetConfig: [P & { config: SyncConfig }, SyncConfig];
  syncGetConfig: [P, SyncConfig];
  syncConflictRead: [PP, ConflictSides];
  syncConflictResolve: [P & { resolutions: Resolution[] }, SyncStatus];
  gitLog: [P & { path?: string; limit: number }, Commit[]];
  gitReadFile: [PP & { commit: string }, { text: string }];
}
export type OpName = keyof Operations;
export type OpArgs<N extends OpName> = Operations[N][0];
export type OpResult<N extends OpName> = Operations[N][1];

export interface Events {
  fsChanged: { projectId: string; paths: string[] };
  buildOutput: { projectId: string; buildId: string; chunk: string };
  syncChanged: SyncStatus;
}
export type EventName = keyof Events;
