import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bell,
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

export interface TicketPreset {
  direction: "LONG" | "SHORT";
  stopPct: number;
  rrRatio: number;
  label?: string;
  ts: number;
}

interface ScalableOrderTicketProps {
  ticker: string;
  companyName?: string;
  currentPriceUsd?: number | null;
  sourceCurrency?: string;
  scoreValue: number;
  technicalScore?: number | null;
  volumeRatio?: number | null;
  daysToEarnings?: number | null;
  change1w?: number | null;
  rsi?: number | null;
  volatilityAnnual?: number | null;
  externalPreset?: TicketPreset | null;
  portfolios?: Array<{
    id: string;
    name: string;
    holdings?: Array<{ ticker: string; shares: number; buyPrice?: number }>;
  }>;
  onAddToPortfolio?: (
    portfolioId: string,
    holding: { ticker: string; shares: number; buyPrice?: number; purchaseDate?: string },
  ) => Promise<void> | void;
}

const fmtDe = (val: number, decimals = 2) =>
  Number.isFinite(val)
    ? val.toLocaleString("de-DE", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    : "0,00";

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
  technicalScore,
  volumeRatio,
  daysToEarnings,
  change1w,
  rsi,
  volatilityAnnual,
  externalPreset,
  portfolios = [],
  onAddToPortfolio,
}: ScalableOrderTicketProps) {
  const { currency, convert } = useCurrency();
  const [capitalEur, setCapitalEur] = useState<number>(10000);
  const [riskPct, setRiskPct] = useState<number>(1.0);
  const [direction, setDirection] = useState<"LONG" | "SHORT">("LONG");
  const [rrRatio, setRrRatio] = useState<number>(2.0);
  const [venue, setVenue] = useState<Venue>("eix");
  const [customEntry, setCustomEntry] = useState<string>("");
  const [customStop, setCustomStop] = useState<string>("");
  const [customTp2, setCustomTp2] = useState<string>("");
  const [activePresetLabel, setActivePresetLabel] = useState<string | null>(null);
  const [edgeLevels, setEdgeLevels] = useState<{ val?: number; poc?: number; putWall?: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedChip, setCopiedChip] = useState<string | null>(null);
  const [bracketBusy, setBracketBusy] = useState(false);
  const [bracketFeedback, setBracketFeedback] = useState<string | null>(null);
  const [plannerMode, setPlannerMode] = useState<"scale_out" | "scale_in">("scale_out");
  const [macroShield, setMacroShield] = useState<{
    blackout_active?: boolean;
    status?: string;
    severity?: string;
    headline?: string;
    message?: string;
    next_event?: { name?: string; minutes_until?: number; time_cet?: string };
  } | null>(null);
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
  const [highCorrPeers, setHighCorrPeers] = useState<Array<{ ticker: string; corr: number }>>([]);

  // Instant portfolio cluster / duplicate-position check + background live correlation check
  const portfolioClusterInfo = useMemo(() => {
    const sym = String(ticker || "").toUpperCase();
    const primary =
      portfolios.find((p) => p.id === "scalable-capital-read-only") || portfolios[0];
    const holdings = primary?.holdings || [];
    const existing = holdings.find((h) => String(h.ticker || "").toUpperCase() === sym);
    const otherTickers = Array.from(
      new Set(
        holdings
          .map((h) => String(h.ticker || "").toUpperCase())
          .filter((t) => t && t !== sym),
      ),
    );
    const CLUSTERS: Array<{ name: string; members: string[] }> = [
      { name: "Halbleiter / KI-Chips", members: ["NVDA", "AMD", "AVGO", "TSM", "ASML", "MU", "INTC", "SMH", "QCOM", "ARM"] },
      { name: "US Mega-Cap Tech", members: ["AAPL", "MSFT", "GOOGL", "GOOG", "AMZN", "META", "NFLX", "QQQ"] },
      { name: "Krypto & Krypto-Proxies", members: ["BTC-USD", "ETH-USD", "SOL-USD", "COIN", "MSTR", "MARA", "RIOT"] },
      { name: "Energie & Öl", members: ["XOM", "CVX", "OXY", "XLE", "USO", "SHEL", "BP"] },
      { name: "Rüstung & Luftfahrt", members: ["RHM.DE", "LMT", "RTX", "NOC", "GD", "AIR.DE", "HAG.DE"] },
    ];
    const matchedCluster = CLUSTERS.find((c) => c.members.includes(sym));
    const sameClusterHeld = matchedCluster
      ? otherTickers.filter((t) => matchedCluster.members.includes(t))
      : [];
    return {
      existingShares: existing ? Number(existing.shares || 0) : 0,
      clusterName: matchedCluster?.name || null,
      sameClusterHeld,
      otherTickers,
    };
  }, [ticker, portfolios]);

  useEffect(() => {
    setHighCorrPeers([]);
    const sym = String(ticker || "").toUpperCase();
    const peers = portfolioClusterInfo.otherTickers.slice(0, 8);
    if (!sym || peers.length === 0) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    fetch("/api/correlation/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        holdings: [sym, ...peers].map((t) => ({ ticker: t, shares: 1 })),
        timeframe: "3mo",
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!active || !json?.correlation_matrix) return;
        const row = json.correlation_matrix[sym];
        if (!row || typeof row !== "object") return;
        const found: Array<{ ticker: string; corr: number }> = [];
        for (const [peer, val] of Object.entries(row)) {
          const num = Number(val);
          if (peer !== sym && Number.isFinite(num) && num >= 0.72) {
            found.push({ ticker: peer, corr: num });
          }
        }
        found.sort((a, b) => b.corr - a.corr);
        setHighCorrPeers(found.slice(0, 3));
      })
      .catch(() => {})
      .finally(() => window.clearTimeout(timer));
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [ticker, portfolioClusterInfo.otherTickers.join(",")]);

  // Reset custom overrides on ticker change
  useEffect(() => {
    setCustomEntry("");
    setCustomStop("");
    setCustomTp2("");
    setActivePresetLabel(null);
    setAddedToPortfolio(false);
  }, [ticker]);

  // Fetch VAL / POC / Put-Wall once per ticker for 1-click level presets
  useEffect(() => {
    if (!ticker) return;
    let active = true;
    const sym = ticker.toUpperCase();
    Promise.allSettled([
      fetch(`/api/trading/volume-profile/${encodeURIComponent(sym)}`).then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/trading/gex/${encodeURIComponent(sym)}`).then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/trading/macro-shield?ticker=${encodeURIComponent(sym)}`).then((r) => (r.ok ? r.json() : null)),
    ]).then(([vpRes, gexRes, macroRes]) => {
      if (!active) return;
      const vp = vpRes.status === "fulfilled" ? vpRes.value : null;
      const gex = gexRes.status === "fulfilled" ? gexRes.value : null;
      const macro = macroRes.status === "fulfilled" ? macroRes.value : null;
      setEdgeLevels({
        val: typeof vp?.val_price === "number" ? vp.val_price : undefined,
        poc: typeof vp?.poc_price === "number" ? vp.poc_price : undefined,
        putWall: typeof gex?.put_wall === "number" ? gex.put_wall : undefined,
      });
      setMacroShield(macro);
    });
    return () => {
      active = false;
    };
  }, [ticker]);

  // Apply external preset from StrategyBacktester
  useEffect(() => {
    if (!externalPreset || !currentPriceUsd || currentPriceUsd <= 0) return;
    const spotDisplay = convert(Number(currentPriceUsd), sourceCurrency);
    setDirection(externalPreset.direction);
    setRrRatio(externalPreset.rrRatio);
    setCustomEntry("");
    const stopPx =
      externalPreset.direction === "LONG"
        ? spotDisplay * (1 - externalPreset.stopPct / 100)
        : spotDisplay * (1 + externalPreset.stopPct / 100);
    setCustomStop(stopPx.toFixed(2));
    setCustomTp2("");
    setActivePresetLabel(externalPreset.label || "Backtest-Setup geladen");
  }, [externalPreset, currentPriceUsd, sourceCurrency, convert]);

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
    // Estimate realistic ATR-like stop distance from annual volatility (fallback 3.5%)
    const volPct = Number(volatilityAnnual || 0);
    const autoStopPct = volPct > 0 ? Math.max(2.0, Math.min(8.0, (volPct / 16) * 1.4)) : 3.5;

    const parsedEntry = Number(String(customEntry).replace(",", "."));
    const limitEntry = Number.isFinite(parsedEntry) && parsedEntry > 0 ? parsedEntry : spotDisplay;

    const autoStopPrice =
      direction === "LONG"
        ? limitEntry * (1 - autoStopPct / 100)
        : limitEntry * (1 + autoStopPct / 100);
    const parsedStop = Number(String(customStop).replace(",", "."));
    const stopValid =
      Number.isFinite(parsedStop) &&
      parsedStop > 0 &&
      ((direction === "LONG" && parsedStop < limitEntry) ||
        (direction === "SHORT" && parsedStop > limitEntry));
    const stopPrice = stopValid ? parsedStop : autoStopPrice;

    const riskPerShare = Math.max(0.01, Math.abs(limitEntry - stopPrice));
    const stopPct = (riskPerShare / limitEntry) * 100;

    const tp1Price =
      direction === "LONG"
        ? limitEntry + riskPerShare * 1.5
        : Math.max(0.01, limitEntry - riskPerShare * 1.5);

    const autoTp2 =
      direction === "LONG"
        ? limitEntry + riskPerShare * rrRatio
        : Math.max(0.01, limitEntry - riskPerShare * rrRatio);
    const parsedTp2 = Number(String(customTp2).replace(",", "."));
    const tp2Valid =
      Number.isFinite(parsedTp2) &&
      parsedTp2 > 0 &&
      ((direction === "LONG" && parsedTp2 > limitEntry) ||
        (direction === "SHORT" && parsedTp2 < limitEntry));
    const targetPrice = tp2Valid ? parsedTp2 : autoTp2;
    const effectiveRR = Math.abs(targetPrice - limitEntry) / riskPerShare;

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

    // 2-Stage Scale-Out Planner: 50% at TP1 (+1.5R) + Stop -> BE, 50% Runner -> TP2
    const half1Shares = Math.max(1, Math.floor(shares / 2));
    const half2Shares = Math.max(0, shares - half1Shares);
    const half1Vol = half1Shares * tp1Price;
    const half2Vol = half2Shares * targetPrice;
    const splitFeeWarn =
      venue === "eix" &&
      shares >= 2 &&
      (half1Vol < 250 || (half2Shares > 0 && half2Vol < 250));
    const scaleOutGross =
      half1Shares * Math.abs(tp1Price - limitEntry) +
      half2Shares * Math.abs(targetPrice - limitEntry);
    const scaleOutSellFees =
      (venue === "eix" ? (half1Vol >= 250 ? 0.0 : 0.99) : 1.99) +
      (half2Shares > 0 ? (venue === "eix" ? (half2Vol >= 250 ? 0.0 : 0.99) : 1.99) : 0.0);
    const scaleOutFees = feePerLeg + scaleOutSellFees;
    const scaleOutNet = Math.max(0, scaleOutGross - scaleOutFees) * (1 - taxRate);

    return {
      spotDisplay,
      autoStopPct,
      limitEntry,
      stopPrice,
      tp1Price,
      targetPrice,
      effectiveRR,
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
      half1Shares,
      half2Shares,
      half1Vol,
      half2Vol,
      splitFeeWarn,
      scaleOutNet,
      scaleOutFees,
    };
  }, [
    currentPriceUsd,
    sourceCurrency,
    convert,
    volatilityAnnual,
    direction,
    rrRatio,
    capitalEur,
    riskPct,
    venue,
    customEntry,
    customStop,
    customTp2,
  ]);

  // Strict 5-Point Professional Gate (Spread-to-Stop + Tech/Volume + Earnings-Gap)
  const gates = useMemo(() => {
    const spreadBps = Number(quoteSpread?.spread_bps ?? 0);
    const spreadPct = spreadBps / 100;
    const spreadToStopPct = calc && calc.stopPct > 0 ? (spreadPct / calc.stopPct) * 100 : 0;
    const spreadHardFail = spreadBps > 25 || spreadToStopPct > 12;
    const spreadWarn = !spreadHardFail && spreadBps > 15;
    const timeOk = marketWindow.status === "green" && !spreadHardFail && !spreadWarn;

    const isOverextended =
      (rsi != null && ((direction === "LONG" && rsi > 72) || (direction === "SHORT" && rsi < 28))) ||
      (change1w != null && ((direction === "LONG" && change1w > 12) || (direction === "SHORT" && change1w < -12)));
    const earningsImminent = daysToEarnings != null && daysToEarnings >= 0 && daysToEarnings <= 5;
    const earningsSoon = daysToEarnings != null && daysToEarnings > 5 && daysToEarnings <= 10;

    const scoreOk = direction === "LONG" ? scoreValue >= 55 : scoreValue <= 48;
    const techOk =
      technicalScore == null
        ? true
        : direction === "LONG"
          ? technicalScore >= 55
          : technicalScore <= 45;
    const volOk = volumeRatio == null ? true : volumeRatio >= 0.85;
    const techScoreGateOk = scoreOk && techOk && volOk;

    const effRR = calc ? calc.effectiveRR : rrRatio;
    const rrOk = effRR >= 2.0;
    const feeVolumeOk = calc ? !calc.under250 && riskPct <= 1.5 : false;

    return [
      {
        label: "Handelszeit & Spread",
        ok: timeOk,
        warn: !spreadHardFail && (marketWindow.status === "amber" || spreadWarn),
        hardFail: spreadHardFail || marketWindow.status === "red",
        detail: spreadHardFail
          ? `Spread frisst Stop! (${fmtDe(spreadBps, 1)} bps = ${fmtDe(spreadToStopPct, 0)}% vom Stop)`
          : spreadWarn
            ? `Erhöhter Spread (${fmtDe(spreadBps, 1)} bps) · nur Limit nutzen!`
            : marketWindow.label,
      },
      {
        label: "Anti-FOMO & Earnings",
        ok: !isOverextended && !earningsImminent && !earningsSoon,
        warn: !isOverextended && !earningsImminent && earningsSoon,
        hardFail: isOverextended || earningsImminent,
        detail: earningsImminent
          ? `Earnings in ${daysToEarnings}T – extremes Gap-Risiko!`
          : isOverextended
            ? "Kurs kurzfristig stark überdehnt – Rücksetzer abwarten!"
            : earningsSoon
              ? `Earnings in ${daysToEarnings} Tagen – Positionsgröße reduzieren!`
              : "Kein Extrem-FOMO & kein akutes Earnings-Gap.",
      },
      {
        label: "CRV-Mindestregel (≥ 2:1)",
        ok: rrOk,
        warn: false,
        hardFail: !rrOk,
        detail: `CRV ${fmtDe(effRR, 1)}:1`,
      },
      {
        label: "Technik, Score & Vol.",
        ok: techScoreGateOk,
        warn: scoreOk && techOk && !volOk,
        hardFail: !scoreOk || !techOk,
        detail: !techOk
          ? `Technik zu schwach (${Math.round(technicalScore || 0)}%) für ${direction}!`
          : !volOk
            ? `Dünnes Volumen (RVOL ${fmtDe(volumeRatio || 0, 2)}x < 0,85x)`
            : `Score ${scoreValue.toFixed(0)} · Technik ${technicalScore != null ? `${Math.round(technicalScore)}%` : "OK"}`,
      },
      {
        label: "PRIME+ 0€-Grenze & Risiko",
        ok: feeVolumeOk,
        warn: Boolean(calc?.under250),
        hardFail: riskPct > 1.5,
        detail: calc?.under250
          ? `Volumen ${fmtDe(calc.orderVolume, 0)} ${currency} (< 250 € → 0,99 € Gebühr auf EIX)`
          : `0,00 € auf EIX · Risiko ${fmtDe(riskPct, 1)}%`,
      },
    ];
  }, [
    quoteSpread,
    rsi,
    change1w,
    daysToEarnings,
    direction,
    scoreValue,
    technicalScore,
    volumeRatio,
    rrRatio,
    calc,
    riskPct,
    marketWindow,
    currency,
  ]);

  const passedGates = gates.filter((g) => g.ok).length;
  const hasHardBlocker = gates.some((g) => g.hardFail);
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

  const copyField = (fieldKey: string, value: string) => {
    navigator.clipboard?.writeText(value).then(() => {
      setCopiedChip(fieldKey);
      window.setTimeout(() => setCopiedChip((cur) => (cur === fieldKey ? null : cur)), 1400);
    }).catch(() => {});
  };

  const armBracketAlerts = async () => {
    if (bracketBusy || !calc) return;
    setBracketBusy(true);
    setBracketFeedback(null);
    try {
      const fxFactor =
        currentPriceUsd && currentPriceUsd > 0 && calc.spotDisplay > 0
          ? Number(currentPriceUsd) / calc.spotDisplay
          : 1.0;
      const res = await fetch("/api/alerts/bracket", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: ticker.toUpperCase(),
          direction,
          entry_price: Number((calc.limitEntry * fxFactor).toFixed(4)),
          stop_loss: Number((calc.stopPrice * fxFactor).toFixed(4)),
          take_profit: Number((calc.tp1Price * fxFactor).toFixed(4)),
          cooldown_minutes: 30,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setBracketFeedback(
          `3-in-1 Bracket-Alarme aktiv (${json?.created_count || 3} Legs: Limit, Stop & TP1 für ${ticker.toUpperCase()}).`,
        );
      } else {
        setBracketFeedback(json?.detail || "Bracket-Alarme konnten nicht gesetzt werden.");
      }
    } catch {
      setBracketFeedback("Netzwerkfehler beim Setzen der Bracket-Alarme.");
    } finally {
      setBracketBusy(false);
    }
  };

  // Zero-Mouse Pro Hotkeys (ignored while typing inside an input/textarea)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      const key = e.key.toLowerCase();
      if (key === "1") {
        e.preventDefault();
        setRiskPct(0.5);
      } else if (key === "2") {
        e.preventDefault();
        setRiskPct(1.0);
      } else if (key === "3") {
        e.preventDefault();
        setRiskPct(1.5);
      } else if (key === "l") {
        e.preventDefault();
        setDirection("LONG");
      } else if (key === "s") {
        e.preventDefault();
        setDirection("SHORT");
      } else if (key === "b") {
        e.preventDefault();
        void armBracketAlerts();
      } else if (key === "c") {
        e.preventDefault();
        copyTicket();
      } else if (key === "o") {
        e.preventDefault();
        openInScalable();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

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
              isDailyLocked || hasHardBlocker
                ? "border-rose-500/40 bg-rose-500/15 text-rose-800 dark:text-rose-300"
                : passedGates >= 4
                  ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                  : "border-amber-500/35 bg-amber-500/15 text-amber-800 dark:text-amber-300"
            }`}
          >
            {isDailyLocked
              ? "TAGESSPERRE AKTIV"
              : hasHardBlocker
                ? `NICHT FREIGEGEBEN (${passedGates}/5)`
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
            disabled={bracketBusy}
            onClick={() => void armBracketAlerts()}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/12 px-3 text-xs font-bold text-amber-900 hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-300"
            title="Entry-Limit, Stop-Loss & TP1 mit einem Klick als Alarme anlegen (Alt+B)"
          >
            <Bell size={12} />
            {bracketBusy ? "Setzt..." : "3-in-1 Bracket"}
          </button>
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

      {bracketFeedback ? (
        <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-950 dark:text-amber-200">
          {bracketFeedback}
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

      {/* Makro-Event-Blackout Warnung (FOMC / CPI / NFP / EZB) */}
      {macroShield &&
      (macroShield.blackout_active ||
        /blackout|critical|high|red/i.test(String(macroShield.status || macroShield.severity || "")) ||
        (typeof macroShield.next_event?.minutes_until === "number" &&
          macroShield.next_event.minutes_until >= 0 &&
          macroShield.next_event.minutes_until <= 60)) ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-rose-500/40 bg-rose-500/12 px-4 py-2.5 text-xs text-rose-900 dark:text-rose-200">
          <AlertTriangle size={14} className="shrink-0 text-rose-600 dark:text-rose-400" />
          <span className="font-black uppercase tracking-[0.1em]">MAKRO-BLACKOUT:</span>
          <span>
            {macroShield.next_event?.name
              ? `${macroShield.next_event.name}${typeof macroShield.next_event.minutes_until === "number" ? ` in ${macroShield.next_event.minutes_until} Min.` : ""}`
              : macroShield.headline || macroShield.message || "High-Impact Makro-Event (FOMC/CPI/NFP/EZB) aktiv"}{" "}
            — Spread-Explosion &amp; Whipsaw-Risiko! Order erst nach Release platzieren.
          </span>
        </div>
      ) : null}

      {/* Depot-Klumpen- & Korrelations-Warnung */}
      {portfolioClusterInfo.existingShares > 0 ||
      portfolioClusterInfo.sameClusterHeld.length > 0 ||
      highCorrPeers.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="font-bold">Depot-Klumpen-Check:</span>
          {portfolioClusterInfo.existingShares > 0 ? (
            <span>
              Du hältst bereits <strong>{portfolioClusterInfo.existingShares} Stk. {ticker}</strong>.
            </span>
          ) : null}
          {portfolioClusterInfo.sameClusterHeld.length > 0 ? (
            <span>
              Gleicher Sektor ({portfolioClusterInfo.clusterName}):{" "}
              <strong>{portfolioClusterInfo.sameClusterHeld.join(", ")}</strong> bereits im Depot.
            </span>
          ) : null}
          {highCorrPeers.length > 0 ? (
            <span>
              Hohe Live-Korrelation:{" "}
              <strong>
                {highCorrPeers.map((p) => `${p.ticker} (${fmtDe(p.corr, 2)})`).join(", ")}
              </strong>{" "}
              → Risiko ggf. halbieren!
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Earnings-Gap-Risk Warning Banner */}
      {daysToEarnings != null && daysToEarnings >= 0 && daysToEarnings <= 10 ? (
        <div
          className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-xs ${
            daysToEarnings <= 5
              ? "border-rose-500/35 bg-rose-500/12 text-rose-900 dark:text-rose-200"
              : "border-amber-500/35 bg-amber-500/10 text-amber-900 dark:text-amber-200"
          }`}
        >
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle size={15} className="shrink-0" />
            <span>
              Earnings-Gap-Risiko: Quartalszahlen in{" "}
              <strong className="font-black">
                {daysToEarnings === 0 ? "HEUTE" : `${daysToEarnings} Tag${daysToEarnings === 1 ? "" : "en"}`}
              </strong>{" "}
              – Stop-Loss schützt NICHT vor Overnight-Gaps! Positionsgröße halbieren oder Zahlen abwarten.
            </span>
          </div>
        </div>
      ) : null}

      {/* 1-Click Level Presets + Active Preset Badge */}
      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
          Level-Presets:
        </span>
        <button
          type="button"
          onClick={() => {
            setCustomEntry("");
            setCustomStop("");
            setCustomTp2("");
            setActivePresetLabel("Live-Spot + Auto-ATR");
          }}
          className="rounded-lg border border-black/10 bg-white/80 px-2 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-200"
        >
          Live-Spot ({fmtDe(calc.spotDisplay)})
        </button>
        <button
          type="button"
          onClick={() => {
            const atrStop =
              direction === "LONG"
                ? calc.limitEntry * (1 - calc.autoStopPct / 100)
                : calc.limitEntry * (1 + calc.autoStopPct / 100);
            setCustomStop(atrStop.toFixed(2));
            setActivePresetLabel(`1,5× ATR Stop (${fmtDe(calc.autoStopPct, 1)} %)`);
          }}
          className="rounded-lg border border-black/10 bg-white/80 px-2 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-200"
        >
          1,5× ATR Stop
        </button>
        {edgeLevels?.val ? (
          <button
            type="button"
            onClick={() => {
              const lvl = convert(edgeLevels.val!, sourceCurrency);
              if (direction === "LONG" && lvl < calc.limitEntry) {
                setCustomStop(lvl.toFixed(2));
                setActivePresetLabel(`Stop an VAL (${fmtDe(lvl)})`);
              } else {
                setCustomEntry(lvl.toFixed(2));
                setActivePresetLabel(`Limit an VAL (${fmtDe(lvl)})`);
              }
            }}
            className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-800 hover:bg-rose-500/20 dark:text-rose-300"
          >
            VAL ({fmtDe(convert(edgeLevels.val, sourceCurrency))})
          </button>
        ) : null}
        {edgeLevels?.poc ? (
          <button
            type="button"
            onClick={() => {
              const lvl = convert(edgeLevels.poc!, sourceCurrency);
              setCustomEntry(lvl.toFixed(2));
              setActivePresetLabel(`Limit an POC (${fmtDe(lvl)})`);
            }}
            className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-800 hover:bg-amber-500/20 dark:text-amber-300"
          >
            POC ({fmtDe(convert(edgeLevels.poc, sourceCurrency))})
          </button>
        ) : null}
        {edgeLevels?.putWall ? (
          <button
            type="button"
            onClick={() => {
              const lvl = convert(edgeLevels.putWall!, sourceCurrency);
              if (direction === "LONG" && lvl < calc.limitEntry) {
                setCustomStop(lvl.toFixed(2));
                setActivePresetLabel(`Stop an Put-Wall (${fmtDe(lvl)})`);
              } else {
                setCustomEntry(lvl.toFixed(2));
                setActivePresetLabel(`Limit an Put-Wall (${fmtDe(lvl)})`);
              }
            }}
            className="rounded-lg border border-blue-500/25 bg-blue-500/10 px-2 py-0.5 text-[10px] font-bold text-blue-800 hover:bg-blue-500/20 dark:text-blue-300"
          >
            Put-Wall ({fmtDe(convert(edgeLevels.putWall, sourceCurrency))})
          </button>
        ) : null}
        {activePresetLabel ? (
          <span className="ml-auto rounded-full bg-indigo-500/12 px-2.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
            Aktiv: {activePresetLabel}
          </span>
        ) : null}
      </div>

      {/* 1-Klick-Einzelfeld-Kopierleiste für Scalable Capital (<8s Execution) */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-2xl border border-black/8 bg-black/[0.02] px-3 py-2 dark:border-white/10 dark:bg-white/[0.03]">
        <span className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
          1-Klick-Copy:
        </span>
        {[
          { key: "ticker", label: `Ticker ${ticker.toUpperCase()}`, val: ticker.toUpperCase() },
          { key: "shares", label: `${calc.shares} Stk.`, val: String(calc.shares) },
          { key: "limit", label: `Limit ${fmtDe(calc.limitEntry)}`, val: fmtDe(calc.limitEntry) },
          { key: "stop", label: `Stop ${fmtDe(calc.stopPrice)}`, val: fmtDe(calc.stopPrice) },
          { key: "tp1", label: `TP1 ${fmtDe(calc.tp1Price)}`, val: fmtDe(calc.tp1Price) },
          { key: "tp2", label: `TP2 ${fmtDe(calc.targetPrice)}`, val: fmtDe(calc.targetPrice) },
        ].map((chip) => (
          <button
            key={chip.key}
            type="button"
            onClick={() => copyField(chip.key, chip.val)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[10px] font-bold transition ${
              copiedChip === chip.key
                ? "border-emerald-500 bg-emerald-600 text-white"
                : "border-black/10 bg-white text-slate-700 hover:bg-black/5 dark:border-white/15 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15"
            }`}
          >
            {copiedChip === chip.key ? <Check size={10} /> : <Copy size={10} />}
            {copiedChip === chip.key ? "Kopiert" : chip.label}
          </button>
        ))}
        <span className="ml-auto hidden text-[9px] font-semibold text-slate-400 lg:inline">
          Hotkeys: Alt+1/2/3 Risiko · Alt+L/S · Alt+B Bracket · Alt+O Scalable
        </span>
      </div>

      {/* 1:1 Editable Order Numbers */}
      <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <label className="block rounded-2xl border border-black/10 bg-white/85 p-3.5 transition focus-within:border-slate-900 dark:border-white/15 dark:bg-black/25 dark:focus-within:border-white/40">
          <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
            <span>Limit-Order</span>
            <span className="text-[9px] font-semibold normal-case text-indigo-600 dark:text-indigo-300">editierbar</span>
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <input
              type="number"
              step="0.01"
              value={customEntry !== "" ? customEntry : calc.limitEntry.toFixed(2)}
              onChange={(e) => setCustomEntry(e.target.value)}
              className="w-full bg-transparent font-mono text-base font-black text-slate-900 outline-none dark:text-white"
            />
            <span className="font-mono text-xs font-bold text-slate-500">{currency}</span>
          </div>
          <div className="mt-0.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            {calc.shares} Stk. · {fmtDe(calc.orderVolume, 0)} {currency}
          </div>
        </label>

        <label className="block rounded-2xl border border-rose-500/25 bg-rose-500/[0.05] p-3.5 transition focus-within:border-rose-500 dark:border-rose-500/30">
          <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-[0.14em] text-rose-600 dark:text-rose-400">
            <span>Stop (-{fmtDe(calc.stopPct, 1)} %)</span>
            <span className="text-[9px] font-semibold normal-case opacity-75">editierbar</span>
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <input
              type="number"
              step="0.01"
              value={customStop !== "" ? customStop : calc.stopPrice.toFixed(2)}
              onChange={(e) => setCustomStop(e.target.value)}
              className="w-full bg-transparent font-mono text-base font-black text-rose-700 outline-none dark:text-rose-300"
            />
            <span className="font-mono text-xs font-bold text-rose-600/80 dark:text-rose-400">{currency}</span>
          </div>
          <div className="mt-0.5 text-[11px] font-semibold text-rose-700/80 dark:text-rose-300/80">
            Max. Verlust: -{fmtDe(calc.maxLossTotal)} {currency}
          </div>
        </label>

        <label className="block rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.05] p-3.5 transition focus-within:border-emerald-500 dark:border-emerald-500/30">
          <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-[0.14em] text-emerald-600 dark:text-emerald-400">
            <span>Ziel TP2 ({fmtDe(calc.effectiveRR, 1)}:1)</span>
            <span className="text-[9px] font-semibold normal-case opacity-75">editierbar</span>
          </div>
          <div className="mt-1 flex items-baseline gap-1">
            <input
              type="number"
              step="0.01"
              value={customTp2 !== "" ? customTp2 : calc.targetPrice.toFixed(2)}
              onChange={(e) => setCustomTp2(e.target.value)}
              className="w-full bg-transparent font-mono text-base font-black text-emerald-700 outline-none dark:text-emerald-300"
            />
            <span className="font-mono text-xs font-bold text-emerald-600/80 dark:text-emerald-400">{currency}</span>
          </div>
          <div className="mt-0.5 text-[11px] font-semibold text-emerald-700/80 dark:text-emerald-300/80">
            Brutto: +{fmtDe(calc.grossProfit)} {currency}
          </div>
        </label>

        <div className="rounded-2xl border border-black/8 bg-white/80 p-3.5 dark:border-white/10 dark:bg-black/25">
          <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
            PRIME+ Gebühr
          </div>
          <div className="mt-1 font-mono text-base font-black text-slate-900 dark:text-white">
            {fmtDe(calc.roundtripFee)} {currency}
          </div>
          <div className="mt-0.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            {calc.feePerLeg === 0 ? "0,00 € ab 250 € (EIX)" : `${fmtDe(calc.feePerLeg)} € pro Order`}
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-3.5 dark:border-emerald-500/30">
          <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-emerald-800 dark:text-emerald-300">
            Netto nach 26,375 %
          </div>
          <div className="mt-1 font-mono text-base font-black text-emerald-800 dark:text-emerald-300">
            +{fmtDe(calc.netProfitAfterTax)} {currency}
          </div>
          <div className="mt-0.5 text-[11px] font-semibold text-emerald-800/80 dark:text-emerald-300/80">
            Steuer: -{fmtDe(calc.taxAmount)} {currency}
          </div>
        </div>
      </div>

      {/* 2-Stufen Scale-Out / Scale-In Pyramiding Planner (umschaltbar, null Duplikat) */}
      <div className="mt-3 rounded-2xl border border-black/8 bg-white/70 px-4 py-3 dark:border-white/10 dark:bg-white/[0.03]">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-black/10 bg-black/[0.03] p-0.5 dark:border-white/15 dark:bg-white/5">
              <button
                type="button"
                onClick={() => setPlannerMode("scale_out")}
                className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.08em] ${
                  plannerMode === "scale_out"
                    ? "bg-slate-900 text-white dark:bg-white dark:text-black"
                    : "text-slate-500 dark:text-slate-300"
                }`}
              >
                Scale-Out (Ausstieg)
              </button>
              <button
                type="button"
                onClick={() => setPlannerMode("scale_in")}
                className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.08em] ${
                  plannerMode === "scale_in"
                    ? "bg-slate-900 text-white dark:bg-white dark:text-black"
                    : "text-slate-500 dark:text-slate-300"
                }`}
              >
                Scale-In Pyramiding
              </button>
            </div>
            {plannerMode === "scale_out" ? (
              <>
                <span className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  1) 50 % ({calc.half1Shares} Stk.) @ TP1 {fmtDe(calc.tp1Price)} {currency} (+1,5R) → Stop auf BE
                </span>
                {calc.half2Shares > 0 ? (
                  <span className="font-mono text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                    2) 50 % ({calc.half2Shares} Stk.) Runner @ TP2 {fmtDe(calc.targetPrice)} {currency}
                  </span>
                ) : null}
              </>
            ) : (
              (() => {
                const riskUnit = Math.abs(calc.limitEntry - calc.stopPrice);
                const addTrigger =
                  direction === "LONG"
                    ? calc.limitEntry + riskUnit * 0.5
                    : Math.max(0.01, calc.limitEntry - riskUnit * 0.5);
                const blendedEntry =
                  calc.half2Shares > 0
                    ? (calc.half1Shares * calc.limitEntry + calc.half2Shares * addTrigger) / calc.shares
                    : calc.limitEntry;
                return (
                  <>
                    <span className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                      1) Start 50 % ({calc.half1Shares} Stk.) @ {fmtDe(calc.limitEntry)} {currency}
                    </span>
                    {calc.half2Shares > 0 ? (
                      <span className="font-mono text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                        2) Nachkauf erst im Plus (+0,5R) @ {fmtDe(addTrigger)} → Mischkurs {fmtDe(blendedEntry)} {currency}
                      </span>
                    ) : null}
                  </>
                );
              })()
            )}
          </div>
          {plannerMode === "scale_out" ? (
            <span className="font-mono text-[11px] font-extrabold text-slate-700 dark:text-slate-200">
              Scale-Out Netto: +{fmtDe(calc.scaleOutNet)} {currency}
            </span>
          ) : (
            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
              Nie im Verlust verbilligen!
            </span>
          )}
        </div>
        {calc.splitFeeWarn ? (
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            <AlertTriangle size={12} className="shrink-0" />
            <span>
              PRIME+ Split-Hinweis: Mindestens eine Teil-Order liegt unter 250 € ({fmtDe(calc.half1Vol, 0)} € / {fmtDe(calc.half2Vol, 0)} €) → 0,99 € EIX-Gebühr pro Teil-Order.
            </span>
          </div>
        ) : null}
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
