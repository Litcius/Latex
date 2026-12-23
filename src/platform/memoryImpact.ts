/** Change impact and claims of the in-memory backend: what a test sets, or nothing. */
import { BackendError } from './backend';
import type { ClaimInfo, ImpactOperations, ImpactReport, OpArgs, OpResult, PublicationOperations, SiOperations } from './types';

export interface MemoryImpact { claims?: ClaimInfo[]; report?: ImpactReport }

/** Supporting Information has no in-memory form yet. */
export function memorySi(): { [N in keyof SiOperations]: (args: OpArgs<N>) => OpResult<N> } {
  const none = (): never => {
    throw new BackendError('notFound', 'Supporting Information is not available here');
  };
  return { researchSi: none, researchSiSave: none, researchSiGenerate: none };
}

/** Snapshots have no in-memory form yet. */
export function memoryPublication(): { [N in keyof PublicationOperations]: (args: OpArgs<N>) => OpResult<N> } {
  const none = (): never => {
    throw new BackendError('notFound', 'Snapshots are not available here');
  };
  return {
    researchSnapshots: () => ({ snapshots: [] }),
    researchSnapshotCreate: none,
    researchSnapshot: none,
    researchSnapshotVerify: none,
    researchSnapshotRestore: none,
    researchDiff: none,
    researchValidate: none,
  };
}

export function memoryImpact(state: () => MemoryImpact): { [N in keyof ImpactOperations]: (args: OpArgs<N>) => OpResult<N> } {
  const noClaim = (): never => {
    throw new BackendError('notFound', 'No claim is recorded');
  };
  return {
    researchImpact: () => state().report ?? { sources: [], artifacts: [], occurrences: [], sections: [], claims: [] },
    researchClaims: () => ({ claims: state().claims ?? [], problems: [] }),
    researchClaimCreate: noClaim,
    researchClaimReanchor: noClaim,
    researchClaimRemove: noClaim,
    researchClaimReview: noClaim,
    researchAudit: () => ({ events: [] }),
  };
}
