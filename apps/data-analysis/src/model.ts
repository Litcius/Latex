/** Short names for the wire types of platform/types.ts, plus what only the UI needs. */
export type {
  ArtifactState, ArtifactSummary as Artifact, Column, ColumnType, Correlation, Description as Describe, ImportOptions, ImportPreview, Issue,
  Numeric, Page, Pipeline, Regression, RegressionSpec, Row, RowSet, Runtime as RuntimeInfo, ValueRequest as ValueSpec,
  WorkspaceStatus as Status, PipelineResult, RecentWorkspace,
} from './platform/types';
import type { ColumnMetadata, DatasetMetadata, Pipeline, PipelineResult } from './platform/types';

export type Step = Pipeline['steps'][number];
export type StepReport = PipelineResult['steps'][number];
export type Uncertainty = NonNullable<ColumnMetadata['uncertainty']>;
export type Metadata = DatasetMetadata;
