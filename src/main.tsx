import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './context/AuthContext';
import { I18nProvider } from './lib/i18n';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import './index.css';

const rootEl = document.getElementById('root');

if (!rootEl) {
  document.body.innerHTML =
    '<div style="padding:2rem;color:#fff;font-family:sans-serif;background:#061735;min-height:100vh;display:flex;align-items:center;justify-content:center;flex-direction:column;text-align:center;"><h1>Something went wrong</h1><p>The app could not load. Please clear your browser cache and try again.</p></div>';
} else {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      {/* Outermost boundary: a throw inside any provider (i18n, router, auth)
          would otherwise white-screen with no recovery UI (BUG-02). */}
      <ErrorBoundary>
        <I18nProvider>
          <BrowserRouter>
            <AuthProvider>
              <App />
            </AuthProvider>
          </BrowserRouter>
        </I18nProvider>
      </ErrorBoundary>
    </React.StrictMode>,
  );
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
