import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { TexLinks, useToolchain } from './TexNeeded';
import { t } from '../../i18n';

export function installGuidance(userAgent: string): { os: string; steps: string } {
  if (/Windows/i.test(userAgent)) {
    return { os: t('Windows'), steps: t('Install TeX Live (tug.org/texlive) or MiKTeX (miktex.org). latexmk also needs Perl, for example Strawberry Perl. Then choose “Check again”.') };
  }
  if (/Mac OS X|Macintosh/i.test(userAgent)) {
    return { os: 'macOS', steps: t('Install MacTeX (tug.org/mactex), or run “brew install --cask mactex-no-gui”. Then choose “Check again”.') };
  }
  return { os: t('Linux'), steps: t('Install TeX Live from your distribution, for example “sudo apt install texlive-full latexmk” or “sudo dnf install texlive-scheme-full latexmk”.') };
}

export function ToolchainDialog() {
  const { toolchain, error, missing, detect, choose } = useToolchain();
  const close = () => useUi.getState().openDialog(null);
  const guidance = installGuidance(navigator.userAgent);

  return (
    <Dialog name="toolchain" title={t('TeX installation')} onClose={close} footer={<Button id="dialog-toolchain-ok" onClick={detect}>{t('Check again')}</Button>}>
      {error && <p className="field-error" role="alert">{error}</p>}
      {!toolchain && !error && <p className="empty">{t('Looking for TeX tools…')}</p>}
      {missing && <p role="alert"><strong>{t('No TeX engine was found.')}</strong>{' '}{t('Litcius TeX compiles with the TeX installed on this computer.')}</p>}
      {toolchain && (
        <>
          <p>{t('Distribution: {name}', { name: toolchain.distribution ?? t('not detected') })}</p>
          {toolchain.chosen && <p>{t('Chosen TeX folder: {path}', { path: toolchain.chosen })}</p>}
          <p className="row-actions">
            <Button onClick={() => void choose()}>{t('Choose the TeX folder…')}</Button>
            {toolchain.chosen && <Button onClick={() => void choose(null)}>{t('Search automatically')}</Button>}
          </p>
          <table className="table">
            <thead><tr><th>{t('Tool')}</th><th>{t('Found')}</th><th>{t('Version')}</th></tr></thead>
            <tbody>
              {toolchain.tools.map((t) => (
                <tr key={t.name}><td>{t.name}</td><td className="mono">{t.path ?? 'missing'}</td><td>{t.version ?? ''}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h3>{t('Installing on {os}', { os: guidance.os })}</h3>
      <p>{guidance.steps}</p>
      <TexLinks />
    </Dialog>
  );
}
