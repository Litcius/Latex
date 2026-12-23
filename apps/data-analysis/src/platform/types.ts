// The contract with the Data Analysis backend: docs/architecture/analysis.md.
//
// Tauri: invoke('rpc', { name, args, requestId: crypto.randomUUID() }) and
// invoke('open_external', { url }); events through @tauri-apps/api/event.
// Development server: POST /rpc/{name} with the X-Litcius-Token header and
// GET /events?token=. A rejected call is a BackendErrorShape.

export type ErrorCode =
  | 'notFound' | 'exists' | 'conflict' | 'invalidPath' | 'notTrusted' | 'invalidInput'
  | 'toolMissing' | 'cancelled' | 'io';

export interface BackendErrorShape {
  code: ErrorCode;
  message: string;
  /**
   * `workerCode` and the worker's details (`import.ambiguous`: `issues`,
   * `proposedOptions`), or `reason`: `workerCrashed` | `workerTimeout`.
   */
  detail?: Record<string, unknown>;
}

export type ArtifactState =
  | 'current' | 'stale' | 'processing' | 'failed' | 'missing' | 'conflict' | 'frozen' | 'unknown';

/** Every operation may carry `requestId`, which `analysisCancel` stops. */
type Req<T = Record<never, never>> = T & { requestId?: string };
/** An operation on an open workspace. */
type In<T = Record<never, never>> = Req<T & { workspaceId: string }>;

export interface Runtime {
  available: boolean;
  python: string | null;
  source: 'bundled' | 'chosen' | null;
  /** present when available */
  worker?: { name: string; version: string };
  libraries?: Record<string, string>;
  /** present when not available: what to tell the user */
  problem?: BackendErrorShape;
}

export interface RecentWorkspace { root: string; name: string; openedAt: string }

export interface ArtifactSummary {
  artifactId: string;
  type: string;
  name: string | null;
  path: string;
  state: ArtifactState;
  reasons: string[];
  /** `analysisRegenerate` can run it again */
  regenerable: boolean;
}

export interface WorkspaceStatus {
  workspaceId: string;
  root: string;
  name: string | null;
  initialized: boolean;
  readOnly: boolean;
  publicationPending: boolean;
  problems: { path: string; artifact: string | null; message: string }[];
  artifacts: ArtifactSummary[];
}

export interface Recovery {
  recovered: { id: string; outcome: 'rolledBack' | 'completed' | 'blocked'; message?: string }[];
  status: WorkspaceStatus;
}

/**
 * `error.detail` when `workerCode` is `limit.table`. Only if `confirmable` is
 * true, ask the user; then on import repeat the request with `acceptCells: cells`,
 * otherwise call `analysisAcceptLarge` and repeat the request unchanged.
 */
export interface TableLimitDetail {
  workerCode: 'limit.table';
  /** the dataset to pass to `analysisAcceptLarge`; absent on import */
  artifactId?: string;
  confirmable?: boolean;
  rows?: number; columns?: number; cells?: number;
  maxCells: number; maxRows?: number; hardMaxCells?: number;
  estimatedMemoryBytes?: number;
  availableMemoryBytes?: number | null;
  totalMemoryBytes?: number | null;
}

export interface ReadinessReport {
  /** no errors were found; not a statement about the science */
  ready: boolean;
  issues: { severity: 'error' | 'warning' | 'info'; code: string; message: string; artifactId?: string; claimId?: string; file?: string; projectFile?: string | null; line?: number }[];
  lastReproducibilityCheck: { at: string; snapshot: string | null; classification: string | null } | null;
  notChecked: string[];
}
export interface ReproducibilityReport {
  snapshot: string;
  /** `numerical`: within tolerance; `executed`: ran, something cannot be compared */
  classification: 'bitwise' | 'numerical' | 'executed' | 'partial' | 'failed' | 'notAttempted';
  integrity: { intact: boolean; problems: { path: string; problem: string }[] };
  artifacts: {
    artifactId: string; path?: string;
    outcome: 'identical' | 'withinTolerance' | 'different' | 'notComparable' | 'failed' | 'notRun';
    reason?: string; detail?: unknown;
    environment?: { then: unknown; now: unknown } | null;
  }[];
  missing?: string[];
  tolerance: { relative: number; absolute: number };
  notDone?: string[];
  reason?: string;
}

