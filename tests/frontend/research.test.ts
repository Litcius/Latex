/** The research store: access, builds while results are published, and dropped project answers. */
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryBackend, createMemoryPlatform } from '../../src/platform/memory';
import { setPlatform } from '../../src/platform/platform';
import type { ResearchStatus } from '../../src/platform/types';
import { useProject } from '../../src/state/project';
import { loadResearch, prepareResearchBuild, useResearch } from '../../src/state/research';
import { useUi } from '../../src/state/ui';

const status = (patch: Partial<ResearchStatus>): ResearchStatus => ({
  workspace: { root: '/mem', relation: 'project', projectPath: '', access: 'granted', name: null, initialized: true, readOnly: false },
  artifacts: [], publicationPending: false, problems: [], links: [], ...patch,
});

describe('building with a research workspace', () => {
  const backend = new MemoryBackend();

  beforeEach(async () => {
    setPlatform(createMemoryPlatform(backend));
    useProject.setState({ info: await backend.call('projectOpen', { root: '/mem' }) });
    useUi.setState({ questions: [] });
  });

  it('builds an ordinary folder without asking anything', async () => {
    backend.research = {};
    expect(await prepareResearchBuild(() => undefined)).toBe(true);
    expect(useUi.getState().questions).toEqual([]);
  });

  it('does not build while a publication is unfinished, and offers to retry', async () => {
    backend.research = { status: status({ publicationPending: true }) };
    let retried = false;
    expect(await prepareResearchBuild(() => (retried = true))).toBe(false);
    const question = useUi.getState().questions[0]!;
    expect(question.message).toContain('nothing was compiled');
    question.resolve({ choice: 'retry', value: '' });
    await new Promise((done) => setTimeout(done));
    expect(retried).toBe(true);
  });

  it('keeps the status of the open project', async () => {
    backend.research = { status: status({ publicationPending: false }) };
    await loadResearch();
    expect(useResearch.getState().status?.workspace?.access).toBe('granted');
  });
});
