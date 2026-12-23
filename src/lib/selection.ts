/** The text selected in whichever editor was used last, as offsets into that document. */

export interface Selection { docId: number; from: number; to: number }

let current: Selection | null = null;

export const setSelection = (selection: Selection | null): void => {
  current = selection;
};

export const selectionOf = (docId: number): Selection | null => (current?.docId === docId ? current : null);
