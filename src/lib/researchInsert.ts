/** Puts an artifact into a LaTeX buffer: the snippet and its preamble lines as one undo step. */
import { insertionPoint, type TextEdit } from '@litcius/latex-model';
import { t, tMessage } from '../i18n';
import { errorMessage, toBackendError } from '../platform/backend';
import { backend } from '../platform/platform';
import type { ResearchInsert, ResearchValue } from '../platform/types';
import { activeDoc, findDoc, getBuffer, getDoc, openDocument, useDocuments } from '../state/documents';
import { revealSource, useEditor } from '../state/editor';
import { projectId, refreshTree } from '../state/project';
import { chooseValue, loadResearch } from '../state/research';
import { useUi } from '../state/ui';
import { positionOf } from './researchRefs';

export const insertable = (path: string): boolean => /\.(pdf|png|jpe?g|eps|tex|tikz|pgf)$|\.values\.json$/i.test(path);

export interface Place { docId: number; offset: number }

const isLatex = (path: string) => /\.(tex|ltx|tikz)$/i.test(path);

function cursorPlace(): Place | null {
  const doc = activeDoc();
  const text = doc && getBuffer(doc.id)?.getText();
  if (!doc || text === undefined || !isLatex(doc.path)) return null;
  const { line, column } = useEditor.getState().cursor;
  const lines = text.split('\n');
  const before = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
  return { docId: doc.id, offset: Math.min(text.length, before + column - 1) };
}

/** The text of every open LaTeX buffer, so that edits are computed against what is on screen. */
function openBuffers(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const doc of useDocuments.getState().docs) {
    const text = isLatex(doc.path) ? getBuffer(doc.id)?.getText() : undefined;
    if (text !== undefined) out[doc.path] = text;
  }
  return out;
}

async function request(artifactId: string, path: string, buffers: Record<string, string>): Promise<ResearchInsert | null> {
  const id = projectId();
  const ask = (macroName?: string) =>
    backend().call('researchInsert', { projectId: id, artifactId, path, buffers, ...(macroName && { macroName }) });
  try {
    return await ask();
  } catch (e) {
    const names = (toBackendError(e).detail as { names?: string[] } | undefined)?.names;
    if (!names) throw e;
    const set = await backend().call('researchArtifact', { projectId: id, artifactId }).catch(() => null);
    const values: ResearchValue[] = names.map((name) => set?.values?.find((v) => v.name === name) ?? { name, value: '' });
    const chosen = await chooseValue(values);
    return chosen ? ask(chosen) : null;
  }
}

export async function insertArtifact(artifactId: string, place: Place | null = cursorPlace()): Promise<boolean> {
  const notify = useUi.getState().notify;
  const doc = place && getDoc(place.docId);
  const buffer = doc && getBuffer(doc.id);
  if (!place || !doc || !buffer || !isLatex(doc.path)) {
    notify(t('Open a LaTeX source file first.'), 'error');
    return false;
  }
  if (doc.conflict) {
    notify(t('The file changed on disk. Resolve the conflict first.'), 'error');
    return false;
  }
  try {
    const text = buffer.getText();
    const result = await request(artifactId, doc.path, openBuffers());
    if (!result) return false;
    const at = await apply(place, doc.path, text, result);
    if (at === null) return false;
    for (const warning of result.warnings) notify(tMessage(warning), 'error');
    if (result.copied.length) {
      notify(t('Copied into the project: {paths}', { paths: result.copied.join(', ') }));
      await refreshTree();
      void loadResearch();
    }
    const position = positionOf(buffer.getText(), at);
    void revealSource(doc.path, position.line, position.column);
    return true;
  } catch (e) {
    notify(t('Cannot insert the artifact: {error}', { error: tMessage(errorMessage(e)) }), 'error');
    return false;
  }
}

/** Returns the offset of the inserted snippet, or null when nothing was changed. */
async function apply(place: Place, path: string, text: string, result: ResearchInsert): Promise<number | null> {
  const notify = useUi.getState().notify;
  const changed = () => {
    notify(t('The file changed while the artifact was being prepared. Insert it again.'), 'error');
    return null;
  };
  const buffer = getBuffer(place.docId);
  if (!buffer || buffer.getText() !== text) return changed();
  const block = !/^\\[A-Za-z]+\{\}$/.test(result.snippet);
  const point = insertionPoint(text, Math.min(place.offset, text.length), block);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const body = result.snippet.replace(/\r?\n$/, '').split(/\r?\n/).join(eol + point.indent);
  const insert: TextEdit = { from: point.at, to: point.at, insert: point.prefix + body + point.suffix };
  const own: TextEdit[] = [insert];
  const { preamble } = result;
  if (preamble && preamble.path === path) own.push(...preamble.edits);
  else if (preamble?.edits.length) {
    // another file: its buffer must still hold the text the edits were computed from
    const open = findDoc(preamble.path);
    const root = open ?? await openDocument(preamble.path, { activate: false });
    const rootBuffer = root && getBuffer(root.id);
    if (!root || !rootBuffer || (preamble.baseRev !== null && root.rev !== preamble.baseRev)) return changed();
    if (buffer.getText() !== text) return changed();
    rootBuffer.applyEdits(preamble.edits);
    notify(t('Added lines to the preamble of {path}.', { path: preamble.path }));
  } else if (!preamble && (result.packages.length || result.inputs.length)) {
    const lines = [...result.packages, ...result.inputs].join(', ');
    notify(t('No preamble was found. Add these yourself: {lines}', { lines }), 'error');
  }
  buffer.applyEdits(own);
  const shift = own.filter((e) => e !== insert && e.from <= insert.from).reduce((n, e) => n + e.insert.length - (e.to - e.from), 0);
  return insert.from + shift + point.prefix.length;
}
