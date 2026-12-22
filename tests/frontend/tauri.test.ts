import { describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) as unknown }));

import { createTauriPlatform } from '../../src/platform/tauri';
import { useUi } from '../../src/state/ui';

describe('desktop links', () => {
  it('opens through the open_external command and reports a refusal', async () => {
    invoke.mockRejectedValueOnce('refused');
    createTauriPlatform().openExternal!('https://github.com/login/device');
    expect(invoke).toHaveBeenCalledWith('open_external', { url: 'https://github.com/login/device' });
    await vi.waitFor(() => expect(useUi.getState().toasts.at(-1)?.text).toContain('Cannot open'));
  });
});
