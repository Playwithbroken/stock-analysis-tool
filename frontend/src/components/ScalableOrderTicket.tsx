import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Lock,
  Plus,
  Send,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useCurrency } from "../context/CurrencyContext";
import { addManualFifoLot } from "../lib/fifoTaxLots";

interface ScalableOrderTicketProps {
  ticker: string;
  companyName?: string;
  currentPriceUsd?: number | null;
  sourceCurrency?: string;
  scoreValue: number;
  change1w?: number | null;
  rsi?: number | null;
  volatilityAnnual?: number | null;
  portfolios?: Array<{ id: string; name: string }>;
  onAddToPortfolio?: (
    portfolioId: string,
    holding: { ticker: string; shares: number; buyPrice?: number; purchaseDate?: string },
  ) => Promise<void> | void;
}

type Venue = "eix" | "gettex_xetra";

interface DailyGuardState {
  date: string;
  losses: number;
  wins: number;
  maxLosses: number;
}

const DAILY_GUARD_KEY = "brokerfreund:dailyLossGuard_v1";

function getBerlinMarketWindow(ticker: string): {
  status: "green" | "amber" | "red";
  label: string;
  detail: string;
} {
  const sym = String(ticker || "").toUpperCase();
  const isEu = [".DE", ".F", ".AS", ".PA", ".MI", ".MC"].some((sfx) => sym.endsWith(sfx));

  const now = new Date();
  const berlinParts = new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const weekday = berlinParts.find((p) => p.type === "weekday")?.value || "";
  const hour = Number(berlinParts.find((p) => p.type === "hour")?.value || 12);
  const minute = Number(berlinParts.find((p) => p.type === "minute")?.value || 0);
  const mins = hour * 60 + minute;

  const isWeekend = /sa|so|sat|sun/i.test(weekday);
  if (isWeekend) {
    return {
      status: "red",
      label: "Börsen geschlossen (Wochenende)",
      detail: "Keine Market-Orders platzieren – Limit-Order erst zur regulären Hauptzeit prüfen.",
    };
  }

  // 15:30 - 17:30 CET/CEST: Golden Overlap (XETRA + Wall Street open)
  if (mins >= 15 * 60 + 30 && mins <= 17 * 60 + 30) {
    return {
      status: "green",
      label: "Goldenes Handelsfenster (15:30–17:30)",
      detail: "XETRA & Wall Street parallel offen – engste Spreads auf Scalable EIX.",
    };
  }

  // 09:00 - 15:30: EU main session
  if (mins >= 9 * 60 && mins < 15 * 60 + 30) {
    if (isEu) {
      return {
        status: "green",
        label: "EU-Haupthandel aktiv (09:00–17:30)",
        detail: "XETRA & EIX voll liquide – ideale Zeit für europäische Aktien.",
      };
    }
    return {
      status: "amber",
      label: "Vor Wall-Street-Open (US-Spread erhöht)",
      detail: "US-Heimatbörse öffnet erst um 15:30 Uhr – unbedingt Limit-Order nutzen!",
    };
  }

  // 17:30 - 22:00: US main session
  if (mins > 17 * 60 + 30 && mins <= 22 * 60) {
    if (!isEu) {
      return {
        status: "green",
        label: "US-Haupthandel aktiv (15:30–22:00)",
        detail: "NYSE & Nasdaq offen – enge Spreads für US-Aktien auf Scalable EIX.",
      };
    }
    return {
      status: "amber",
      label: "Nach XETRA-Schluss (EU-Spread prüfen)",
      detail: "XETRA ist seit 17:30 Uhr zu – bei EU-Titeln auf EIX strikt mit Limit handeln.",
    };
  }

  return {
    status: "red",
    label: "Randzeit / Nachbörse (22:00–09:00)",
    detail: "Erhöhte Spreads oder Handelsplatz geschlossen – keine Market-Orders ausführen!",
  };
}

