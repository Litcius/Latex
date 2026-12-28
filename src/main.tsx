import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { errorMessage } from './platform/backend';
import { setPlatform } from './platform/platform';
import { createPlatform } from './platform/select';
import { startQaPublisher } from './qa/publisher';
import { setProjectPreparation, startSession } from './state/project';
import { startSyncSession } from './state/sync';
import { prepareTex } from './update/prepare';
import { startUpdateCheck } from './update/store';
import './styles/tokens.css';
import './styles/base.css';
import './styles/app.css';

const root = document.getElementById('root')!;

createPlatform().then(
  (p) => {
    setPlatform(p);
    setProjectPreparation(() => import('./app/ProjectView'));
    startSession();
    startSyncSession();
    startQaPublisher();
    createRoot(root).render(<StrictMode><App /></StrictMode>);
    if (p.checkUpdate) {
      startUpdateCheck({ check: p.checkUpdate, open: p.openExternal, install: p.installUpdate, prepare: prepareTex });
    }
  },
  (e: unknown) => {
    root.textContent = errorMessage(e);
  },
);