export interface ImportOptions {
  format?: 'delimited' | 'xlsx' | 'json';
  encoding?: string;
  delimiter?: string;
  quote?: string;
  decimal?: '.' | ',';
  header?: boolean;
  unitsRow?: boolean;
  skipLines?: number;
  commentPrefix?: string;
  missingValues?: string[];
  columnTypes?: { index: number; type: ColumnType }[];
  badRows?: 'error' | 'exclude';
  badValues?: 'error' | 'missing';
  sheet?: string;
}

export type ColumnType = 'number' | 'integer' | 'boolean' | 'text';

export interface ColumnMetadata {
  unit?: string;
  description?: string;
  uncertainty?: { constant: string } | { column: string };
}

export interface Column extends ColumnMetadata { name: string; type: ColumnType }

/** `data/metadata/*.json`; other keys are kept. */
export interface DatasetMetadata {
  schemaVersion?: string;
  description?: string;
  columns?: Record<string, ColumnMetadata>;
  [key: string]: unknown;
}

export interface Issue {
  code: string;
  severity: 'info' | 'warning' | 'ambiguity';
  message: string;
  option?: string;
  candidates?: unknown[];
  column?: string;
  count?: number;
  lines?: number[];
}

export interface Row { row: number; cells: (string | null)[] }

export interface ImportPreview {
  sha256: string;
  size: number;
  options: ImportOptions;
  issues: Issue[];
  needsDecision: boolean;
  rows: number;
  columns: Column[];
  preview: Row[];
  suggestedUnits: { column: string; unit: string }[];
  sheets?: string[];
}

export interface Page { offset: number; total: number; columns: string[]; rows: Row[] }

/** A non-finite number arrives as `{ $float }`. */
export type Numeric = number | { $float: 'NaN' | 'Infinity' | '-Infinity' };

export interface Description {
  columns: {
    column: string; n: number; missing: number; nonFiniteExcluded: number; ddof: 0 | 1;
    unit?: string; mean?: Numeric; median?: Numeric; min?: Numeric; max?: Numeric;
    quantiles?: { probability: number; value: Numeric }[];
    variance?: Numeric; std?: Numeric; standardError?: Numeric;
    meanConfidenceInterval?: { level: number; lower: Numeric; upper: Numeric; method: string };
    warnings: string[];
  }[];
  quantileMethod: string;
  assumptions: string[];
}

export interface Correlation {
  method: 'pearson' | 'spearman';
  columns: string[];
  matrix: Numeric[][];
  n: number;
  excludedRows: [number, number][];
  missingHandling: string;
  assumptions: string[];
}

export interface RegressionSpec {
  model: 'linear' | 'multiple' | 'polynomial';
  y: string;
  x: string | string[];
  degree?: number;
  intercept?: boolean;
  weights?:
    | { kind: 'sigma'; sigma: 'absolute' | 'relative'; column?: string; constant?: string; fromUncertainty?: boolean }
    | { kind: 'weight'; column?: string; constant?: string };
  missing?: 'error' | 'exclude';
  confidence?: number;
}

/** A number to publish as a LaTeX macro; `quantity` is a key of `quantities`. */
export interface ValueRequest {
  quantity: string;
  name: string;
  digits?: number;
  uncertaintyDigits?: number;
  description?: string;
}

