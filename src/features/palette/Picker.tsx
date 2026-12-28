import { useEffect, useRef, useState } from 'react';
import { fuzzyFilter } from '../../lib/fuzzy';
import { Dialog } from '../../ui/Dialog';
import { t } from '../../i18n';

export interface PickItem { id: string; label: string; search?: string; detail?: string; run: () => void }

export function Picker({ name, title, placeholder, items, onClose }: {
  name: string; title: string; placeholder: string; items: PickItem[]; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const shown = fuzzyFilter(items, query, (i) => (i.search ? `${i.label} ${i.search}` : i.label)).slice(0, 100);
  const index = Math.min(selected, shown.length - 1);

  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView?.({ block: 'nearest' });
  }, [index]);

  const pick = (item: PickItem | undefined) => {
    if (!item) return;
    onClose();
    // Let the dialog restore focus before the command moves it.
    setTimeout(item.run);
  };

  return (
    <Dialog name={name} title={title} onClose={onClose} className="picker">
      <input
        id="picker-input" data-autofocus role="combobox" aria-expanded="true" aria-controls="picker-list" aria-label={placeholder}
        aria-activedescendant={shown[index] ? `pick-${shown[index].id}` : undefined}
        placeholder={placeholder} value={query} spellCheck={false}
        onChange={(e) => {
          setQuery(e.target.value);
          setSelected(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setSelected((index + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % Math.max(1, shown.length));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(shown[index]);
          }
        }}
      />
      <ul ref={list} id="picker-list" role="listbox" aria-label={title} className="picker-list">
        {shown.map((item, i) => (
          <li
            key={item.id} id={`pick-${item.id}`} role="option" aria-selected={i === index}
            onMouseMove={() => setSelected(i)} onClick={() => pick(item)}
          >
            <span className="ellipsis">{item.label}</span>
            {item.detail && <span className="list-meta">{item.detail}</span>}
          </li>
        ))}
        {shown.length === 0 && <li className="empty" role="presentation">{t('Nothing matches.')}</li>}
      </ul>
    </Dialog>
  );
}
