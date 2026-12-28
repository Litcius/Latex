import { useState } from 'react';
import type { BuildConfig, Engine } from '../../platform/types';
import { cleanBuild } from '../../state/build';
import { setConfig, setTrust, useProject } from '../../state/project';
import { filePaths } from '../../state/sources';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { t } from '../../i18n';

const engines: Engine[] = ['pdflatex', 'xelatex', 'lualatex', 'tectonic'];

export function BuildConfigDialog() {
  const info = useProject((s) => s.info)!;
  const tree = useProject((s) => s.tree);
  const close = () => useUi.getState().openDialog(null);
  const [draft, setDraft] = useState<BuildConfig>(info.config);
  const [args, setArgs] = useState(info.config.extraArgs.join('\n'));
  const set = <K extends keyof BuildConfig>(key: K, value: BuildConfig[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const texFiles = filePaths(tree).filter((p) => p.endsWith('.tex'));

  const save = async () => {
    const ok = await setConfig({ ...draft, extraArgs: args.split('\n').map((a) => a.trim()).filter(Boolean) });
    if (ok) close();
  };

  return (
    <Dialog name="build-config"
      title={t('Build settings')} onClose={close}
      footer={(
        <>
          <Button id="dialog-build-config-clean" onClick={() => void cleanBuild()}>{t('Clean build files')}</Button>
          <span className="toolbar-spacer" />
          <Button id="dialog-build-config-cancel" onClick={close}>{t('Cancel')}</Button>
          <Button id="dialog-build-config-ok" tone="primary" onClick={() => void save()}>{t('Save')}</Button>
        </>
      )}
    >
      <label className="field">
        <span>{t('Root document')}</span>
        <select id="build-config-root-document" value={draft.rootDocument ?? ''} onChange={(e) => set('rootDocument', e.target.value || null)}>
          <option value="">{t('Detect automatically')}</option>
          {texFiles.map((f) => <option key={f}>{f}</option>)}
        </select>
      </label>
      <div className="field-row">
        <label className="field">
          <span>{t('Engine')}</span>
          <select id="build-config-engine" value={draft.engine} onChange={(e) => set('engine', e.target.value as Engine)}>
            {engines.map((e) => <option key={e}>{e}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('Timeout (seconds)')}</span>
          <input id="build-config-timeout" type="number" min={5} max={3600} value={draft.timeoutSecs} onChange={(e) => set('timeoutSecs', Number(e.target.value))} />
        </label>
        <label className="field">
          <span>{t('Build folder')}</span>
          <input id="build-config-build-dir" value={draft.buildDir} onChange={(e) => set('buildDir', e.target.value)} />
        </label>
      </div>
      <label className="check">
        <input id="build-config-latexmk" type="checkbox" checked={draft.useLatexmk} onChange={(e) => set('useLatexmk', e.target.checked)} />
        {t('Use latexmk (runs BibTeX/Biber and repeats passes as needed)')}
      </label>
      <label className="field">
        <span>{t('Extra compiler arguments, one per line (applied only to trusted projects)')}</span>
        <textarea id="build-config-extra-args" rows={2} value={args} onChange={(e) => setArgs(e.target.value)} spellCheck={false} />
      </label>
      <fieldset className="trust">
        <legend>{t('Security')}</legend>
        <p>
          <strong>{info.trusted ? t('This project is trusted.') : t('This project is not trusted.')}</strong>{' '}
          {t('Trust lets the project run code on your computer: shell escape, its')}{' '}<code>.latexmkrc</code>{' '}{t('script, extra compiler arguments and LuaLaTeX. That code can read, change or delete any of your files. Only trust projects whose authors you trust.')}
        </p>
        <Button id="trust-toggle" tone={info.trusted ? undefined : 'danger'} icon="shield" onClick={() => void setTrust(!info.trusted)}>
          {info.trusted ? t('Revoke trust') : t('Trust this project')}
        </Button>
        <label className="check">
          <input id="build-config-shell-escape"
            type="checkbox" checked={draft.shellEscape} disabled={!info.trusted}
            onChange={(e) => set('shellEscape', e.target.checked)}
          />
          {t('Allow shell escape (\\write18)')}{!info.trusted && t(' — requires trust')}
        </label>
      </fieldset>
    </Dialog>
  );
}
