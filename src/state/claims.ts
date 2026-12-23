/**
 * Claims and change impact (docs/architecture/impact.md). The backend saves the records and
 * returns marker edits; applying them to the editor's buffers is done here, each as one undo
 * step. Nothing else in the manuscript is ever changed, and reviewing is only ever the user's act.
 */
import { create } from 'zustand';
import { t, tMessage } from '../i18n';
import { claimRanges, claimSelection, findQuote } from '../lib/claimMarkers';
import { selectionOf } from '../lib/selection';
import { errorCode, errorMessage } from '../platform/backend';
import { backend } from '../platform/platform';
import type { ClaimEvidence, ClaimInfo, ImpactReport, TextEdit } from '../platform/types';
import { activeDoc, findDoc, getBuffer, onDocumentSaved, openDocument, useDocuments } from './documents';
import { useEditor } from './editor';
import { projectId, useProject } from './project';
import { granted, useResearch } from './research';
import { confirmAction, useUi } from './ui';

export interface Draft { path: string; from: number; to: number; quote: string; claimId?: string }

interface ClaimsState {
  claims: ClaimInfo[];
  problems: { path: string; message: string }[];
  impact: ImpactReport | null;
  error: string | null;
  selected: string | null;
  /** the text being linked to evidence; non-null shows the dialog */
  draft: Draft | null;
  /** links made since the project was opened; one whose markers vanish was most likely undone */
  made: string[];
}

const empty: ClaimsState = { claims: [], problems: [], impact: null, error: null, selected: null, draft: null, made: [] };

export const useClaims = create<ClaimsState>()(() => empty);

const notify = (text: string, tone?: 'error') => useUi.getState().notify(text, tone);
const fail = (what: string, e: unknown) => notify(`${what}: ${tMessage(errorMessage(e))}`, 'error');
const usable = () => granted(useResearch.getState().status);
const isLatex = (path: string) => /\.(tex|ltx)$/i.test(path);

/** The text of every open LaTeX buffer: the backend must see what is on screen. */
function buffers(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const doc of useDocuments.getState().docs) {
    const text = isLatex(doc.path) ? getBuffer(doc.id)?.getText() : undefined;
    if (text !== undefined) out[doc.path] = text;
  }
  return out;
}

let loading = 0;

export async function loadClaims(): Promise<void> {
  const id = projectId();
  if (!id || !usable()) return;
  const request = ++loading;
  try {
    const args = { projectId: id, buffers: buffers() };
    const [listed, impact] = await Promise.all([
      backend().call('researchClaims', args),
      backend().call('researchImpact', args),
    ]);
    if (request !== loading || id !== projectId()) return;
    useClaims.setState({ claims: listed.claims, problems: listed.problems, impact, error: null });
  } catch (e) {
    if (request === loading && id === projectId()) useClaims.setState({ error: errorMessage(e) });
  }
}

export function showClaims(claimId: string | null = null): void {
  useClaims.setState({ selected: claimId });
  const ui = useUi.getState();
  if (ui.focusMode) ui.toggleFocusMode();
  ui.setLayout({ sidebar: true, sidebarView: 'claims' });
  void loadClaims();
}

/** Opens the evidence dialog for the selected text, or the paragraph at the cursor. */
export function startLink(range?: { from: number; to: number }, claimId?: string): void {
  if (!usable()) {
    notify(t('Linking claims needs a research workspace.'), 'error');
    return;
  }
  const doc = activeDoc();
  const text = doc && isLatex(doc.path) ? getBuffer(doc.id)?.getText() : undefined;
  if (!doc || text === undefined) {
    notify(t('Open a LaTeX source file first.'), 'error');
    return;
  }
  const { line, column } = useEditor.getState().cursor;
  const cursor = text.split('\n').slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0) + column - 1;
  const chosen = range ?? selectionOf(doc.id) ?? { from: cursor, to: cursor };
  const at = claimSelection(text, chosen.from, chosen.to);
  if (!at) {
    notify(t('Select the text of the claim first.'), 'error');
    return;
  }
  useClaims.setState({ draft: { path: doc.path, ...at, quote: text.slice(at.from, at.to), ...(claimId && { claimId }) } });
}

/** Applies marker edits, unless a file they were computed from has changed meanwhile. */
async function apply(edits: TextEdit[], seen: Record<string, string>): Promise<boolean> {
  const byPath = new Map<string, TextEdit[]>();
  for (const edit of edits) {
    if (!edit.projectPath) {
      notify(t('{path} is outside this project; its markers were not changed.', { path: edit.path }), 'error');
      continue;
    }
    byPath.set(edit.projectPath, [...(byPath.get(edit.projectPath) ?? []), edit]);
  }
  const targets = [];
  for (const [path, list] of byPath) {
    const doc = findDoc(path) ?? await openDocument(path, { activate: false });
    const buffer = doc && getBuffer(doc.id);
    if (!doc || !buffer || doc.conflict || (seen[path] !== undefined && buffer.getText() !== seen[path])) {
      notify(t('{path} changed while the link was being made. Its markers were not changed.', { path }), 'error');
      return false;
    }
    targets.push({ buffer, list });
  }
  for (const { buffer, list } of targets) buffer.applyEdits(list.map((e) => ({ from: e.from, to: e.to, insert: e.text })));
  return true;
}

