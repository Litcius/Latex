import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { mathMarkup } from '../../lib/mathMarkup';
import type { BuilderRequest } from '../../state/builder';
import { projectId } from '../../state/project';
import { useUi } from '../../state/ui';
import { BuilderShell, Unsupported } from '../../ui/BuilderShell';
import { Button, IconButton, TabList } from '../../ui/controls';
import { errorMessage } from '../../platform/backend';
import {
  type Base, build, type Draft, emptyRow, hasNumbers, hasRows, type Kind, load, type Row, withKind,
} from './draft';
import { addRecent, type Library, loadLibrary, recent, saveLibrary, saveUserSnippets, type Snippet, userSnippets } from './library';
import { type MathHandle, MathInput, type Wrap } from './MathInput';
import { GROUPS, type Item } from './palettes';
import './equation.css';
import { t, msg, tMessage } from '../../i18n';

export default function EquationBuilder({ request }: { request: BuilderRequest }) {
  const base = useMemo(() => load(request), [request]);
  if ('reason' in base) return <Unsupported request={request} title={t('Equation builder')} reason={base.reason} />;
  return <Builder request={request} base={base} />;
}

const KINDS: { kind: Kind; label: string }[] = [
  { kind: 'inline', label: msg('Inline ($…$)') }, { kind: 'display', label: msg('Display (\\[…\\])') }, { kind: 'equation', label: 'equation' },
  { kind: 'align', label: 'align' }, { kind: 'gather', label: 'gather' }, { kind: 'multline', label: 'multline' },
];

function Math_({ latex, fallback }: { latex: string; fallback: string }): ReactNode {
  const markup = latex.trim() ? mathMarkup(latex, true) : null;
  return markup === null ? <span className="mono">{fallback}</span> : <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: markup }} />;
}

