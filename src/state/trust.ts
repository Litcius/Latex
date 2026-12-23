/** Asking for trust when an untrusted document may not be compiled as things are. */
import { t } from '../i18n';
import { toBackendError } from '../platform/backend';
import { setTrust, useProject } from './project';
import { useResearch } from './research';
import { confirmAction } from './ui';

/**
 * What compiling a trusted document would allow, by why it was refused. Biber is the worse case;
 * every other reason (`miktex`, `unconfined`, or one added later) is about reading files.
 */
function risk(reason: unknown): string {
  return reason === 'biber'
    ? t('This document builds its bibliography with Biber, and a document can give Biber code to run. A document you trust that uses Biber can run any program on this computer, not only read files.')
    : t('The TeX on this computer cannot stop a document from reading files outside the project. A document you trust can read other files on this computer while compiling.');
}

/** Why a project that was started here is no longer exempt: the files that came from elsewhere. */
function changedFiles(changed: unknown): string[] {
  const files = Array.isArray(changed) ? changed.filter((f): f is string => typeof f === 'string') : [];
  if (!files.length) return [];
  const copies = new Set(useResearch.getState().status?.links.map((l) => l.path));
  return [
    `${t('These files did not come from Litcius TeX:')}\n${files.map((f) => `• ${f}`).join('\n')}`,
    ...(files.some((f) => copies.has(f))
      ? [t('This includes copies of files from your own research workspace: linking them copied them into the project, and that is why it now needs trust.')]
      : []),
  ];
}

/**
 * Explains the refusal and offers to trust; true when the project is trusted
 * afterwards. Trusting is never the focused button.
 */
export async function offerTrust(refusal: unknown): Promise<boolean> {
  const detail = (toBackendError(refusal).detail ?? {}) as { reason?: unknown; changed?: unknown };
  const agreed = await confirmAction(
    t('Compiling this project needs your trust'),
    [
      risk(detail.reason),
      ...changedFiles(detail.changed),
      t('Trust also lets the project run code: shell escape, its .latexmkrc script, extra compiler arguments and LuaLaTeX. Only trust projects whose authors you trust.'),
    ].join('\n\n'),
    t('Trust this project'),
    true,
  );
  if (!agreed) return false;
  await setTrust(true);
  return useProject.getState().info?.trusted === true;
}
