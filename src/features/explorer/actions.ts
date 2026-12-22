import { bytesToBase64 } from '../../lib/base64';
import { basename, dirname, isValidName, isWithin, joinPath } from '../../lib/paths';
import { errorCode, errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import { deletePath, openDocument, renamePath, saveAll } from '../../state/documents';
import { projectId, refreshTree, setConfig, useProject } from '../../state/project';
import { confirmAction, promptText, useUi } from '../../state/ui';
import { t } from '../../i18n';

const fail = (what: string, e: unknown) => useUi.getState().notify(`${what}: ${errorMessage(e)}`, 'error');

const nameError = (name: string) =>
  name.split('/').every(isValidName) ? null : t('Use a name without "..", backslashes or empty parts.');

export async function newFile(dir: string): Promise<void> {
  const name = await promptText(t('New file'), dir ? t('Name (inside {dir})', { dir }) : t('Name'), '', nameError);
  if (!name) return;
  const path = joinPath(dir, name);
  try {
    await backend().call('fsWriteText', { projectId: projectId(), path, text: '', baseRev: null });
    await refreshTree();
    await openDocument(path);
  } catch (e) {
    fail(t('Cannot create {path}', { path }), e);
  }
}

export async function newFolder(dir: string): Promise<void> {
  const name = await promptText(t('New folder'), dir ? t('Name (inside {dir})', { dir }) : t('Name'), '', nameError);
  if (!name) return;
  try {
    await backend().call('fsCreateDir', { projectId: projectId(), path: joinPath(dir, name) });
    await refreshTree();
  } catch (e) {
    fail(t('Cannot create the folder'), e);
  }
}

export async function move(from: string, to: string): Promise<void> {
  if (from === to) return;
  if (isWithin(to, from)) {
    useUi.getState().notify(t('A folder cannot be moved into itself.'), 'error');
    return;
  }
  try {
    await renamePath(from, to);
    const root = useProject.getState().info?.config.rootDocument;
    if (root && isWithin(root, from)) await setConfig({ rootDocument: to + root.slice(from.length) });
    await refreshTree();
  } catch (e) {
    fail(t('Cannot move {path}', { path: from }), e);
  }
}

export async function rename(path: string): Promise<void> {
  const name = await promptText(t('Rename'), t('New name'), basename(path), (v) =>
    isValidName(v) ? null : t('Enter a file name without slashes.'));
  if (name) await move(path, joinPath(dirname(path), name));
}

export async function duplicate(path: string): Promise<void> {
  try {
    await saveAll();
    await backend().call('fsDuplicate', { projectId: projectId(), path });
    await refreshTree();
  } catch (e) {
    fail(t('Cannot duplicate'), e);
  }
}

export async function remove(path: string): Promise<void> {
  if (!(await confirmAction(t('Delete?'), t('"{path}" will be moved to the trash.', { path }), 'Delete', true))) return;
  try {
    await deletePath(path);
    await refreshTree();
  } catch (e) {
    fail(t('Cannot delete {path}', { path }), e);
  }
}

export async function importFiles(dir: string, files: File[]): Promise<void> {
  let imported = 0;
  for (const file of files) {
    const path = joinPath(dir, file.name);
    const write = async (overwrite: boolean) => {
      const base64 = bytesToBase64(new Uint8Array(await file.arrayBuffer()));
      await backend().call('fsWriteBinary', { projectId: projectId(), path, base64, overwrite });
      imported++;
    };
    try {
      await write(false);
    } catch (e) {
      if (errorCode(e) !== 'exists') fail(t('Cannot import {name}', { name: file.name }), e);
      else if (await confirmAction(t('Replace file?'), t('{path} already exists.', { path }), t('Replace'), true)) {
        await write(true).catch((again: unknown) => fail(t('Cannot import {name}', { name: file.name }), again));
      }
    }
  }
  await refreshTree();
  if (imported > 0) useUi.getState().notify(t(imported === 1 ? 'Imported {n} file.' : 'Imported {n} files.', { n: imported }));
}
