import { createMemoryPlatform, MemoryBackend } from '../../src/platform/memory';
import { setPlatform } from '../../src/platform/platform';
import { createMemoryBuffer } from '../../src/state/buffers';
import { resetBuild } from '../../src/state/build';
import { resetDocuments, setBufferFactory } from '../../src/state/documents';
import { useProject } from '../../src/state/project';
import { defaultSettings, useSettings } from '../../src/state/settings';
import { useUi } from '../../src/state/ui';

export async function setupProject(files: Record<string, string>): Promise<MemoryBackend> {
  const backend = new MemoryBackend(files);
  setPlatform(createMemoryPlatform(backend));
  setBufferFactory(createMemoryBuffer);
  useSettings.setState({ ...defaultSettings });
  useUi.setState({ questions: [], toasts: [], dialog: null });
  resetDocuments('mem');
  resetBuild('mem');
  const info = await backend.call('projectOpen', { root: '/mem/project' });
  useProject.setState({ info, tree: await backend.call('fsTree', { projectId: 'mem' }) });
  backend.calls.length = 0;
  return backend;
}

export const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};
