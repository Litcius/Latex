/** Says plainly that TeX is needed, where to get it, and looks again on request. */
import { useCallback, useEffect, useState } from 'react';
import { errorCode, errorMessage } from '../../platform/backend';
import { backend, platform } from '../../platform/platform';
import type { Toolchain } from '../../platform/types';
import { Button } from '../../ui/controls';
import { GithubLink as ExternalLink } from '../github/Link';
import { t } from '../../i18n';

export function useToolchain() {
  const [toolchain, setToolchain] = useState<Toolchain | null>(null);
  const [error, setError] = useState<string | null>(null);
  const detect = useCallback(() => {
    setToolchain(null);
    setError(null);
    // also without a platform, as in a test of the start screen alone
    void Promise.resolve()
      .then(() => backend().call('toolchainDetect', {}))
      .then(setToolchain, (e: unknown) => setError(errorMessage(e)));
  }, []);
  useEffect(detect, [detect]);
  /** for an installation the automatic search misses; null goes back to that search */
  const choose = useCallback(async (dir?: null) => {
    const picked = dir === null ? null : await platform().dialogs.pickDirectory(t('Choose the TeX folder'));
    if (picked === null && dir !== null) return;
    setError(null);
    try {
      setToolchain(await backend().call('toolchainChoose', { dir: picked }));
    } catch (e) {
      const code = errorCode(e);
      setError(code === 'notFound' ? t('No TeX program (pdflatex, xelatex, lualatex or tectonic) is in that folder.')
        : code === 'invalidInput' ? t('A folder inside a project cannot be the TeX folder.') : errorMessage(e));
    }
  }, []);
  // latexmk alone cannot make a PDF
  const missing = !!toolchain && !toolchain.tools.some((tool) => /^(pdflatex|xelatex|lualatex|tectonic)$/.test(tool.name) && tool.path);
  return { toolchain, error, missing, detect, choose };
}

export function TexLinks() {
  return (
    <>
      <ExternalLink url="https://tug.org/texlive/" label={t('Get TeX Live')} />
      <ExternalLink url="https://miktex.org/download" label={t('Get MiKTeX')} />
    </>
  );
}

/** For the start screen: shows nothing when a TeX engine is installed. */
export function TexNeeded() {
  const { missing, detect, error, choose } = useToolchain();
  const [checked, setChecked] = useState(false);
  if (!missing) return null;
  return (
    <section className="banner banner-warning tex-needed" role="alert">
      <p><strong>{t('TeX is needed to make PDFs, and none was found on this computer.')}</strong></p>
      <p>{t('Install TeX Live or MiKTeX. Then choose “Check again”; no restart is needed for a standard installation.')}</p>
      <TexLinks />
      <Button tone="primary" onClick={() => {
        setChecked(true);
        detect();
      }}>{t('Check again')}</Button>
      <Button onClick={() => void choose()}>{t('Choose the TeX folder…')}</Button>
      {checked && <p className="hint">{t('Still not found. If TeX is installed in another folder, choose that folder.')}</p>}
      {error && <p className="field-error">{error}</p>}
    </section>
  );
}
