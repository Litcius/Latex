import { t } from '../i18n';
import { platform } from '../platform/platform';
import { ask } from '../state/ui';

/** A link out of a document: opened or copied only after showing where it goes. */
export async function offerLink(url: string): Promise<void> {
  const open = platform().openExternal;
  const openable = !!open && /^(?:https?|mailto):/i.test(url);
  const answer = await ask({
    title: t('External link'),
    message: t('This document links to {url}', { url }),
    choices: [
      { id: 'cancel', label: t('Cancel') },
      { id: 'copy', label: t('Copy address'), tone: openable ? undefined : 'primary' },
      ...(openable ? [{ id: 'open', label: t('Open in browser'), tone: 'primary' as const }] : []),
    ],
  });
  if (answer?.choice === 'copy') await navigator.clipboard.writeText(url);
  if (answer?.choice === 'open') open?.(url);
}
