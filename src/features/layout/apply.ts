/**
 * Writes a layout edit into the source through the editor buffer, compiles, and says what LaTeX
 * made of it. Nothing is written unless the files still hold the text that was compiled.
 */
import { applyEdits, ensurePackages, type TextEdit } from '@litcius/latex-model';
import { msg, t } from '../../i18n';
import { errorMessage } from '../../platform/backend';
import { backend } from '../../platform/platform';
import { compile, useBuild } from '../../state/build';
import { getBuffer, getDoc, openDocument } from '../../state/documents';
import { type Change, loadLayout, type Offer, selectElement, useLayout } from '../../state/layout';
import { projectId } from '../../state/project';
import { projectIndex, sourceTexts } from '../../state/sources';
import { useUi } from '../../state/ui';
import { setPartLabel } from './advanced';
import { positions, readsBefore } from './anchors';
import { type Edits, renameReferences, resize, setLabel, setPlacement } from './edit';
import { type FigureElement, sourceFigures } from './model';
import { bodyItems, move } from './move';

const CHANGED = msg('The file changed since the last compile. Nothing was modified; compile again.');

const say = (message: string) => useUi.getState().notify(message, 'error');

/** The buffer of a file that still holds the compiled text, or null. */
async function compiled(path: string) {
  const rev = useLayout.getState().revs[path];
  if (rev === undefined) return null;
  const doc = await openDocument(path, { activate: false });
  const disk = await backend().call('fsReadText', { projectId: projectId(), path });
  const now = doc && getDoc(doc.id);
  const buffer = doc && getBuffer(doc.id);
  if (!now || !buffer || now.dirty || now.conflict || now.deleted || now.rev !== rev || disk.rev !== rev) return null;
  // checked again right before writing: typing marks the document dirty
  return { buffer, clean: () => getDoc(now.id)?.dirty === false && getDoc(now.id)?.rev === rev };
}

/** What the edit asked for, to compare with what LaTeX did. */
interface Expected {
  id: string;
  page: number;
  /** the picture and the width asked for, in PDF points */
  width?: { graphic: number; points: number };
  placement?: boolean;
  note?: string;
  /** where the figure starts in the source now, when its place in the text matters */
  anchored?: { file: string; from: number };
}

function compare(expected: Expected): string[] {
  const element = useLayout.getState().elements.find((e) => e.id === expected.id);
  const out = expected.note ? [expected.note] : [];
  if (!element || element.reason) return [...out, t('The figure can no longer be matched to the page.')];
  const box = expected.width && element.graphics[expected.width.graphic]?.boxes[0];
  if (box && Math.abs(box.width - expected.width!.points) > 1) {
    out.push(t('Requested width {requested} pt; on the page it is {actual} pt.', {
      requested: expected.width!.points.toFixed(1), actual: box.width.toFixed(1),
    }));
  }
  const page = element.boxes[0]!.page;
  const moved = page !== expected.page;
  const log = useBuild.getState().log;
  const large = [...log.matchAll(/Float too large for page by ([\d.]+)pt on input line (\d+)/g)]
    .find((m) => Number(m[2]) >= element.line && Number(m[2]) <= element.endLine);
  if (large) out.push(t('The figure is too tall for the page by {points} pt.', { points: large[1]! }));
  // a move of the source is judged by its new neighbours instead
  if (expected.anchored) return out;
  if (moved) out.push(t('LaTeX moved the figure from page {from} to page {to}.', { from: expected.page, to: page }));
  else if (expected.placement) out.push(t('The figure is still on page {page}.', { page }));
  if (moved || expected.placement) {
    const changed = /`(!?[htbpH]+)' float specifier changed to\s+`(!?[htbpH]+)'/.exec(log);
    out.push(changed ? t('LaTeX changed the placement {from} to {to}.', { from: changed[1]!, to: changed[2]! })
      : t('Floats go where they fit and where their placement options allow.'));
  }
  return out;
}

/** Whether the figure came out between the blocks it now stands between. */
async function anchorKept(element: FigureElement): Promise<boolean | null> {
  const doc = await openDocument(element.file, { activate: false });
  const text = doc && getBuffer(doc.id)?.getText();
  if (!text || !element.range) return null;
  const { items, rects } = await positions(element.file, text, useLayout.getState().elements);
  const own = items.findIndex((i) => i.block.contentFrom === element.range!.from);
  const above = rects[own - 1]?.at(-1);
  const below = rects[own + 1]?.[0];
  if (own < 0 || (!above && !below)) return null;
  const box = element.boxes[0]!;
  return (!above || readsBefore(above, box)) && (!below || readsBefore(box, below));
}

