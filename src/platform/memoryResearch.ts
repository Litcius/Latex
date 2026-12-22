/** Research operations of the in-memory backend: a fixed workspace set by a test, or none. */
import { BackendError } from './backend';
import type { OpArgs, OpResult, ResearchArtifact, ResearchInsert, ResearchStatus } from './types';

export interface MemoryResearch {
  status?: ResearchStatus;
  artifacts?: Record<string, ResearchArtifact>;
  inserts?: Record<string, ResearchInsert>;
}

type Names = 'researchStatus' | 'researchAllow' | 'researchArtifact' | 'researchInsert' | 'researchLocate' | 'researchRefresh' | 'researchInit' | 'researchRegister' | 'researchRecover';

const none: ResearchStatus = { workspace: null, artifacts: [], publicationPending: false, problems: [], links: [] };

export function memoryResearch(state: () => MemoryResearch): { [N in Names]: (args: OpArgs<N>) => OpResult<N> } {
  const status = () => state().status ?? none;
  const artifact = (id: string) => {
    const found = state().artifacts?.[id];
    if (!found) throw new BackendError('notFound', `No artifact ${id}`);
    return found;
  };
  return {
    researchStatus: status,
    researchAllow: status,
    researchArtifact: ({ artifactId }) => artifact(artifactId),
    researchInsert: ({ artifactId }) => {
      const found = state().inserts?.[artifactId];
      if (!found) throw new BackendError('invalidInput', `${artifactId} cannot be put into LaTeX`);
      return found;
    },
    researchLocate: () => ({ artifactId: null, certainty: 'none' }),
    researchRefresh: () => ({ updated: [], skipped: [] }),
    researchRecover: () => ({ recovered: [], status: status() }),
    researchInit: status,
    researchRegister: ({ artifactId }) => artifact(artifactId),
  };
}
