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

export interface Operations extends ResearchOperations, ResearchRecoveryOperations {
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

/* ---------- research workspace (docs/architecture/research.md) ---------- */
export type ArtifactState =
  | 'current' | 'stale' | 'processing' | 'failed' | 'missing' | 'conflict' | 'frozen' | 'unknown';
export interface ResearchWorkspace {
  root: string; relation: 'project' | 'parent'; projectPath: string; access: 'granted' | 'required';
  name: string | null; initialized: boolean; readOnly: boolean | null;
}
export interface ResearchArtifactSummary {
  artifactId: string; type: string; name: string | null; path: string; projectPath: string | null;
  state: ArtifactState; reasons: string[];
}
export interface ResearchLink {
  artifactId: string; path: string; state: 'current' | 'outdated' | 'edited' | 'missing' | 'orphaned';
}
export interface ResearchStatus {
  workspace: ResearchWorkspace | null; artifacts: ResearchArtifactSummary[]; publicationPending: boolean;
  problems: { path: string; artifact: string | null; message: string }[]; links: ResearchLink[];
}
export interface ResearchRelated {
  artifactId: string; type: string | null; name: string | null; path: string | null;
  state: ArtifactState; direct: boolean;
}
export interface ResearchValue {
  name: string; value: string; unit?: string; uncertainty?: string; sampleCount?: number; description?: string;
}
export interface ResearchArtifact extends ResearchArtifactSummary {
  manifest: Record<string, unknown>;
  contentHash: { recorded: string | null; current: string | null };
  previousOutput: { hash: string; size: number } | null;
  values: ResearchValue[] | null;
  inputs: {
    artifactId: string; path: string | null; usedHash: string | null; currentHash: string | null;
    changed: boolean | null;
  }[];
  upstream: ResearchRelated[];
  downstream: ResearchRelated[];
  generation: {
    generationId: string | null; generator: { name: string; version: string | null } | null;
    generatedAt: string | null; configuration: Record<string, unknown> | null; members: string[];
  } | null;
  unknown: string[];
}
export interface ResearchInsert {
  artifactId: string; snippet: string; packages: string[]; inputs: string[];
  preamble: { path: string; baseRev: Rev | null; edits: { from: number; to: number; insert: string }[] } | null;
  copied: string[]; state: ArtifactState; warnings: string[];
}
export interface ResearchLocation { artifactId: string | null; certainty: 'path' | 'macro' | 'marker' | 'none' }
/** Join to `Operations` (`interface Operations extends ResearchOperations {}`) together with
 *  the in-memory backend's handlers, which must cover every operation. */
export interface ResearchOperations {
  researchStatus: [P, ResearchStatus];
  researchAllow: [P & { root: string; allow: boolean }, ResearchStatus];
  researchArtifact: [P & { artifactId: string }, ResearchArtifact];
  researchInsert: [
    PP & { artifactId: string; macroName?: string | null; buffers?: Record<string, string> },
    ResearchInsert,
  ];
  researchLocate: [
    P & ({ reference: string } | { path: string; line: number; column: number; text?: string }),
    ResearchLocation,
  ];
  researchRefresh: [P, { updated: string[]; skipped: { path: string; reason: string }[] }];
  researchInit: [P & { name?: string }, ResearchStatus];
  researchRegister: [
    PP & { artifactId: string; type: string; name?: string; dependencies?: string[] },
    ResearchArtifact,
  ];
}
export interface Events {
  researchChanged: { projectId: string; paths: string[] };
}
export interface ResearchRecovery {
  recovered: { id: string; outcome: 'rolledBack' | 'completed' | 'blocked'; message?: string }[];
  status: ResearchStatus;
}
export interface ResearchRecoveryOperations {
  researchRecover: [P & { force?: boolean }, ResearchRecovery];
}
