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
  /** the PDF a successful compile wrote */
  pdfPath?: string | null;
  /** what the kept PDF was built from, if not the main document */
  document: string | null;
}
export interface Toolchain {
  tools: { name: string; path: string | null; version: string | null }[];
  distribution: string | null;
  /** the TeX folder chosen by hand */
  chosen?: string | null;
}
export interface Snapshot {
  id: string; createdAt: string; label: string | null; reason: 'manual' | 'auto' | 'beforeRestore'; fileCount: number;
}
export interface RecoveryEntry { path: string; text: string; baseRev: Rev | null; savedAt: string; diskRev: Rev | null }
export interface SearchHit { path: string; line: number; column: number; length: number; preview: string }
export interface RecentProject { root: string; name: string; openedAt: string }
export interface SyncRect { page: number; x: number; y: number; width: number; height: number }
export interface SourceLocation { path: string; line: number; column: number }

/** Where the figures of the last build are; `reason` says why that is unknown. */
export type LayoutReason = 'noBuild' | 'stale' | 'engine' | 'notTrusted' | 'toolMissing' | 'failed' | 'differs' | 'cancelled';
export interface LayoutGraphic {
  file: string; line: number; name: string; rect: SyncRect;
  /** \linewidth, \columnwidth and \textwidth where the picture stands, in PDF points */
  lineWidth: number; columnWidth: number; textWidth: number;
}
export interface LayoutFloat {
  id: number; env: 'figure' | 'figure*'; file: string; beginLine: number; endLine: number;
  boxes: SyncRect[]; graphics: LayoutGraphic[]; captions: SyncRect[]; rotated: boolean;
  /** the page has columns that a figure* spans */
  twoColumns?: boolean;
}
export interface LayoutMap { reason: LayoutReason | null; pdfRev: Rev | null; files: Record<string, Rev>; floats: LayoutFloat[] }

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

