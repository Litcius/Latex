/** Change impact and claims of the in-memory backend: what a test sets, or nothing. */
import { BackendError } from './backend';
import type { ClaimInfo, ImpactOperations, ImpactReport, OpArgs, OpResult } from './types';

export interface MemoryImpact { claims?: ClaimInfo[]; report?: ImpactReport }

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