/** Says what LaTeX made of the edit, and offers to insist where it moved the figure away. */
async function report(expected: Expected): Promise<void> {
  const { anchored } = expected;
  const element = useLayout.getState().elements.find((e) => (anchored
    ? e.file === anchored.file && e.range?.from === anchored.from : e.id === expected.id));
  if (element) selectElement(element.id);
  const notice = compare({ ...expected, id: element?.id ?? expected.id });
  let offers: Offer[] = [];
  const kept = anchored && element && !element.reason ? await anchorKept(element) : null;
  if (kept) notice.push(t('The figure is where it was put.'));
  if (kept === false) {
    notice.push(t('LaTeX placed the figure away from its place in the text, on page {page}.', { page: element!.boxes[0]!.page }));
    // h and H do nothing for a figure across both columns
    const stronger = element!.env === 'figure' ? (['h!', 'H'] as const).filter((p) => p !== element!.placement) : [];
    offers = [...stronger, 'barrier'];
  }
  useLayout.setState({ notice, offers });
}

async function rebuild(expected?: Expected): Promise<void> {
  const before = useBuild.getState().pdf?.rev;
  const result = await compile();
  if (result?.status !== 'success') {
    // the last PDF stays; a cancelled build is not the edit's fault
    useLayout.setState({ failed: result?.status !== 'cancelled' });
    return;
  }
  useLayout.setState({ failed: false });
  if (useBuild.getState().pdf?.rev === before) useLayout.setState({ loading: true });
  await loadLayout();
  if (expected) await report(expected);
}

/** Runs one change at a time. */
async function exclusive(run: () => Promise<void>): Promise<void> {
  if (useLayout.getState().busy || useBuild.getState().running) return;
  useLayout.setState({ busy: true, notice: [], offers: [], drag: null });
  try {
    await run();
  } catch (e) {
    say(t('The change could not be made: {error}', { error: errorMessage(e) }));
  } finally {
    useLayout.setState({ busy: false });
  }
}

/** Applies edits per file as one undo step each, after checking every file. */
async function write(plan: Map<string, (text: string) => Edits>): Promise<Change | null> {
  const files = [];
  for (const path of plan.keys()) {
    const file = await compiled(path);
    if (!file) {
      say(t(CHANGED));
      return null;
    }
    files.push({ path, ...file });
  }
  // all edits are computed before any is made, with nothing awaited in between
  const changes: { buffer: (typeof files)[number]['buffer']; edits: TextEdit[]; entry: Change[number] }[] = [];
  for (const { path, buffer, clean } of files) {
    if (!clean()) {
      say(t(CHANGED));
      return null;
    }
    const before = buffer.getText();
    const edits = plan.get(path)!(before);
    if (typeof edits === 'string') {
      say(t(edits));
      return null;
    }
    const after = applyEdits(before, edits);
    if (after !== before) changes.push({ buffer, edits, entry: { path, before, after } });
  }
  for (const c of changes) c.buffer.applyEdits(c.edits);
  return changes.map((c) => c.entry);
}

async function change(plan: Map<string, (text: string) => Edits>, expected: Expected): Promise<void> {
  const made = await write(plan);
  if (!made?.length) return;
  useLayout.setState((s) => ({ past: [...s.past, made], future: [] }));
  await rebuild(expected);
}

const expectation = (element: FigureElement): Expected => ({ id: element.id, page: element.boxes[0]!.page });

/** An edit of the figure's own file. */
export const editFigure = (element: FigureElement, edits: (text: string) => Edits, more: Partial<Expected> = {}) =>
  exclusive(() => change(new Map([[element.file, edits]]), { ...expectation(element), ...more }));

/** Scales one picture by `x` and `y` of its size on the page, no wider than its line. */
export function resizeFigure(element: FigureElement, graphic: number, x: number, y: number): Promise<void> {
  const target = element.graphics[graphic]!;
  const box = target.boxes[0]!;
  const fit = Math.min(1, Math.max(target.widths!.line, box.width) / (box.width * x));
  if (x === y) y *= fit;
  x *= fit;
  return editFigure(element, (text) => resize(text, target, { x, y, width: box.width, height: box.height, widths: target.widths! }),
    { width: { graphic, points: box.width * x } });
}

/** Says when the move changes the order of figure numbers. */
function numbering(text: string, element: FigureElement, gap: number): string | undefined {
  if (element.caption === null) return undefined;
  const { items, end } = bodyItems(text);
  const to = items[gap]?.from ?? end;
  const from = element.range!.from;
  const count = sourceFigures(text).filter((f) => f.caption !== null && f.from !== from
    && f.from >= Math.min(from, to) && f.from < Math.max(from, to)).length;
  if (!count) return undefined;
  return to < from
    ? t('Figure numbers change: this figure now comes before {count} others. Text that names a number by hand needs a look; references stay correct.', { count })
    : t('Figure numbers change: this figure now comes after {count} others. Text that names a number by hand needs a look; references stay correct.', { count });
}

