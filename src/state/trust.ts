/** Asking for trust when the TeX on this computer cannot confine an untrusted document. */
import { t } from '../i18n';
import { setTrust, useProject } from './project';
import { confirmAction } from './ui';

/**
 * Explains the refusal and offers to trust; true when the project is trusted
 * afterwards. Trusting is never the focused button.
 */
export async function offerTrust(): Promise<boolean> {
  const agreed = await confirmAction(
    t('Compiling this project needs your trust'),
    t('The TeX on this computer cannot stop a document from reading files outside the project. A document you trust can read other files on this computer while compiling. Trust also lets the project run code: shell escape, its .latexmkrc script, extra compiler arguments and LuaLaTeX. Only trust projects whose authors you trust.'),
    t('Trust this project'),
    true,
  );
  if (!agreed) return false;
  await setTrust(true);
  return useProject.getState().info?.trusted === true;
}
