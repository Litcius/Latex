import type { FigureItem, GraphicsOptions, WidthUnit } from '@litcius/latex-model';
import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import { rootPath } from '../../lib/builderApply';
import { basename } from '../../lib/paths';
import type { BuilderRequest } from '../../state/builder';
import { projectId, refreshTree, useProject } from '../../state/project';
import { BuilderShell, Unsupported } from '../../ui/BuilderShell';
import { Button, IconButton } from '../../ui/controls';
import { addItems, arrange, type Base, build, columnsOf, type Draft, load, moveItem, removeItem } from './draft';
import { addImage, documentGraphicsPaths, imagePaths, resolveImage, rootDir, texPath } from './files';
import { cropFromTrim, trimFromCrop } from './image';
import { CropView, useImage } from './Preview';
import './figure.css';
import { t, msg } from '../../i18n';

export default function FigureBuilder({ request }: { request: BuilderRequest }) {
  const base = useMemo(() => load(request), [request]);
  if ('reason' in base) return <Unsupported request={request} title={t('Figure designer')} reason={base.reason} />;
  return <Builder request={request} base={base} />;
}

const PLACEMENTS = [
  ['h', msg('Here')], ['t', msg('Top')], ['b', msg('Bottom')], ['p', msg('Own page')], ['!', msg('Relax limits')], ['H', msg('Exactly here')],
] as const;

