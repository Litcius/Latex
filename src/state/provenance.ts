/** "Where does this come from?" asked at the cursor, on a block and on the PDF. */
import { t } from '../i18n';
import { artifactsIn } from '../lib/researchRefs';
import { errorMessage } from '../platform/backend';
import { backend } from '../platform/platform';
import { activeDoc, getBuffer } from './documents';
import { useEditor } from './editor';
import { projectId } from './project';
import { granted, showFound, useResearch } from './research';
import { useUi } from './ui';

const fail = (e: unknown) => useUi.getState().notify(t('Cannot trace the origin: {error}', { error: errorMessage(e) }), 'error');

const available = (): boolean => {
  if (granted(useResearch.getState().status)) return true;
  showFound([]);
  return false;
};

async function locateAt(path: string, line: number, column: number, text?: string): Promise<void> {
  const id = projectId();
  let { artifactId } = await backend().call('researchLocate', { projectId: id, path, line, column, ...(text !== undefined && { text }) });
  if (!artifactId) {
    // the place may be inside an artifact's own file, such as a generated table
    const own = (await backend().call('researchLocate', { projectId: id, reference: path })).artifactId;
    const type = useResearch.getState().status?.artifacts.find((a) => a.artifactId === own)?.type;
    if (type !== 'manuscript') artifactId = own;
  }
  showFound(artifactId ? [artifactId] : []);
}

export async function provenanceAtCursor(): Promise<void> {
  const doc = activeDoc();
  const text = doc && getBuffer(doc.id)?.getText();
  if (!doc || text === undefined) return useUi.getState().notify(t('Open a LaTeX source file first.'), 'error');
  if (!available()) return;
  const { line, column } = useEditor.getState().cursor;
  await locateAt(doc.path, line, column, text).catch(fail);
}

export async function provenanceInRange(path: string, text: string, from: number, to: number): Promise<void> {
  if (!available()) return;
  await artifactsIn(path, text, from, to).then(showFound, fail);
}

export async function provenanceAtPage(page: number, x: number, y: number): Promise<void> {
  if (!available()) return;
  try {
    const location = await backend().call('synctexInverse', { projectId: projectId(), page, x, y });
    if (!location) return showFound([]);
    const doc = activeDoc();
    const text = doc?.path === location.path ? getBuffer(doc.id)?.getText() : undefined;
    await locateAt(location.path, location.line, Math.max(1, location.column), text);
  } catch (e) {
    fail(e);
  }
}
