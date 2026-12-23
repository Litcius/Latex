/** Says plainly that TeX is needed, where to get it, and looks again on request. */
import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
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
  // latexmk alone cannot make a PDF
  const missing = !!toolchain && !toolchain.tools.some((tool) => /^(pdflatex|xelatex|lualatex|tectonic)$/.test(tool.name) && tool.path);
  return { toolchain, error, missing, detect };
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
  const { missing, detect } = useToolchain();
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
      {checked && <p className="hint">{t('Still not found. If TeX is installed in another folder, restart Litcius TeX.')}</p>}
    </section>
  );
}
