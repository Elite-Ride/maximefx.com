import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { I18nProvider } from './lib/i18n.tsx';
import { CurrencyProvider } from './lib/currency.tsx';
import { installDiagnosticsCapture } from './lib/diagnostics.ts';
import './index.css';

installDiagnosticsCapture();

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    try {
      if (import.meta.env.PROD) {
        void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
      } else {
        void navigator.serviceWorker
          .getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .catch(() => undefined);
        if ('caches' in window) {
          void caches
            .keys()
            .then((keys) =>
              Promise.all(
                keys
                  .filter((k) => k.startsWith('maximefx-shell-'))
                  .map((k) => caches.delete(k)),
              ),
            )
            .catch(() => undefined);
        }
      }
    } catch {
      // Ignore service worker registration errors in restricted previews
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <I18nProvider>
      <CurrencyProvider>
        <App />
      </CurrencyProvider>
    </I18nProvider>
  </ErrorBoundary>,
);
