/** Before Data Analysis is replaced: nothing running, nothing unsaved. */
import { t } from '../../../../src/i18n';
import { useApp } from '../state/app';

export async function prepareAnalysis(): Promise<string | null> {
  if (useApp.getState().operations.length) return t('Not installed: a calculation is running. Try again when it has finished.');
  if (useApp.getState().unsaved) return t('Not installed: there are unsaved pipeline changes. Save them first.');
  return null;
}