function loadDailyGuard(): DailyGuardState {
  const today = new Date().toISOString().slice(0, 10);
  try {
    const raw = localStorage.getItem(DAILY_GUARD_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.date === today) {
        return {
          date: today,
          losses: Number(parsed.losses || 0),
          wins: Number(parsed.wins || 0),
          maxLosses: Number(parsed.maxLosses || 2),
        };
      }
    }
  } catch {
    // ignore
  }
  return { date: today, losses: 0, wins: 0, maxLosses: 2 };
}

export default function ScalableOrderTicket({
  ticker,
  companyName,
  currentPriceUsd,
  sourceCurrency = "USD",
  scoreValue,
  change1w,
  rsi,
  volatilityAnnual,
  portfolios = [],
  onAddToPortfolio,
}: ScalableOrderTicketProps) {
  const { currency, convert } = useCurrency();
  const [capitalEur, setCapitalEur] = useState<number>(10000);
  const [riskPct, setRiskPct] = useState<number>(1.0);
  const [direction, setDirection] = useState<"LONG" | "SHORT">("LONG");
  const [rrRatio, setRrRatio] = useState<number>(2.0);
  const [venue, setVenue] = useState<Venue>("eix");
  const [copied, setCopied] = useState(false);
  const [addedToPortfolio, setAddedToPortfolio] = useState(false);
  const [addingPortfolio, setAddingPortfolio] = useState(false);
  const [quoteSpread, setQuoteSpread] = useState<{
    bid?: number | null;
    ask?: number | null;
    spread_bps?: number | null;
    currency?: string;
    source?: string;
    is_realtime_stream?: boolean;
    alpaca_broker_configured?: boolean;
  } | null>(null);
  const [apiOrderBusy, setApiOrderBusy] = useState(false);
  const [apiOrderFeedback, setApiOrderFeedback] = useState<string | null>(null);
  const [dailyGuard, setDailyGuard] = useState<DailyGuardState>(() => loadDailyGuard());

  useEffect(() => {
    if (!ticker) return;
    let active = true;
    const loadSpread = async () => {
      try {
        const res = await fetch(`/api/market/quote-spread/${encodeURIComponent(ticker)}`);
        if (res.ok) {
          const json = await res.json();
          if (active) setQuoteSpread(json);
        }
      } catch {
        // ignore
      }
    };
    void loadSpread();
    const timer = window.setInterval(loadSpread, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [ticker]);

  const saveGuard = (next: DailyGuardState) => {
    setDailyGuard(next);
    try {
      localStorage.setItem(DAILY_GUARD_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const marketWindow = useMemo(() => getBerlinMarketWindow(ticker), [ticker]);

  const calc = useMemo(() => {
    const spotRaw = Number(currentPriceUsd || 0);
    if (!spotRaw || spotRaw <= 0) return null;

    const spotDisplay = convert(spotRaw, sourceCurrency);
    // Estimate realistic stop distance from annual volatility (fallback 3.5%)
    const volPct = Number(volatilityAnnual || 0);
    const stopPct = volPct > 0 ? Math.max(2.0, Math.min(8.0, (volPct / 16) * 1.4)) : 3.5;

    const limitEntry = spotDisplay;
    const stopPrice =
      direction === "LONG"
        ? limitEntry * (1 - stopPct / 100)
        : limitEntry * (1 + stopPct / 100);
    const riskPerShare = Math.max(0.01, Math.abs(limitEntry - stopPrice));
    const targetPrice =
      direction === "LONG"
        ? limitEntry + riskPerShare * rrRatio
        : Math.max(0.01, limitEntry - riskPerShare * rrRatio);

    const riskBudget = (capitalEur * riskPct) / 100;
    const shares = Math.max(1, Math.floor(riskBudget / riskPerShare));
    const orderVolume = shares * limitEntry;

    // Scalable Capital PRIME+ exact fee rules:
    // EIX: 0.00€ >= 250€, 0.99€ < 250€ | gettex & Xetra: 1.99€ flat
    const feePerLeg = venue === "eix" ? (orderVolume >= 250 ? 0.0 : 0.99) : 1.99;
    const roundtripFee = feePerLeg * 2;

    const grossProfit = shares * Math.abs(targetPrice - limitEntry);
    const profitBeforeTax = Math.max(0, grossProfit - roundtripFee);
    const taxRate = 0.26375; // 25% AbgSt + 5.5% Soli (strictly WITHOUT Freibetrag)
    const taxAmount = profitBeforeTax * taxRate;
    const netProfitAfterTax = profitBeforeTax - taxAmount;
    const maxLossTotal = shares * riskPerShare + roundtripFee;

    return {
      limitEntry,
      stopPrice,
      targetPrice,
      stopPct,
      shares,
      orderVolume,
      feePerLeg,
      roundtripFee,
      grossProfit,
      taxAmount,
      netProfitAfterTax,
      maxLossTotal,
      under250: venue === "eix" && orderVolume < 250,
    };
  }, [currentPriceUsd, sourceCurrency, convert, volatilityAnnual, direction, rrRatio, capitalEur, riskPct, venue]);

  // 5-Point Anti-Dummheits-Gate
  const gates = useMemo(() => {
    const isOverextended =
      (rsi != null && ((direction === "LONG" && rsi > 72) || (direction === "SHORT" && rsi < 28))) ||
      (change1w != null && ((direction === "LONG" && change1w > 12) || (direction === "SHORT" && change1w < -12)));

    const scoreOk = direction === "LONG" ? scoreValue >= 55 : scoreValue <= 48;
    const rrOk = rrRatio >= 2.0;
    const feeVolumeOk = calc ? !calc.under250 && riskPct <= 1.5 : false;
    const timeOk = marketWindow.status === "green";

    return [
      {
        label: "Handelszeit & Spread",
        ok: timeOk,
        warn: marketWindow.status === "amber",
        detail: marketWindow.label,
      },
      {
        label: "Anti-FOMO / Überdehnung",
        ok: !isOverextended,
        warn: false,
        detail: isOverextended
          ? "Kurs kurzfristig stark überdehnt – nicht hinterherlaufen, Rücksetzer abwarten!"
          : "Kein Extrem-FOMO-Anstieg erkannt.",
      },
      {
        label: "CRV-Mindestregel (≥ 2:1)",
        ok: rrOk,
        warn: false,
        detail: `CRV ${rrRatio.toFixed(1)}:1`,
      },
      {
        label: "Analyse-Score passend",
        ok: scoreOk,
        warn: false,
        detail: `Score ${scoreValue.toFixed(0)}/100 für ${direction}`,
      },
      {
        label: "PRIME+ 0€-Grenze & Risiko",
        ok: feeVolumeOk,
        warn: Boolean(calc?.under250),
        detail: calc?.under250
          ? `Volumen ${calc.orderVolume.toFixed(0)} ${currency} (< 250 € → 0,99 € Gebühr auf EIX)`
          : `0,00 € auf EIX · Risiko ${riskPct}%`,
      },
    ];
  }, [rsi, change1w, direction, scoreValue, rrRatio, calc, riskPct, marketWindow, currency]);

  const passedGates = gates.filter((g) => g.ok).length;
  const isDailyLocked = dailyGuard.losses >= dailyGuard.maxLosses;

  if (!calc) return null;

  const copyTicket = () => {
    const text = [
      `SCALABLE PRIME+ ORDER-TICKET: ${ticker} (${companyName || ticker})`,
      `Richtung: ${direction} | Handelsplatz: ${venue === "eix" ? "EIX (PRIME+)" : "gettex / Xetra"}`,
      `Limit-Kurs: ${calc.limitEntry.toFixed(2)} ${currency} | Stückzahl: ${calc.shares} Stk. (Volumen: ${calc.orderVolume.toFixed(2)} ${currency})`,
      `Ordergebühr (Kauf+Verkauf): ${calc.roundtripFee.toFixed(2)} ${currency}`,
      `Stop-Loss: ${calc.stopPrice.toFixed(2)} ${currency} (-${calc.stopPct.toFixed(1)} % | Max. Verlust: -${calc.maxLossTotal.toFixed(2)} ${currency})`,
      `Take-Profit: ${calc.targetPrice.toFixed(2)} ${currency} (CRV ${rrRatio.toFixed(1)}:1 | Netto nach 26,375 % Steuer: +${calc.netProfitAfterTax.toFixed(2)} ${currency})`,
      `5-Punkte-Gate: ${passedGates}/5 grün`,
    ].join("\n");
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }).catch(() => {});
  };

  const openInScalable = () => {
    copyTicket();
    const query = encodeURIComponent(companyName || ticker);
    window.open(`https://de.scalable.capital/broker/search?q=${query}`, "_blank", "noopener,noreferrer");
  };

  const handleAddToPortfolio = async () => {
    if (!onAddToPortfolio || !portfolios.length || addingPortfolio || addedToPortfolio) return;
    setAddingPortfolio(true);
    try {
      const targetPortfolio =
        portfolios.find((p) => p.id === "scalable-capital-read-only") || portfolios[0];
      const today = new Date().toISOString().slice(0, 10);
      const buyPxUsd = currentPriceUsd ? Number(Number(currentPriceUsd).toFixed(4)) : 0;
      if (buyPxUsd > 0) {
        addManualFifoLot(targetPortfolio.id, ticker.toUpperCase(), {
          shares: calc.shares,
          buyPriceUsd: buyPxUsd,
          purchaseDate: today,
        });
      }
      await onAddToPortfolio(targetPortfolio.id, {
        ticker: ticker.toUpperCase(),
        shares: calc.shares,
        buyPrice: buyPxUsd || undefined,
        purchaseDate: today,
      });
      setAddedToPortfolio(true);
    } catch {
      // ignore
    } finally {
      setAddingPortfolio(false);
    }
  };

  const submitApiBrokerOrder = async () => {
    if (apiOrderBusy) return;
    if (!quoteSpread?.alpaca_broker_configured) {
      setApiOrderFeedback(
        "API-Broker bereit: Hinterlege ALPACA_PAPER_API_KEY & ALPACA_PAPER_API_SECRET in .env für direkte 1-Klick-Server-Orders.",
      );
      return;
    }
    setApiOrderBusy(true);
    setApiOrderFeedback(null);
    try {
      const clientOrderId = `bf-${ticker.toLowerCase()}-${Date.now()}`;
      const rawLimit = Number(currentPriceUsd || calc.limitEntry);
      const res = await fetch("/api/trading/broker-paper/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_order_id: clientOrderId,
          symbol: ticker.toUpperCase(),
          asset_class: "equity",
          quantity: calc.shares,
          side: direction === "LONG" ? "buy" : "sell",
          order_type: "limit",
          time_in_force: "day",
          limit_price: Number(rawLimit.toFixed(2)),
          extended_hours: false,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setApiOrderFeedback(
          `API-Order übermittelt: ${direction} ${calc.shares} ${ticker} @ Limit ${rawLimit.toFixed(2)} (ID: ${clientOrderId}).`,
        );
      } else {
        setApiOrderFeedback(`API-Gate: ${json?.detail || "Order wurde vom Safety-Gate gestoppt."}`);
      }
    } catch {
      setApiOrderFeedback("Netzwerkfehler bei API-Order.");
    } finally {
      setApiOrderBusy(false);
    }
  };

  return (
    <section className="surface-panel min-w-0 overflow-hidden rounded-[1.8rem] border border-black/8 p-5 dark:border-white/10 sm:p-6">
      {/* Header + Handelszeiten-Ampel */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/8 pb-4 dark:border-white/10">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-900 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-white dark:bg-white/15">
              <ShieldCheck size={11} />
              Scalable PRIME+ Schutzschild
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] ${
                marketWindow.status === "green"
                  ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                  : marketWindow.status === "amber"
                    ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                    : "bg-rose-500/15 text-rose-800 dark:text-rose-300"
              }`}
            >
              <Clock size={11} />
              {marketWindow.label}
            </span>
            {quoteSpread?.bid && quoteSpread?.ask ? (
              <span
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-bold ${
                  (quoteSpread.spread_bps || 0) > 35
                    ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                    : "border-black/10 bg-white/80 text-slate-700 dark:border-white/15 dark:bg-white/10 dark:text-slate-200"
                }`}
                title={`Quelle: ${quoteSpread.source || "Quote"}`}
              >
                Bid {convert(quoteSpread.bid, quoteSpread.currency || sourceCurrency).toFixed(2)} · Ask{" "}
                {convert(quoteSpread.ask, quoteSpread.currency || sourceCurrency).toFixed(2)} ({quoteSpread.spread_bps?.toFixed(1)} bps)
              </span>
            ) : null}
          </div>
          <h3 className="mt-2 text-lg font-black text-slate-900 dark:text-white sm:text-xl">
            Order-Ticket &amp; 5-Punkte-Anti-Dummheits-Check ({ticker})
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {marketWindow.detail}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full border px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.12em] ${
              isDailyLocked
                ? "border-rose-500/40 bg-rose-500/15 text-rose-800 dark:text-rose-300"
                : passedGates >= 4
                  ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                  : "border-amber-500/35 bg-amber-500/15 text-amber-800 dark:text-amber-300"
            }`}
          >
            {isDailyLocked
              ? "TAGESSPERRE AKTIV"
              : passedGates >= 4
                ? `A-SETUP FREIGEGEBEN (${passedGates}/5)`
                : `VORSICHT (${passedGates}/5 GATES)`}
          </span>
          <button
            type="button"
            onClick={copyTicket}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/10 bg-white/80 px-3 text-xs font-bold text-slate-700 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15"
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            {copied ? "Kopiert!" : "Ticket kopieren"}
          </button>
          <button
            type="button"
            onClick={openInScalable}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-bold text-white hover:bg-black dark:bg-emerald-500/20 dark:text-emerald-300 dark:ring-1 dark:ring-emerald-500/40 dark:hover:bg-emerald-500/30"
          >
            <ExternalLink size={13} />
            In Scalable öffnen
          </button>
          {onAddToPortfolio && portfolios.length > 0 ? (
            <button
              type="button"
              disabled={addingPortfolio || addedToPortfolio}
              onClick={() => void handleAddToPortfolio()}
              className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors ${
                addedToPortfolio
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                  : "border-black/10 bg-white/80 text-slate-700 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15"
              }`}
            >
              {addedToPortfolio ? <Check size={13} /> : <Plus size={13} />}
              {addedToPortfolio ? "Im Portfolio" : addingPortfolio ? "Speichert..." : "Ins Portfolio"}
            </button>
          ) : null}
          <button
            type="button"
            disabled={apiOrderBusy}
            onClick={() => void submitApiBrokerOrder()}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 text-xs font-bold text-indigo-800 hover:bg-indigo-500/20 disabled:opacity-50 dark:text-indigo-300"
            title="Direkte Server-Order über offizielle Alpaca Broker-API"
          >
            <Send size={12} />
            {apiOrderBusy ? "Sendet..." : "API-Order"}
          </button>
        </div>
      </div>

      {apiOrderFeedback ? (
        <div className="mt-3 rounded-xl border border-indigo-500/25 bg-indigo-500/10 px-3.5 py-2 text-xs font-semibold text-indigo-900 dark:text-indigo-200">
          {apiOrderFeedback}
        </div>
      ) : null}

      {/* Daily Loss Guard Banner if locked */}
      {isDailyLocked ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/35 bg-rose-500/12 p-4 text-rose-900 dark:text-rose-200">
          <div className="flex items-start gap-2.5">
            <Lock size={18} className="mt-0.5 shrink-0 text-rose-600 dark:text-rose-400" />
            <div>
              <div className="text-xs font-black uppercase tracking-[0.14em]">
                Revenge-Trade-Sperre aktiv ({dailyGuard.losses}/{dailyGuard.maxLosses} Verluste heute)
              </div>
              <p className="mt-0.5 text-xs opacity-90">
                Dein persönliches Tages-Verlustlimit ist erreicht. Mach für heute Pause, statt Verluste zurückholen zu wollen!
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => saveGuard({ ...dailyGuard, losses: 0, wins: 0 })}
            className="rounded-lg border border-rose-500/30 bg-white/80 px-2.5 py-1 text-[11px] font-bold text-rose-700 hover:bg-white dark:bg-black/30 dark:text-rose-300"
          >
            Tageszähler zurücksetzen
          </button>
        </div>
      ) : null}

      {/* Controls Row */}
      <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
        <label className="block rounded-xl border border-black/8 bg-white/75 px-3 py-2 dark:border-white/10 dark:bg-white/5">
          <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
            Depot-Kapital ({currency})
          </div>
          <input
            type="number"
            min={500}
            step={500}
            value={capitalEur}
            onChange={(e) => setCapitalEur(Math.max(250, Number(e.target.value) || 0))}
            className="mt-1 w-full bg-transparent font-mono text-sm font-black text-slate-900 outline-none dark:text-white"
          />
        </label>

        <div className="rounded-xl border border-black/8 bg-white/75 px-3 py-2 dark:border-white/10 dark:bg-white/5">
          <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
            Risiko / Trade
          </div>
          <div className="mt-1 flex gap-1">
            {[0.5, 1.0, 1.5].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRiskPct(r)}
                className={`flex-1 rounded-md py-1 text-[11px] font-bold ${
                  riskPct === r
                    ? "bg-slate-900 text-white dark:bg-white dark:text-black"
                    : "text-slate-600 hover:bg-black/5 dark:text-slate-300"
                }`}
              >
                {r}%
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-black/8 bg-white/75 px-3 py-2 dark:border-white/10 dark:bg-white/5">
          <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
            Richtung &amp; CRV
          </div>
          <div className="mt-1 flex gap-1">
            {(["LONG", "SHORT"] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDirection(d)}
                className={`flex-1 rounded-md py-1 text-[10px] font-extrabold ${
                  direction === d
                    ? d === "LONG"
                      ? "bg-emerald-600 text-white"
                      : "bg-rose-600 text-white"
                    : "text-slate-600 hover:bg-black/5 dark:text-slate-300"
                }`}
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setRrRatio((prev) => (prev === 2 ? 2.5 : prev === 2.5 ? 3 : 2))}
              className="rounded-md border border-black/10 px-2 py-1 font-mono text-[10px] font-bold text-slate-700 dark:border-white/15 dark:text-slate-200"
            >
              {rrRatio}:1
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-black/8 bg-white/75 px-3 py-2 dark:border-white/10 dark:bg-white/5">
          <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
            Scalable Handelsplatz
          </div>
          <div className="mt-1 flex gap-1">
            <button
              type="button"
              onClick={() => setVenue("eix")}
              className={`flex-1 rounded-md py-1 text-[10px] font-extrabold ${
                venue === "eix"
                  ? "bg-emerald-600 text-white"
                  : "text-slate-600 hover:bg-black/5 dark:text-slate-300"
              }`}
            >
              EIX (0€ ≥250)
            </button>
            <button
              type="button"
              onClick={() => setVenue("gettex_xetra")}
              className={`flex-1 rounded-md py-1 text-[10px] font-extrabold ${
                venue === "gettex_xetra"
                  ? "bg-slate-900 text-white dark:bg-white dark:text-black"
                  : "text-slate-600 hover:bg-black/5 dark:text-slate-300"
              }`}
            >
              gettex (1,99€)
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-black/8 bg-white/75 px-3 py-2 dark:border-white/10 dark:bg-white/5">
          <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
            Tages-Wächter ({dailyGuard.wins}W / {dailyGuard.losses}L)
          </div>
          <div className="mt-1 flex gap-1">
            <button
              type="button"
              onClick={() => saveGuard({ ...dailyGuard, wins: dailyGuard.wins + 1 })}
              className="flex-1 rounded-md bg-emerald-500/15 py-1 text-[10px] font-extrabold text-emerald-800 hover:bg-emerald-500/25 dark:text-emerald-300"
            >
              +1 Win
            </button>
            <button
              type="button"
              onClick={() => saveGuard({ ...dailyGuard, losses: dailyGuard.losses + 1 })}
              className="flex-1 rounded-md bg-rose-500/15 py-1 text-[10px] font-extrabold text-rose-800 hover:bg-rose-500/25 dark:text-rose-300"
            >
              +1 Loss
            </button>
          </div>
        </div>
      </div>

      {/* 1:1 Order Numbers */}
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-2xl border border-black/8 bg-white/80 p-3.5 dark:border-white/10 dark:bg-black/25">
          <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
            Limit-Order
          </div>
          <div className="mt-1 font-mono text-base font-black text-slate-900 dark:text-white">
            {calc.limitEntry.toFixed(2)} {currency}
          </div>
          <div className="mt-0.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            {calc.shares} Stk. · {calc.orderVolume.toFixed(0)} {currency}
          </div>
        </div>

        <div className="rounded-2xl border border-rose-500/20 bg-rose-500/[0.05] p-3.5 dark:border-rose-500/25">
          <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-rose-600 dark:text-rose-400">
            Stop-Loss (-{calc.stopPct.toFixed(1)} %)
          </div>
          <div className="mt-1 font-mono text-base font-black text-rose-700 dark:text-rose-300">
            {calc.stopPrice.toFixed(2)} {currency}
          </div>
          <div className="mt-0.5 text-[11px] font-semibold text-rose-700/80 dark:text-rose-300/80">
            Max. Verlust: -{calc.maxLossTotal.toFixed(2)} {currency}
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.05] p-3.5 dark:border-emerald-500/25">
          <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-emerald-600 dark:text-emerald-400">
            Take-Profit ({rrRatio}:1)
          </div>
          <div className="mt-1 font-mono text-base font-black text-emerald-700 dark:text-emerald-300">
            {calc.targetPrice.toFixed(2)} {currency}
          </div>
          <div className="mt-0.5 text-[11px] font-semibold text-emerald-700/80 dark:text-emerald-300/80">
            Brutto: +{calc.grossProfit.toFixed(2)} {currency}
          </div>
        </div>

        <div className="rounded-2xl border border-black/8 bg-white/80 p-3.5 dark:border-white/10 dark:bg-black/25">
          <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
            PRIME+ Gebühr
          </div>
          <div className="mt-1 font-mono text-base font-black text-slate-900 dark:text-white">
            {calc.roundtripFee.toFixed(2)} {currency}
          </div>
          <div className="mt-0.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            {calc.feePerLeg === 0 ? "0 € ab 250 € (EIX)" : `${calc.feePerLeg.toFixed(2)} € pro Order`}
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-3.5 dark:border-emerald-500/30">
          <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-emerald-800 dark:text-emerald-300">
            Netto nach 26,375 %
          </div>
          <div className="mt-1 font-mono text-base font-black text-emerald-800 dark:text-emerald-300">
            +{calc.netProfitAfterTax.toFixed(2)} {currency}
          </div>
          <div className="mt-0.5 text-[11px] font-semibold text-emerald-800/80 dark:text-emerald-300/80">
            Steuer: -{calc.taxAmount.toFixed(2)} {currency}
          </div>
        </div>
      </div>

      {/* 5-Point Anti-Dummheits-Gate Strip */}
      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {gates.map((g) => (
          <div
            key={g.label}
            className={`min-w-0 rounded-xl border px-3 py-2 text-xs ${
              g.ok
                ? "border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-900 dark:text-emerald-200"
                : g.warn
                  ? "border-amber-500/25 bg-amber-500/[0.07] text-amber-900 dark:text-amber-200"
                  : "border-rose-500/25 bg-rose-500/[0.07] text-rose-900 dark:text-rose-200"
            }`}
          >
            <div className="flex items-center gap-1.5 font-extrabold uppercase tracking-[0.1em] text-[10px]">
              {g.ok ? (
                <CheckCircle2 size={13} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : g.warn ? (
                <AlertTriangle size={13} className="shrink-0 text-amber-600 dark:text-amber-400" />
              ) : (
                <XCircle size={13} className="shrink-0 text-rose-600 dark:text-rose-400" />
              )}
              <span className="leading-tight">{g.label}</span>
            </div>
            <div className="mt-1 break-words text-[11px] leading-4 opacity-85">{g.detail}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