function Builder({ request, base }: { request: BuilderRequest; base: Base }) {
  const [draft, setDraft] = useState<Draft>(base.draft);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const dragged = useRef<number | null>(null);
  const tree = useProject((s) => s.tree);
  const files = useMemo(() => imagePaths(tree), [tree]);
  const dir = rootDir(rootPath());
  const id = projectId();
  const [graphicsDirs, setGraphicsDirs] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    const read = (path: string) => backend().call('fsReadText', { projectId: id, path }).then((r) => r.text, () => null);
    void documentGraphicsPaths(request.path, request.text, dir, read).then((found) => live && setGraphicsDirs(found));
    return () => { live = false; };
  }, [request, dir, id]);
  const result = useMemo(() => build(request, base, draft), [request, base, draft]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base.draft);
  const index = Math.min(selected, draft.items.length - 1);
  const item: FigureItem | undefined = draft.items[index];
  const several = draft.items.length > 1;

  // a file dropped beside the drop zone must not make the webview open it in place of the app
  useEffect(() => {
    const block = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes(t('Files')) || e.defaultPrevented) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'none';
    };
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    return () => {
      window.removeEventListener('dragover', block);
      window.removeEventListener('drop', block);
    };
  }, []);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setItem = (patch: Partial<FigureItem>) => setDraft((d) => ({ ...d, items: d.items.map((x, i) => (i === index ? { ...x, ...patch } : x)) }));
  const setOptions = (patch: Partial<GraphicsOptions>) => item && setItem({ options: { ...item.options, ...patch } });

  const add = (paths: string[]) => {
    setSelected(draft.items.length);
    // read the tree again: an upload has just added files to it
    const now = imagePaths(useProject.getState().tree);
    setDraft((d) => addItems(d, paths.map((p) => texPath(p, dir, now, graphicsDirs))));
  };
  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setError(null);
    const added: string[] = [];
    try {
      for (const file of [...list].slice(0, 12)) added.push(await addImage(id, file, dir));
    } catch (e) {
      setError(errorMessage(e));
    }
    await refreshTree();
    if (added.length) add(added);
  };

  const path = item ? resolveImage(item.path, dir, files, graphicsDirs) : null;
  const { image, error: loadError } = useImage(id, path);
  const crop = item && image ? cropFromTrim(item.options.trim, image.size) : null;
  const width = item?.options.width ?? null;
  const mode = !width ? 'natural' : 'length' in width ? 'length' : width.of;
  const angle = Number(item?.options.angle ?? 0) || 0;

  return (
    <BuilderShell
      request={request} title={request.object ? t('Edit figure') : t('Insert figure')} output={result.output} source={result.source}
      problem={error ?? result.problem} dirty={dirty}
    >
      <div
        className={over ? 'figure-add is-drop' : 'figure-add'} role="group" aria-label={t('Add images')}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(t('Files'))) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void upload(e.dataTransfer.files);
        }}
      >
        <label className="field">
          <span>{t('Add from computer (or drop files here)')}</span>
          <input
            type="file" multiple data-autofocus accept=".png,.jpg,.jpeg,.pdf,.svg"
            onChange={(e) => {
              const input = e.target;
              void upload(input.files).then(() => (input.value = ''));
            }}
          />
        </label>
        <label className="field">
          <span>{t('Add from project')}</span>
          <select value="" onChange={(e) => e.target.value && add([e.target.value])}>
            <option value="">{files.length ? t('Choose an image…') : t('No images in the project')}</option>
            {files.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </label>
      </div>

      {draft.items.length > 0 && (
        <ul className="figure-grid" aria-label={t('Images')} style={{ gridTemplateColumns: `repeat(${Math.min(4, columnsOf(draft.items))}, minmax(0, 1fr))` }}>
          {draft.items.map((x, i) => (
            <li
              key={i} draggable className={i === index ? 'is-selected' : ''}
              onDragStart={(e) => {
                dragged.current = i;
                e.dataTransfer.setData('text/plain', String(i));
              }}
              onDragOver={(e) => dragged.current !== null && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged.current !== null) {
                  setDraft((d) => moveItem(d, dragged.current!, i));
                  setSelected(i);
                }
              }}
              onDragEnd={() => (dragged.current = null)}
            >
              <button type="button" className="figure-card" aria-pressed={i === index} onClick={() => setSelected(i)}>
                <span className="figure-letter">{several ? `(${String.fromCharCode(97 + (i % 26))})` : ''}</span>
                <span className="ellipsis">{basename(x.path)}</span>
                {x.caption && <span className="hint ellipsis">{x.caption}</span>}
              </button>
              <span className="figure-card-actions">
                <IconButton icon="chevronUp" label={t('Move image {n} earlier', { n: i + 1 })} disabled={i === 0} onClick={() => { setDraft((d) => moveItem(d, i, i - 1)); setSelected(i - 1); }} />
                <IconButton icon="chevronDown" label={t('Move image {n} later', { n: i + 1 })} disabled={i === draft.items.length - 1} onClick={() => { setDraft((d) => moveItem(d, i, i + 1)); setSelected(i + 1); }} />
                <IconButton icon="close" label={t('Remove image {n}', { n: i + 1 })} onClick={() => setDraft((d) => removeItem(d, i))} />
              </span>
            </li>
          ))}
        </ul>
      )}

      {several && (
        <div className="props" role="group" aria-label={t('Subfigure grid')}>
          <label className="field">
            <span>{t('Columns')}</span>
            <input type="number" min={1} max={6} value={columnsOf(draft.items)} onChange={(e) => set({ items: arrange(draft.items, Math.max(1, Math.min(6, Number(e.target.value))), true) })} />
          </label>
          <span className="hint">{t('{n} rows', { n: Math.ceil(draft.items.length / columnsOf(draft.items)) })}</span>
          <label className="field">
            <span>{t('Column spacing')}</span>
            <select value={draft.gap ?? '\\hfill'} onChange={(e) => set({ gap: e.target.value })}>
              {[...new Set(['\\hfill', '\\quad', '\\qquad', draft.gap ?? '\\hfill'])].map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t('Extra row spacing')}</span>
            <input value={draft.rowGap ?? ''} size={6} placeholder={t('e.g. 6pt')} onChange={(e) => set({ rowGap: e.target.value.replace(/[^0-9a-z.\\-]/g, '') || null })} />
          </label>
        </div>
      )}

      {item && (
        <section className="figure-item" aria-label={t('Selected image')}>
          <div className="figure-preview">
            {!path && <p className="field-error" role="alert">{t('The file {path} is not in the project.', { path: item.path })}</p>}
            {loadError && <p className="field-error" role="alert">{t('This image cannot be previewed: {error}', { error: loadError })}</p>}
            {image && <CropView image={image} crop={crop} angle={angle} onCrop={(c) => setOptions({ trim: trimFromCrop(c, image.size), clip: trimFromCrop(c, image.size) !== null })} />}
            {image && <p className="hint">{image.pixels}{item.options.trim ? `; trim=${item.options.trim}` : t('; drag the handles to crop')}</p>}
            {image && !crop && <p className="hint">{t('The existing trim uses units that cannot be previewed; it is kept as written.')}</p>}
          </div>
          <div className="figure-settings">
            <div className="props">
              <label className="field">
                <span>{t('Width of')}</span>
                <select
                  value={mode}
                  onChange={(e) => {
                    const v = e.target.value;
                    const factor = width && 'factor' in width ? width.factor : 0.8;
                    setOptions({ width: v === 'natural' ? null : v === 'length' ? { length: '8cm' } : { factor, of: v as WidthUnit } });
                  }}
                >
                  <option value="textwidth">\textwidth</option>
                  <option value="linewidth">\linewidth</option>
                  {mode === 'columnwidth' && <option value="columnwidth">\columnwidth</option>}
                  <option value="length">{t('Absolute length')}</option>
                  <option value="natural">{t('Natural size')}</option>
                </select>
              </label>
              {width && 'factor' in width && (
                <label className="field field-wide">
                  <span>{t('Width: {n} %', { n: Math.round(width.factor * 100) })}</span>
                  <input type="range" min={5} max={100} value={Math.round(width.factor * 100)} onChange={(e) => setOptions({ width: { factor: Number(e.target.value) / 100, of: width.of } })} />
                </label>
              )}
              {width && 'length' in width && (
                <label className="field"><span>{t('Length')}</span><input value={width.length} size={8} onChange={(e) => setOptions({ width: { length: e.target.value } })} /></label>
              )}
              <label className="field">
                <span>{t('Height (optional)')}</span>
                <input value={item.options.height ?? ''} size={8} placeholder={t('auto')} onChange={(e) => setOptions({ height: e.target.value || null })} />
              </label>
              <label className="check" title={t('With both width and height set, fit inside them without distortion')}>
                <input type="checkbox" checked={item.options.keepaspectratio} onChange={(e) => setOptions({ keepaspectratio: e.target.checked })} />
                {t('Keep aspect ratio')}
              </label>
              <label className="field">
                <span>{t('Rotation (degrees)')}</span>
                <input type="number" min={-360} max={360} value={item.options.angle ?? 0} onChange={(e) => setOptions({ angle: Number(e.target.value) ? e.target.value : null })} />
              </label>
              <Button disabled={!item.options.trim} onClick={() => setOptions({ trim: null, clip: false })}>{t('Reset crop')}</Button>
            </div>
            {item.kind !== 'image' && (
              <div className="props">
                <label className="field field-wide"><span>{t('Subcaption')}</span><input value={item.caption ?? ''} onChange={(e) => setItem({ caption: e.target.value })} /></label>
                <label className="field"><span>{t('Sublabel')}</span><input value={item.label ?? ''} size={14} placeholder="fig:name-a" spellCheck={false} onChange={(e) => setItem({ label: e.target.value })} /></label>
                {item.kind === 'subfigure' && (
                  <label className="field"><span>{t('Subfigure width')}</span><input value={item.width ?? ''} size={14} onChange={(e) => setItem({ width: e.target.value })} /></label>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      <div className="props">
        <label className="field field-wide"><span>{t('Caption')}</span><input value={draft.caption ?? ''} onChange={(e) => set({ caption: e.target.value })} /></label>
        <label className="field"><span>{t('Label')}</span><input value={draft.label ?? ''} size={16} placeholder="fig:name" spellCheck={false} onChange={(e) => set({ label: e.target.value })} /></label>
        <label className="field">
          <span>{t('Caption position')}</span>
          <select value={draft.captionPosition} onChange={(e) => set({ captionPosition: e.target.value as 'top' | 'bottom' })}>
            <option value="bottom">{t('Below')}</option>
            <option value="top">{t('Above')}</option>
          </select>
        </label>
        <label className="field">
          <span>{t('Alignment')}</span>
          <select
            value={draft.centering ? 'center' : draft.raggedLeft ? 'right' : 'left'}
            onChange={(e) => set({ centering: e.target.value === 'center', raggedLeft: e.target.value === 'right' })}
          >
            <option value="left">{t('Left')}</option>
            <option value="center">{t('Centre')}</option>
            <option value="right">{t('Right')}</option>
          </select>
        </label>
      </div>
      <fieldset className="placement">
        <legend>{t('Placement')}</legend>
        {PLACEMENTS.map(([letter, label]) => (
          <label key={letter} className="check">
            <input
              type="checkbox" checked={draft.placement?.includes(letter) ?? false}
              onChange={(e) => {
                const current = (draft.placement ?? '').replace(letter, '');
                set({ placement: (e.target.checked ? (letter === 'H' ? 'H' : current.replace('H', '') + letter) : current) || null });
              }}
            />
            {t(label)} ({letter})
          </label>
        ))}
        <p className="hint">{t('These are preferences: LaTeX decides where a float finally lands. Only H (float package) pins it.')}</p>
      </fieldset>
    </BuilderShell>
  );
}
