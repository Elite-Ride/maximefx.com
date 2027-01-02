import React from 'react';
import { recordDiagnosticError } from '../lib/diagnostics';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected interface error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    recordDiagnosticError(
      'react.boundary',
      error.message || 'React render error',
      info.componentStack || error.stack,
    );
  }

  private clearStaleCachesAndReload = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter((k) => k.startsWith('maximefx-shell-')).map((k) => caches.delete(k)),
        );
      }
    } catch {
      // Ignore storage errors
    }
    window.location.reload();
  };

  private handleReset = () => {
    if (
      /reading 'useState'|reading 'useEffect'|reading 'useContext'|reading 'useRef'|Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk/i.test(
        this.state.message,
      )
    ) {
      void this.clearStaleCachesAndReload();
      return;
    }
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0B0E14] text-[#F3F5F8] flex items-center justify-center px-6">
          <div className="max-w-md w-full border border-white/10 bg-[#111620] p-8 rounded-lg">
            <h1 className="text-xl font-semibold mb-2">Unable to display this view</h1>
            <p className="text-sm text-[#8E98A8] mb-6 leading-relaxed">
              {this.state.message}
            </p>
            <div className="flex items-center gap-3 flex-wrap">
              <button
                type="button"
                onClick={this.handleReset}
                className="px-4 py-2 text-sm font-medium bg-[#1B2230] border border-white/10 text-[#F3F5F8] rounded-md hover:bg-[#232C3D] transition-colors"
              >
                Try again
              </button>
              <button
                type="button"
                onClick={() => void this.clearStaleCachesAndReload()}
                className="px-4 py-2 text-sm font-medium bg-[#14B87A] text-[#06140E] rounded-md hover:bg-[#10A36C] transition-colors"
              >
                Reload application
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
