/** What the error screen shows, for code outside React. */
import { create } from 'zustand';

export const useCrash = create<{ error: string | null }>()(() => ({ error: null }));
