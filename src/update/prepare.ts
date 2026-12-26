/** Before Litcius TeX is replaced: nothing running, everything saved. */
import { t } from '../i18n';
import { useBuild } from '../state/build';
import { flushAll } from '../state/documents';
import { useSync } from '../state/sync';

export async function prepareTex(): Promise<string | null> {
  if (useBuild.getState().running) return t('Not installed: a build is running. Try again when it has finished.');
  if (useSync.getState().status?.state === 'syncing') {
    return t('Not installed: the project is being synchronised. Try again when it has finished.');
  }
  return (await flushAll()) ? null : t('Not installed: some files could not be saved.');
}
