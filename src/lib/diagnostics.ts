export interface DiagnosticErrorEntry {
  id: string;
  timestamp: string;
  source: 'console.error' | 'window.error' | 'unhandledrejection' | 'react.boundary';
  message: string;
  detail?: string;
}

const MAX_ERRORS = 20;
const errorLog: DiagnosticErrorEntry[] = [];
const listeners = new Set<() => void>();
let installed = false;
let originalConsoleError: typeof console.error | null = null;

function formatUnknown(value: unknown): string {
  if (value instanceof Error) {
    return value.message || value.name || 'Unknown Error';
  }
  if (typeof value === 'string') {
    return value;
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function notify() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // avoid listener loops
    }
  });
}

export function recordDiagnosticError(
  source: DiagnosticErrorEntry['source'],
  message: string,
  detail?: string,
) {
  const safeMsg = (message || 'Unknown error').slice(0, 500);
  const entry: DiagnosticErrorEntry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    source,
    message: safeMsg,
    detail: detail ? detail.slice(0, 600) : undefined,
  };
  errorLog.unshift(entry);
  if (errorLog.length > MAX_ERRORS) {
    errorLog.length = MAX_ERRORS;
  }
  notify();
}

export function getDiagnosticErrors(): DiagnosticErrorEntry[] {
  return [...errorLog];
}

export function clearDiagnosticErrors(): void {
  errorLog.length = 0;
  notify();
}

export function subscribeDiagnosticErrors(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function installDiagnosticsCapture(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  originalConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      const joined = args.map(formatUnknown).join(' ').trim();
      // Skip noisy HMR WebSocket noise that is expected in AI Studio preview
      if (!/\[vite\]|WebSocket connection/i.test(joined)) {
        recordDiagnosticError('console.error', joined || 'console.error called');
      }
    } catch {
      // ignore formatter errors
    }
    originalConsoleError?.(...args);
  };

  window.addEventListener('error', (event) => {
    const msg = event.message || event.error?.message || 'Unhandled runtime error';
    const detail = event.filename
      ? `${event.filename}:${event.lineno}:${event.colno}`
      : event.error?.stack;
    recordDiagnosticError('window.error', msg, detail);
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = formatUnknown(reason);
    const detail = reason instanceof Error ? reason.stack : undefined;
    recordDiagnosticError('unhandledrejection', msg, detail);
  });
}
