import { create } from 'zustand';
import type { SearchHit } from '../platform/types';
import { useUi } from './ui';

/** A location list produced outside the search panel, e.g. "find references". */
export const useResults = create<{ title: string; hits: SearchHit[] }>()(() => ({ title: '', hits: [] }));

export function showResults(title: string, hits: SearchHit[]): void {
  useResults.setState({ title, hits });
  useUi.getState().setLayout({ sidebar: true, sidebarView: 'search' });
}
