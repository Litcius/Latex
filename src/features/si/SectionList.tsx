/** Which sections the document has, in which order, and which artifacts each takes. */
import { useRef, useState } from 'react';
import { t } from '../../i18n';
import type { ResearchArtifactSummary, SiKind, SiPlan } from '../../platform/types';
import { Button } from '../../ui/controls';
import { fitting, KINDS } from './kinds';

type Section = SiPlan['sections'][number];

function Choice({ section, artifacts, onChange }: {
  section: Section; artifacts: ResearchArtifactSummary[]; onChange: (next: Section) => void;
}) {
  if (section.kind === 'references') return null;
  const all = fitting(section.kind, artifacts);
  const { artifacts: chosen, ...rest } = section;
  return (
    <details className="si-artifacts">
      <summary>{chosen ? t('Chosen artifacts: {count}', { count: chosen.length }) : t('All matching artifacts')}</summary>
      <label className="check">
        <input
          type="checkbox" checked={!chosen}
          onChange={(e) => onChange(e.target.checked ? rest : { ...rest, artifacts: all.map((a) => a.artifactId) })}
        />
        {t('All matching artifacts, also ones added later')}
      </label>
      {chosen && all.map((a) => (
        <label key={a.artifactId} className="check">
          <input
            type="checkbox" checked={chosen.includes(a.artifactId)}
            onChange={(e) => onChange({
              ...rest, artifacts: e.target.checked ? [...chosen, a.artifactId] : chosen.filter((id) => id !== a.artifactId),
            })}
          />
          {a.name ?? a.artifactId}
        </label>
      ))}
      {chosen && all.length === 0 && <p className="hint">{t('The workspace has nothing for this section.')}</p>}
    </details>
  );
}

export function SectionList({ plan, artifacts, onChange }: {
  plan: SiPlan; artifacts: ResearchArtifactSummary[]; onChange: (plan: SiPlan) => void;
}) {
  const [dragged, setDragged] = useState<number | null>(null);
  const [said, setSaid] = useState('');
  const list = useRef<HTMLOListElement>(null);
  const { sections } = plan;
  const set = (next: Section[]) => onChange({ ...plan, sections: next });
  const titleOf = (s: Section) => s.title ?? t(KINDS[s.kind]);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= sections.length || from === to) return;
    const next = [...sections];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    set(next);
    setSaid(t('{name} is now number {n}.', { name: titleOf(item!), n: to + 1 }));
    // at an end of the list the pressed button turns disabled: keep the focus in the row
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      list.current?.children[to]?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
    });
  };
  const missing = (Object.keys(KINDS) as SiKind[]).filter((k) => !sections.some((s) => s.kind === k));
  const freeId = (kind: SiKind) => {
    let id: string = kind;
    for (let n = 2; sections.some((s) => s.id === id); n++) id = `${kind}-${n}`;
    return id;
  };

  return (
    <>
      <ol ref={list} className="si-sections" aria-label={t('Sections in document order')}>
        {sections.map((s, i) => (
          <li
            key={s.id} draggable
            onDragStart={(e) => {
              setDragged(i);
              e.dataTransfer.setData('text/plain', '');
            }}
            onDragOver={(e) => dragged !== null && e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (dragged !== null) move(dragged, i);
              setDragged(null);
            }}
            onDragEnd={() => setDragged(null)}
          >
            <span className="si-name">{titleOf(s)}</span>
            <span className="row-actions">
              <Button aria-label={t('Move {name} up', { name: titleOf(s) })} disabled={i === 0} onClick={() => move(i, i - 1)}>↑</Button>
              <Button aria-label={t('Move {name} down', { name: titleOf(s) })} disabled={i === sections.length - 1} onClick={() => move(i, i + 1)}>↓</Button>
              <Button tone="quiet" aria-label={t('Remove {name}', { name: titleOf(s) })} onClick={() => set(sections.filter((x) => x !== s))}>{t('Remove')}</Button>
            </span>
            <Choice section={s} artifacts={artifacts} onChange={(next) => set(sections.map((x) => (x === s ? next : x)))} />
          </li>
        ))}
      </ol>
      <p className="sr-only" role="status">{said}</p>
      {missing.length > 0 && (
        <label className="field">
          <span>{t('Add a section')}</span>
          <select
            value="" onChange={(e) => {
              const kind = e.target.value as SiKind;
              if (kind) set([...sections, { id: freeId(kind), kind }]);
            }}
          >
            <option value="">{t('Choose…')}</option>
            {missing.map((k) => <option key={k} value={k}>{t(KINDS[k])}</option>)}
          </select>
        </label>
      )}
      {sections.some((s) => s.kind === 'references') && (
        <div className="field-row">
          <label className="field">
            <span>{t('Bibliography file, from the workspace folder')}</span>
            <input
              value={plan.bibliography?.file ?? ''} spellCheck={false} placeholder="manuscript/refs.bib"
              onChange={(e) => onChange({
                ...plan, bibliography: e.target.value ? { ...plan.bibliography, file: e.target.value } : undefined,
              })}
            />
          </label>
        </div>
      )}
    </>
  );
}
