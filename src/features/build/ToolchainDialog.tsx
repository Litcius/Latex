import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import type { Toolchain } from '../../platform/types';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';

export function installGuidance(userAgent: string): { os: string; steps: string } {
  if (/Windows/i.test(userAgent)) {
    return { os: 'Windows', steps: 'Install TeX Live (tug.org/texlive) or MiKTeX (miktex.org). latexmk also needs Perl, for example Strawberry Perl. Then restart Litcius TeX.' };
  }
  if (/Mac OS X|Macintosh/i.test(userAgent)) {
    return { os: 'macOS', steps: 'Install MacTeX (tug.org/mactex), or run “brew install --cask mactex-no-gui”. Then restart Litcius TeX.' };
  }
  return { os: 'Linux', steps: 'Install TeX Live from your distribution, for example “sudo apt install texlive-full latexmk” or “sudo dnf install texlive-scheme-full latexmk”.' };
}

export function ToolchainDialog() {
  const [toolchain, setToolchain] = useState<Toolchain | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = () => useUi.getState().openDialog(null);
  const guidance = installGuidance(navigator.userAgent);

  const detect = useCallback(() => {
    setToolchain(null);
    backend().call('toolchainDetect', {}).then(setToolchain, (e: unknown) => setError(errorMessage(e)));
  }, []);
  useEffect(detect, [detect]);

  const missing = toolchain && !toolchain.tools.some((t) => /latex|tectonic/.test(t.name) && t.path);

  return (
    <Dialog title="TeX installation" onClose={close} footer={<Button onClick={detect}>Check again</Button>}>
      {error && <p className="field-error" role="alert">{error}</p>}
      {!toolchain && !error && <p className="empty">Looking for TeX tools…</p>}
      {missing && <p role="alert"><strong>No TeX engine was found.</strong> Litcius TeX compiles with the TeX installed on this computer.</p>}
      {toolchain && (
        <>
          <p>Distribution: {toolchain.distribution ?? 'not detected'}</p>
          <table className="table">
            <thead><tr><th>Tool</th><th>Found</th><th>Version</th></tr></thead>
            <tbody>
              {toolchain.tools.map((t) => (
                <tr key={t.name}><td>{t.name}</td><td className="mono">{t.path ?? 'missing'}</td><td>{t.version ?? ''}</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h3>Installing on {guidance.os}</h3>
      <p>{guidance.steps}</p>
    </Dialog>
  );
}
