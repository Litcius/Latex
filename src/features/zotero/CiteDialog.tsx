/** The search box of "Cite from Zotero": type, arrows, Enter. */
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { backend } from '../../platform/platform';
import type { ZoteroHit } from '../../platform/types';
import { useUi } from '../../state/ui';
import { Button } from '../../ui/controls';
import { Dialog } from '../../ui/Dialog';
import { citeZotero, failure } from './actions';
import './zotero.css';

const idOf = (h: ZoteroHit) => `${h.library}/${h.itemKey}`;

export function ZoteroCiteDialog() {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<ZoteroHit[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [active, setActive] = useState(0);
  const [chosen, setChosen] = useState<ZoteroHit[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const list = useRef<HTMLUListElement>(null);
  const close = () => useUi.getState().openDialog(null);

  const search = useCallback(async (value: string) => {
    const mine = ++request.current;
    try {
      const reply = await backend().call('zoteroSearch', { query: value, limit: 50 });
      if (mine !== request.current) return;
      setHits(reply.items);
      setTruncated(reply.truncated);
      setActive(0);
      setError(null);
    } catch (e) {
      if (mine !== request.current) return;
      setHits(null);
      setError(failure(e).message);
    }
  }, []);
  useEffect(() => {
    // results of an older query must not be taken for this one
    setHits(null);
    const timer = window.setTimeout(() => void search(query), 150);
    return () => {
      window.clearTimeout(timer);
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a counter, not an element
      request.current++;
    };
  }, [query, search]);
  useEffect(() => list.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' }), [active]);

  const current = hits?.[active];
  const picked = chosen.length ? chosen : current ? [current] : [];
  const isChosen = (h: ZoteroHit) => chosen.some((c) => idOf(c) === idOf(h));
  const toggle = (h: ZoteroHit) => setChosen((c) => (c.some((x) => idOf(x) === idOf(h)) ? c.filter((x) => idOf(x) !== idOf(h)) : [...c, h]));
  const insert = async (items: ZoteroHit[]) => {
    if (!items.length || busy) return;
    setBusy(true);
    if (await citeZotero(items)) close();
    else setBusy(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // Enter and arrows belong to the input method while a Hangul syllable is being composed
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const count = hits?.length ?? 0;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (count) setActive((active + (e.key === 'ArrowDown' ? 1 : count - 1)) % count);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.shiftKey) void insert(picked);
      else if (current) toggle(current);
    }
  };

  return (
    <Dialog name="zotero"
      size="large" title={t('Cite from Zotero')} onClose={close}
      footer={(
        <>
          <Button id="dialog-zotero-cancel" onClick={close}>{t('Cancel')}</Button>
          <Button id="dialog-zotero-ok" tone="primary" disabled={busy || !picked.length} onClick={() => void insert(picked)}>{t('Insert citation')}</Button>
        </>
      )}
    >
      <input
        data-autofocus className="zotero-search" type="text" role="combobox" autoComplete="off" spellCheck={false}
        aria-label={t('Search Zotero')} placeholder={t('Title, author or year')} aria-expanded={!!hits?.length} aria-controls="zotero-hits"
        aria-activedescendant={current ? `zotero-hit-${active}` : undefined} aria-describedby="zotero-keys"
        value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown}
      />
      <p id="zotero-keys" className="hint">{t('Enter cites. Shift+Enter chooses several. New entries go into the .bib file; undo takes back only the citation.')}</p>
      {chosen.length > 0 && (
        <ul className="zotero-chosen" aria-label={t('Chosen')}>
          {chosen.map((h) => (
            <li key={idOf(h)}><Button tone="quiet" aria-label={t('Remove {title}', { title: h.title })} onClick={() => toggle(h)}>{`${h.creators} ${h.year} ×`}</Button></li>
          ))}
        </ul>
      )}
      {error && (
        <div className="banner banner-error" role="alert">
          {error} <Button onClick={() => void search(query)}>{t('Try again')}</Button>
        </div>
      )}
      <ul ref={list} id="zotero-hits" className="zotero-hits" role="listbox" aria-multiselectable="true" aria-label={t('Zotero items')}>
        {hits?.map((h, i) => (
          <li
            key={idOf(h)} id={`zotero-hit-${i}`} role="option" aria-selected={isChosen(h)} data-active={i === active || undefined}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => { setActive(i); if (e.shiftKey || e.ctrlKey || e.metaKey) toggle(h); else void insert(chosen.length ? chosen : [h]); }}
          >
            <span>{isChosen(h) ? '✓ ' : ''}{h.title}</span>
            <span className="hint">{[h.creators, h.year, h.libraryName, h.citationKey].filter(Boolean).join(' · ')}</span>
          </li>
        ))}
      </ul>
      {hits?.length === 0 && <p className="empty" role="status">{t('No item matches.')}</p>}
      {truncated && <p className="hint">{t('Only the first results are shown. Type more to narrow.')}</p>}
    </Dialog>
  );
}
