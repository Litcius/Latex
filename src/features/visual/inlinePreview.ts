/**
 * Molecules and small drawings inside a sentence, as the user's own TeX sets them, standing on the
 * line of the text. Until a picture is there, and whenever it cannot be made, the source is shown.
 */
import { useMemo, useSyncExternalStore } from 'react';
import { base64ToBytes } from '../../lib/base64';
import { errorCode, errorMessage, toBackendError } from '../../platform/backend';
import { backend } from '../../platform/platform';
import { onDocumentSaved } from '../../state/documents';
import { projectId, useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { loadPdfDocument } from '../pdf';
import { pictureSnippet } from './graphics';
import { enqueue, useOwnDocument } from './TexPreview';

/** What of an inline piece of source TeX is asked to draw; null to leave it as source. */
export function inlineSnippet(src: string): string | null {
  const text = src.trim();
  if (/^\\ce\s*\{/.test(text)) return text;
  return /^\\(?:chemfig|chemname|tikz)(?![a-zA-Z])/.test(text) ? pictureSnippet(text) : null;
}

/**
 * The page is exactly the box TeX made, so a strut as deep as it is high puts the baseline in the
 * middle of the page, where it is found again without asking TeX for anything more.
 */
const centred = (snippet: string) =>
  `\\setbox0\\hbox{${snippet}}%\n\\dimen0=\\ht0 \\ifdim\\dp0>\\dimen0 \\dimen0=\\dp0 \\fi\n\\vrule width0pt height\\dimen0 depth\\dimen0 \\box0`;

export interface InlinePicture {
  url: string;
  width: number;
  height: number;
  /** how far it reaches below the baseline */
  depth: number;
}

const PX = 96 / 72;
/** the border round a preview page, in bp */
const BORDER = 2;
const KEPT = 80;

/** The page without the empty rows the strut added. */
async function rasterize(base64: string): Promise<InlinePicture> {
  const task = loadPdfDocument(base64ToBytes(base64));
  try {
    const page = await (await task.promise).getPage(1);
    const natural = page.getViewport({ scale: 1 });
    const sharp = Math.max(2, window.devicePixelRatio || 1) * PX;
    const scale = Math.min(sharp, 3000 / Math.max(natural.width, natural.height));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const inked = (row: number) => {
      for (let i = row * canvas.width * 4, end = i + canvas.width * 4; i < end; i += 4) {
        if (data[i] !== data[0] || data[i + 1] !== data[1] || data[i + 2] !== data[2]) return true;
      }
      return false;
    };
    let top = 0;
    while (top < canvas.height - 1 && !inked(top)) top++;
    let bottom = canvas.height;
    while (bottom > top + 1 && !inked(bottom - 1)) bottom--;
    const margin = Math.round(BORDER * scale);
    top = Math.max(0, top - margin);
    bottom = Math.min(canvas.height, bottom + margin);
    const cut = document.createElement('canvas');
    cut.width = canvas.width;
    cut.height = bottom - top;
    cut.getContext('2d')!.drawImage(canvas, 0, -top);
    const css = PX / scale;
    return { url: cut.toDataURL(), width: canvas.width * css, height: cut.height * css, depth: (bottom - viewport.height / 2) * css };
  } finally {
    void task.destroy();
  }
}

/** A picture, or why there is none. */
export type Outcome =
  | { picture: InlinePicture }
  | { picture: null; reason: 'untrusted' | 'noTex' | 'failed'; message?: string };

function refused(e: unknown): Outcome {
  const code = errorCode(e);
  const detail = toBackendError(e).detail as { reason?: string } | undefined;
  if (code === 'notTrusted') return { picture: null, reason: 'untrusted' };
  if (code === 'toolMissing' || detail?.reason === 'engine') return { picture: null, reason: 'noTex' };
  return { picture: null, reason: 'failed', message: errorMessage(e) };
}

/** What the chips of one editor are drawn with; changes when they are to be asked for again. */
export interface Pictures { project: string; document: string | null; state: string }

/** The last picture of each snippet, and the request for it as the project now is. */
const shown = new Map<string, InlinePicture>();
const asked = new Map<string, { state: string; answer: Promise<Outcome | null> }>();

function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

const nameOf = (snippet: string, p: Pictures) => `${p.project}\0${p.document ?? ''}\0${snippet}`;

export const shownPicture = (snippet: string, p: Pictures): InlinePicture | null => shown.get(nameOf(snippet, p)) ?? null;

/**
 * One request per snippet, in the same queue as the pictures of whole blocks. Null when a newer
 * request has taken its place.
 */
export function drawPicture(snippet: string, p: Pictures): Promise<Outcome | null> {
  const name = nameOf(snippet, p);
  const known = asked.get(name);
  if (known?.state === p.state) return known.answer;
  const slot = `${p.project}:inline:${hash(name)}`;
  const current = () => asked.get(name)?.state === p.state;
  let resolve!: (outcome: Outcome | null) => void;
  const answer = new Promise<Outcome | null>((r) => { resolve = r; });
  // known before the job starts, which it may do at once
  asked.delete(name);
  asked.set(name, { state: p.state, answer });
  if (asked.size > KEPT) asked.delete(asked.keys().next().value!);
  const run = async (retries = 3): Promise<void> => {
    if (!current()) return resolve(null);
    try {
      const page = await backend().call('renderSnippet', { projectId: p.project, snippet: centred(snippet), document: p.document, slot });
      const image = await rasterize(page.base64);
      shown.delete(name);
      shown.set(name, image);
      if (shown.size > KEPT) shown.delete(shown.keys().next().value!);
      resolve({ picture: image });
    } catch (e) {
      // a build started: the backend answers again once it is over
      if (errorCode(e) === 'cancelled' && retries > 0) return run(retries - 1);
      if (!current()) return resolve(null);
      shown.delete(name);
      resolve(refused(e));
    }
  };
  enqueue(slot, () => run());
  return answer;
}

/* One listener for all editors: counts what may have changed on disk. */
let changes = 0;
const listeners = new Set<() => void>();
let stop: (() => void) | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!stop) {
    const bump = () => {
      changes++;
      listeners.forEach((l) => l());
    };
    const offSaved = onDocumentSaved(bump);
    const offFs = backend().on('fsChanged', bump);
    stop = () => { offSaved(); offFs(); };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    stop?.();
    stop = null;
    // nothing is watched from here on
    changes++;
  };
}

/** Null while previews are switched off. */
export function useInlinePictures(): Pictures | null {
  const on = useSettings((s) => s.graphicPreviews);
  const info = useProject((s) => s.info);
  const own = useOwnDocument();
  const n = useSyncExternalStore(subscribe, () => changes);
  const state = `${n}:${info?.trusted}:${info?.config.engine}:${info?.config.rootDocument}`;
  const project = info ? projectId() : null;
  return useMemo(() => (on && project !== null ? { project, document: own, state } : null), [on, project, own, state]);
}
