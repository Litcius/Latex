/** Dropping an artifact from the panel onto an editor. */
import { insertArtifact, type Place } from '../../lib/researchInsert';
import { ARTIFACT_DRAG } from './dragType';

interface DragLike { dataTransfer: DataTransfer | null; preventDefault: () => void; stopPropagation: () => void }

const carries = (e: DragLike): boolean => !!e.dataTransfer?.types.includes(ARTIFACT_DRAG);

export function allowArtifact(e: DragLike): void {
  if (!carries(e)) return;
  e.preventDefault();
  e.stopPropagation();
  e.dataTransfer!.dropEffect = 'copy';
}

/** `place` says where in which buffer the pointer is; null keeps the cursor. */
export function takeArtifact(e: DragLike, place: () => Place | null): void {
  if (!carries(e)) return;
  e.preventDefault();
  e.stopPropagation();
  const id = e.dataTransfer!.getData(ARTIFACT_DRAG);
  const at = place();
  if (id) void insertArtifact(id, at ?? undefined);
}
