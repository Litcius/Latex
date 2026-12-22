import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { setupMonaco } from './monaco/setup';
import { errorMessage } from './platform/backend';
import { setPlatform } from './platform/platform';
import { createPlatform } from './platform/select';
import { startSession } from './state/project';
import './styles/tokens.css';
import './styles/base.css';
import './styles/app.css';

const root = document.getElementById('root')!;

createPlatform().then(
  (p) => {
    setPlatform(p);
    setupMonaco();
    startSession();
    createRoot(root).render(<StrictMode><App /></StrictMode>);
  },
  (e: unknown) => {
    root.textContent = errorMessage(e);
  },
);
