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
      void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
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
