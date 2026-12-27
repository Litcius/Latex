/** A picture written in LaTeX, as the user's own TeX draws it. The source is only ever read. */
import { type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { msg, t, tMessage } from '../../i18n';
import { base64ToBytes } from '../../lib/base64';
import { errorCode, errorMessage, toBackendError } from '../../platform/backend';
import { backend } from '../../platform/platform';
import { onDocumentSaved, useDocuments } from '../../state/documents';
import { projectId, useProject } from '../../state/project';
import { useSettings } from '../../state/settings';
import { Button } from '../../ui/controls';
import { loadPdfDocument } from '../pdf';
import { SourceContext, useApi } from './api';
import { builderReads, diagramSnippet, pictureSnippet } from './graphics';

export const snippetOf = (text: string): string | null => pictureSnippet(text) ?? diagramSnippet(text);

interface Image { url: string; width: number; height: number }
type State =
  | { kind: 'rendering' | 'ready' }
  | { kind: 'failed'; message: string; hint?: string }
  /** no TeX, previews off for this engine, or not trusted: the source stands as before */
  | { kind: 'unavailable'; trust?: boolean };

/** CSS pixels of a PDF point. */
const PX = 96 / 72;
const DEBOUNCE = 600;
const KEPT = 40;

/** Pictures by the revision of their page, and the last one shown in each place. */
const pages = new Map<string, Image>();
const shown = new Map<string, Image>();

function remember(map: Map<string, Image>, key: string, image: Image): void {
  map.delete(key);
  map.set(key, image);
  if (map.size > KEPT) map.delete(map.keys().next().value!);
}

async function rasterize(base64: string): Promise<Image> {
  const task = loadPdfDocument(base64ToBytes(base64));
  try {
    const page = await (await task.promise).getPage(1);
    const natural = page.getViewport({ scale: 1 });
    const sharp = Math.max(2, window.devicePixelRatio || 1) * PX;
    const viewport = page.getViewport({ scale: Math.min(sharp, 3000 / Math.max(natural.width, natural.height)) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return { url: canvas.toDataURL(), width: natural.width * PX, height: natural.height * PX };
  } finally {
    void task.destroy();
  }
}

/* One request at a time; a newer one for the same place replaces the one waiting. */
const waiting = new Map<string, () => Promise<void>>();
let running: string | null = null;

async function drain(): Promise<void> {
  const next = waiting.entries().next().value;
  if (running !== null || !next) return;
  running = next[0];
  waiting.delete(running);
  try {
    await next[1]();
  } finally {
    running = null;
    void drain();
  }
}

export function enqueue(slot: string, job: () => Promise<void>): void {
  // the one under way is out of date: the backend stops it when the newer one arrives
  if (running === slot) void job();
  else {
    waiting.set(slot, job);
    void drain();
  }
}

/** Whether the element is near the viewport. */
function useOnScreen() {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => setSeen(entries.some((e) => e.isIntersecting)), { rootMargin: '200px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, seen] as const;
}

/** Changes when something a picture is made from may have changed on disk. */
function useProjectChanges(): string {
  const [n, setN] = useState(0);
  const info = useProject((s) => s.info);
  useEffect(() => {
    const bump = () => setN((v) => v + 1);
    const offSaved = onDocumentSaved(bump);
    const offFs = backend().on('fsChanged', bump);
    return () => { offSaved(); offFs(); };
  }, []);
  return `${n}:${info?.trusted}:${info?.config.engine}:${info?.config.rootDocument}`;
}

/** The file being edited, if it is a document of its own: its preamble then counts. */
export function useOwnDocument(): string | null {
  const source = useContext(SourceContext);
  const path = useDocuments((s) => s.docs.find((d) => d.id === s.activeId)?.path ?? null);
  return /^[^%\n]*\\documentclass/m.test(source) ? path : null;
}

function usePreview(snippet: string, place: string, visible: boolean) {
  const changes = useProjectChanges();
  const own = useOwnDocument();
  const path = useDocuments((s) => s.docs.find((d) => d.id === s.activeId)?.path ?? '');
  const slot = `${projectId()}:${path}:${place}`;
  const [image, setImage] = useState<Image | null>(() => shown.get(slot) ?? null);
  const [state, setState] = useState<State>(() => ({ kind: shown.has(slot) ? 'ready' : 'rendering' }));
  const latest = useRef(0);
  const last = useRef<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    const request = ++latest.current;
    const current = () => latest.current === request;
    const run = async (retries = 3): Promise<void> => {
      if (!current()) return;
      try {
        const page = await backend().call('renderSnippet', { projectId: projectId(), snippet, document: own, slot });
        const next = pages.get(page.rev) ?? await rasterize(page.base64);
        remember(pages, page.rev, next);
        if (!current()) return;
        remember(shown, slot, next);
        setImage(next);
        setState({ kind: 'ready' });
      } catch (e) {
        if (!current()) return;
        const code = errorCode(e);
        const detail = toBackendError(e).detail as { reason?: string; hint?: string | null } | undefined;
        // a build started: the backend answers again once it is over
        if (code === 'cancelled' && retries > 0) return run(retries - 1);
        shown.delete(slot);
        setImage(null);
        if (code === 'toolMissing' || code === 'notTrusted' || detail?.reason === 'engine') {
          setState({ kind: 'unavailable', trust: code === 'notTrusted' });
        } else {
          const timeout = detail?.reason === 'timeout';
          setState({ kind: 'failed', message: timeout ? t('The preview took too long to compile.') : errorMessage(e), hint: detail?.hint ?? undefined });
        }
      }
    };
    // at once for a block that just appeared, after a pause while it is being typed
    const typing = last.current !== null && last.current !== snippet;
    last.current = snippet;
    // a save elsewhere checks in silence: the answer is most often the same page
    if (typing) setState((s) => (s.kind === 'unavailable' ? s : { kind: 'rendering' }));
    const timer = window.setTimeout(() => enqueue(slot, () => run()), typing ? DEBOUNCE : 50);
    return () => window.clearTimeout(timer);
  }, [snippet, slot, own, visible, changes]);

  return { image, state };
}

function Picture({ snippet, slot, what, source, edit, builder, fallback, children }: PreviewProps & { snippet: string }) {
  const [ref, visible] = useOnScreen();
  const [built, setBuilt] = useState(false);
  const drawing = builder ? source : null;
  useEffect(() => {
    let live = true;
    if (drawing !== null) void builderReads(drawing).then((ok) => live && setBuilt(ok));
    return () => { live = false; };
  }, [drawing]);
  const { image, state } = usePreview(snippet, slot, visible);
  if (state.kind === 'unavailable') {
    return (
      <div ref={ref}>
        {state.trust && <p className="hint">{t('Trust this project to preview its pictures.')}</p>}
        {fallback}
      </div>
    );
  }
  const failed = state.kind === 'failed';
  const label = t('Preview of {what}', { what: tMessage(what) });
  return (
    <div ref={ref} className="tex-preview" aria-busy={state.kind === 'rendering'}>
      {image && <img className="tex-preview-page" src={image.url} alt={label} width={Math.round(image.width)} />}
      {state.kind === 'rendering' && <p className="hint" role="status">{image ? t('Updating preview…') : t('Rendering preview…')}</p>}
      {failed && (
        <div className="tex-preview-error" role="alert">
          <p>{t('Preview failed: {message}', { message: state.message })}</p>
          {state.hint && <p className="hint">{tMessage(state.hint)}</p>}
        </div>
      )}
      {children}
      {source !== null && (
        <>
          <details key={String(failed)} open={failed}>
            <summary>{t('Source')}</summary>
            <pre>{source}</pre>
          </details>
          <div className="tex-preview-actions">
            {built && builder && <Button onClick={builder}>{t('Edit figure')}</Button>}
            <Button onClick={edit}>{t('Edit source')}</Button>
          </div>
        </>
      )}
    </div>
  );
}

/** Names of what is shown, for the alternative text. */
export const PICTURE = { figure: msg('a figure'), diagram: msg('a diagram') };

interface PreviewProps {
  slot: string;
  what: string;
  /** shown folded under the picture; null where the source is already on screen */
  source: string | null;
  edit?: () => void;
  /** opens the visual builder; offered only for a drawing it can read */
  builder?: () => void;
  /** what the block shows without previews */
  fallback: ReactNode;
  /** shown with the picture, such as its caption */
  children?: ReactNode;
}

/** The picture `text` is made of, or `fallback` when there is none or previews are off. */
export function TexPreview({ text, ...props }: PreviewProps & { text: string }) {
  const on = useSettings((s) => s.graphicPreviews);
  const snippet = on ? snippetOf(text) : null;
  return snippet === null ? <>{props.fallback}</> : <Picture {...props} snippet={snippet} />;
}

/** `TexPreview` for a whole block, with its source editor one press away. */
export function BlockPreview({ from, to, ...props }: { from: number; to: number; slot: string; what?: string; fallback: ReactNode; children?: ReactNode }) {
  const api = useApi();
  const text = useContext(SourceContext).slice(from, to);
  return <TexPreview {...props} what={props.what ?? PICTURE.diagram} text={text} source={text} edit={() => api.editSource(from)} />;
}
