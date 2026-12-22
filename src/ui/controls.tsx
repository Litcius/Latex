import type { ButtonHTMLAttributes, KeyboardEvent, ReactNode } from 'react';
import { Icon, type IconName } from './icons';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'danger' | 'quiet'; icon?: IconName };

export function Button({ tone, icon, children, className = '', ...rest }: ButtonProps) {
  return (
    <button type="button" className={`btn ${tone ? `btn-${tone}` : ''} ${className}`} {...rest}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export function IconButton({ icon, label, pressed, className = '', ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; pressed?: boolean }) {
  return (
    <button
      type="button" className={`icon-btn ${className}`} aria-label={label} title={label}
      aria-pressed={pressed} {...rest}
    >
      <Icon name={icon} />
    </button>
  );
}

/** Arrow-key navigation inside a horizontal or vertical group of buttons. */
export function rovingKeys(event: KeyboardEvent<HTMLElement>, selector: string, vertical = false): void {
  const next = vertical ? 'ArrowDown' : 'ArrowRight';
  const previous = vertical ? 'ArrowUp' : 'ArrowLeft';
  if (![next, previous, 'Home', 'End'].includes(event.key)) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(selector)];
  const at = items.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  event.preventDefault();
  const to = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
    : (at + (event.key === next ? 1 : -1) + items.length) % items.length;
  items[to]?.focus();
  items[to]?.click();
}

export function TabList<T extends string>({ label, tabs, active, onSelect, vertical, className }: {
  label: string;
  tabs: { id: T; label: string; icon?: IconName; badge?: ReactNode }[];
  active: T;
  onSelect: (id: T) => void;
  vertical?: boolean;
  className?: string;
}) {
  return (
    <div
      role="tablist" aria-label={label} aria-orientation={vertical ? 'vertical' : 'horizontal'}
      className={className} onKeyDown={(e) => rovingKeys(e, '[role=tab]', vertical)}
    >
      {tabs.map((tab) => (
        <button
          key={tab.id} type="button" role="tab" id={`tab-${tab.id}`} aria-selected={tab.id === active}
          aria-controls={`panel-${tab.id}`} tabIndex={tab.id === active ? 0 : -1}
          aria-label={tab.icon ? tab.label : undefined} title={tab.icon ? tab.label : undefined}
          onClick={() => onSelect(tab.id)}
        >
          {tab.icon ? <Icon name={tab.icon} /> : tab.label}
          {tab.badge}
        </button>
      ))}
    </div>
  );
}
