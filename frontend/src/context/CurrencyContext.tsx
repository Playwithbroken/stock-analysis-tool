import React, { createContext, useContext, useEffect, useMemo, useState, ReactNode } from "react";
import { fetchJsonWithRetry } from "../lib/api";

type Currency = "USD" | "EUR";

function normalizeSourceCurrency(from?: string): Currency {
  const upper = (from || "USD").trim().toUpperCase();
  return upper === "EUR" ? "EUR" : "USD";
}

interface CurrencyContextType {
  currency: Currency;
  currencySymbol: "$" | "€";
  setCurrency: (c: Currency) => void;
  exchangeRate: number; // 1 USD = X EUR
  convert: (amount: number, from?: string) => number;
  formatPrice: (amount: number, forceCurrency?: Currency, fromCurrency?: string) => string;
  formatCompactMoney: (amount: number, fromCurrency?: string) => string;
}

const CurrencyContext = createContext<CurrencyContextType | undefined>(undefined);

export const CurrencyProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [currency, setCurrency] = useState<Currency>(() => {
    const saved = localStorage.getItem("preferred_currency");
    return saved === "EUR" || saved === "USD" ? saved : "USD";
  });
  const [exchangeRate, setExchangeRate] = useState<number>(0.92);

  useEffect(() => {
    localStorage.setItem("preferred_currency", currency);
  }, [currency]);

  useEffect(() => {
    let cancelled = false;
    const fetchRate = async () => {
      try {
        const data = await fetchJsonWithRetry<{ rate?: number }>(
          "/api/market/exchange-rate",
          undefined,
          { retries: 1, retryDelayMs: 1000 },
        );
        if (!cancelled && data.rate && Number.isFinite(Number(data.rate)) && Number(data.rate) > 0) {
          setExchangeRate(data.rate);
        }
      } catch {
        // Keep default rate when endpoint is unavailable.
      }
    };

    let interval: number | null = null;
    const onAuthState = (event: Event) => {
      const custom = event as CustomEvent<{ authenticated?: boolean }>;
      if (!custom.detail?.authenticated) return;
      void fetchRate();
      if (interval == null) {
        interval = window.setInterval(fetchRate, 3600000);
      }
    };

    window.addEventListener("app:auth-state", onAuthState);
    return () => {
      cancelled = true;
      window.removeEventListener("app:auth-state", onAuthState);
      if (interval != null) window.clearInterval(interval);
    };
  }, []);

  const value = useMemo(() => {
    const currencySymbol: "$" | "€" = currency === "EUR" ? "€" : "$";

    const convert = (amount: number, from: string = "USD"): number => {
      if (!Number.isFinite(amount) || !amount) return 0;
      const source = normalizeSourceCurrency(from);
      if (currency === source) return amount;

      if (source === "USD" && currency === "EUR") {
        return amount * exchangeRate;
      }
      if (source === "EUR" && currency === "USD") {
        return amount / exchangeRate;
      }
      return amount;
    };

    const formatPrice = (amount: number, forceCurrency?: Currency, fromCurrency: string = "USD"): string => {
      const safeAmount = Number.isFinite(amount) ? amount : 0;
      const activeCurrency = forceCurrency || currency;
      const source = normalizeSourceCurrency(fromCurrency);
      let converted = safeAmount;
      if (source === "USD" && activeCurrency === "EUR") {
        converted = safeAmount * exchangeRate;
      } else if (source === "EUR" && activeCurrency === "USD") {
        converted = safeAmount / exchangeRate;
      }

      return new Intl.NumberFormat("de-DE", {
        style: "currency",
        currency: activeCurrency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(converted);
    };

    const formatCompactMoney = (amount: number, fromCurrency: string = "USD"): string => {
      if (!Number.isFinite(amount)) return "—";
      const converted = convert(amount, fromCurrency);
      const abs = Math.abs(converted);
      const sign = converted < 0 ? "-" : "";
      const sym = currencySymbol;
      if (abs >= 1e12) return `${sign}${(abs / 1e12).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bio. ${sym}`;
      if (abs >= 1e9) return `${sign}${(abs / 1e9).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Mrd. ${sym}`;
      if (abs >= 1e6) return `${sign}${(abs / 1e6).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Mio. ${sym}`;
      if (abs >= 1e3) return `${sign}${(abs / 1e3).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Tsd. ${sym}`;
      return formatPrice(amount, currency, fromCurrency);
    };

    return { currency, currencySymbol, setCurrency, exchangeRate, convert, formatPrice, formatCompactMoney };
  }, [currency, exchangeRate]);

  return (
    <CurrencyContext.Provider value={value}>
      {children}
    </CurrencyContext.Provider>
  );
};

export const useCurrency = () => {
  const context = useContext(CurrencyContext);
  if (!context) {
    throw new Error("useCurrency must be used within a CurrencyProvider");
  }
  return context;
};
