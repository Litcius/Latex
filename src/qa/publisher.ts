/**
 * Sends the QA status while QA mode is on. It runs outside React, so that it
 * still reports when the screen cannot be drawn. While off it only watches the setting.
 */
import { language } from '../i18n';
import { platform } from '../platform/platform';
import { useBuild } from '../state/build';
import { useBuilder } from '../state/builder';
import { useCrash } from '../state/crash';
import { useDocuments } from '../state/documents';
import { useEditor } from '../state/editor';
import { useProject } from '../state/project';
import { useSettings } from '../state/settings';
import { useUi } from '../state/ui';
import { useUpdates, VERSION } from '../update/store';
import { onRenders, renderStates } from './renders';
import { snapshot } from './snapshot';

const SOON = 200;
const ALIVE = 2000;

/** The dialog on top, apart from questions, which are reported by their words. */
function dialogName(): string | null {
  const shown = [...document.querySelectorAll('[role=dialog][id^="dialog-"]')].filter((d) => d.id !== 'dialog-question');
  const name = shown[shown.length - 1]?.id.slice('dialog-'.length);
  return name ?? useUi.getState().dialog?.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`) ?? null;
}

function collect(sequence: number) {
  const project = useProject.getState();
  const documents = useDocuments.getState();
  const ui = useUi.getState();
  const updates = useUpdates.getState();
  const crash = useCrash.getState().error;
  return snapshot({
    sequence, now: new Date(), version: VERSION, language: language(), crash,
    busy: project.busy, info: project.info,
    docs: documents.docs, activeId: documents.activeId,
    cursor: useEditor.getState().cursor, mode: ui.mode, editor: ui.editor, build: useBuild.getState(),
    dialog: dialogName(), questions: ui.questions, toasts: ui.toasts,
    updateBanner: crash === null && updates.found !== null && !updates.dismissed,
    renders: renderStates(),
  });
}

/** Call once, after the platform is set; returns a function that stops it. */
export function startQaPublisher(): () => void {
  const target = platform().qa;
  if (!target) return () => undefined;
  let offs: (() => void)[] = [];
  let soon: ReturnType<typeof setTimeout> | undefined;
  let sequence = 0;
  /** writes and removals happen in order, one at a time */
  let chain = Promise.resolve();
  let queued = false;

  const publish = () => {
    if (queued) return;
    queued = true;
    chain = chain.then(async () => {
      queued = false;
      if (!offs.length) return;
      // a failed write is tried again with the next one
      await target.write(collect(++sequence)).catch(() => undefined);
    });
  };
  const changed = () => {
    soon ??= setTimeout(() => {
      soon = undefined;
      publish();
    }, SOON);
  };

  const start = () => {
    const stores = [useProject, useDocuments, useBuild, useBuilder, useUi, useUpdates, useSettings, useEditor, useCrash];
    const alive = setInterval(publish, ALIVE);
    offs = [...stores.map((s) => s.subscribe(changed)), onRenders(changed), () => clearInterval(alive)];
    publish();
  };
  const stop = () => {
    offs.forEach((off) => off());
    offs = [];
    clearTimeout(soon);
    soon = undefined;
    chain = chain.then(() => target.clear()).catch(() => undefined);
  };

  const follow = (on: boolean) => {
    if (on && !offs.length) start();
    else if (!on && offs.length) stop();
  };
  const unfollow = useSettings.subscribe((s) => follow(s.qaMode));
  follow(useSettings.getState().qaMode);
  return () => {
    unfollow();
    follow(false);
  };
}
