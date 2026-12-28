import { useEffect, useState } from 'react';
import { cancelBuild, compile, useBuild } from '../../state/build';
import { setConfig, useProject } from '../../state/project';
import { useUi } from '../../state/ui';
import { Button, IconButton } from '../../ui/controls';
import { t } from '../../i18n';

export function useElapsed(): number {
  const running = useBuild((s) => s.running);
  const startedAt = useBuild((s) => s.startedAt);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, [running]);
  return running ? Math.max(0, now - startedAt) / 1000 : 0;
}

export function BuildControls() {
  const running = useBuild((s) => s.running);
  const auto = useProject((s) => s.info?.config.autoCompile ?? false);
  const elapsed = useElapsed();
  return (
    <div className="toolbar-group">
      {running ? (
        <Button id="toolbar-compile" aria-busy icon="stop" onClick={() => void cancelBuild()}>{t('Cancel {seconds}s', { seconds: elapsed.toFixed(0) })}</Button>
      ) : (
        <Button id="toolbar-compile" aria-busy={false} tone="primary" icon="play" title={t('Compile (Ctrl+Enter)')} onClick={() => void compile()}>{t('Compile')}</Button>
      )}
      <label className="check" title={t('Compile after each save')}>
        <input id="toolbar-auto" type="checkbox" checked={auto} onChange={(e) => void setConfig({ autoCompile: e.target.checked })} />
        {t('Auto')}
      </label>
      <IconButton id="toolbar-build-settings" icon="sliders" label={t('Build settings')} onClick={() => useUi.getState().openDialog('buildConfig')} />
    </div>
  );
}
