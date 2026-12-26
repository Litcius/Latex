import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cancelUpdate, initial, startUpdateCheck, type UpdateHost, updateNow, useUpdates,
} from '../../src/update/store';

const found = { version: '9.0.0', date: '', url: 'https://github.com/Litcius/Latex/releases/tag/v9.0.0' };

function host(blocked: string | null, download: () => Promise<void> = async () => undefined) {
  const install = { available: async () => true, download: vi.fn(download), cancel: vi.fn(async () => undefined), apply: vi.fn(async () => undefined) };
  const to: UpdateHost = { check: async () => found, install, prepare: async () => blocked };
  startUpdateCheck(to, 0);
  return install;
}

beforeEach(() => {
  localStorage.clear();
  useUpdates.setState({ ...initial });
});

describe('installing an update', () => {
  it('does not install while work cannot be saved, and says why', async () => {
    const install = host('a build is running');
    await updateNow(found);
    expect(install.apply).not.toHaveBeenCalled();
    expect(useUpdates.getState().problem).toEqual({ blocked: 'a build is running' });
  });

  it('installs after saving', async () => {
    const install = host(null);
    await updateNow(found);
    expect(install.apply).toHaveBeenCalled();
  });

  it('keeps this version when the signature is wrong', async () => {
    const install = host(null, () => Promise.reject({ detail: { reason: 'signature' } }));
    await updateNow(found);
    expect(install.apply).not.toHaveBeenCalled();
    expect(useUpdates.getState()).toMatchObject({ phase: 'idle', problem: { reason: 'signature' } });
  });

  it('can be cancelled while downloading', async () => {
    let finish = () => {};
    const install = host(null, () => new Promise<void>((done) => (finish = done)));
    const running = updateNow(found);
    cancelUpdate();
    finish();
    await running;
    expect(install.cancel).toHaveBeenCalled();
    expect(install.apply).not.toHaveBeenCalled();
  });
});