/** Moves the figure's block into a gap of its file. */
export function moveFigure(element: FigureElement, gap: number): Promise<void> {
  return exclusive(async () => {
    const anchored = { file: element.file, from: element.range!.from };
    const expected: Expected = { ...expectation(element), anchored };
    await change(new Map([[element.file, (text: string) => {
      const plan = move(text, anchored.from, gap);
      if (typeof plan === 'string') return plan;
      expected.note = numbering(text, element, gap);
      anchored.from = plan.figureFrom;
      return plan.edits;
    }]]), expected);
  });
}

/** A stronger placement for a figure LaTeX moved away; `H` and the barrier add their package. */
export function strengthen(element: FigureElement, offer: Offer): Promise<void> {
  return exclusive(async () => {
    const source = { ...element, ...element.range! };
    const anchored = { file: element.file, from: source.from };
    const own = (text: string): TextEdit[] => {
      if (offer !== 'barrier') return setPlacement(text, source, offer) as TextEdit[];
      const item = bodyItems(text).items.find((i) => i.block.contentFrom === source.from);
      const eol = text.includes('\r\n') ? '\r\n' : '\n';
      return item ? [{ from: item.to, to: item.to, insert: `${eol}\\FloatBarrier` }] : [];
    };
    const plan = new Map<string, (text: string) => Edits>([[element.file, own]]);
    if (offer !== 'h!') {
      const roots = [...await sourceTexts(['tex'])].filter(([, text]) => /^[^%\n]*\\begin\{document\}/m.test(text)).map(([p]) => p);
      const root = roots.includes(element.file) ? element.file : roots.length === 1 ? roots[0]! : null;
      if (!root) return say(t('The preamble to add the package to was not found.'));
      plan.set(root, (text) => {
        const added = ensurePackages(text, [offer === 'H' ? 'float' : 'placeins']);
        if (root !== element.file) return added;
        for (const e of added) if (e.from <= source.from) anchored.from += e.insert.length - (e.to - e.from);
        return [...added, ...own(text)].sort((a, b) => a.from - b.from);
      });
    }
    await change(plan, { ...expectation(element), placement: true, anchored });
  });
}

/** Renames the figure's label and every reference to it in the project. */
export function renameLabel(element: FigureElement, label: string, part?: { old: string | null; at: number }): Promise<void> {
  return exclusive(async () => {
    const old = part ? part.old : element.label;
    const { files } = await projectIndex();
    const all = files.flatMap((f) => f.labels.map((l) => l.name));
    if (label === old) return;
    if (all.includes(label)) return say(t('The label {label} is already used.', { label }));
    if (old && all.filter((l) => l === old).length > 1) return say(t('The label {label} is defined more than once; change it in the source.', { label: old }));
    const plan = new Map<string, (text: string) => Edits>([[element.file, (text) => (part
      ? setPartLabel(text, element.range!, part.at, label) : setLabel(text, element.range!, label))]]);
    let count = 0;
    for (const file of old ? files : []) {
      const uses = file.refs.filter((r) => r.name === old).length;
      if (!uses) continue;
      count += uses;
      const rest = plan.get(file.path);
      plan.set(file.path, (text) => {
        const own = rest?.(text) ?? [];
        if (typeof own === 'string') return own;
        return [...own, ...renameReferences(text, file.path, old!, label)].sort((a, b) => a.from - b.from);
      });
    }
    await change(plan, {
      ...expectation(element), ...(!part && { id: `figure:label:${label}` }),
      ...(count && { note: t('{count} references were updated.', { count }) }),
    });
  });
}

/** Takes the last layout edit back, or makes it again. */
function step(from: 'past' | 'future', to: 'past' | 'future'): Promise<void> {
  return exclusive(async () => {
    const made = useLayout.getState()[from].at(-1);
    if (!made) return;
    const targets = [];
    for (const { path, before, after } of made) {
      const doc = await openDocument(path, { activate: false });
      const buffer = doc && getBuffer(doc.id);
      const [holds, next] = from === 'past' ? [after, before] : [before, after];
      if (!buffer || getDoc(doc.id)?.conflict || buffer.getText() !== holds) {
        return say(t('{path} was changed after this edit; use undo in the source editor.', { path }));
      }
      targets.push({ buffer, next });
    }
    for (const { buffer, next } of targets) buffer.replaceAll(next);
    useLayout.setState((s) => ({ [from]: s[from].slice(0, -1), [to]: [...s[to], made] }));
    await rebuild();
  });
}

export const undoLayout = () => step('past', 'future');
export const redoLayout = () => step('future', 'past');
