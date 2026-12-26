import { useEffect } from 'react';
import { language } from '../../../src/i18n';
import { useSettings } from '../../../src/state/settings';
import { QuestionHost, Toasts } from '../../../src/ui/Overlays';
import { useTheme } from '../../../src/ui/theme';
import { UpdateNotice } from '../../../src/update';
import { useApp } from './state/app';
import { Welcome } from './views/Welcome';
import { Workbench } from './views/Workbench';
import { t } from './i18n';

export function App() {
  // Re-renders everything when the language setting changes.
  useSettings((s) => s.language);
  const current = language();
  useTheme();
  useEffect(() => {
    document.documentElement.lang = current;
    document.title = `Litcius ${t('Data Analysis')}`;
  }, [current]);
  const open = useApp((s) => s.status !== null);
  return (
    <>
      <UpdateNotice />
      {open ? <Workbench /> : <Welcome />}
      <QuestionHost />
      <Toasts />
    </>
  );
}
