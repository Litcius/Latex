import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../src/styles/tokens.css';
import '../../../src/styles/base.css';
import '../../../src/styles/app.css';
import './analysis.css';
import { App } from './App';
import { errorMessage, setPlatform } from './platform/backend';
import { createPlatform } from './platform/select';
import { startUpdateCheck } from '../../../src/update/store';
import { prepareAnalysis } from './lib/prepareUpdate';
import { checkRuntime, loadRecent, mayLeave, startSession } from './state/app';

const root = document.getElementById('root')!;

createPlatform().then(
  (p) => {
    setPlatform(p);
    startSession();
    // Unsaved pipeline steps are the only thing a closing window could lose.
    p.onCloseRequested(mayLeave);
    void checkRuntime();
    void loadRecent();
    createRoot(root).render(<StrictMode><App /></StrictMode>);
    startUpdateCheck({
      check: () => p.checkUpdate(), open: (url) => p.openExternal(url), install: p.installUpdate, prepare: prepareAnalysis,
    });
  },
  (e: unknown) => {
    root.textContent = errorMessage(e);
  },
);
