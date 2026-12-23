/** Claim markers, the selection that gets linked, and applying the backend's marker edits. */
import { beforeEach, describe, expect, it } from 'vitest';
import { claimRanges, claimSelection, findQuote, isMarkerOnly } from '../../src/lib/claimMarkers';
import { MemoryBackend, createMemoryPlatform } from '../../src/platform/memory';
import { setPlatform } from '../../src/platform/platform';
import type { ClaimInfo } from '../../src/platform/types';
import { markReviewed, saveLink, useClaims } from '../../src/state/claims';
import { getBuffer, openDocument, useDocuments } from '../../src/state/documents';
import { useProject } from '../../src/state/project';
import { useUi } from '../../src/state/ui';

const TEXT = 'Before.\n\n%litcius:begin:c1\nThe slope is 0.104. %litcius:end:c1\n\nAfter the\nclaim.\n';

describe('claim markers', () => {
  it('finds complete pairs only and recognizes marker lines', () => {
    const [range] = claimRanges(TEXT);
    expect(TEXT.slice(range!.from, range!.to)).toBe('The slope is 0.104.');
    expect(claimRanges('%litcius:begin:c2\nalone\n')).toEqual([]);
    expect(isMarkerOnly('%litcius:end:c1\n')).toBe(true);
    expect(isMarkerOnly('% a note\n%litcius:end:c1')).toBe(false);
  });

  it('widens a selection to white space, and takes the paragraph when nothing is selected', () => {
    const text = 'One two.\n\nThree four\nfive.\n\nSix.';
    const cut = (r: { from: number; to: number } | null) => r && text.slice(r.from, r.to);
    expect(cut(claimSelection(text, 5, 7))).toBe('two.');
    expect(cut(claimSelection(text, 14, 14))).toBe('Three four\nfive.');
    expect(claimSelection('a\n\n\n\nb', 2, 2)).toBeNull();
    expect(claimSelection('%litcius:begin:c\nText. %litcius:end:c\n', 19, 19)).toEqual({ from: 17, to: 22 });
    expect(findQuote(text, 'Three four five.', 3)).toEqual({ from: 10, to: 26 });
  });
});

describe('claims', () => {
  const backend = new MemoryBackend();

  beforeEach(async () => {
    setPlatform(createMemoryPlatform(backend));
    backend.put('claims.tex', 'The slope is 0.104.\n');
    useProject.setState({ info: await backend.call('projectOpen', { root: '/mem' }) });
    useDocuments.setState({ docs: [], activeId: null });
    useUi.setState({ toasts: [] });
  });

  it('applies the marker edits as one undo step, and nothing else', async () => {
    const doc = (await openDocument('claims.tex'))!;
    const buffer = getBuffer(doc.id)!;
    const call = backend.call.bind(backend);
    backend.call = ((name, args) => (name === 'researchClaimCreate'
      ? Promise.resolve({ claimId: 'c1', edits: [
        { path: 'claims.tex', projectPath: 'claims.tex', from: 0, to: 0, text: '%litcius:begin:c1\n' },
        { path: 'claims.tex', projectPath: 'claims.tex', from: 19, to: 19, text: ' %litcius:end:c1' },
      ] })
      : call(name, args))) as typeof backend.call;
    useClaims.setState({ draft: { path: 'claims.tex', from: 0, to: 19, quote: 'The slope is 0.104.' } });
    await saveLink([{ artifactId: 'values' }], '');
    backend.call = call;
    expect(buffer.getText()).toBe('%litcius:begin:c1\nThe slope is 0.104. %litcius:end:c1\n');
    buffer.undo();
    expect(buffer.getText()).toBe('The slope is 0.104.\n');
  });

  it('reviews only what was shown', async () => {
    await markReviewed({ claimId: 'c1', stateHash: null } as ClaimInfo);
    expect(backend.calls.some((c) => c.name === 'researchClaimReview')).toBe(false);
    await markReviewed({ claimId: 'c1', stateHash: 'h' } as ClaimInfo);
    expect(backend.calls.find((c) => c.name === 'researchClaimReview')?.args).toMatchObject({ stateHash: 'h' });
  });
});
