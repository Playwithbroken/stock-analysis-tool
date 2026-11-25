import React, { useMemo, useState } from "react";
import { X, Scissors, Check, AlertTriangle } from "lucide-react";
import { useCurrency } from "../context/CurrencyContext";

export interface SellableHolding {
  ticker: string;
  name?: string;
  shares: number;
  buyPrice?: number | null;
  currentPrice?: number | null;
  assetClass?: string;
}

interface PortfolioSellModalProps {
  isOpen: boolean;
  holding: SellableHolding | null;
  onClose: () => void;
  onExecuteSale: (ticker: string, remainingShares: number, summary: string) => void;
}

export default function PortfolioSellModal({
  isOpen,
  holding,
  onClose,
  onExecuteSale,
}: PortfolioSellModalProps) {
  const { currency, formatPrice, convert } = useCurrency();
  const [sellSharesStr, setSellSharesStr] = useState("");
  const [sellPriceStr, setSellPriceStr] = useState("");
  const [venue, setVenue] = useState<"eix" | "gettex_xetra" | "custom">("eix");
  const [feeStr, setFeeStr] = useState("0.00");
  const [churchTaxRate, setChurchTaxRate] = useState<number>(0);
  const [isEtf, setIsEtf] = useState<boolean>(false);
  const [journalTag, setJournalTag] = useState<string>("Plan eingehalten");

  // Initialize inputs when holding changes
  React.useEffect(() => {
    if (!holding || !isOpen) return;
    const half = holding.shares >= 2 ? Math.floor((holding.shares / 2) * 10000) / 10000 : holding.shares;
    setSellSharesStr(String(half));
    const liveConv = holding.currentPrice ? convert(Number(holding.currentPrice), "USD") : 0;
    setSellPriceStr(liveConv > 0 ? liveConv.toFixed(2) : "");
    setVenue("eix");
    setJournalTag("Plan eingehalten");
    setIsEtf(
      String(holding.assetClass || "").toLowerCase() === "etf" ||
        /ETF|MSCI|VWCE|EUNL|SPY|QQQ/i.test(`${holding.ticker} ${holding.name || ""}`),
    );
  }, [holding, isOpen, convert]);

  const calc = useMemo(() => {
    if (!holding) return null;
    const totalShares = Math.max(0, Number(holding.shares) || 0);
    const sellShares = Math.max(0, Math.min(totalShares, Number(sellSharesStr.replace(",", ".")) || 0));
    const sellPriceDisplay = Math.max(0, Number(sellPriceStr.replace(",", ".")) || 0);
    const grossProceeds = sellShares * sellPriceDisplay;
    // Exact Scalable Capital PRIME+ fee calculation:
    // EIX: 0.00€ >= 250€, 0.99€ < 250€ | gettex & Xetra: 1.99€ flat
    const feeDisplay =
      venue === "eix"
        ? grossProceeds >= 250
          ? 0.0
          : 0.99
        : venue === "gettex_xetra"
          ? 1.99
          : Math.max(0, Number(feeStr.replace(",", ".")) || 0);
    const buyPriceDisplay =
      holding.buyPrice != null && Number.isFinite(Number(holding.buyPrice))
        ? convert(Number(holding.buyPrice), "USD")
        : sellPriceDisplay;

    const costBasis = sellShares * buyPriceDisplay;
    const pnlBeforeTax = grossProceeds - costBasis - feeDisplay;

    // German § 32d EStG exact formula (strictly WITHOUT Sparer-Pauschbetrag)
    const abgRate = 0.25 / (1 + 0.25 * churchTaxRate);
    const soliRate = abgRate * 0.055;
    const kistRate = abgRate * churchTaxRate;
    const totalTaxRate = abgRate + soliRate + kistRate;
    const taxableFactor = isEtf ? 0.7 : 1.0;

    const taxableGain = pnlBeforeTax > 0 ? pnlBeforeTax * taxableFactor : 0;
    const taxAmount = taxableGain * totalTaxRate;
    const lossPoolAdd = pnlBeforeTax < 0 ? Math.abs(pnlBeforeTax) * taxableFactor : 0;
    const netProfit = pnlBeforeTax - taxAmount;
    const netPayout = grossProceeds - feeDisplay - taxAmount;
    const remainingShares = Math.max(0, Number((totalShares - sellShares).toFixed(6)));
    const isFullSale = remainingShares <= 0.00001;

    return {
      totalShares,
      sellShares,
      sellPriceDisplay,
      buyPriceDisplay,
      feeDisplay,
      grossProceeds,
      costBasis,
      pnlBeforeTax,
      totalTaxRatePct: totalTaxRate * 100,
      taxAmount,
      lossPoolAdd,
      netProfit,
      netPayout,
      remainingShares,
      isFullSale,
    };
  }, [holding, sellSharesStr, sellPriceStr, venue, feeStr, churchTaxRate, isEtf, convert]);

  if (!isOpen || !holding || !calc) return null;

  const setFraction = (frac: number) => {
    const qty = frac >= 1 ? holding.shares : Number((holding.shares * frac).toFixed(4));
    setSellSharesStr(String(qty));
  };

  const handleConfirm = () => {
    if (calc.sellShares <= 0) return;
    // Persist real-money trade review entry in localStorage
    try {
      const key = "brokerfreund:realTradeJournal_v1";
      const prev = JSON.parse(localStorage.getItem(key) || "[]");
      const entry = {
        id: `${Date.now()}-${holding.ticker}`,
        date: new Date().toISOString(),
        ticker: holding.ticker,
        shares: calc.sellShares,
        fullSale: calc.isFullSale,
        venue,
        fee: Number(calc.feeDisplay.toFixed(2)),
        tax: Number(calc.taxAmount.toFixed(2)),
        netProfit: Number(calc.netProfit.toFixed(2)),
        currency,
        tag: journalTag,
      };
      const next = [entry, ...(Array.isArray(prev) ? prev : [])].slice(0, 100);
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    const label = calc.isFullSale
      ? `Ganzverkauf ${holding.ticker} (${calc.sellShares} Stk. · ${journalTag}) · Netto ${calc.netProfit >= 0 ? "+" : ""}${calc.netProfit.toFixed(2)} ${currency} (Gebühr ${calc.feeDisplay.toFixed(2)} ${currency})`
      : `Teilverkauf ${holding.ticker} (${calc.sellShares} von ${calc.totalShares} Stk. · ${journalTag}) · Netto ${calc.netProfit >= 0 ? "+" : ""}${calc.netProfit.toFixed(2)} ${currency} · Rest ${calc.remainingShares} Stk.`;
    onExecuteSale(holding.ticker, calc.isFullSale ? 0 : calc.remainingShares, label);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 px-4 backdrop-blur-md dark:bg-black/75"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="portfolio-sell-title"
        onClick={(e) => e.stopPropagation()}
        className="surface-panel w-full max-w-lg rounded-[1.8rem] border border-black/10 p-6 shadow-2xl dark:border-white/15 dark:bg-[#16171b]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.2em] text-amber-700 dark:text-amber-400">
              <Scissors size={12} />
              Teilverkauf &amp; Ganzverkauf · dt. Steuer (ohne Freibetrag)
            </div>
            <h3 id="portfolio-sell-title" className="mt-1.5 text-xl font-black text-slate-900 dark:text-white">
              {holding.ticker} verkaufen
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Bestand: <strong className="text-slate-800 dark:text-slate-200">{holding.shares} Stück</strong>
              {holding.buyPrice != null ? ` · Einstand ${formatPrice(holding.buyPrice)}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Schließen"
            className="rounded-xl p-1.5 text-slate-500 hover:bg-black/5 dark:text-slate-400 dark:hover:bg-white/10"
          >
            <X size={18} />
          </button>
        </div>

        {/* Quick Fraction Pills */}
        <div className="mt-4 flex flex-wrap gap-1.5">
          {[
            { label: "25 %", frac: 0.25 },
            { label: "50 %", frac: 0.5 },
            { label: "75 %", frac: 0.75 },
            { label: "100 % (Ganzverkauf)", frac: 1.0 },
          ].map((btn) => (
            <button
              key={btn.label}
              type="button"
              onClick={() => setFraction(btn.frac)}
              className="h-7 rounded-lg border border-black/10 bg-white/80 px-2.5 text-[11px] font-bold text-slate-700 transition-colors hover:bg-slate-900 hover:text-white dark:border-white/12 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/20"
            >
              {btn.label}
            </button>
          ))}
        </div>

        {/* Inputs */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block">
            <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              Stückzahl
            </div>
            <input
              type="number"
              min="0"
              max={holding.shares}
              step="0.0001"
              value={sellSharesStr}
              onChange={(e) => setSellSharesStr(e.target.value)}
              className="w-full rounded-xl border border-black/10 bg-white px-3 py-2 font-mono text-sm font-bold text-slate-900 dark:border-white/12 dark:bg-white/5 dark:text-white"
            />
          </label>
          <label className="block">
            <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              Verkaufskurs ({currency})
            </div>
            <input
              type="number"
              min="0"
              step="0.01"
              value={sellPriceStr}
              onChange={(e) => setSellPriceStr(e.target.value)}
              className="w-full rounded-xl border border-black/10 bg-white px-3 py-2 font-mono text-sm font-bold text-slate-900 dark:border-white/12 dark:bg-white/5 dark:text-white"
            />
          </label>
          <label className="block">
            <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              Scalable Handelsplatz
            </div>
            <select
              value={venue}
              onChange={(e) => setVenue(e.target.value as "eix" | "gettex_xetra" | "custom")}
              className="w-full rounded-xl border border-black/10 bg-white px-2.5 py-2 text-xs font-bold text-slate-900 dark:border-white/12 dark:bg-[#1e1f24] dark:text-white"
            >
              <option value="eix">EIX PRIME+ (0 € ≥ 250 €)</option>
              <option value="gettex_xetra">gettex / Xetra (1,99 €)</option>
              <option value="custom">Eigene Gebühr</option>
            </select>
          </label>
        </div>

        {venue === "custom" ? (
          <label className="mt-2 block">
            <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              Eigene Ordergebühr ({currency})
            </div>
            <input
              type="number"
              min="0"
              step="0.1"
              value={feeStr}
              onChange={(e) => setFeeStr(e.target.value)}
              className="w-full rounded-xl border border-black/10 bg-white px-3 py-1.5 font-mono text-xs font-bold text-slate-900 dark:border-white/12 dark:bg-white/5 dark:text-white"
            />
          </label>
        ) : venue === "eix" && calc.grossProceeds > 0 && calc.grossProceeds < 250 ? (
          <div className="mt-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
            Hinweis: Unter 250 € Volumen fallen auf EIX 0,99 € Ordergebühr an (ab 250 € → 0,00 € im PRIME+ Tarif).
          </div>
        ) : null}

        {/* Post-Trade Journal Tagging */}
        <div className="mt-3">
          <div className="mb-1.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
            Trade-Tagebuch (Warum verkaufst du?)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[
              "Plan eingehalten",
              "Teilgewinn gesichert",
              "Stop-Loss ausgelöst",
              "FOMO / Zu spät",
              "Zu früh verkauft",
              "Stop ignoriert",
            ].map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setJournalTag(tag)}
                className={`rounded-lg px-2.5 py-1 text-[10px] font-bold transition-colors ${
                  journalTag === tag
                    ? "bg-slate-900 text-white dark:bg-white dark:text-black"
                    : "border border-black/10 text-slate-600 hover:bg-black/5 dark:border-white/15 dark:text-slate-300"
                }`}
              >
                {tag}
              </button>
            ))}
          </div>
        </div>

        {/* Tax options */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Kirchensteuer:
            </span>
            {[
              { label: "0 %", val: 0 },
              { label: "8 % (BY/BW)", val: 0.08 },
              { label: "9 %", val: 0.09 },
            ].map((k) => (
              <button
                key={k.label}
                type="button"
                onClick={() => setChurchTaxRate(k.val)}
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                  churchTaxRate === k.val
                    ? "bg-slate-900 text-white dark:bg-white dark:text-black"
                    : "border border-black/10 text-slate-600 dark:border-white/15 dark:text-slate-300"
                }`}
              >
                {k.label}
              </button>
            ))}
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={isEtf}
              onChange={(e) => setIsEtf(e.target.checked)}
              className="rounded border-slate-300"
            />
            Aktien-ETF (30 % Teilfreistellung)
          </label>
        </div>

        {/* Calculation Breakdown */}
        <div className="mt-4 space-y-2 rounded-2xl border border-black/8 bg-black/[0.025] p-4 text-xs dark:border-white/10 dark:bg-white/[0.03]">
          <div className="flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Verkaufserlös (Brutto)</span>
            <span className="font-mono font-bold text-slate-900 dark:text-white">
              {calc.grossProceeds.toFixed(2)} {currency}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Gewinn / Verlust vor Steuer (nach Gebühr)</span>
            <span
              className={`font-mono font-bold ${
                calc.pnlBeforeTax >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"
              }`}
            >
              {calc.pnlBeforeTax >= 0 ? "+" : ""}
              {calc.pnlBeforeTax.toFixed(2)} {currency}
            </span>
          </div>
          {calc.pnlBeforeTax > 0 ? (
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">
                Abgeltungsteuer + Soli ({calc.totalTaxRatePct.toFixed(3)} %{isEtf ? " · 70 % Basis" : ""})
              </span>
              <span className="font-mono font-bold text-rose-700 dark:text-rose-400">
                -{calc.taxAmount.toFixed(2)} {currency}
              </span>
            </div>
          ) : (
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Buchung in Verlustverrechnungstopf</span>
              <span className="font-mono font-bold text-amber-700 dark:text-amber-400">
                +{calc.lossPoolAdd.toFixed(2)} {currency}
              </span>
            </div>
          )}
          <div className="border-t border-black/8 pt-2 dark:border-white/10">
            <div className="flex justify-between text-sm">
              <span className="font-extrabold text-slate-900 dark:text-white">Echter Netto-Gewinn</span>
              <span
                className={`font-mono font-black ${
                  calc.netProfit >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"
                }`}
              >
                {calc.netProfit >= 0 ? "+" : ""}
                {calc.netProfit.toFixed(2)} {currency}
              </span>
            </div>
            <div className="mt-1 flex justify-between text-xs">
              <span className="text-slate-500 dark:text-slate-400">Netto-Auszahlung aufs Konto</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {calc.netPayout.toFixed(2)} {currency}
              </span>
            </div>
            <div className="mt-1 flex justify-between text-xs">
              <span className="text-slate-500 dark:text-slate-400">Restbestand im Depot</span>
              <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                {calc.isFullSale ? "0 Stk. (Position wird geschlossen)" : `${calc.remainingShares} Stk.`}
              </span>
            </div>
          </div>
        </div>

        {holding.buyPrice == null ? (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
            <AlertTriangle size={14} className="shrink-0" />
            Kein Kaufkurs hinterlegt – Berechnung nutzt aktuellen Kurs als Einstand.
          </div>
        ) : null}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-black/10 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-black/5 dark:border-white/15 dark:bg-white/5 dark:text-slate-200"
          >
            Abbrechen
          </button>
          <button
            type="button"
            disabled={calc.sellShares <= 0}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-extrabold uppercase tracking-[0.12em] text-white hover:bg-rose-700 disabled:opacity-50"
          >
            <Check size={14} />
            {calc.isFullSale ? "Ganzverkauf buchen" : "Teilverkauf buchen"}
          </button>
        </div>
      </div>
    </div>
  );
}
