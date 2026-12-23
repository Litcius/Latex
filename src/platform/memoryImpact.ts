/** Change impact and claims of the in-memory backend: nothing is recorded there. */
import { BackendError } from './backend';
import type { ImpactOperations, OpArgs, OpResult } from './types';

export function memoryImpact(): { [N in keyof ImpactOperations]: (args: OpArgs<N>) => OpResult<N> } {
  const noClaim = (): never => {
    throw new BackendError('notFound', 'No claim is recorded');
  };
  return {
    researchImpact: () => ({ sources: [], artifacts: [], occurrences: [], sections: [], claims: [] }),
    researchClaims: () => ({ claims: [], problems: [] }),
    researchClaimCreate: noClaim,
    researchClaimReanchor: noClaim,
    researchClaimRemove: noClaim,
    researchClaimReview: noClaim,
    researchAudit: () => ({ events: [] }),
  };
}