function Builder({ request, base }: { request: BuilderRequest; base: Base }) {
  const [draft, setDraft] = useState<Draft>(base.draft);
  const [active, setActive] = useState(0);
  const [group, setGroup] = useState('Structures');
  const source = useRef<HTMLTextAreaElement>(null);
  const visual = useRef<MathHandle>(null);
  const lastFocus = useRef<'visual' | 'source'>('visual');
  const rows = hasRows(draft.kind);
  const index = Math.min(active, draft.rows.length - 1);
  const row = draft.rows[index]!;
  const latex = rows ? row.core : draft.body;
  const wrap: Wrap = rows ? (/(^|[^\\])&/.test(row.core) || draft.kind !== 'gather' ? 'aligned' : '')
    : draft.kind === 'multline' && /\\\\/.test(draft.body) ? 'gathered' : '';
  const result = useMemo(() => build(request, base, draft), [request, base, draft]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base.draft);

  const setRow = (patch: Partial<Row>) => setDraft((d) => ({ ...d, rows: d.rows.map((r, i) => (i === index ? { ...r, ...patch } : r)) }));
  const setLatex = (value: string) => (rows ? setRow({ core: value }) : setDraft((d) => ({ ...d, body: value })));

  useEffect(() => {
    // remember what was applied, for the "Recent" list
    return () => {
      const d = latest.current;
      if (d !== base.draft) (hasRows(d.kind) ? d.rows.map((r) => r.core) : [d.body]).forEach(addRecent);
    };
  }, [base.draft]);
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  }, [draft]);

  const insert = (template: string) => {
    if (lastFocus.current === 'visual' && visual.current?.insert(template)) return;
    const area = source.current;
    if (!area) return;
    const { selectionStart: a, selectionEnd: b } = area;
    const selected = latex.slice(a, b);
    let text = template.replace('#0', () => selected || '#?');
    const slot = text.indexOf('#?');
    text = text.replace(/#\?/g, '');
    setLatex(latex.slice(0, a) + text + latex.slice(b));
    const caret = a + (slot < 0 ? text.length : slot);
    requestAnimationFrame(() => {
      area.focus();
      area.setSelectionRange(caret, caret);
    });
  };

  const preview = rows
    ? `\\begin{${draft.kind === 'gather' ? 'gathered' : 'aligned'}}${draft.rows.map((r) => r.core).join(' \\\\ ')}\\end{${draft.kind === 'gather' ? 'gathered' : 'aligned'}}`
    : draft.kind === 'multline' ? `\\begin{gathered}${draft.body}\\end{gathered}` : draft.body;

  return (
    <BuilderShell
      request={request} title={request.object ? t('Edit equation') : t('Insert equation')} output={result.output} source={result.source}
      problem={result.problem} dirty={dirty}
    >
      <div className="props">
        <label className="field">
          <span>{t('Environment')}</span>
          <select
            value={draft.kind}
            onChange={(e) => {
              setActive(0);
              setDraft((d) => withKind(d, e.target.value as Kind));
            }}
          >
            {[...KINDS, ...(KINDS.some((k) => k.kind === draft.kind) ? [] : [{ kind: draft.kind, label: draft.kind }])]
              .map((k) => <option key={k.kind} value={k.kind}>{tMessage(k.label)}</option>)}
          </select>
        </label>
        {hasNumbers(draft.kind) && (
          <label className="check">
            <input type="checkbox" checked={!draft.starred} onChange={(e) => setDraft((d) => ({ ...d, starred: !e.target.checked }))} />
            {t('Numbered')}
          </label>
        )}
        {!rows && draft.kind !== 'inline' && (
          <label className="field">
            <span>{t('Label')}</span>
            <input value={draft.label} placeholder="eq:name" spellCheck={false} onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value.replace(/[{}\\]/g, '') }))} />
          </label>
        )}
      </div>

      {rows && (
        <div className="equation-rows" role="group" aria-label={t('Aligned rows')}>
          {draft.rows.map((r, i) => (
            <div key={i} className={i === index ? 'equation-row is-active' : 'equation-row'}>
              <button type="button" className="row-pick" aria-pressed={i === index} aria-label={t('Edit row {n}', { n: i + 1 })} onClick={() => setActive(i)}>{i + 1}</button>
              <input
                className="mono row-latex" data-autofocus={i === 0 || undefined} aria-label={t('Row {n} LaTeX', { n: i + 1 })} value={r.core} spellCheck={false} onFocus={() => setActive(i)}
                onChange={(e) => setDraft((d) => ({ ...d, rows: d.rows.map((x, j) => (j === i ? { ...x, core: e.target.value } : x)) }))}
              />
              <input
                aria-label={t('Row {n} label', { n: i + 1 })} placeholder={t('label')} value={r.label} size={10} spellCheck={false}
                onChange={(e) => setDraft((d) => ({ ...d, rows: d.rows.map((x, j) => (j === i ? { ...x, label: e.target.value.replace(/[{}\\]/g, '') } : x)) }))}
              />
              <label className="check">
                <input
                  type="checkbox" checked={!draft.starred && r.numbered} disabled={draft.starred} aria-label={t('Number row {n}', { n: i + 1 })}
                  onChange={(e) => setDraft((d) => ({ ...d, rows: d.rows.map((x, j) => (j === i ? { ...x, numbered: e.target.checked } : x)) }))}
                />
                {t('No.')}
              </label>
              <IconButton
                icon="close" label={t('Remove row {n}', { n: i + 1 })} disabled={draft.rows.length === 1}
                onClick={() => setDraft((d) => ({ ...d, rows: d.rows.filter((_, j) => j !== i) }))}
              />
            </div>
          ))}
          <Button onClick={() => {
            setActive(draft.rows.length);
            setDraft((d) => ({ ...d, rows: [...d.rows, emptyRow()] }));
          }}
          >
            {t('Add row')}
          </Button>
        </div>
      )}

      <MathInput
        handle={visual} latex={latex} wrap={wrap} onChange={setLatex} onFocus={() => (lastFocus.current = 'visual')}
        label={rows ? t('Visual editor for row {n}', { n: index + 1 }) : t('Visual formula editor')}
      />
      {!rows && (
        <label className="field">
          <span>LaTeX</span>
          <textarea
            ref={source} className="mono" rows={3} data-autofocus aria-label="LaTeX" spellCheck={false} value={draft.body} onFocus={() => (lastFocus.current = 'source')}
            onChange={(e) => setLatex(e.target.value)}
          />
        </label>
      )}
      <div className="equation-preview" aria-label={t('Preview')} role="img">
        <Math_ latex={preview} fallback={preview} />
      </div>
      <Palette group={group} onGroup={setGroup} onInsert={insert} current={latex} />
    </BuilderShell>
  );
}

