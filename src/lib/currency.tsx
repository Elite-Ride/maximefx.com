import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { DisplayCurrency } from '../types';

export interface CurrencyOption {
  code: DisplayCurrency;
  symbol: string;
  label: string;
  rateFromUsd: number;
  decimals: number;
}

export const CURRENCY_OPTIONS: CurrencyOption[] = [
  { code: 'USD', symbol: '$', label: 'US Dollar', rateFromUsd: 1, decimals: 0 },
  { code: 'EUR', symbol: '€', label: 'Euro', rateFromUsd: 0.92, decimals: 0 },
  { code: 'GBP', symbol: '£', label: 'British Pound', rateFromUsd: 0.79, decimals: 0 },
  { code: 'CAD', symbol: 'C$', label: 'Canadian Dollar', rateFromUsd: 1.38, decimals: 0 },
  { code: 'AUD', symbol: 'A$', label: 'Australian Dollar', rateFromUsd: 1.52, decimals: 0 },
  { code: 'JPY', symbol: '¥', label: 'Japanese Yen', rateFromUsd: 154, decimals: 0 },
];

const STORAGE_KEY = 'maximefx_display_currency_v1';

interface CurrencyContextValue {
  currency: DisplayCurrency;
  option: CurrencyOption;
  setCurrency: (next: DisplayCurrency) => void;
  formatCents: (usdCents: number, opts?: { showExactUsdNote?: boolean }) => string;
  formatUsdExact: (usdCents: number) => string;
}

const CurrencyContext = createContext<CurrencyContextValue | null>(null);

function loadInitialCurrency(): DisplayCurrency {
  if (typeof window === 'undefined') return 'USD';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (
      saved === 'USD' ||
      saved === 'EUR' ||
      saved === 'GBP' ||
      saved === 'JPY' ||
      saved === 'CAD' ||
      saved === 'AUD'
    ) {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return 'USD';
}

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [currency, setCurrencyState] = useState<DisplayCurrency>(loadInitialCurrency);

  const setCurrency = useCallback((next: DisplayCurrency) => {
    setCurrencyState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const option = useMemo(
    () => CURRENCY_OPTIONS.find((c) => c.code === currency) || CURRENCY_OPTIONS[0],
    [currency],
  );

  const formatUsdExact = useCallback((usdCents: number) => {
    const dollars = usdCents / 100;
    const isWhole = usdCents % 100 === 0;
    return `$${dollars.toLocaleString('en-US', {
      minimumFractionDigits: isWhole ? 0 : 2,
      maximumFractionDigits: 2,
    })}`;
  }, []);

  const formatCents = useCallback(
    (usdCents: number, opts?: { showExactUsdNote?: boolean }) => {
      if (option.code === 'USD') {
        return formatUsdExact(usdCents);
      }
      const converted = (usdCents / 100) * option.rateFromUsd;
      const formatted =
        option.code === 'JPY'
          ? `${option.symbol}${Math.round(converted).toLocaleString('en-US')}`
          : `${option.symbol}${Math.round(converted).toLocaleString('en-US')}`;
      if (opts?.showExactUsdNote) {
        return `${formatted} (${formatUsdExact(usdCents)} USD)`;
      }
      return formatted;
    },
    [option, formatUsdExact],
  );

  const value = useMemo<CurrencyContextValue>(
    () => ({ currency, option, setCurrency, formatCents, formatUsdExact }),
    [currency, option, setCurrency, formatCents, formatUsdExact],
  );

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useCurrency(): CurrencyContextValue {
  const ctx = useContext(CurrencyContext);
  if (!ctx) {
    throw new Error('useCurrency must be used within CurrencyProvider');
  }
  return ctx;
}
