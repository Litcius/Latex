import { create } from 'zustand';
import { errorMessage } from '../platform/backend';
import { backend } from '../platform/platform';
import type { SyncRect } from '../platform/types';
import { activeDoc, saveAll } from './documents';
import { revealSource, useEditor } from './editor';
import { projectId } from './project';
import { useUi } from './ui';
import { t } from '../i18n';

export const useSync = create<{ rects: SyncRect[]; nonce: number }>()(() => ({ rects: [], nonce: 0 }));

export async function syncForward(): Promise<void> {
  const doc = activeDoc();
  const ui = useUi.getState();
  if (!doc || doc.kind !== 'text') return;
  const { line, column } = useEditor.getState().cursor;
  try {
    await saveAll();
    const rects = await backend().call('synctexForward', { projectId: projectId(), path: doc.path, line, column });
    if (rects.length === 0) {
      ui.notify(t('No matching position in the PDF. Compile first, then try again.'));
      return;
    }
    ui.setLayout({ mode: 'split' });
    useSync.setState((s) => ({ rects, nonce: s.nonce + 1 }));
  } catch (e) {
    ui.notify(t('SyncTeX failed: {error}', { error: errorMessage(e) }), 'error');
  }
}

export async function syncInverse(page: number, x: number, y: number): Promise<void> {
  try {
    const location = await backend().call('synctexInverse', { projectId: projectId(), page, x, y });
    if (location) await revealSource(location.path, location.line, Math.max(1, location.column));
  } catch (e) {
    useUi.getState().notify(t('SyncTeX failed: {error}', { error: errorMessage(e) }), 'error');
  }
}