export interface Regression {
  model: string;
  y: string;
  x: string[];
  intercept: boolean;
  n: number;
  parameters: number;
  degreesOfFreedom: number;
  excludedRows: [number, number][];
  weights: Record<string, unknown>;
  coefficients: {
    term: string; estimate: Numeric; standardError: Numeric; lower: Numeric; upper: Numeric;
    statistic?: Numeric; pValue?: Numeric; unit?: string;
  }[];
  covariance: Numeric[][];
  confidence: { level: number; method: string };
  residualSumOfSquares: Numeric;
  residualStandardDeviation: Numeric;
  rSquared?: Numeric;
  adjustedRSquared?: Numeric;
  rSquaredDefinition: string;
  chiSquared?: Numeric;
  reducedChiSquared?: Numeric;
  conditionNumber: Numeric;
  assumptions: string[];
  warnings: { code: string; message: string }[];
  quantities: { key: string; value: number; unit?: string; uncertainty?: number; sampleCount?: number }[];
  /** when `values` were given */
  valuesDocument?: { schemaVersion: string; values: Record<string, unknown>[] };
  /** when `residuals` was asked for; cells are text, as in pages */
  residuals?: {
    rows: { row: number; x: (string | null)[]; observed: string | null; fitted: string | null; residual: string | null }[];
    total: number;
    truncated: boolean;
  };
}

export interface Publication<R = unknown> {
  generationId: string;
  artifacts: { artifactId: string; path: string }[];
  result: R;
}

export interface PipelineResult {
  rows: number;
  columns: Column[];
  steps: {
    index: number; op: string; id?: string; enabled: boolean; rowsIn: number; rowsOut: number;
    removed: Record<string, RowSet>; flagged: Record<string, RowSet>; filled: Record<string, RowSet>;
    warnings: unknown[]; groups?: unknown[];
  }[];
}

export interface RowSet { count: number; ranges: [number, number][]; truncated: boolean }

export interface Pipeline {
  schemaVersion: '1.0';
  /** see `analysisPipelineSchema` */
  steps: ({ op: string; id?: string; enabled?: boolean } & Record<string, unknown>)[];
}

export interface FitSpec {
  model: 'exponential' | 'logarithmic' | 'power' | 'custom';
  y: string;
  x: string | string[];
  expression?: string;
  parameters?: { name: string; start?: number; min?: number; max?: number }[];
  weights?: RegressionSpec['weights'];
  missing?: 'error' | 'exclude';
  confidence?: number;
  maxEvaluations?: number;
}

/** docs/architecture/worker-protocol.md, section 9. */
export interface TestSpec {
  test: 't_one_sample' | 't_two_sample' | 't_paired' | 'anova_oneway' | 'chi_square_goodness'
    | 'chi_square_independence' | 'normality' | 'mann_whitney' | 'wilcoxon' | 'kruskal_wallis';
  column?: string;
  columns?: string[];
  group?: string;
  mu?: number;
  alternative?: string;
  equalVariances?: boolean;
  method?: 'shapiro' | 'dagostino';
  expected?: string;
  confidence?: number;
}

export interface TestResult {
  statisticName: string;
  statistic: Numeric;
  degreesOfFreedom?: Numeric | Numeric[];
  pValue: Numeric;
  n: unknown;
  effectSizes: { name: string; value: Numeric; [key: string]: unknown }[];
  assumptions: string[];
  warnings: { code: string; message: string }[];
  interpretation: unknown;
  /** what `values` may refer to */
  quantities: { key: string; value: number }[];
  [key: string]: unknown;
}

export interface TableLayout {
  /** default `booktabs`; `plain` needs no package */
  style?: 'booktabs' | 'plain';
  siunitx?: boolean;
  /** significant digits; without it dataset cells keep their text */
  digits?: number;
  caption?: string;
  label?: string;
}

export type TableContent =
  | { kind: 'rows'; columns?: string[]; offset?: number; limit?: number }
  | { kind: 'describe'; columns?: string[]; ddof?: 0 | 1; confidence?: number }
  | { kind: 'correlation'; columns: string[]; method?: 'pearson' | 'spearman' }
  | ({ kind: 'regression' } & RegressionSpec)
  | ({ kind: 'fit' } & FitSpec)
  | ({ kind: 'test' } & TestSpec);

export interface PublishTableArgs {
  datasetId: string;
  outputId: string;
  content: TableContent;
  layout?: TableLayout;
}

export interface FigureArgs {
  outputId?: string;
  /** name used by the configuration's series -> artifact id */
  datasets: Record<string, string>;
  /** see `analysisPlotSchema`; `font.file` is refused */
  config: Record<string, unknown>;
}

