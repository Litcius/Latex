import { useState } from 'react';
import type { Diagnostic } from '../../platform/types';
import { useBuild } from '../../state/build';
import { revealSource } from '../../state/editor';
import { Icon } from '../../ui/icons';

const severities = ['error', 'warning', 'info'] as const;
const label = { error: 'Errors', warning: 'Warnings', info: 'Notes' };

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
            <Icon name={s} size={13} /> {label[s]} {diagnostics.filter((d) => d.severity === s).length}
          </button>
        ))}
      </div>
      <ul className="list" aria-label="Build problems">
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
                {d.hint && <span className="hint">{d.hint}</span>}
              </span>
              {d.file && <span className="list-meta">{d.file}{d.line !== null && `:${d.line}`}</span>}
            </button>
          </li>
        ))}
        {shown.length === 0 && (
          <li className="empty">
            {!result ? 'Compile to see problems.' : diagnostics.length ? 'All problems are filtered out.'
              : result.status === 'success' ? 'No problems.' : `The build ${result.status}. See the compiler log.`}
          </li>
        )}
      </ul>
    </div>
  );
}
