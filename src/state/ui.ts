import { create } from 'zustand';

export interface Choice { id: string; label: string; tone?: 'primary' | 'danger' }
export interface Question {
  title: string;
  message: string;
  choices: Choice[];
  /** When present a text field is shown and its value returned. */
  input?: { label: string; value: string; validate?: (v: string) => string | null };
  resolve: (answer: { choice: string; value: string } | null) => void;
}
export type DialogId =
  | 'newProject' | 'importZip' | 'buildConfig' | 'toolchain' | 'settings' | 'shortcuts' | 'palette' | 'quickOpen'
  | 'githubConnect' | 'syncConflicts';
export type SidebarView = 'files' | 'outline' | 'search' | 'check' | 'snapshots' | 'history';
export type BottomView = 'problems' | 'log';
export type ViewMode = 'source' | 'split';
export interface Toast { id: number; text: string; tone: 'info' | 'error' }

export interface Layout {
  sidebar: boolean; bottom: boolean; mode: ViewMode; sidebarView: SidebarView; bottomView: BottomView;
}

const LAYOUT_KEY = 'litcius.layout';
const defaults: Layout = { sidebar: true, bottom: false, mode: 'split', sidebarView: 'files', bottomView: 'problems' };

function loadLayout(): Layout {
  try {
    return { ...defaults, ...(JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}') as Partial<Layout>) };
  } catch {
    return defaults;
  }
}

interface UiState extends Layout {
  focusMode: boolean;
  dialog: DialogId | null;
  questions: Question[];
  toasts: Toast[];
  openDialog: (d: DialogId | null) => void;
  setLayout: (patch: Partial<Layout>) => void;
  toggleFocusMode: () => void;
  notify: (text: string, tone?: Toast['tone']) => void;
  dismiss: (id: number) => void;
}

let toastId = 0;

export const useUi = create<UiState>()((set, get) => ({
  ...loadLayout(),
  focusMode: false,
  dialog: null,
  questions: [],
  toasts: [],
  openDialog: (dialog) => set({ dialog }),
  setLayout: (patch) => {
    set(patch);
    const { sidebar, bottom, mode, sidebarView, bottomView } = get();
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ sidebar, bottom, mode, sidebarView, bottomView }));
  },
  toggleFocusMode: () => set((s) => ({ focusMode: !s.focusMode })),
  notify: (text, tone = 'info') => {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, tone }] }));
    setTimeout(() => get().dismiss(id), tone === 'error' ? 9000 : 4000);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export function ask(q: Omit<Question, 'resolve'>): Promise<{ choice: string; value: string } | null> {
  return new Promise((done) => {
    const question: Question = {
      ...q,
      resolve: (answer) => {
        useUi.setState((s) => ({ questions: s.questions.filter((x) => x !== question) }));
        done(answer);
      },
    };
    useUi.setState((s) => ({ questions: [...s.questions, question] }));
  });
}

export async function confirmAction(title: string, message: string, label: string, danger = false): Promise<boolean> {
  const answer = await ask({
    title, message,
    choices: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label, tone: danger ? 'danger' : 'primary' }],
  });
  return answer?.choice === 'ok';
}

export async function promptText(
  title: string, label: string, value = '', validate?: (v: string) => string | null, message = '',
): Promise<string | null> {
  const answer = await ask({
    title, message, input: { label, value, validate },
    choices: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', tone: 'primary' }],
  });
  return answer?.choice === 'ok' ? answer.value : null;
}