function Palette({ group, onGroup, onInsert, current }: {
  group: string; onGroup: (g: string) => void; onInsert: (latex: string) => void; current: string;
}) {
  const names = [...GROUPS.map((g) => g.name), 'Recent', 'My snippets', 'Project library'];
  // element ids cannot hold spaces
  const slug = (name: string) => name.replaceAll(' ', '-');
  const tabs = names.map((name) => ({ id: slug(name), label: tMessage(name) }));
  const found = GROUPS.find((g) => g.name === group);
  const button = (item: Item) => (
    <button
      key={item.name} type="button" className={group === 'Templates' ? 'palette-item is-wide' : 'palette-item'}
      title={tMessage(item.name)} aria-label={tMessage(item.name)}
      // keeps the caret in the field the insertion goes to
      onMouseDown={(e) => e.preventDefault()} onClick={() => onInsert(item.insert)}
    >
      {group === 'Templates' ? tMessage(item.name) : <Math_ latex={item.show ?? item.insert} fallback={item.name} />}
    </button>
  );
  return (
    <div className="palette">
      <TabList label={t('Symbol palettes')} className="bottom-tabs" tabs={tabs} active={slug(group)} onSelect={(id) => onGroup(names.find((name) => slug(name) === id)!)} />
      <div className="palette-body" role="tabpanel" id={`panel-${slug(group)}`} aria-labelledby={`tab-${slug(group)}`}>
        {found ? found.items.map(button) : <Saved source={group} onInsert={onInsert} current={current} />}
      </div>
    </div>
  );
}

function Saved({ source, onInsert, current }: { source: string; onInsert: (latex: string) => void; current: string }) {
  const [mine, setMine] = useState<Snippet[]>(userSnippets);
  const [library, setLibrary] = useState<Library | null>(null);
  const [name, setName] = useState('');
  const notify = useUi((s) => s.notify);
  const project = source === 'Project library';

  useEffect(() => {
    let live = true;
    if (project) void loadLibrary(projectId()).then((l) => live && setLibrary(l));
    return () => {
      live = false;
    };
  }, [project]);

  const list = source === 'Recent' ? recent() : project ? library?.equations ?? [] : mine;
  const store = async (next: Snippet[]) => {
    if (!project) {
      saveUserSnippets(next);
      setMine(next);
      return;
    }
    try {
      setLibrary(await saveLibrary(projectId(), library!, next));
    } catch (e) {
      notify(t('Cannot save the equation library: {error}', { error: errorMessage(e) }), 'error');
      setLibrary(await loadLibrary(projectId()));
    }
  };

  return (
    <div className="saved">
      {library?.problem && project && <p className="field-error" role="alert">{library.problem}</p>}
      {source !== 'Recent' && (
        <div className="row-actions">
          <input aria-label={t('Name for the current formula')} placeholder={t('Name')} value={name} onChange={(e) => setName(e.target.value)} />
          <Button
            disabled={!name.trim() || !current.trim() || (project && (!library || !!library.problem))}
            onClick={() => {
              void store([...list.filter((s) => s.name !== name.trim()), { name: name.trim(), latex: current }]);
              setName('');
            }}
          >
            {t('Save current formula')}
          </Button>
        </div>
      )}
      {!list.length && <p className="hint">{t('Nothing here yet.')}</p>}
      <ul className="saved-list">
        {list.map((s) => (
          <li key={s.name}>
            <button type="button" className="palette-item is-wide" title={s.latex} onMouseDown={(e) => e.preventDefault()} onClick={() => onInsert(s.latex)}>
              {s.name === s.latex ? <Math_ latex={s.latex} fallback={s.latex} /> : s.name}
            </button>
            {source !== 'Recent' && <IconButton icon="close" label={t('Delete {name}', { name: s.name })} onClick={() => void store(list.filter((x) => x !== s))} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
