import { useEffect, useRef } from 'react';
import { language } from '../../../../src/i18n';
import { Button } from '../../../../src/ui/controls';
import { t } from '../i18n';
import { useApp } from '../state/app';

export function LogPanel() {
  const log = useApp((s) => s.log);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'nearest' });
  }, [log]);
  return (
    <section className="bottom-panel" aria-label={t('Log')}>
      <div className="bottom-header">
        <h2 className="log-title">{t('Log')}</h2>
        <span className="toolbar-spacer" />
        <Button tone="quiet" onClick={() => useApp.setState({ log: [] })}>{t('Clear')}</Button>
      </div>
      <div className="log" role="log" tabIndex={0} aria-label={t('Log entries')}>
        {log.map((e) => (
          <div key={e.id} className={e.level === 'error' ? 'status-error' : undefined}>
            {new Date(e.time).toLocaleTimeString(language())} {e.level === 'error' ? `${t('Error')}: ` : ''}{e.text}
          </div>
        ))}
        <div ref={end} />
      </div>
    </section>
  );
}
