import { useCallback, useEffect, useRef, useState } from 'react';

interface WhopStatus {
  configured: boolean;
  connected: boolean;
  environment?: 'sandbox' | 'production';
  redirectUri: string;
  user: {
    id: string;
    username?: string;
    name?: string;
    email?: string;
  } | null;
}

export function WhopAccountConnector() {
  const [status, setStatus] = useState<WhopStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [checkingKey, setCheckingKey] = useState(false);
  const [keyHealth, setKeyHealth] = useState<{ ok: boolean; detail: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);

  const handleCheckKey = async () => {
    setCheckingKey(true);
    setKeyHealth(null);
    try {
      const res = await fetch('/api/checkout/whop-health');
      const data = (await res.json()) as { ok: boolean; detail: string };
      setKeyHealth({ ok: Boolean(data.ok), detail: data.detail || 'Checked Whop API.' });
    } catch {
      setKeyHealth({ ok: false, detail: 'Unable to check Whop API key right now.' });
    } finally {
      setCheckingKey(false);
    }
  };

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/whop/status', { credentials: 'include' });
      if (!res.ok) return;
      const data = (await res.json()) as WhopStatus;
      setStatus(data);
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      const data = event.data as { type?: string; error?: string } | null;
      if (!data?.type) return;

      if (data.type === 'WHOP_OAUTH_SUCCESS') {
        if (pollRef.current) window.clearInterval(pollRef.current);
        setBusy(false);
        setMessage('Whop account linked.');
        fetchStatus();
      } else if (data.type === 'WHOP_OAUTH_ERROR') {
        if (pollRef.current) window.clearInterval(pollRef.current);
        setBusy(false);
        setMessage(data.error || 'Whop authentication failed.');
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [fetchStatus]);

  const handleConnect = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/auth/whop/url', { credentials: 'include' });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setMessage(data.error || 'Whop OAuth is not configured yet.');
        setBusy(false);
        return;
      }
      const win = window.open(data.url, 'whop_oauth_popup', 'width=600,height=720');
      if (!win) {
        setMessage('Popup blocked. Allow popups for this site and try again.');
        setBusy(false);
        return;
      }
      popupRef.current = win;
      if (pollRef.current) window.clearInterval(pollRef.current);
      pollRef.current = window.setInterval(() => {
        if (win.closed) {
          if (pollRef.current) window.clearInterval(pollRef.current);
          setBusy(false);
          fetchStatus();
        }
      }, 600);
    } catch {
      setMessage('Unable to start Whop OAuth connection.');
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await fetch('/api/auth/whop/logout', {
        method: 'POST',
        credentials: 'include',
      });
      await fetchStatus();
      setMessage('Whop account disconnected.');
    } catch {
      setMessage('Unable to disconnect Whop account.');
    } finally {
      setBusy(false);
    }
  };

  const callbackDisplay = status?.redirectUri || `${window.location.origin}/api/auth/callback/whop`;

  return (
    <div className="p-4 bg-[#111620] border border-white/[0.08] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
      <div className="min-w-0">
        <p className="font-medium text-[#F3F5F8]">
          Whop OAuth Account
          {status?.environment && (
            <span className="text-[#8E98A8] font-normal text-[11px] ml-2">
              · {status.environment === 'sandbox' ? 'Sandbox' : 'Production'}
            </span>
          )}
          {status?.connected && (
            <span className="text-[#14B87A] font-normal ml-2">
              Connected{status.user?.username ? ` (@${status.user.username})` : status.user?.email ? ` (${status.user.email})` : ''}
            </span>
          )}
        </p>
        <p className="text-[#8E98A8] mt-1 break-all">
          Callback URL <code className="font-mono text-[#D6DCE6]">{callbackDisplay}</code>
        </p>
        {message && <p className="text-[#D99B26] mt-1">{message}</p>}
        {keyHealth && (
          <p className={`mt-1 ${keyHealth.ok ? 'text-[#14B87A]' : 'text-[#E05260]'}`}>
            {keyHealth.detail}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0 flex-wrap">
        <button
          type="button"
          disabled={checkingKey}
          onClick={handleCheckKey}
          className="px-3 py-1.5 text-xs font-medium text-[#D6DCE6] bg-[#0B0E14] border border-white/[0.1] rounded hover:bg-[#1B2230] whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          {checkingKey ? 'Checking...' : 'Verify API Key'}
        </button>
        {status?.connected ? (
          <button
            type="button"
            disabled={busy}
            onClick={handleDisconnect}
            className="px-3 py-1.5 text-xs font-medium text-[#E05260] bg-[#0B0E14] border border-white/[0.1] rounded hover:bg-[#1B2230] whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            Disconnect
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={handleConnect}
            className="px-3 py-1.5 text-xs font-medium text-[#F3F5F8] bg-[#0B0E14] border border-white/[0.1] rounded hover:bg-[#1B2230] whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {busy ? 'Connecting...' : 'Connect Whop'}
          </button>
        )}
      </div>
    </div>
  );
}