export interface Operations extends ResearchOperations, ResearchRecoveryOperations, ImpactOperations, SiOperations, PublicationOperations, ZoteroOperations {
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
  /** `path` is a ZIP in the project; `main` is the likeliest main document among `paths`. */
  fsExtractZip: [PP & { dir: string }, { paths: string[]; main: string | null }];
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
  /** looks in this folder first from now on; null forgets it */
  toolchainChoose: [{ dir: string | null }, Toolchain];
  reportSave: [{ dest: string; text: string }, null];
  buildRun: [P & { rootDocument?: string }, BuildResult];
  buildCancel: [P, null];
  /** one page of just `snippet`, set after the preamble of the main document or of `document` */
  renderSnippet: [P & { snippet: string; document: string | null; slot: string }, { base64: string; rev: Rev }];
  /** `document`: what the PDF was built from, null for the main document */
  buildReadPdf: [P, { base64: string; rev: Rev; document: string | null }];
  buildExportPdf: [P & { dest: string }, null];
  /** the `.aux` files of the main document's last run; empty without one */
  buildReadAux: [P, { text: string }];
  buildClean: [P, null];
  buildStandalone: [P & { source: string; name: string }, { base64: string; log: string }];
  synctexForward: [PP & { line: number; column: number }, SyncRect[]];
  synctexInverse: [P & { page: number; x: number; y: number }, SourceLocation | null];
  layoutMap: [P, LayoutMap];
  /** for each span of source lines, the typeset lines that hold only its output */
  layoutLines: [P & { path: string; spans: [number, number][] }, SyncRect[][]];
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

// Change impact and claims: docs/architecture/impact.md.
export type ClaimState =
  | 'unchanged' | 'automaticallyUpdated' | 'reviewRequired' | 'evidenceMissing' | 'evidenceConflict'
  | 'reviewed';
export interface ClaimEvidence { artifactId: string; valueName?: string | null }
export interface SeenEvidence extends ClaimEvidence {
  contentHash?: string; value?: string; uncertainty?: string; unit?: string;
}
export interface FilePlace { file: string; line: number; projectFile?: string | null }
export interface ClaimAnchor {
  status: 'resolved' | 'unresolved';
  path: string; projectPath?: string | null; quote: string;
  /** resolved */
  line?: number; endLine?: number; section?: string | null;
  /** unresolved */
  reason?: 'missing' | 'duplicated' | 'incomplete';
  markers?: FilePlace[]; candidates?: FilePlace[];
}
export interface ClaimInfo {
  claimId: string; note: string | null; createdAt: string; state: ClaimState; reasons: string[];
  evidence: (ClaimEvidence & { previous: SeenEvidence | null; current: SeenEvidence | null })[];
  anchor: ClaimAnchor; reviewedAt: string | null;
  /** pass to the review operation; null if it cannot be reviewed */
  stateHash: string | null;
}
export interface TextEdit { path: string; projectPath?: string | null; from: number; to: number; text: string }
export interface ImpactValue {
  name: string; kind: 'value' | 'coefficient' | 'statistic'; unit?: string;
  previous?: string; current?: string; previousUncertainty?: string; currentUncertainty?: string;
  changed?: boolean; difference?: number; relativeDifference?: number;
}
export interface ImpactReport {
  sources: string[];
  artifacts: {
    artifactId: string; type: string; name: string | null; path: string; projectPath?: string | null;
    state: ArtifactState; reasons: string[]; source: boolean;
    previous: { available: true; contentHash: string } | { available: false; reason: 'notKept' | 'unreadable' };
    contentHash: string | null; contentChanged: boolean | null; values: ImpactValue[];
  }[];
  occurrences: (FilePlace & {
    artifactId: string; kind: 'input' | 'figure' | 'macro' | 'caption' | 'reference';
    text: string; section?: string;
  })[];
  sections: string[];
  claims: ClaimInfo[];
}
export interface AuditEvent {
  eventId: string; at: string; kind: string; claimId?: string;
  reviewed?: { text?: string; evidence: SeenEvidence[] };
  artifacts?: { artifactId: string; before?: string; after?: string }[];
}
// Zotero on this computer, docs/architecture/zotero.md. Errors carry `detail.reason`, a state below.
export interface ZoteroStatus {
  state: 'ready' | 'notRunning' | 'notAllowed' | 'unsupported' | 'error';
  betterBibtex: boolean;
  /** what the user can do, in English; empty when ready */
  message: string;
}
export interface ZoteroRef { library: string; itemKey: string }
export interface ZoteroHit extends ZoteroRef {
  libraryName: string; title: string; creators: string; year: string; type: string; citationKey: string | null;
}
/** Pass to `planZoteroAdd` / `planZoteroRefresh` of `@litcius/latex-model`. */
export interface ZoteroItem extends ZoteroRef {
  format: 'bibtex' | 'biblatex'; citationKey: string | null; bibtex: string; doi: string;
}
export interface ZoteroOperations {
  zoteroStatus: [Record<never, never>, ZoteroStatus];
  /** empty query: recent items. `library` is `user` or `group:<id>` */
  zoteroSearch: [{ query: string; library?: string; limit?: number }, { items: ZoteroHit[]; truncated: boolean }];
  zoteroItems: [{ items: ZoteroRef[]; format: 'bibtex' | 'biblatex' }, { items: ZoteroItem[]; missing: ZoteroRef[] }];
}

// Publication snapshots and research diff, docs/architecture/publication.md.
export interface SnapshotSummary { name: string; createdAt?: string; note?: string | null; files?: number; warnings?: number; problem?: string }
export interface SnapshotRecord {
  schemaVersion: string; name: string; createdAt: string; note?: string;
  files: { path: string; projectPath: string | null; sha256: string; size: number; role: string; stored: boolean }[];
  artifacts: { artifactId: string; type: string; name?: string; path: string; dependencies: string[]; configuration?: unknown; state: string }[];
  claims: unknown[]; software: string[]; warnings: string[];
}
export interface SnapshotCheck {
  name: string; intact: boolean;
  problems: { path: string; problem: 'missing' | 'changed' | 'added' | 'notListed' }[];
  activityLog: 'matches' | 'differs' | 'notRecorded';
  notKept: { path: string; sha256: string; available: boolean }[];
}
export type DiffCause = 'data' | 'method' | 'dataAndMethod' | 'environment' | 'unexplained';
export type DiffChange = 'added' | 'removed' | 'changed';
export interface DiffLine { sign: '+' | '-'; line: number; text: string }
export interface DiffFile {
  path: string; change: DiffChange; cause?: DiffCause;
  /** null: too many lines, or the bytes are not available */
  lines?: DiffLine[] | null;
  detail?: {
    rowsBefore: number; rowsAfter: number; addedColumns: string[]; removedColumns: string[];
    changedCells: Record<string, number>;
    examples: { row: number; column: string; before?: string; after?: string }[];
  } | null;
}
export interface DiffValue { value?: string; uncertainty?: string; unit?: string }
export interface ResearchDiff {
  from: string; to: string | null;
  datasets: DiffFile[]; figures: DiffFile[]; tables: DiffFile[];
  manuscript: DiffFile[]; supplementary: DiffFile[]; other: DiffFile[];
  processing: { path: string; step?: string; change: DiffChange; before?: unknown; after?: unknown; lines?: DiffLine[] | null }[];
  parameters: { artifactId: string; before: unknown; after: unknown }[];
  results: { path: string; name: string; before: DiffValue | null; after: DiffValue | null; difference: number | null; cause: DiffCause }[];
  claims: { claimId: string; change: DiffChange | 'evidenceChanged'; changedEvidence: string[]; quote: string | null }[];
  environment: { added: string[]; removed: string[] };
  dependencies: { added: [string, string][]; removed: [string, string][] };
}
export interface ReadinessReport {
  /** no errors were found; not a statement about the science */
  ready: boolean;
  issues: { severity: 'error' | 'warning' | 'info'; code: string; message: string; artifactId?: string; claimId?: string; file?: string; projectFile?: string | null; line?: number }[];
  lastReproducibilityCheck: { at: string; snapshot: string | null; classification: string | null } | null;
  notChecked: string[];
}
export interface PublicationOperations {
  researchValidate: [P, ReadinessReport];
  researchSnapshots: [P, { snapshots: SnapshotSummary[] }];
  /** save open editors first */
  researchSnapshotCreate: [
    P & { name: string; note?: string; datasets?: 'include' | 'hashOnly'; maxStoredBytes?: number },
    { name: string; createdAt: string; checksums: string; files: number; notKept: string[]; warnings: string[] },
  ];
  researchSnapshot: [P & { name: string }, SnapshotRecord];
  researchSnapshotVerify: [P & { name: string }, SnapshotCheck];
  /** `destination`: an absolute path of a new or empty folder */
  researchSnapshotRestore: [
    P & { name: string; destination: string },
    { destination: string; restored: number; takenFromWorkspace: string[]; missing: string[] },
  ];
  /** `to` absent: the workspace now */
  researchDiff: [P & { from: string; to?: string }, ResearchDiff];
}

// Supporting Information, docs/architecture/supporting-information.md.
export type SiKind =
  | 'experiment' | 'datasets' | 'processing' | 'analysis' | 'figures'
  | 'tables' | 'uncertainty' | 'reproducibility' | 'references';
export interface SiPlan {
  schemaVersion: string;
  title?: string;
  /** in document order; `artifacts` absent means all of the kind */
  sections: { id: string; kind: SiKind; title?: string; artifacts?: string[] }[];
  bibliography?: { file: string; style?: string };
}
export interface SiReport {
  path: string; projectPath: string | null; exists: boolean; plan: SiPlan;
  sections: { id: string; kind: SiKind | ''; state: 'new' | 'current' | 'outdated' | 'edited' | 'orphaned'; userText: boolean }[];
  gaps: { section: string; artifactId?: string; missing: string; message: string; userText: boolean }[];
  references: {
    labels: { label: string; number: string; kind: 'section' | 'figure' | 'table' }[];
    undefined: { label: string; file: string; projectFile: string | null }[];
    unreferenced: string[];
  };
  outdatedSources: { artifactId: string; state: string; reasons: string[] }[];
}
export interface SiOperations {
  researchSi: [P, SiReport];
  researchSiSave: [P & { plan: SiPlan }, { path: string; projectPath: string | null }];
  /** `overwrite`: edited sections to replace; `preview` writes nothing and adds `text` */
  researchSiGenerate: [P & { overwrite?: string[]; preview?: boolean }, SiReport & { text?: string }];
}

interface ImpactArgs { changed?: string[]; buffers?: Record<string, string> }
interface Buffers { buffers?: Record<string, string> }
interface Selection extends Buffers { path: string; from: number; to: number }
export interface ImpactOperations {
  researchImpact: [P & ImpactArgs, ImpactReport];
  researchClaims: [P & Buffers, { claims: ClaimInfo[]; problems: { path: string; message: string }[] }];
  researchClaimCreate: [
    P & Selection & { evidence: ClaimEvidence[]; note?: string },
    { claimId: string; edits: TextEdit[] },
  ];
  researchClaimReanchor: [P & Selection & { claimId: string }, { claimId: string; edits: TextEdit[] }];
  researchClaimRemove: [P & Buffers & { claimId: string }, { claimId: string; edits: TextEdit[] }];
  researchClaimReview: [P & Buffers & { claimId: string; stateHash: string }, ClaimInfo];
  researchAudit: [P, { events: AuditEvent[] }];
}