export async function saveLink(evidence: ClaimEvidence[], note: string): Promise<void> {
  const { draft } = useClaims.getState();
  if (!draft) return;
  const seen = buffers();
  if (seen[draft.path]?.slice(draft.from, draft.to) !== draft.quote) {
    notify(t('The text changed. Select it again.'), 'error');
    useClaims.setState({ draft: null });
    return;
  }
  const args = { projectId: projectId(), path: draft.path, from: draft.from, to: draft.to, buffers: seen };
  try {
    const made = draft.claimId
      ? await backend().call('researchClaimReanchor', { ...args, claimId: draft.claimId })
      : await backend().call('researchClaimCreate', { ...args, evidence, ...(note && { note }) });
    useClaims.setState({ draft: null });
    await apply(made.edits, seen);
    if (!draft.claimId) useClaims.setState((s) => ({ made: [...s.made, made.claimId] }));
    await loadClaims();
  } catch (e) {
    // the dialog stays, so that the choice of evidence is not lost
    fail(t('Cannot link the text'), e);
  }
}

/** Restores a lost link at a place where the quoted text stands now. */
export async function relinkAt(claim: ClaimInfo, projectPath: string, line: number): Promise<void> {
  const doc = await openDocument(projectPath);
  const text = doc ? getBuffer(doc.id)?.getText() : undefined;
  const at = text === undefined ? null : findQuote(text, claim.anchor.quote, line);
  if (!at) {
    notify(t('The quoted text is no longer there. Select the text and link it.'), 'error');
    return;
  }
  startLink(at, claim.claimId);
}

/**
 * A record without its markers that was never reviewed: what undoing a new link leaves, as the
 * record is saved when the link is made and undo only reaches the text.
 */
export const isLeftover = (claim: ClaimInfo): boolean => claim.anchor.reason === 'missing' && claim.reviewedAt === null;

export async function removeClaim(claim: ClaimInfo): Promise<void> {
  const agreed = await confirmAction(
    t('Remove this link?'),
    claim.anchor.reason === 'missing'
      ? t('Only the record of the link is removed. The text is not changed.')
      : t('The record of the link and its two comment lines are removed. The text stays as it is.'),
    t('Remove link'), true,
  );
  if (!agreed) return;
  const seen = buffers();
  try {
    const { edits } = await backend().call('researchClaimRemove', { projectId: projectId(), claimId: claim.claimId, buffers: seen });
    await apply(edits, seen);
    useClaims.setState({ selected: null });
    await loadClaims();
  } catch (e) {
    fail(t('Cannot remove the link'), e);
  }
}

/** `claim` is what was on screen; the backend refuses if anything changed since. */
export async function markReviewed(claim: ClaimInfo): Promise<void> {
  const { stateHash } = claim;
  if (!stateHash) return;
  try {
    await backend().call('researchClaimReview', { projectId: projectId(), claimId: claim.claimId, stateHash, buffers: buffers() });
  } catch (e) {
    if (errorCode(e) === 'conflict') notify(t('The text or the evidence changed since it was shown. Look again before marking it.'), 'error');
    else fail(t('Cannot mark as reviewed'), e);
  }
  await loadClaims();
}

export function showClaimAtCursor(): void {
  const doc = activeDoc();
  const text = doc ? getBuffer(doc.id)?.getText() : undefined;
  if (text === undefined) return;
  const { line } = useEditor.getState().cursor;
  const lineOf = (offset: number) => text.slice(0, offset).split('\n').length;
  const found = claimRanges(text).find((c) => lineOf(c.from) <= line && line <= lineOf(c.to));
  if (found) showClaims(found.claimId);
  else notify(t('No text is linked at the cursor.'));
}

/** Keeps the list current: another project, changed artifacts, saved text. */
export function startClaims(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void loadClaims(), 500);
  };
  let open = '';
  const offs = [
    useProject.subscribe(() => {
      if (projectId() === open) return;
      open = projectId();
      useClaims.setState(empty);
    }),
    // the research status is read again after every change in the workspace
    useResearch.subscribe((next, previous) => {
      if (next.status !== previous.status && granted(next.status)) later();
    }),
    onDocumentSaved(() => {
      if (usable()) later();
    }),
    // another program may change the manuscript or the results
    backend().on('fsChanged', ({ projectId: id }) => {
      if (id === projectId() && usable()) later();
    }),
  ];
  return () => {
    clearTimeout(timer);
    offs.forEach((off) => off());
  };
}
