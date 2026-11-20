import React, { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Portfolio, Holding } from "../hooks/usePortfolios";
import { useCurrency } from "../context/CurrencyContext";
import useAccessibleDialog from "../hooks/useAccessibleDialog";

interface AddHoldingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdd: (portfolioId: string, holding: Holding) => Promise<void> | void;
  portfolios: Portfolio[];
  initialTicker?: string;
  initialPrice?: number;
}

export default function AddHoldingModal({
  isOpen,
  onClose,
  onAdd,
  portfolios,
  initialTicker = "",
  initialPrice,
}: AddHoldingModalProps) {
  const { currency, exchangeRate, convert, formatPrice } = useCurrency();
  const [ticker, setTicker] = useState(initialTicker);
  const [shares, setShares] = useState("1");
  const [buyPrice, setBuyPrice] = useState("");
  const [manualPriceTouched, setManualPriceTouched] = useState(false);
  const [liveQuoteUsd, setLiveQuoteUsd] = useState<number | null>(null);
  const [liveCompanyName, setLiveCompanyName] = useState<string>("");
  const [liveQuoteLoading, setLiveQuoteLoading] = useState(false);
  const [purchaseDate, setPurchaseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedPortfolioId, setSelectedPortfolioId] = useState(
    portfolios[0]?.id || "",
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useAccessibleDialog<HTMLDivElement>(isOpen, onClose, "input, select, button");

  useEffect(() => {
    if (initialTicker) setTicker(initialTicker);

    if (initialPrice) {
      const displayPrice = convert(initialPrice, "USD");
      setBuyPrice(displayPrice.toFixed(2));
      setLiveQuoteUsd(initialPrice);
      setManualPriceTouched(true);
    } else {
      setBuyPrice("");
      setManualPriceTouched(false);
    }
    setPurchaseDate(new Date().toISOString().slice(0, 10));

    if (portfolios.length > 0 && !selectedPortfolioId) {
      setSelectedPortfolioId(portfolios[0].id);
    }
    if (isOpen) {
      setError(null);
      setSaving(false);
    }
  }, [initialTicker, initialPrice, portfolios, selectedPortfolioId, currency, convert, isOpen]);

  // Live price auto-lookup whenever ticker changes inside the open modal
  useEffect(() => {
    if (!isOpen) return;
    const cleanSym = ticker.trim().toUpperCase();
    if (!cleanSym || cleanSym.length < 1) {
      setLiveQuoteUsd(null);
      setLiveCompanyName("");
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLiveQuoteLoading(true);
      try {
        const res = await fetch(`/api/quick/${encodeURIComponent(cleanSym)}`);
        if (res.ok) {
          const payload = await res.json();
          const fetchedUsd = Number(payload?.price);
          if (!cancelled && Number.isFinite(fetchedUsd) && fetchedUsd > 0) {
            setLiveQuoteUsd(fetchedUsd);
            setLiveCompanyName(String(payload?.name || cleanSym));
            if (!manualPriceTouched) {
              const converted = convert(fetchedUsd, "USD");
              setBuyPrice(converted.toFixed(2));
            }
            return;
          }
        }
        const snapRes = await fetch(`/api/realtime/snapshot?symbols=${encodeURIComponent(cleanSym)}`);
        if (snapRes.ok) {
          const snap = await snapRes.json();
          const q = Array.isArray(snap?.quotes) ? snap.quotes[0] : null;
          const fetchedUsd = Number(q?.price);
          if (!cancelled && Number.isFinite(fetchedUsd) && fetchedUsd > 0) {
            setLiveQuoteUsd(fetchedUsd);
            if (!manualPriceTouched) {
              const converted = convert(fetchedUsd, "USD");
              setBuyPrice(converted.toFixed(2));
            }
          }
        }
      } catch {
        // ignore lookup failures
      } finally {
        if (!cancelled) setLiveQuoteLoading(false);
      }
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [ticker, isOpen, convert, manualPriceTouched]);

  if (!isOpen) return null;

  // No portfolios exist yet — show helpful message
  if (portfolios.length === 0) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-md dark:bg-black/65" role="presentation">
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="no-portfolio-title" tabIndex={-1} className="surface-panel w-full max-w-sm rounded-2xl border border-black/8 p-8 text-center dark:border-white/10 dark:bg-[#1c1c1e]">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-black/[0.04] text-[#1d1d1f] dark:bg-white/10 dark:text-white">
            <Plus size={24} />
          </div>
          <h3 id="no-portfolio-title" className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">Noch kein Portfolio</h3>
          <p className="mt-3 text-sm leading-6 text-slate-500 dark:text-slate-400">
            Erstelle zuerst ein Portfolio im <strong className="font-semibold text-slate-700 dark:text-slate-200">Portfolio-Tab</strong>, dann kannst du
            Aktien direkt aus der Analyse hinzufügen.
          </p>
          <button
            onClick={onClose}
            className="mt-6 w-full rounded-xl bg-[#1d1d1f] py-3 text-xs font-bold uppercase tracking-[0.14em] text-white hover:bg-black dark:bg-white dark:text-black dark:hover:bg-white/90"
          >
            Verstanden
          </button>
        </div>
      </div>
    );
  }

  const handleAdd = async () => {
    if (saving) return;
    const cleanTicker = ticker.trim().toUpperCase();
    const parsedShares = Number(shares);
    if (!cleanTicker || !Number.isFinite(parsedShares) || parsedShares <= 0 || !selectedPortfolioId) {
      setError("Bitte Ticker und eine gueltige Anzahl eintragen.");
      return;
    }

    let priceInUSD = buyPrice ? parseFloat(buyPrice) : undefined;
    if (priceInUSD !== undefined && (!Number.isFinite(priceInUSD) || priceInUSD <= 0)) {
      setError("Der Kaufpreis muss groesser als 0 sein.");
      return;
    }
    if (priceInUSD !== undefined && currency === "EUR") {
      priceInUSD = priceInUSD / exchangeRate;
    }

    setSaving(true);
    setError(null);
    try {
      await onAdd(selectedPortfolioId, {
        ticker: cleanTicker,
        shares: parsedShares,
        buyPrice: priceInUSD,
        purchaseDate: purchaseDate || undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Position konnte nicht gespeichert werden.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-md dark:bg-black/65" role="presentation">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="add-holding-title" aria-describedby={error ? "add-holding-error" : undefined} tabIndex={-1} className="surface-panel w-full max-w-md rounded-2xl border border-black/8 p-6 sm:p-7 dark:border-white/10 dark:bg-[#1c1c1e]">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-black/[0.04] text-[#1d1d1f] dark:bg-white/10 dark:text-white">
            <Plus size={18} />
          </div>
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
              Portfolio
            </div>
            <h3 id="add-holding-title" className="mt-0.5 text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Asset hinzufügen
            </h3>
          </div>
        </div>

        <div className="space-y-4">
          <Field label="Portfolio">
            <select
              value={selectedPortfolioId}
              onChange={(e) => setSelectedPortfolioId(e.target.value)}
              disabled={saving}
              className="w-full appearance-none rounded-xl border border-black/8 bg-white px-4 py-3 text-sm font-semibold text-slate-800 outline-none transition-all focus:ring-2 focus:ring-black/10 dark:border-white/10 dark:bg-white/5 dark:text-white dark:focus:ring-white/20"
            >
              {portfolios.map((p) => (
                <option key={p.id} value={p.id} className="bg-white text-slate-900 dark:bg-[#1c1c1e] dark:text-white">
                  {p.name}
                </option>
              ))}
            </select>
          </Field>

          <div className="grid grid-cols-2 gap-4">
            <Field label="Ticker">
              <input
                type="text"
                value={ticker}
                onChange={(e) => {
                  setTicker(e.target.value.toUpperCase());
                  setManualPriceTouched(false);
                  setError(null);
                }}
                placeholder="AAPL"
                disabled={saving}
                className="w-full rounded-xl border border-black/8 bg-white px-4 py-3 text-sm font-semibold text-slate-800 outline-none transition-all placeholder:text-slate-400 focus:ring-2 focus:ring-black/10 dark:border-white/10 dark:bg-white/5 dark:text-white dark:placeholder:text-slate-500 dark:focus:ring-white/20"
              />
              {liveCompanyName ? (
                <div className="mt-1 truncate text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                  {liveCompanyName}
                </div>
              ) : null}
            </Field>
            <Field label="Anzahl">
              <input
                type="number"
                value={shares}
                onChange={(e) => {
                  setShares(e.target.value);
                  setError(null);
                }}
                placeholder="10"
                disabled={saving}
                className="w-full rounded-xl border border-black/8 bg-white px-4 py-3 text-sm font-semibold text-slate-800 outline-none transition-all placeholder:text-slate-400 focus:ring-2 focus:ring-black/10 dark:border-white/10 dark:bg-white/5 dark:text-white dark:placeholder:text-slate-500 dark:focus:ring-white/20"
              />
            </Field>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
                Kaufpreis ({currency === "EUR" ? "EUR" : "USD"})
              </span>
              {liveQuoteLoading ? (
                <span className="text-[10px] font-semibold text-slate-400">Live-Kurs lädt…</span>
              ) : liveQuoteUsd !== null ? (
                <button
                  type="button"
                  onClick={() => {
                    const converted = convert(liveQuoteUsd, "USD");
                    setBuyPrice(converted.toFixed(2));
                    setManualPriceTouched(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300 transition-colors hover:bg-emerald-500/20"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  <span>Live: {formatPrice(liveQuoteUsd, undefined, "USD")} übernehmen</span>
                </button>
              ) : null}
            </div>
            <input
              type="number"
              value={buyPrice}
              onChange={(e) => {
                setBuyPrice(e.target.value);
                setManualPriceTouched(true);
                setError(null);
              }}
              placeholder="0.00"
              disabled={saving}
              aria-label={`Kaufpreis (${currency === "EUR" ? "EUR" : "USD"})`}
              className="w-full rounded-xl border border-black/8 bg-white px-4 py-3 text-sm font-semibold tabular-nums text-slate-800 outline-none transition-all placeholder:text-slate-400 focus:ring-2 focus:ring-black/10 dark:border-white/10 dark:bg-white/5 dark:text-white dark:placeholder:text-slate-500 dark:focus:ring-white/20"
            />
            {Number(shares) > 0 && Number(buyPrice) > 0 ? (
              <div className="mt-2 flex items-center justify-between rounded-xl border border-black/6 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.04] px-3 py-1.5 text-xs">
                <span className="font-semibold text-slate-500 dark:text-slate-400">Geschätzter Positionswert</span>
                <span className="font-extrabold tabular-nums text-slate-900 dark:text-white">
                  {new Intl.NumberFormat("de-DE", {
                    style: "currency",
                    currency: currency === "EUR" ? "EUR" : "USD",
                  }).format(Number(shares) * Number(buyPrice))}
                </span>
              </div>
            ) : null}
          </div>

          <Field label="Kaufdatum">
            <input
              type="date"
              value={purchaseDate}
              onChange={(e) => setPurchaseDate(e.target.value)}
              disabled={saving}
              className="w-full rounded-xl border border-black/8 bg-white px-4 py-3 text-sm font-semibold text-slate-800 outline-none transition-all focus:ring-2 focus:ring-black/10 dark:border-white/10 dark:bg-white/5 dark:text-white dark:focus:ring-white/20"
            />
          </Field>
        </div>

        {error ? (
          <div id="add-holding-error" role="alert" className="mt-5 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-xs font-bold text-red-600 dark:text-red-400">
            {error}
          </div>
        ) : null}

        <div className="mt-8 flex justify-end gap-3">
          <button
            onClick={onClose}
            disabled={saving}
            className="rounded-xl border border-black/8 bg-white px-5 py-2.5 text-xs font-bold uppercase tracking-[0.14em] text-slate-700 transition-colors hover:bg-black/[0.03] dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10"
          >
            Abbrechen
          </button>
          <button
            onClick={handleAdd}
            disabled={saving || !ticker || !shares || !selectedPortfolioId}
            className="rounded-xl bg-[#1d1d1f] px-5 py-2.5 text-xs font-bold uppercase tracking-[0.14em] text-white transition-colors hover:bg-black dark:bg-white dark:text-black dark:hover:bg-white/90 disabled:opacity-50"
          >
            {saving ? "Speichert..." : "Hinzufügen"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <div className="mb-2 text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
        {label}
      </div>
      {children}
    </label>
  );
}
