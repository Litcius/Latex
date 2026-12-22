import type { ReactNode } from 'react';
import { Icon, type IconName } from '../../../../src/ui/icons';
import { msg, t, type MessageKey } from '../i18n';
import type { ArtifactState } from '../model';

export const STATES: Record<ArtifactState, { label: MessageKey; icon: IconName; tone: string }> = {
  current: { label: msg('Current'), icon: 'check', tone: 'ok' },
  stale: { label: msg('Stale'), icon: 'clock', tone: 'warning' },
  processing: { label: msg('Processing'), icon: 'history', tone: 'info' },
  failed: { label: msg('Failed'), icon: 'error', tone: 'error' },
  missing: { label: msg('Missing'), icon: 'question', tone: 'error' },
  conflict: { label: msg('Conflict'), icon: 'warning', tone: 'error' },
  frozen: { label: msg('Frozen'), icon: 'lock', tone: 'info' },
  unknown: { label: msg('Unknown'), icon: 'question', tone: 'info' },
};

export function StateBadge({ state }: { state: ArtifactState }) {
  const s = STATES[state] ?? STATES.unknown;
  return <span className={`state state-${s.tone}`}><Icon name={s.icon} size={12} />{t(s.label)}</span>;
}

export function Notice({ tone, children }: { tone: 'error' | 'warning' | 'info'; children: ReactNode }) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'note'}>
      <Icon name={tone} />
      <div>{children}</div>
    </div>
  );
}

export function Select({ label, value, options, onChange }: {
  label: string; value: string; options: (string | [string, string])[]; onChange: (v: string) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => {
          const [v, text] = typeof o === 'string' ? [o, o] : o;
          return <option key={v} value={v}>{text}</option>;
        })}
      </select>
    </label>
  );
}

export function Text({ label, value, onChange, list, error, type = 'text' }: {
  label: string; value: string; onChange: (v: string) => void; list?: string; error?: string | null; type?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type={type} value={value} list={list} spellCheck={false} aria-invalid={error ? true : undefined} onChange={(e) => onChange(e.target.value)} />
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

export function Checks({ label, all, chosen, onChange }: { label: string; all: string[]; chosen: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset className="checks">
      <legend>{label}</legend>
      {all.map((name) => (
        <label key={name} className="check">
          <input type="checkbox" checked={chosen.includes(name)} onChange={(e) => onChange(e.target.checked ? [...chosen, name] : chosen.filter((c) => c !== name))} />
          <span className="mono">{name}</span>
        </label>
      ))}
    </fieldset>
  );
}
