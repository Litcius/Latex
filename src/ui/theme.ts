import { useEffect, useSyncExternalStore } from 'react';
import { useSettings } from '../state/settings';

const query = () => window.matchMedia?.('(prefers-color-scheme: dark)');

export function useTheme(): 'light' | 'dark' {
  const preference = useSettings((s) => s.theme);
  const systemDark = useSyncExternalStore(
    (notify) => {
      const media = query();
      media?.addEventListener('change', notify);
      return () => media?.removeEventListener('change', notify);
    },
    () => query()?.matches ?? false,
  );
  const theme = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return theme;
}
