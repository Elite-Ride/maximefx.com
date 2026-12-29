import { useCallback, useEffect, useState } from 'react';
import { usePlaidLink, type PlaidLinkOnSuccessMetadata } from 'react-plaid-link';
import {
  AlertTriangle,
  Building2,
  Check,
  Clock,
  Copy,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { formatCurrencyCents } from '../shared/catalog';
import {
  createPlaidLinkToken,
  fetchMyBankOrders,
  simulatePlaidSandboxEvent,
  submitPlaidTransfer,
  syncPlaidEvents,
  type BankOrderRecord,
} from '../lib/api';
import { copyTextSafe } from '../lib/safeUtils';
import type { CartItem } from '../types';

interface PlaidAchCheckoutProps {
  items: CartItem[];
  totalCents: number;
  promoCode?: string;
  referralCode?: string;
  defaultLegalName: string;
  plaidConfigured: boolean;
  plaidEnv: 'sandbox' | 'production';
  onEnsureSignedIn: () => Promise<boolean>;
  onSettled?: (order: BankOrderRecord) => void;
  onCartCleared?: () => void;
}

const STATUS_STYLE: Record<BankOrderRecord['status'], string> = {
  pending: 'text-[#E8C068] border-[#D99B26]/30 bg-[#D99B26]/10',
  posted: 'text-[#60A5FA] border-[#60A5FA]/30 bg-[#60A5FA]/10',
  settled: 'text-[#14B87A] border-[#14B87A]/30 bg-[#14B87A]/10',
  failed: 'text-[#E05260] border-[#E05260]/30 bg-[#E05260]/10',
  returned: 'text-[#E05260] border-[#E05260]/30 bg-[#E05260]/10',
  declined: 'text-[#E05260] border-[#E05260]/30 bg-[#E05260]/10',
};

export function PlaidAchCheckout({
  items,
  totalCents,
  promoCode,
  referralCode,
  defaultLegalName,
  plaidConfigured,
  plaidEnv,
  onEnsureSignedIn,
  onSettled,
  onCartCleared,
}: PlaidAchCheckoutProps) {
  const [legalName, setLegalName] = useState(defaultLegalName);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [pendingOpen, setPendingOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [activeOrder, setActiveOrder] = useState<BankOrderRecord | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!legalName && defaultLegalName) {
      setLegalName(defaultLegalName);
    }
  }, [defaultLegalName, legalName]);

  const handlePlaidSuccess = useCallback(
    async (publicToken: string | null, metadata: PlaidLinkOnSuccessMetadata) => {
      if (!publicToken) {
        setErrorMsg('No authorization token was returned by Plaid Link.');
        return;
      }
      const account = metadata.accounts?.[0];
      if (!account?.id) {
        setErrorMsg('No eligible US checking or savings account was returned.');
        return;
      }
      setBusy(true);
      setErrorMsg(null);
      setInfoMsg(null);
      try {
        const result = await submitPlaidTransfer({
          publicToken,
          accountId: account.id,
          accountMask: String(account.mask || '0000').replace(/\D/g, '').slice(-4).padStart(4, '0'),
          institutionName: metadata.institution?.name || 'US Bank',
          legalName: legalName.trim(),
          consentAccepted: true,
          items,
          ...(promoCode ? { promoCode } : {}),
          ...(referralCode ? { referralCode } : {}),
        });
        setActiveOrder(result.order);
        setInfoMsg(result.message);
        if (onCartCleared) onCartCleared();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to initiate bank transfer.');
      } finally {
        setBusy(false);
        setLinkToken(null);
      }
    },
    [items, legalName, onCartCleared, promoCode, referralCode],
  );

  const { open: openPlaidLink, ready: plaidReady } = usePlaidLink({
    token: linkToken,
    onSuccess: handlePlaidSuccess,
    onExit: (err) => {
      setPendingOpen(false);
      if (err) {
        setErrorMsg(err.display_message || 'Plaid Link closed before completing authorization.');
      }
    },
  });

  useEffect(() => {
    if (pendingOpen && linkToken && plaidReady) {
      setPendingOpen(false);
      openPlaidLink();
    }
  }, [pendingOpen, linkToken, plaidReady, openPlaidLink]);

  const handleStartPlaid = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    if (legalName.trim().length < 2) {
      setErrorMsg('Please enter your full legal name as it appears on your bank account.');
      return;
    }
    if (!consentAccepted) {
      setErrorMsg('Please check the ACH debit authorization box before connecting your bank.');
      return;
    }
    const ok = await onEnsureSignedIn();
    if (!ok) return;

    setBusy(true);
    try {
      const resp = await createPlaidLinkToken(legalName.trim());
      setLinkToken(resp.link_token);
      setPendingOpen(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not create Plaid Link session.');
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshStatus = async () => {
    setSyncing(true);
    setErrorMsg(null);
    try {
      const synced = await syncPlaidEvents();
      const updated = synced.orders.find((o) => o.id === activeOrder?.id) || synced.orders[0];
      if (updated) {
        setActiveOrder(updated);
        if (updated.status === 'settled' && onSettled) onSettled(updated);
      } else {
        const list = await fetchMyBankOrders();
        const found = list.orders.find((o) => o.id === activeOrder?.id);
        if (found) setActiveOrder(found);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to refresh transfer status.');
    } finally {
      setSyncing(false);
    }
  };

  const handleSimulate = async (eventType: 'posted' | 'settled' | 'failed' | 'returned') => {
    if (!activeOrder) return;
    setSyncing(true);
    setErrorMsg(null);
    try {
      const resp = await simulatePlaidSandboxEvent(activeOrder.id, eventType);
      setActiveOrder(resp.order);
      if (resp.order.status === 'settled') {
        setInfoMsg('Transfer settled! Your signed license keys are now unlocked.');
        if (onSettled) onSettled(resp.order);
      } else if (resp.order.status === 'failed' || resp.order.status === 'returned') {
        setInfoMsg(`Transfer marked ${resp.order.status}. No licenses were released.`);
      } else {
        setInfoMsg(`Transfer updated to ${resp.order.status}. Licenses remain held until settlement.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to simulate Plaid transition.');
    } finally {
      setSyncing(false);
    }
  };

  const handleCopy = async (key: string) => {
    const ok = await copyTextSafe(key);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    }
  };

  return (
    <div className="space-y-4">
      <div className="p-3.5 rounded-md border border-white/[0.08] bg-[#0B0E14] text-xs text-[#A5AEBD] space-y-1.5 leading-relaxed">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#F3F5F8]">
            <Building2 className="w-3.5 h-3.5 text-[#14B87A]" />
            Pay by US Bank (Plaid ACH)
          </span>
          <span className="font-mono uppercase text-[10px] px-1.5 py-0.5 rounded border border-white/[0.1] text-[#D6DCE6]">
            {plaidEnv}
          </span>
        </div>
        <p className="text-[11px] text-[#8E98A8]">
          Connect your US bank securely via Plaid Link. Bank access tokens are encrypted on the server, and license keys are released automatically only after ACH settlement is confirmed by a verified Plaid webhook.
        </p>
      </div>

      {!plaidConfigured && (
        <div className="p-3 rounded-md border border-[#D99B26]/30 bg-[#D99B26]/10 text-[11px] text-[#E8C068] flex items-start gap-2 leading-relaxed">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <strong>Plaid Sandbox credentials not set yet.</strong> Add{' '}
            <code className="font-mono">PLAID_CLIENT_ID</code> and{' '}
            <code className="font-mono">PLAID_SECRET</code> in server environment secrets (with{' '}
            <code className="font-mono">PLAID_ENV=sandbox</code>) to launch Plaid Link, or switch to{' '}
            <strong>Manual Bank Transfer</strong> below.
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="px-3 py-2.5 text-xs text-[#F4B6BD] border border-[#E05260]/30 bg-[#E05260]/10 rounded-md leading-relaxed">
          {errorMsg}
        </div>
      )}

      {infoMsg && (
        <div className="px-3 py-2.5 text-xs text-[#B6F0D8] border border-[#14B87A]/30 bg-[#14B87A]/10 rounded-md leading-relaxed">
          {infoMsg}
        </div>
      )}

      {!activeOrder ? (
        <div className="space-y-3.5">
          <div>
            <label htmlFor="plaid-legal-name" className="block text-xs text-[#A5AEBD] mb-1.5">
              Account Holder Full Legal Name
            </label>
            <input
              id="plaid-legal-name"
              type="text"
              value={legalName}
              onChange={(e) => setLegalName(e.target.value)}
              placeholder="Alex Rivera"
              className="w-full px-3 py-2.5 text-sm bg-[#0B0E14] border border-white/[0.1] rounded-md text-[#F3F5F8] placeholder:text-[#5A6475]"
            />
          </div>

          <label className="flex items-start gap-2.5 p-3 rounded-md border border-white/[0.08] bg-[#0B0E14] cursor-pointer">
            <input
              type="checkbox"
              checked={consentAccepted}
              onChange={(e) => setConsentAccepted(e.target.checked)}
              className="mt-0.5 accent-[#14B87A]"
            />
            <span className="text-[11px] text-[#B5BECC] leading-relaxed">
              I authorize <strong>MaximeFX Trading Systems</strong> to initiate a one-time ACH debit of{' '}
              <strong className="font-mono text-[#F3F5F8]">{formatCurrencyCents(totalCents)}</strong>{' '}
              from the US bank account I link via Plaid. I understand my software licenses will be
              delivered only once the bank debit settles (typically 1–3 business days) and not while
              Pending. See our{' '}
              <a
                href="/privacy"
                onClick={(e) => {
                  e.preventDefault();
                  window.history.pushState({}, document.title, '/privacy');
                  window.dispatchEvent(new PopStateEvent('popstate'));
                }}
                className="text-[#14B87A] hover:underline underline-offset-2"
              >
                Privacy Policy
              </a>
              .
            </span>
          </label>

          <button
            type="button"
            disabled={busy || !plaidConfigured || !consentAccepted || legalName.trim().length < 2}
            onClick={() => void handleStartPlaid()}
            className="w-full py-2.5 px-4 text-sm font-medium text-[#06140E] bg-[#14B87A] rounded-md hover:bg-[#10A36C] disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2"
          >
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Connecting to Plaid...
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" />
                Authorize &amp; Link US Bank ({formatCurrencyCents(totalCents)})
              </>
            )}
          </button>
        </div>
      ) : (
        <div className="p-4 rounded-md border border-white/[0.1] bg-[#0B0E14] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="font-mono text-xs text-[#F3F5F8]">{activeOrder.receiptRef}</p>
              <p className="text-[11px] text-[#8E98A8]">
                {activeOrder.institutionName || 'US Bank'} ·••• {activeOrder.accountMask || '0000'}
              </p>
            </div>
            <span
              className={`font-mono uppercase text-[10px] px-2 py-0.5 rounded border ${STATUS_STYLE[activeOrder.status]}`}
            >
              {activeOrder.status}
            </span>
          </div>

          <div className="flex items-center justify-between text-xs pt-2 border-t border-white/[0.06]">
            <span className="text-[#8E98A8]">Authorized Amount</span>
            <span className="font-mono tabular-nums text-[#F3F5F8]">
              {formatCurrencyCents(activeOrder.totalCents)}
            </span>
          </div>

          {activeOrder.consent && (
            <p className="text-[10px] text-[#6E788A] font-mono">
              Consent recorded: {activeOrder.consent.legalName} ·{' '}
              {new Date(activeOrder.consent.consentedAt).toLocaleString()} ({activeOrder.consent.consentTextVersion})
            </p>
          )}

          {!activeOrder.licensesReleased ? (
            <div className="p-3 rounded border border-[#D99B26]/25 bg-[#D99B26]/10 text-[11px] text-[#E8C068] flex items-start gap-2">
              <Clock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                {activeOrder.status === 'failed' || activeOrder.status === 'returned'
                  ? `Transfer ${activeOrder.status}${activeOrder.failureReason ? `: ${activeOrder.failureReason}` : ''}. Software licenses remain locked.`
                  : 'Funds are clearing. Licenses are strictly held until Plaid confirms Settled status via webhook.'}
              </span>
            </div>
          ) : (
            <div className="space-y-2 pt-2 border-t border-white/[0.06]">
              <p className="text-xs font-semibold text-[#14B87A] inline-flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5" /> Settled — License Keys Released
              </p>
              {(activeOrder.releasedLicenses || []).map((lic) => (
                <div
                  key={lic.id}
                  className="flex items-center justify-between gap-2 bg-[#161C28] px-3 py-2 rounded border border-white/[0.08]"
                >
                  <code className="font-mono text-xs text-[#14B87A] tracking-wider">
                    {lic.licenseKey}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopy(lic.licenseKey)}
                    className="text-xs text-[#A5AEBD] hover:text-[#F3F5F8] inline-flex items-center gap-1"
                  >
                    {copiedKey === lic.licenseKey ? (
                      <Check className="w-3.5 h-3.5 text-[#14B87A]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedKey === lic.licenseKey ? 'Copied' : 'Copy'}
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleRefreshStatus()}
              className="px-2.5 py-1.5 text-[11px] font-medium text-[#D6DCE6] bg-[#161C28] border border-white/[0.1] rounded hover:bg-[#1F2738] inline-flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
              Refresh Status
            </button>

            {plaidEnv === 'sandbox' &&
              (activeOrder.status === 'pending' || activeOrder.status === 'posted') && (
                <>
                  {activeOrder.status === 'pending' && (
                    <>
                      <button
                        type="button"
                        disabled={syncing}
                        onClick={() => void handleSimulate('posted')}
                        className="px-2 py-1 text-[10px] font-mono text-[#60A5FA] border border-[#60A5FA]/30 rounded hover:bg-[#60A5FA]/10"
                      >
                        Sim: Posted
                      </button>
                      <button
                        type="button"
                        disabled={syncing}
                        onClick={() => void handleSimulate('failed')}
                        className="px-2 py-1 text-[10px] font-mono text-[#E05260] border border-[#E05260]/30 rounded hover:bg-[#E05260]/10"
                      >
                        Sim: Failed
                      </button>
                    </>
                  )}
                  {activeOrder.status === 'posted' && (
                    <>
                      <button
                        type="button"
                        disabled={syncing}
                        onClick={() => void handleSimulate('settled')}
                        className="px-2 py-1 text-[10px] font-mono text-[#14B87A] border border-[#14B87A]/30 rounded hover:bg-[#14B87A]/10"
                      >
                        Sim: Settled
                      </button>
                      <button
                        type="button"
                        disabled={syncing}
                        onClick={() => void handleSimulate('returned')}
                        className="px-2 py-1 text-[10px] font-mono text-[#E05260] border border-[#E05260]/30 rounded hover:bg-[#E05260]/10"
                      >
                        Sim: Returned
                      </button>
                    </>
                  )}
                </>
              )}
          </div>
        </div>
      )}
    </div>
  );
}
