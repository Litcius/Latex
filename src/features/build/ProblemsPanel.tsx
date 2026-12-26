import { useState } from 'react';
import type { Diagnostic } from '../../platform/types';
import { useBuild } from '../../state/build';
import { revealSource } from '../../state/editor';
import { Icon } from '../../ui/icons';
import { CopyButton } from '../github/Link';
import { t, msg, tMessage } from '../../i18n';

const severities = ['error', 'warning', 'info'] as const;
const label = { error: msg('Errors'), warning: msg('Warnings'), info: msg('Notes') };

export function ProblemsPanel() {
  const diagnostics = useBuild((s) => s.diagnostics);
  const result = useBuild((s) => s.result);
  const [hidden, setHidden] = useState<ReadonlySet<Diagnostic['severity']>>(new Set());
  const shown = diagnostics.filter((d) => !hidden.has(d.severity));

  const toggle = (s: Diagnostic['severity']) => setHidden((h) => {
    const next = new Set(h);
    if (!next.delete(s)) next.add(s);
    return next;
  });

  return (
    <div className="problems">
      <div className="problem-filters">
        {severities.map((s) => (
          <button key={s} type="button" className="chip" aria-pressed={!hidden.has(s)} onClick={() => toggle(s)}>
            <Icon name={s} size={13} /> {t(label[s])} {diagnostics.filter((d) => d.severity === s).length}
          </button>
        ))}
        {diagnostics.length > 0 && (
          <CopyButton
            label={t('Copy errors')} what={t('Errors')}
            text={shown.map((d) => `${d.severity}: ${d.file ? `${d.file}${d.line !== null ? `:${d.line}` : ''}: ` : ''}${d.message}`).join('\n')}
          />
        )}
      </div>
      <ul className="list" aria-label={t('Build problems')}>
        {shown.map((d, i) => (
          <li key={i}>
            <button
              type="button" className={`list-row problem problem-${d.severity}`} disabled={!d.file}
              onClick={() => d.file && void revealSource(d.file, d.line ?? 1)}
            >
              <Icon name={d.severity} size={14} />
              <span className="sr-only">{d.severity}</span>
              <span className="problem-text">
                <span>{d.message}</span>
                {d.hint && <span className="hint">{tMessage(d.hint)}</span>}
              </span>
              {d.file && <span className="list-meta">{d.file}{d.line !== null && `:${d.line}`}</span>}
            </button>
          </li>
        ))}
        {shown.length === 0 && (
          <li className="empty">
            {!result ? t('Compile to see problems.') : diagnostics.length ? t('All problems are filtered out.')
              : result.status === 'success' ? t('No problems.') : t('The build {status}. See the compiler log.', { status: tMessage(result.status) })}
          </li>
        )}
      </ul>
    </div>
  );
}
