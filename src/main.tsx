import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import { App } from './App';
import { SessionProvider } from './lib/session';
import { ToastProvider } from './components/toast';
import { ErrorBoundary } from './components/ErrorBoundary';
import { installErrorLog } from './lib/errorlog';

installErrorLog();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter future={{ v7_startTransition: true }} basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
        <SessionProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </SessionProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);
