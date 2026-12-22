/**
 * Writes a builder's result into the open buffer: relocates the object if the source changed,
 * and adds missing packages to the preamble of the root document.
 */
import { ensurePackages, insertionPoint, type TextEdit, visualObjects } from '@litcius/latex-model';
import { errorMessage } from '../platform/backend';
import { backend } from '../platform/platform';
import type { BuilderRequest } from '../state/builder';
import { findDoc, getBuffer, getDoc, openDocument } from '../state/documents';
import { revealSource } from '../state/editor';
import { projectId, useProject } from '../state/project';
import { useUi } from '../state/ui';
import { msg, t } from '../i18n';

export interface BuildOutput {
  /** for an existing object: edits against `request.text`, inside the object */
  edits?: TextEdit[];
  /** for a new object: its source, with `\n` line ends and no outer indentation */
  insert?: string;
  block: boolean;
  packages: string[];
}

export type ApplyResult = { ok: true } | { ok: false; reason: string };

const CHANGED = msg('The source changed while the builder was open and the original can no longer be located safely.');
const NOTHING = msg('Nothing was overwritten. Copy the LaTeX from the source pane, or close the builder and open it again.');

const occurrences = (text: string, part: string): number[] => {
  const out: number[] = [];
  for (let at = text.indexOf(part); at >= 0 && out.length < 3; at = text.indexOf(part, at + 1)) out.push(at);
  return out;
};

/** Edits against `current` that do what `output` describes against `request.text`. */
export function relocate(request: BuilderRequest, current: string, output: BuildOutput): TextEdit[] | null {
  const { text, object } = request;
  if (object) {
    const original = text.slice(object.from, object.to);
    let delta = 0;
    if (current !== text) {
      const found = occurrences(current, original);
      if (found.length !== 1) return null;
      delta = found[0]! - object.from;
      // it must still be a construct of its own, not e.g. commented out
      if (!visualObjects(current).some((o) => o.from === found[0] && o.to === found[0]! + original.length)) return null;
    }
    return (output.edits ?? []).map((e) => ({ from: e.from + delta, to: e.to + delta, insert: e.insert }));
  }
  let cursor = request.cursor;
  if (current !== text) {
    const before = text.slice(Math.max(0, cursor - 100), cursor);
    const after = text.slice(cursor, cursor + 100);
    const found = occurrences(current, before + after);
    if (found.length !== 1 || !(before + after)) return null;
    cursor = found[0]! + before.length;
  }
  const eol = current.includes('\r\n') ? '\r\n' : '\n';
  const point = insertionPoint(current, cursor, output.block);
  const body = output.insert!.split(/\r\n|\n/).join(eol + point.indent);
  return [{ from: point.at, to: point.at, insert: point.prefix + body + point.suffix }];
}

export const rootPath = (): string | null => {
  const info = useProject.getState().info;
  return info?.config.rootDocument ?? info?.rootCandidates[0] ?? null;
};

/** The preamble owner for `path`: the file itself when it has a \documentclass, else the root. */
export async function preambleSource(path: string, text: string): Promise<{ path: string; text: string } | null> {
  if (/^[^%\n]*\\documentclass/m.test(text)) return { path, text };
  const root = rootPath();
  if (!root || root === path) return null;
  const doc = findDoc(root);
  const open = doc && getBuffer(doc.id)?.getText();
  if (open !== undefined) return { path: root, text: open };
  try {
    return { path: root, text: (await backend().call('fsReadText', { projectId: projectId(), path: root })).text };
  } catch {
    return null;
  }
}

/** Names of the packages that applying would add. */
export function missingPackages(preamble: string | null, packages: string[]): string[] {
  if (preamble === null) return packages;
  return ensurePackages(preamble, packages)
    .flatMap((e) => [...e.insert.matchAll(/\\(?:usepackage|usetikzlibrary)\{([^}]*)\}|\\(pgfplotsset)/g)].map((m) => m[1] ?? m[2]!));
}

export async function applyBuild(request: BuilderRequest, output: BuildOutput): Promise<ApplyResult> {
  const doc = getDoc(request.docId);
  const buffer = doc && getBuffer(doc.id);
  if (!doc || !buffer) return { ok: false, reason: t('The file is no longer open. Nothing was changed.') };
  if (doc.conflict) return { ok: false, reason: t('The file changed on disk. Resolve the conflict first.') };
  const unchanged = output.edits && output.edits.length === 0;
  if (unchanged && !output.packages.length) return { ok: true };
  const current = buffer.getText();
  const edits = relocate(request, current, output);
  if (!edits) return { ok: false, reason: t(CHANGED) + ' ' + t(NOTHING) };
  const warn = (text: string) => useUi.getState().notify(text, 'error');
  const preamble = unchanged ? null : await preambleSource(doc.path, current);
  // the await above may have let the buffer move on
  if (buffer.getText() !== current) return { ok: false, reason: t(CHANGED) + ' ' + t(NOTHING) };
  let elsewhere = false;
  if (preamble?.path === doc.path) {
    edits.push(...ensurePackages(current, output.packages));
    buffer.applyEdits(edits);
  } else {
    buffer.applyEdits(edits);
    elsewhere = true;
  }
  if (elsewhere && !unchanged && output.packages.length) {
    try {
      const root = preamble && await openDocument(preamble.path, { activate: false });
      const rootBuffer = root && getBuffer(root.id);
      if (!rootBuffer) warn(t('Add these packages to your preamble: {packages}', { packages: output.packages.join(', ') }));
      else {
        const additions = ensurePackages(rootBuffer.getText(), output.packages);
        rootBuffer.applyEdits(additions);
        if (additions.length) useUi.getState().notify(t('Added packages to {path}.', { path: preamble!.path }));
      }
    } catch (e) {
      warn(t('Could not add packages to the root document: {error}', { error: errorMessage(e) }));
    }
  }
  if (edits.length) {
    const main = edits.filter((e) => !/^\s*\\(usepackage|usetikzlibrary|pgfplotsset)/.test(e.insert)).sort((a, b) => a.from - b.from)[0] ?? edits[0]!;
    const shift = edits.filter((e) => e.from < main.from).reduce((n, e) => n + e.insert.length - (e.to - e.from), 0);
    const at = main.from + shift + (/^\s*/.exec(main.insert)![0].length);
    const before = buffer.getText().slice(0, at).split('\n');
    void revealSource(doc.path, before.length, before[before.length - 1]!.length + 1);
  }
  return { ok: true };
}
