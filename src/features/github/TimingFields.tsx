import { useState } from 'react';
import type { SyncConfig } from '../../platform/types';
import { setSyncConfig } from '../../state/sync';
import { t } from '../../i18n';

function Seconds({ label, value, onCommit }: { label: string; value: number; onCommit: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  const commit = () => {
    const n = Math.round(Number(text));
    if (n >= 1 && n <= 3600 && n !== value) onCommit(n);
    else setText(String(value));
  };
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number" min={1} max={3600} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
    </label>
  );
}

export function TimingFields({ config }: { config: SyncConfig }) {
  return (
    <details>
      <summary>{t('Upload timing for automatic saves')}</summary>
      <div className="stack">
        <Seconds label={t('Wait after the last save (seconds)')} value={config.quietSecs} onCommit={(quietSecs) => void setSyncConfig({ quietSecs })} />
        <Seconds label={t('Upload at least every (seconds)')} value={config.maxWaitSecs} onCommit={(maxWaitSecs) => void setSyncConfig({ maxWaitSecs })} />
        <p className="hint">{t('Saving with the keyboard uploads at once.')}</p>
      </div>
    </details>
  );
}