export interface Files {
  files: { artifactId: string; path: string; text: string; exists: boolean }[];
}

/** Give exactly one of `regression`, `fit` and `test`. */
export interface PublishArgs {
  datasetId: string;
  outputId: string;
  regression?: RegressionSpec;
  fit?: FitSpec;
  test?: TestSpec;
  values?: ValueRequest[];
  /** file name of the values and macro files; default `outputId` */
  stem?: string;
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
interface ImpactArgs { changed?: string[]; buffers?: Record<string, string> }
interface Buffers { buffers?: Record<string, string> }
interface Selection extends Buffers { path: string; from: number; to: number }
interface JobInput { name: string; artifact: string }
interface ModelRecord { outputId: string; dataset: string; values: ValueRequest[] }

export type RecordedJob =
  | { kind: 'pipeline'; outputId: string; dataset: string; pipeline: string; inputs: JobInput[] }
  | (ModelRecord & { kind: 'regression'; parameters: RegressionSpec })
  | (ModelRecord & { kind: 'fit'; parameters: FitSpec })
  | (ModelRecord & { kind: 'test'; parameters: TestSpec })
  | { kind: 'table'; outputId: string; dataset: string; content: TableContent; layout: TableLayout }
  | {
      kind: 'figure'; outputId: string; datasets: JobInput[]; config: Record<string, unknown>;
      formats: ('svg' | 'png' | 'pgfplots')[];
    };

export interface Operations {
  analysisRuntime: [Req, Runtime];
  analysisSetPython: [Req<{ path: string | null }>, Runtime];
  analysisCancel: [{ requestId: string }, { found: boolean }];
  analysisRecent: [Req, RecentWorkspace[]];
  analysisRemoveRecent: [Req<{ root: string }>, RecentWorkspace[]];
  analysisCreate: [Req<{ root: string; name?: string }>, WorkspaceStatus];
  analysisOpen: [Req<{ root: string }>, WorkspaceStatus];
  analysisStatus: [In, WorkspaceStatus];
  analysisRecover: [In<{ force?: boolean }>, Recovery];
  analysisImportPreview: [Req<{ path: string; options?: ImportOptions; rows?: number; acceptCells?: number }>, ImportPreview];
  analysisImport: [
    In<{
      path: string; artifactId: string; name?: string; options?: ImportOptions; metadata?: DatasetMetadata;
      acceptProposals?: boolean; mode?: 'copy' | 'register'; newVersion?: boolean;
      /** The user has agreed to open a table of this many cells. */
      acceptCells?: number;
    }>,
    { artifactId: string; path: string; rows: number; columns: Column[]; issues: Issue[] },
  ];
  analysisPage: [In<{ artifactId: string; offset?: number; limit?: number; columns?: string[] }>, Page];
  analysisMetadata: [
    In<{ artifactId: string }>,
    { artifactId: string; rows: number; columns: Column[]; metadata: DatasetMetadata; hash: string | null },
  ];
  analysisSetMetadata: [
    In<{ artifactId: string; metadata: DatasetMetadata; baseHash?: string }>,
    { artifactId: string; metadata: DatasetMetadata; hash: string },
  ];
  analysisPipelineSchema: [Req, { schema: Record<string, unknown> }];
  analysisPipelineValidate: [Req<{ pipeline: Pipeline }>, { valid: true }];
  analysisPipelineSave: [
    In<{ artifactId: string; pipeline: Pipeline; name?: string; baseHash?: string }>,
    { artifactId: string; path: string; hash: string },
  ];
  analysisPipelineGet: [
    In<{ artifactId: string }>,
    { artifactId: string; path: string; pipeline: Pipeline; hash: string },
  ];
  analysisRunPipeline: [
    In<{
      datasetId: string; pipelineId: string; outputId: string;
      inputs?: Record<string, string>; overwrite?: boolean;
    }>,
    Publication<PipelineResult>,
  ];
  analysisDescribe: [
    In<{ datasetId: string; columns?: string[]; ddof?: 0 | 1; confidence?: number; quantiles?: number[] }>,
    Description,
  ];
  analysisCorrelation: [
    In<{ datasetId: string; columns: string[]; method?: 'pearson' | 'spearman' }>,
    Correlation,
  ];
  analysisRegression: [
    In<{ datasetId: string; regression: RegressionSpec; values?: ValueRequest[]; residuals?: boolean }>,
    Regression,
  ];
  analysisFit: [
    In<{ datasetId: string; fit: FitSpec; values?: ValueRequest[]; residuals?: boolean }>,
    Regression & { convergence: Record<string, unknown> },
  ];
  analysisTest: [In<{ datasetId: string; test: TestSpec }>, TestResult];
  /** `result` is the regression, fit or test */
  analysisPublish: [In<PublishArgs & { overwrite?: boolean }>, Publication<Regression | TestResult>];
  /** What `analysisPublish` would write; writes nothing. */
  analysisPublishPreview: [In<PublishArgs>, Files];
  analysisTablePreview: [In<PublishTableArgs>, Files];
  analysisPublishTable: [In<PublishTableArgs & { overwrite?: boolean }>, Publication<{ rows: number }>];
  analysisPlotSchema: [Req, { schema: Record<string, unknown> }];
  analysisFigurePreview: [
    In<FigureArgs>,
    /** `svg`, or for large figures `png` (base64) */
    { svg?: string; png?: string; series: unknown[]; fits: unknown[]; warnings: unknown[] },
  ];
  /** writes `<id>` (PDF), `<id>-config`, `<id>-data` (CSV) and `<id>-<format>` */
  analysisPublishFigure: [
    In<FigureArgs & { outputId: string; formats?: ('svg' | 'png' | 'pgfplots')[]; overwrite?: boolean }>,
    Publication<{ series: unknown[]; fits: unknown[]; warnings: unknown[] }>,
  ];
  /** The text of a published result or plot configuration (at most 4 MiB). */
  analysisRead: [In<{ artifactId: string }>, { artifactId: string; path: string; text: string }];
  analysisRegenerate: [
    In<{ artifactId?: string }>,
    {
      regenerated: string[];
      failed: { artifactId: string; error: BackendErrorShape }[];
      skipped: { artifactId: string; reason: string }[];
    },
  ];
  /** The job that published an artifact; null if this application did not. */
  analysisAcceptLarge: [In<{ artifactId: string; acceptCells: number }>, Record<string, never>];
  analysisSnapshots: [In<Record<never, never>>, { snapshots: { name: string; createdAt?: string; note?: string | null; problem?: string }[] }];
  analysisReproduce: [
    Req<In<{ name: string; tolerance?: { relative: number; absolute: number } }>>,
    ReproducibilityReport,
  ];
  analysisValidate: [In<Record<never, never>>, ReadinessReport];
  analysisRecorded: [In<{ artifactId: string }>, { job: RecordedJob | null }];
  analysisImpact: [In<ImpactArgs>, ImpactReport];
  analysisClaims: [In<Buffers>, { claims: ClaimInfo[]; problems: { path: string; message: string }[] }];
  analysisClaimCreate: [
    In<Selection & { evidence: ClaimEvidence[]; note?: string }>,
    { claimId: string; edits: TextEdit[] },
  ];
  analysisClaimReanchor: [In<Selection & { claimId: string }>, { claimId: string; edits: TextEdit[] }];
  analysisClaimRemove: [In<Buffers & { claimId: string }>, { claimId: string; edits: TextEdit[] }];
  analysisClaimReview: [In<Buffers & { claimId: string; stateHash: string }>, ClaimInfo];
  analysisAudit: [In, { events: AuditEvent[] }];
}

export type OpName = keyof Operations;
export type OpArgs<N extends OpName> = Operations[N][0];
export type OpResult<N extends OpName> = Operations[N][1];

export interface Events {
  analysisProgress: { requestId: string | null; stage: string; done: number | null; total: number | null };
}

export type EventName = keyof Events;
