import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUi } from '../../../src/state/ui';
import { call } from '../src/state/app';

const backend = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../src/platform/backend', async (original) => ({ ...(await original<object>()), platform: () => ({ backend }) }));

const refusal = { code: 'invalidInput', message: 'large', detail: { workerCode: 'limit.table', confirmable: true, artifactId: 'big', rows: 1, columns: 1, cells: 3_000_000, estimatedMemoryBytes: 1 } };
const answer = (ok: boolean) => vi.waitFor(() => {
  const question = useUi.getState().questions[0]!;
  expect(question).toBeTruthy();
  question.resolve({ choice: ok ? 'ok' : 'cancel', value: '' });
});

describe('a large table that was not agreed to on this computer', () => {
  beforeEach(() => { backend.call.mockReset(); });

  it('is asked about once for requests made together, then they are repeated', async () => {
    let accepted = false;
    backend.call.mockImplementation((name: string) => {
      if (name === 'analysisAcceptLarge') accepted = true;
      return accepted ? Promise.resolve(name) : Promise.reject(refusal);
    });
    const both = Promise.all([call('analysisPage', { artifactId: 'big' }), call('analysisMetadata', { artifactId: 'big' })]);
    await answer(true);
    await expect(both).resolves.toEqual(['analysisPage', 'analysisMetadata']);
    expect(backend.call.mock.calls.filter(([name]) => name === 'analysisAcceptLarge')).toHaveLength(1);
  });

  it('is not loaded after a no', async () => {
    backend.call.mockRejectedValue(refusal);
    const first = expect(call('analysisPage', { artifactId: 'big' })).rejects.toBe(refusal);
    await answer(false);
    await first;
    expect(backend.call.mock.calls.map(([name]) => name)).toEqual(['analysisPage']);
  });
});
