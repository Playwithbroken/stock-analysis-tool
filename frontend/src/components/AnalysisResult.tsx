import React from "react";
import PriceChart from "./PriceChart";
import ScalableOrderTicket, { type TicketPreset } from "./ScalableOrderTicket";
import StrategyBacktester from "./StrategyBacktester";
import BullBearDebate from "./BullBearDebate";
import DCFValuationModel from "./DCFValuationModel";
import InsiderSuperinvestorRadar from "./InsiderSuperinvestorRadar";
import OptionsIncomeScanner from "./OptionsIncomeScanner";
import AddHoldingModal from "./AddHoldingModal";
import { Portfolio, Holding } from "../hooks/usePortfolios";
import { Plus, Download, FileText, ShieldCheck, ShieldAlert, Ban, AlertTriangle, Sparkles, Layers } from "lucide-react";
import { InfoTooltip } from "./VisualHelpers";
// jsPDF and autoTable are dynamically imported inside exportToPDF to keep the initial bundle small
import { useCurrency } from "../context/CurrencyContext";
import ETFComparison from "./ETFComparison";
import useRealtimeFeed from "../hooks/useRealtimeFeed";
import useAccessibleDialog from "../hooks/useAccessibleDialog";
import { formatAnalysisFetchTime, getAnalysisQualityState } from "../lib/analysisQuality";
import {
  localizeAnalysisLabel,
  localizeAnalysisText,
  localizeRecommendationAction,
  localizeSector,
  normalizeGermanDisplayText,
} from "../lib/displayText";

interface AnalysisResultProps {
  data: any;
  portfolios: Portfolio[];
  onAddHolding: (portfolioId: string, holding: Holding) => Promise<void> | void;
  onOpenChat: () => void;
  onSelectTicker?: (ticker: string) => void;
  compactMode?: boolean;
  onToggleCompactMode?: () => void;
}

interface SuitabilityCheck {
  status: "ok" | "review" | "blocked" | "needs_profile" | string;
  profile_complete: boolean;
  decision: string;
  suitability_score: number;
  reasons: string[];
  required_next_steps: string[];
  risk_flags: string[];
  profile_limits?: {
    risk_tolerance?: string;
    loss_capacity?: string;
    experience_level?: string;
    max_single_position_pct?: number;
    max_portfolio_drawdown_pct?: number;
  };
  disclaimer?: string;
}

// Helper functions
const formatBigNumber = (
  value: number | null | undefined,
  compactMoneyHelper: (val: number) => string,
): string => {
  if (value == null || !Number.isFinite(value)) return "N/A";
  return compactMoneyHelper(value);
};

const formatPercent = (value: number | null | undefined): string => {
  if (value == null) return "N/A";
  const sign = value >= 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
};

const formatRatioPercent = (value: number | null | undefined): string => {
  if (value == null || !Number.isFinite(value)) return "N/A";
  const percent = Math.abs(value) <= 1 ? value * 100 : value;
  const sign = percent >= 0 ? "+" : "";
  return `${sign}${percent.toFixed(1)}%`;
};

const getRatingColor = (rating: string): string => {
  const colors: Record<string, string> = {
    very_positive: "text-emerald-700",
    positive: "text-emerald-700",
    neutral: "text-amber-700",
    negative: "text-orange-700",
    very_negative: "text-red-700",
  };
  return colors[rating] || "text-slate-500";
};

const clampScore = (value: number | null | undefined): number => {
  if (value == null || !Number.isFinite(value)) return 0;
  return Math.max(-100, Math.min(100, value));
};

// Backend analyzer.py scores are centered around 0 on [-50, +50] (>25 BUY, >10 ACCUMULATE, -10..10 HOLD, <-10 REDUCE).
// Normalize centered [-50, +50] scores onto the 0..100 scale expected by the UI gauges and thresholds.
const toScore100 = (raw: number | null | undefined, isAlready0To100 = false): number => {
  if (raw == null || !Number.isFinite(raw)) return 50;
  const val = isAlready0To100 ? raw : 50 + raw;
  return Math.round(Math.max(0, Math.min(100, val)));
};

const scoreTone = (value: number | null | undefined): string => {
  const score = clampScore(value);
  if (score >= 65) return "border-emerald-500/20 bg-emerald-500/10 text-emerald-800 dark:border-emerald-500/30 dark:text-emerald-400";
  if (score <= 35) return "border-red-500/20 bg-red-500/10 text-red-800 dark:border-red-500/30 dark:text-red-400";
  return "border-amber-500/20 bg-amber-500/10 text-amber-800 dark:border-amber-500/30 dark:text-amber-400";
};

const metricTone = (value: number | null | undefined, positiveAbove = 0): string => {
  if (value == null || !Number.isFinite(value)) return "text-slate-500 dark:text-neutral-400";
  return value >= positiveAbove ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400";
};

const inferAssetClass = (ticker: string, data: any): string => {
  const symbol = String(ticker || "").toUpperCase();
  const quoteType = String(data?.quote_type || data?.fundamentals?.quote_type || "").toLowerCase();
  const sector = String(data?.fundamentals?.sector || "").toLowerCase();
  if (symbol.endsWith("-USD") || quoteType.includes("crypto")) return "crypto";
  if (quoteType.includes("etf") || sector.includes("etf") || data?.etf_analysis) return "etf";
  return "equity";
};

const inferRiskLevel = (score: number, chartChangePct?: number | null, assetClass?: string): string => {
  const absMove = Math.abs(Number(chartChangePct ?? 0));
  if (assetClass === "crypto" || absMove >= 35 || score <= 25) return "speculative";
  if (absMove >= 18 || score <= 40) return "high";
  if (score >= 70 && absMove <= 12) return "medium";
  return "medium";
};

const suitabilityTone = (decision?: string): {
  label: string;
  classes: string;
  icon: React.ReactNode;
} => {
  if (decision === "blocked" || decision === "needs_profile") {
    return {
      label: decision === "needs_profile" ? "Profil fehlt" : "Blockiert",
      classes: "border-red-500/20 bg-red-500/10 text-red-800 dark:border-red-500/30 dark:text-red-400",
      icon: <Ban size={16} />,
    };
  }
  if (decision === "action_requires_review") {
    return {
      label: "Prüfen",
      classes: "border-amber-500/25 bg-amber-500/10 text-amber-800 dark:border-amber-500/30 dark:text-amber-400",
      icon: <ShieldAlert size={16} />,
    };
  }
  return {
    label: decision === "setup_allowed" ? "Passt zum Rahmen" : "Beobachten",
    classes: "border-emerald-500/20 bg-emerald-500/10 text-emerald-800 dark:border-emerald-500/30 dark:text-emerald-400",
    icon: <ShieldCheck size={16} />,
  };
};

const METRIC_HELP: Record<string, string> = {
  "Market Cap": "Börsenwert des Unternehmens. Hilft einzuordnen, ob es ein Large Cap, Mid Cap oder Small Cap ist.",
  "P/E Ratio": "Kurs-Gewinn-Verhältnis. Niedriger kann günstiger wirken, ein höherer Wert braucht meist starkes Wachstum.",
  "Rev Growth": "Umsatzwachstum. Zeigt, ob das Geschäft größer wird, nicht ob es bereits profitabler wird.",
  Margin: "Profitabilität nach Kosten. Höhere Margen geben oft mehr Preissetzungsmacht und Krisenpuffer.",
  "Revenue Growth": "Wachstum der Erlöse. Wichtig, um zu sehen, ob die Story fundamental getragen wird.",
  "FCF Yield": "Free-Cashflow im Verhältnis zum Börsenwert. Ein höherer Wert bedeutet mehr Cash-Qualität pro investiertem Euro.",
  "Analyst Upside": "Abstand zum durchschnittlichen Analystenziel. Nur als Stimmungsindikator nutzen, nicht blind folgen.",
  "Net Debt": "Nettoschulden nach Cash. Hohe Werte können bei steigenden Zinsen oder schwachen Margen belasten.",
  "Reported EPS": "Tatsächlich gemeldeter Gewinn je Aktie im letzten Quartal.",
  "EPS Estimate": "Konsensschätzung vor den Zahlen. Relevant für über- oder untertroffene Erwartungen.",
  "EPS Surprise": "Abweichung zwischen gemeldetem EPS und Erwartung. Eine positive Abweichung kann Momentum auslösen.",
  "4Q Pattern": "Trefferbild der letzten Quartale. Viele übertroffene Erwartungen zeigen bessere Planbarkeit, viele verfehlte erhöhen das Risiko.",
  "Revenue YoY": "Umsatzveränderung gegenüber dem Vorjahr. Wichtig, weil EPS auch durch Kostenkürzungen steigen kann.",
  "Forward EPS": "Erwarteter Gewinn je Aktie für die Zukunft. Zeigt, was der Markt bereits einpreist.",
  Umsatz: "Gesamterlöse der letzten Berichtsperiode. Basis für Wachstum, Margen und Bewertung.",
  "Umsatz YoY": "Umsatzwachstum gegenüber dem Vorjahr. Ein negativer Wert kann auf Nachfrage- oder Preisprobleme hindeuten.",
  "Umsatz CAGR": "Durchschnittliches Umsatzwachstum über mehrere Jahre. Glättet Ausreißer.",
  "Quartal YoY": "Umsatzwachstum im letzten Quartal gegenüber dem Vorjahresquartal. Gut für die aktuelle Dynamik.",
  "FCF-Marge": "Free-Cashflow nach Investitionen im Verhältnis zum Umsatz. Misst die Cash-Qualität.",
  "Op. Marge": "Operative Marge vor Zinsen und Steuern. Zeigt operative Effizienz.",
};

export default function AnalysisResult({
  data,
  portfolios,
  onAddHolding,
  onOpenChat,
  onSelectTicker,
  compactMode = false,
  onToggleCompactMode,
}: AnalysisResultProps) {
  const [isModalOpen, setIsModalOpen] = React.useState(false);
  const [ticketPreset, setTicketPreset] = React.useState<TicketPreset | null>(null);
  const [alertModalOpen, setAlertModalOpen] = React.useState(false);
  const alertDialogRef = useAccessibleDialog<HTMLDivElement>(
    alertModalOpen,
    () => setAlertModalOpen(false),
    "input",
  );
  const [alertDirection, setAlertDirection] = React.useState<"above" | "below">("above");
  const [alertTarget, setAlertTarget] = React.useState("");
  const [alertBusy, setAlertBusy] = React.useState(false);
  const [alertStatus, setAlertStatus] = React.useState<string | null>(null);
  const [isInWatchlist, setIsInWatchlist] = React.useState(false);
  const [watchlistBusy, setWatchlistBusy] = React.useState(false);
  const [suitability, setSuitability] = React.useState<SuitabilityCheck | null>(null);
  const [suitabilityLoading, setSuitabilityLoading] = React.useState(false);
  const [suitabilityError, setSuitabilityError] = React.useState<string | null>(null);
  const [chartStats, setChartStats] = React.useState<{
    changePct: number;
    label: string;
  } | null>(null);
  const [activeSection, setActiveSection] = React.useState<
    "all" | "chart" | "valuation" | "financials" | "insiders" | "news"
  >("all");
  const { formatPrice, formatCompactMoney } = useCurrency();
  const sourceCurrency = data.price_data?.currency || "USD";
  const formatStockPrice = (val: number) => formatPrice(val, undefined, sourceCurrency);
  const formatStockCompact = (val: number) => formatCompactMoney(val, sourceCurrency);
  const formatFindingValue = (raw: unknown): string => {
    const localized = localizeAnalysisText(String(raw ?? ""));
    // Match e.g. "257.37 USD" or "257.37 EUR"
    const trailingCurrencyMatch = localized.match(/^(-?\d+(?:[.,]\d+)?)\s*(USD|EUR)$/i);
    if (trailingCurrencyMatch) {
      const num = Number(trailingCurrencyMatch[1].replace(",", "."));
      if (Number.isFinite(num)) {
        return formatPrice(num, undefined, trailingCurrencyMatch[2].toUpperCase());
      }
    }
    // Match e.g. "$34732M negative FCF" or "$12.5B ..."
    return localized.replace(/\$(-?\d+(?:[.,]\d+)?)\s*([TBMK])?\b/gi, (_m, numStr, suffix) => {
      const num = Number(String(numStr).replace(",", "."));
      if (!Number.isFinite(num)) return _m;
      const mult =
        suffix?.toUpperCase() === "T"
          ? 1e12
          : suffix?.toUpperCase() === "B"
            ? 1e9
            : suffix?.toUpperCase() === "M"
              ? 1e6
              : suffix?.toUpperCase() === "K"
                ? 1e3
                : 1;
      return mult > 1
        ? formatCompactMoney(num * mult, "USD")
        : formatPrice(num, undefined, "USD");
    });
  };
  const { quotes: realtimeQuotes, connected: realtimeConnected } = useRealtimeFeed([data.ticker], true);

  const handleStatsUpdate = React.useCallback((
    stats: { change: number; changePct: number },
    label: string,
  ) => {
    setChartStats({ changePct: stats.changePct, label });
  }, []);

  const {
    price_data,
    fundamentals,
    analysis,
    recommendation,
    valuation,
    total_score,
    news,
    earnings_history,
    guidance_signal,
    business_quality,
  } = data;
  const liveQuote = realtimeQuotes[data.ticker];
  const dataQuality = getAnalysisQualityState(data.data_quality);
  const fetchedAt = formatAnalysisFetchTime(data.fetch_time);
  const scoreValue = toScore100(total_score);
  const assetClass = inferAssetClass(data.ticker, data);
  const inferredRiskLevel = inferRiskLevel(scoreValue, chartStats?.changePct ?? price_data?.change_1y, assetClass);
  const verdictTone =
    scoreValue >= 70
      ? "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400"
      : scoreValue <= 35
        ? "bg-red-500/12 text-red-700 dark:bg-red-500/20 dark:text-red-400"
        : "bg-amber-500/12 text-amber-700 dark:bg-amber-500/20 dark:text-amber-400";
  const rawTechScores = [analysis?.technical?.score, analysis?.price?.score, analysis?.volatility?.score].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  const rawFundScores = [analysis?.fundamental?.score, analysis?.fundamentals?.score, analysis?.earnings?.score].filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v),
  );
  const technicalScore = rawTechScores.length
    ? toScore100(rawTechScores.reduce((a, b) => a + b, 0) / rawTechScores.length)
    : scoreValue;
  const fundamentalScore = rawFundScores.length
    ? toScore100(rawFundScores.reduce((a, b) => a + b, 0) / rawFundScores.length)
    : scoreValue;
  const financialStatements = fundamentals?.financial_statements || {};
  const annualFinancials = Array.isArray(financialStatements?.annual)
    ? financialStatements.annual
    : [];
  const financialTrends = financialStatements?.trends || {};
  const latestAnnual = annualFinancials[0] || {};
  const earningsHistory = Array.isArray(earnings_history) ? earnings_history : [];
  const latestEarnings = earningsHistory[0] || null;
  const guidanceSignal = guidance_signal || {};
  const businessQualityChecks = Array.isArray(business_quality?.checks) ? business_quality.checks : [];
  const quarterlyRevenueYoY = financialTrends?.quarterly_revenue_yoy;
  const analystData = data.analyst_data || {};
  const shortInterest = data.short_interest || {};
  const shortInterestPct =
    shortInterest?.short_percent_float == null
      ? null
      : Math.abs(Number(shortInterest.short_percent_float)) <= 1
        ? Number(shortInterest.short_percent_float) * 100
        : Number(shortInterest.short_percent_float);
  const currentPrice = Number(liveQuote?.price ?? price_data?.current_price ?? 0);
  const targetMeanPrice = Number(
    analystData?.target_mean ?? analystData?.target_mean_price ?? analystData?.targetMeanPrice ?? 0,
  );
  const analystUpside =
    currentPrice > 0 && targetMeanPrice > 0 ? ((targetMeanPrice / currentPrice) - 1) * 100 : null;
  const netDebt = latestAnnual?.net_debt;
  const freeCashflow = latestAnnual?.free_cashflow ?? fundamentals?.free_cashflow;
  const fcfYield =
    fundamentals?.market_cap && freeCashflow ? (Number(freeCashflow) / Number(fundamentals.market_cap)) * 100 : null;
  const qualityScore = Math.round(
    [
      fundamentals?.profit_margin != null && fundamentals.profit_margin > 0 ? 18 : 0,
      fundamentals?.revenue_growth != null && fundamentals.revenue_growth > 0 ? 18 : 0,
      fundamentals?.free_cashflow != null && fundamentals.free_cashflow > 0 ? 18 : 0,
      financialTrends?.revenue_cagr != null && financialTrends.revenue_cagr > 0 ? 16 : 0,
      fundamentals?.debt_to_equity != null && fundamentals.debt_to_equity < 120 ? 14 : 0,
      latestEarnings?.status === "beat" ? 16 : latestEarnings?.status === "miss" ? -10 : 0,
    ].reduce((sum, value) => sum + value, 10),
  );
  const valuationPressure = [
    fundamentals?.pe_ratio && fundamentals.pe_ratio > 35 ? "KGV hoch, Bewertung braucht Wachstum." : null,
    fundamentals?.ps_ratio && fundamentals.ps_ratio > 8 ? "Sales-Multiple hoch, Umsatz muss liefern." : null,
    fundamentals?.peg_ratio && fundamentals.peg_ratio > 2 ? "PEG deutet auf teure Wachstumserwartung." : null,
  ].filter(Boolean);

  React.useEffect(() => {
    let cancelled = false;
    const runSuitabilityCheck = async () => {
      if (!data?.ticker) return;
      if (dataQuality.blocksDecision) {
        setSuitability(null);
        setSuitabilityLoading(false);
        setSuitabilityError(null);
        return;
      }
      setSuitabilityLoading(true);
      setSuitabilityError(null);
      try {
        const response = await fetch("/api/advisory/suitability-check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: data.ticker,
            asset_class: assetClass,
            action: scoreValue >= 65 ? "setup" : "watch",
            strategy: assetClass === "etf" ? "long_term" : undefined,
            risk_level: inferredRiskLevel,
            position_pct: 0,
            thesis: [
              data.company_name,
              recommendation ? `Rating: ${recommendation}` : null,
              Number.isFinite(scoreValue) ? `Score: ${scoreValue}` : null,
              valuationPressure[0] || null,
            ]
              .filter(Boolean)
              .join(" / "),
          }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.detail || "Suitability check failed");
        if (!cancelled) setSuitability(payload);
      } catch (error) {
        if (!cancelled) {
          setSuitability(null);
          setSuitabilityError(error instanceof Error ? error.message : "Suitability check failed");
        }
      } finally {
        if (!cancelled) setSuitabilityLoading(false);
      }
    };
    runSuitabilityCheck();
    return () => {
      cancelled = true;
    };
  }, [
    assetClass,
    data?.ticker,
    data.company_name,
    dataQuality.blocksDecision,
    inferredRiskLevel,
    recommendation,
    scoreValue,
    valuationPressure[0],
  ]);

  const dossierCatalysts = [
    latestEarnings
      ? `Letztes Quartalsergebnis: ${localizeAnalysisLabel(latestEarnings.status || "n/a")} (${formatPercent(latestEarnings.eps_surprise_pct)} EPS-Abweichung).`
      : null,
    guidanceSignal?.label && guidanceSignal.label !== "No signal"
      ? `Ausblick: ${localizeAnalysisText(guidanceSignal.label)}.`
      : null,
    quarterlyRevenueYoY != null ? `Quartalsumsatz zum Vorjahr: ${formatRatioPercent(quarterlyRevenueYoY)}.` : null,
    analystUpside != null ? `Analystenpotenzial zum Mittelziel: ${formatPercent(analystUpside)}.` : null,
    news?.[0]?.title ? `Top-News: ${news[0].title}` : null,
  ].filter(Boolean);
  const dossierRisks = [
    valuationPressure[0],
    financialTrends?.revenue_yoy != null && financialTrends.revenue_yoy < 0 ? "Jahresumsatz rückläufig." : null,
    fundamentals?.earnings_growth != null && fundamentals.earnings_growth < 0 ? "Gewinnwachstum negativ." : null,
    latestEarnings?.status === "miss" ? "Letzte Earnings lagen unter Erwartung." : null,
    shortInterestPct != null && shortInterestPct > 8
      ? "Eine erhöhte Leerverkaufsquote kann die Volatilität treiben."
      : null,
  ].filter(Boolean);
  const dossierQuestions = [
    "Wachsen Umsatz und Margen gleichzeitig oder nur eines von beiden?",
    "Ist der nächste Kursimpuls ergebnis-, produkt- oder makrogetrieben?",
    "Rechtfertigt die Bewertung das aktuelle Wachstumstempo?",
    "Wo liegt die technische Invalidierung, falls der Markt gegen das Setup dreht?",
  ];

  React.useEffect(() => {
    let cancelled = false;
    const loadWatchlistState = async () => {
      try {
        const response = await fetch("/api/signals/watchlist");
        if (!response.ok) return;
        const payload = await response.json();
        const items = Array.isArray(payload?.items) ? payload.items : [];
        const exists = items.some(
          (item: any) =>
            String(item?.kind || "").toLowerCase() === "ticker" &&
            String(item?.value || "").toUpperCase() === String(data.ticker || "").toUpperCase(),
        );
        if (!cancelled) setIsInWatchlist(exists);
      } catch {
        if (!cancelled) setIsInWatchlist(false);
      }
    };
    loadWatchlistState();
    return () => {
      cancelled = true;
    };
  }, [data.ticker]);

  const toggleWatchlist = async () => {
    if (watchlistBusy) return;
    setWatchlistBusy(true);
    setAlertStatus(null);
    try {
      if (isInWatchlist) {
        const params = new URLSearchParams({
          kind: "ticker",
          value: data.ticker,
        });
        const response = await fetch(`/api/signals/watchlist/items?${params.toString()}`, {
          method: "DELETE",
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        setIsInWatchlist(false);
        setAlertStatus(`${data.ticker} aus Watchlist entfernt.`);
      } else {
        const response = await fetch("/api/signals/watchlist/items", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "ticker", value: data.ticker }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        setIsInWatchlist(true);
        setAlertStatus(`${data.ticker} zur Watchlist hinzugefügt.`);
      }
    } catch {
      setAlertStatus("Watchlist konnte nicht aktualisiert werden.");
    } finally {
      setWatchlistBusy(false);
    }
  };

  const openAlertModal = () => {
    const livePrice = Number(liveQuote?.price ?? price_data?.current_price ?? 0);
    if (Number.isFinite(livePrice) && livePrice > 0) {
      const base = alertDirection === "above" ? livePrice * 1.01 : livePrice * 0.99;
      setAlertTarget(base.toFixed(2));
    }
    setAlertModalOpen(true);
  };

  const createPriceAlert = async () => {
    if (alertBusy) return;
    const target = Number(alertTarget);
    if (!Number.isFinite(target) || target <= 0) {
      setAlertStatus("Bitte einen gültigen Zielkurs eingeben.");
      return;
    }
    setAlertBusy(true);
    try {
      const response = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: data.ticker,
          direction: alertDirection,
          target_price: target,
          enabled: true,
          cooldown_minutes: 5,
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setAlertModalOpen(false);
      setAlertStatus(
        `Kursalarm gesetzt: ${data.ticker} ${alertDirection === "above" ? "oberhalb" : "unterhalb"} ${target.toFixed(2)}`,
      );
    } catch {
      setAlertStatus("Kursalarm konnte nicht erstellt werden.");
    } finally {
      setAlertBusy(false);
    }
  };

  const suitabilityView = suitabilityTone(suitability?.decision);
  const suitabilityReasons = dataQuality.blocksDecision
    ? ["Der Beratungsrahmen bleibt gesperrt, bis ein vollständiger Datensatz vorliegt."]
    : suitability?.reasons?.length
    ? suitability.reasons.slice(0, 2)
    : suitabilityLoading
      ? ["Der Beratungsrahmen wird gegen dieses Dossier geprüft."]
      : suitabilityError
        ? [suitabilityError]
        : ["Der Beratungsrahmen wurde noch nicht geprüft."];
  const suitabilitySteps = suitability?.required_next_steps?.slice(0, 2) || [];

  const exportToPDF = async () => {
    const { default: jsPDF } = await import("jspdf");
    const { default: autoTable } = await import("jspdf-autotable");
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();

    // Header
    doc.setFillColor(123, 44, 191);
    doc.rect(0, 0, pageWidth, 40, "F");
    doc.setFontSize(24);
    doc.setTextColor(255, 255, 255);
    doc.text(`Broker-Dossier: ${data.ticker}`, 14, 25);
    doc.setFontSize(10);
    doc.text(
      `Vorbereitet am ${new Date().toLocaleDateString()} von deinem Broker Freund`,
      14,
      32,
    );

    // Executive Verdict
    doc.setTextColor(0, 0, 0);
    doc.setFontSize(18);
    doc.text("Broker-Freund Einschätzung", 14, 55);
    doc.setFontSize(11);
    doc.text(
      `Hier ist meine Analyse für dich: ${data.verdict || "Keine Einschätzung verfügbar."}`,
      14,
      62,
      { maxWidth: pageWidth - 28 },
    );

    // Summary Box
    doc.setFillColor(245, 245, 248);
    doc.rect(14, 75, pageWidth - 28, 30, "F");
    doc.setFontSize(12);
    doc.text(`Performance-Score: ${scoreValue.toFixed(0)} / 100`, 20, 85);
    doc.text(`Marktbewertung: ${localizeAnalysisLabel(valuation || "N/A")}`, 20, 92);
    doc.text(
      `Handlungsempfehlung: ${localizeRecommendationAction(recommendation?.action || "N/A")}`,
      20,
      99,
    );

    // Fundamentals Table
    autoTable(doc, {
      startY: 115,
      head: [["Kennzahl", "Wert", "Einordnung"]],
      body: [
        [
          "Marktkapitalisierung",
          formatBigNumber(fundamentals?.market_cap, formatStockCompact),
          fundamentals?.market_cap > 100e9 ? "Sehr großes Unternehmen" : "Etabliertes Unternehmen",
        ],
        [
          "KGV",
          fundamentals?.pe_ratio?.toFixed(2) || "N/A",
          fundamentals?.pe_ratio < 20 ? "Eher günstig" : "Prämienbewertung",
        ],
        [
          "Umsatzwachstum",
          formatRatioPercent(fundamentals?.revenue_growth),
          fundamentals?.revenue_growth > 0.15 ? "Hohes Wachstum" : "Moderat",
        ],
        [
          "Gewinnmarge",
          formatRatioPercent(fundamentals?.profit_margin),
          fundamentals?.profit_margin > 0.1 ? "Effizient" : "Dünn",
        ],
      ],
      theme: "grid",
      headStyles: { fillColor: [123, 44, 191] },
    });

    const afterFundamentalsY = (doc as any).lastAutoTable?.finalY || 155;
    doc.setFontSize(16);
    doc.text("Dossier-Einordnung", 14, afterFundamentalsY + 14);
    doc.setFontSize(10);
    doc.text(
      `Qualität: ${Math.max(0, Math.min(100, qualityScore))}/100 | FCF-Rendite: ${formatPercent(fcfYield)} | Analystenpotenzial: ${formatPercent(analystUpside)}`,
      14,
      afterFundamentalsY + 21,
      { maxWidth: pageWidth - 28 },
    );

    autoTable(doc, {
      startY: afterFundamentalsY + 30,
      head: [["Szenario", "Einordnung"]],
      body: [
        [
          "Positives Szenario",
          fundamentals?.revenue_growth && fundamentals.revenue_growth > 0
            ? `Wachstum sichtbar (${formatRatioPercent(fundamentals.revenue_growth)} Umsatzwachstum) und Score-/Kursstruktur bleiben konstruktiv.`
            : "Das positive Szenario braucht eine frische Umsatz- oder Margenbestätigung.",
        ],
        [
          "Basisszenario",
          recommendation?.action
            ? `Aktueller App-Case: ${localizeRecommendationAction(recommendation.action)}. Trigger und nächster Ergebnis- oder Nachrichtenimpuls müssen zusammenpassen.`
            : "Neutrales Szenario: erst Preisreaktion und Datenbestätigung abwarten.",
        ],
        [
          "Negatives Szenario",
          dossierRisks.length
            ? dossierRisks.slice(0, 3).join(" ")
            : "Das negative Szenario entsteht bei schwacher Anschlussdynamik, negativem Ausblick oder breiter Risikoaversion.",
        ],
      ],
      theme: "grid",
      headStyles: { fillColor: [15, 118, 110] },
    });

    const afterCasesY = (doc as any).lastAutoTable?.finalY || afterFundamentalsY + 80;
    autoTable(doc, {
      startY: afterCasesY + 10,
      head: [["Katalysatoren", "Risiken / Fragen"]],
      body: [
        [
          dossierCatalysts.length ? dossierCatalysts.slice(0, 5).join("\n") : "Keine starken Katalysatoren im aktuellen Datenpaket.",
          [
            ...(dossierRisks.length ? dossierRisks.slice(0, 4) : ["Keine harten Warnsignale aus Kernkennzahlen erkannt."]),
            "",
            "Vor dem Handel prüfen:",
            ...dossierQuestions.slice(0, 4),
          ].join("\n"),
        ],
      ],
      theme: "grid",
      styles: { cellWidth: "wrap", valign: "top" },
      columnStyles: {
        0: { cellWidth: (pageWidth - 28) / 2 },
        1: { cellWidth: (pageWidth - 28) / 2 },
      },
      headStyles: { fillColor: [16, 17, 20] },
    });

    doc.save(`${data.ticker}_Research_Dossier.pdf`);
  };

  return (
    <div className="analysis-result-layout grid gap-6 xl:grid-cols-[minmax(0,1fr)_19.5rem] 2xl:grid-cols-[minmax(0,1fr)_21rem] 2xl:gap-8">
      <div className="min-w-0">
        <div className="space-y-6 pb-20">
          <div data-testid="decision-scope-research" className="rounded-[1.35rem] border border-black/8 bg-black/[0.02] px-4 py-3 text-sm text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-slate-200">
            <div className="font-extrabold uppercase tracking-[0.16em] text-slate-900 dark:text-white">Research · keine Orderfreigabe</div>
            <div className="mt-1 leading-6 text-slate-600 dark:text-slate-400">
              {data.decision_scope?.description || "Analyse- und Beobachtungsinformation; keine Order und keine Kauf- oder Verkaufsempfehlung."}
              {" "}{data.decision_scope?.required_user_action || "Quellen, Datenstand und Risiko unabhängig prüfen."}
            </div>
          </div>
          {/* Header Info */}
          <div className="surface-panel analysis-hero overflow-hidden rounded-[2rem] p-5 sm:p-7">
            <div className="mb-5 flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[var(--accent)]">
                Analyse-Dossier
              </span>
              <span className={`rounded-full px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] ${dataQuality.badgeClasses}`}>
                {realtimeConnected && !dataQuality.blocksDecision ? "Live-Kurs" : dataQuality.label}
              </span>
              {fundamentals?.sector ? (
                <span className="rounded-full border border-black/8 bg-white/70 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500">
                  {localizeSector(fundamentals.sector)}
                </span>
              ) : null}
              {!dataQuality.blocksDecision && fetchedAt ? (
                <span className="rounded-full border border-black/8 bg-white/70 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500">
                  Stand {fetchedAt}
                </span>
              ) : null}
            </div>
            {dataQuality.blocksDecision ? (
              <div className={`mb-5 flex items-start gap-3 rounded-2xl border px-4 py-3 ${dataQuality.classes}`} role="alert">
                <div className="mt-0.5 shrink-0"><AlertTriangle size={18} /></div>
                <div className="min-w-0">
                  <div className="text-sm font-extrabold">{dataQuality.title}</div>
                  <p className="mt-1 text-xs font-semibold leading-5 opacity-80">{dataQuality.detail}</p>
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-extrabold uppercase tracking-[0.14em] opacity-70">
                    <span>Quelle: {data.data_quality?.price_source || "unbekannt"}</span>
                    {fetchedAt ? <span>Stand: {fetchedAt}</span> : null}
                  </div>
                </div>
              </div>
            ) : null}
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,20rem)] lg:items-center">
              <div className="flex min-w-0 items-start gap-3 sm:items-center sm:gap-4">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[1.2rem] bg-[var(--accent)] text-xl font-bold text-white sm:h-16 sm:w-16 sm:rounded-[1.4rem] sm:text-2xl">
                  {data.ticker?.slice(0, 2)}
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-2xl text-slate-900 sm:text-3xl dark:text-white">
                    {data.company_name}
                  </h2>
                  <div className="mt-1 flex flex-wrap items-center gap-2 sm:gap-3">
                    <span className="text-slate-500">{data.ticker}</span>
                    <span className="text-gray-600">·</span>
                    <span className="text-slate-500">
                      {localizeSector(fundamentals?.sector)}
                    </span>
                  </div>
                </div>
              </div>
              <div className="analysis-card grid gap-3 rounded-[1.35rem] border border-black/8 bg-white/72 p-4">
                <button
                  onClick={exportToPDF}
                  className="flex min-h-[3.2rem] items-center justify-center gap-2 rounded-xl border border-black/8 bg-white px-4 py-3 text-sm font-bold text-slate-700 transition-all hover:bg-black/[0.03]"
                >
                  <Download size={16} /> Broker-Dossier (PDF)
                </button>
                <div className="rounded-xl border border-black/8 bg-white/70 px-4 py-3 text-left dark:border-white/10 dark:bg-white/5">
                  <div className="text-2xl font-bold text-slate-900 sm:text-3xl dark:text-white">
                    {formatStockPrice(liveQuote?.price ?? price_data?.current_price)}
                  </div>
                  <div
                    className={`whitespace-nowrap text-base sm:text-lg ${(chartStats?.changePct ?? price_data?.change_1y ?? 0) >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}
                  >
                    {formatPercent(chartStats?.changePct ?? price_data?.change_1y)} ({chartStats?.label ?? "1Y"})
                  </div>
                  <div className={`mt-1 text-[10px] font-extrabold uppercase tracking-[0.16em] ${realtimeConnected ? "text-emerald-700 dark:text-emerald-400" : "text-slate-500 dark:text-neutral-400"}`}>
                    {realtimeConnected && !dataQuality.blocksDecision ? "Live-Kurs" : dataQuality.label}
                  </div>
                </div>
                <div className="grid gap-2">
                  <button
                    onClick={() => setIsModalOpen(true)}
                    disabled={dataQuality.blocksDecision}
                    title={dataQuality.blocksDecision ? "Erst vollständige Daten laden" : undefined}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1d1d1f] px-4 py-3 text-sm font-bold text-white transition-all hover:bg-black disabled:cursor-not-allowed disabled:opacity-45 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
                  >
                    <Plus size={16} /> Portfolio hinzufügen
                  </button>
                  <button
                    onClick={toggleWatchlist}
                    disabled={watchlistBusy}
                    className={`flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-bold transition-all ${
                      isInWatchlist
                        ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/30 dark:text-emerald-400"
                        : "border-black/8 bg-white text-slate-700 hover:bg-black/[0.03] dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                    }`}
                  >
                    <Plus size={14} />
                    {isInWatchlist ? "Watchlist entfernen" : "Zur Watchlist"}
                  </button>
                  <button
                    onClick={openAlertModal}
                    disabled={dataQuality.blocksDecision}
                    title={dataQuality.blocksDecision ? "Erst vollständige Daten laden" : undefined}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-black/8 bg-white px-4 py-3 text-sm font-bold text-slate-700 transition-all hover:bg-black/[0.03] dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Alarm setzen
                  </button>
                  <button
                    onClick={onOpenChat}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-black/8 bg-white px-4 py-3 text-sm font-bold text-slate-700 transition-all hover:bg-black/[0.03] dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                  >
                    <FileText size={14} /> Dossier erklären
                  </button>
                </div>
                {alertStatus ? (
                  <div className="rounded-xl border border-black/8 bg-white/70 px-3 py-2 text-xs font-semibold text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-neutral-300">
                    {alertStatus}
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <AddHoldingModal
            isOpen={isModalOpen}
            onClose={() => setIsModalOpen(false)}
            onAdd={onAddHolding}
            portfolios={portfolios}
            initialTicker={data.ticker}
            initialPrice={price_data?.current_price}
          />

          {/* Dossier Section Filter & Quick Navigation Bar */}
          <div className="surface-panel sticky top-[4.5rem] z-30 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-black/8 bg-white/90 px-3.5 py-2.5 shadow-sm backdrop-blur-md dark:border-white/10 dark:bg-[#141416]/90">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-400 dark:text-slate-500">
                Fokus:
              </span>
              {(
                [
                  { id: "all", label: "Alle Module" },
                  { id: "chart", label: "Chart & Trading" },
                  { id: "valuation", label: "DCF & Bewertung" },
                  { id: "financials", label: "Finanzen & Qualität" },
                  { id: "insiders", label: "Insider & Smart Money" },
                  { id: "news", label: "Debatte & News" },
                ] as const
              ).map((tab) => {
                const isActive = activeSection === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveSection(tab.id)}
                    className={`h-7 rounded-lg px-2.5 text-[11px] font-bold transition-all ${
                      isActive
                        ? "bg-slate-900 text-white shadow-sm dark:bg-emerald-500/20 dark:text-emerald-300 dark:ring-1 dark:ring-emerald-500/40"
                        : "text-slate-600 hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/10"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
            {activeSection !== "all" && (
              <button
                type="button"
                onClick={() => setActiveSection("all")}
                className="text-[10px] font-bold uppercase tracking-wider text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                Filter zurücksetzen
              </button>
            )}
          </div>

          {(activeSection === "all" || activeSection === "financials") && (
          <section className="surface-panel rounded-[1.7rem] border border-black/8 p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500 dark:text-neutral-400">
                  Beratungsrahmen
                </div>
                <h3 className="mt-2 text-2xl text-slate-900 dark:text-white">
                  Passt dieses Dossier zu deinem Beratungsrahmen?
                </h3>
                <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 dark:text-neutral-300">
                  Der Check verbindet Analyse, Asset-Klasse und Risikoniveau mit deinem Profil.
                  Ergebnis ist ein Entscheidungsrahmen, keine blinde Kauf- oder Verkaufsempfehlung.
                </p>
              </div>
              <div className={`flex items-center gap-2 rounded-full border px-4 py-2 text-[11px] font-extrabold uppercase tracking-[0.16em] ${suitabilityView.classes}`}>
                {suitabilityLoading ? <ShieldAlert size={16} /> : suitabilityView.icon}
                {suitabilityLoading ? "Prüft" : suitabilityView.label}
              </div>
            </div>

            <div className="mt-5 grid gap-3 lg:grid-cols-[0.75fr_1.25fr_1fr]">
              <div className="min-w-0 overflow-hidden rounded-2xl border border-black/8 bg-white/70 p-4 dark:border-white/10 dark:bg-white/5">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500 dark:text-neutral-400">
                  Eignungsscore
                </div>
                <div className="mt-2 text-4xl font-black text-slate-950 dark:text-white">
                  {dataQuality.blocksDecision ? "--" : suitabilityLoading ? "..." : suitability?.suitability_score ?? "--"}
                </div>
                <div className="mt-1 break-words text-xs font-semibold text-slate-500 [hyphens:auto] dark:text-neutral-400">
                  {localizeAnalysisLabel(assetClass)} / Risiko {localizeAnalysisLabel(inferredRiskLevel)}
                </div>
              </div>

              <div className="min-w-0 overflow-hidden rounded-2xl border border-black/8 bg-white/70 p-4">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500">
                  Warum
                </div>
                <div className="mt-3 space-y-2">
                  {suitabilityReasons.map((reason, index) => (
                    <div key={`${reason}-${index}`} className="break-words text-sm font-semibold leading-6 text-slate-700 [hyphens:auto]">
                      {normalizeGermanDisplayText(reason)}
                    </div>
                  ))}
                </div>
              </div>

              <div className="min-w-0 overflow-hidden rounded-2xl border border-black/8 bg-white/70 p-4">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500">
                  Nächster Schritt
                </div>
                <div className="mt-3 space-y-2">
                  {(suitabilitySteps.length ? suitabilitySteps : ["Trigger, Positionsgröße und Invalidierung vor Umsetzung prüfen."]).map((step, index) => (
                    <div key={`${step}-${index}`} className="break-words text-sm font-semibold leading-6 text-slate-700 [hyphens:auto]">
                      {normalizeGermanDisplayText(step)}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {suitability?.profile_limits ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {[
                  `Risiko: ${localizeAnalysisLabel(suitability.profile_limits.risk_tolerance || "offen")}`,
                  `Verlust: ${localizeAnalysisLabel(suitability.profile_limits.loss_capacity || "offen")}`,
                  `Erfahrung: ${localizeAnalysisLabel(suitability.profile_limits.experience_level || "offen")}`,
                  `Max. Position: ${suitability.profile_limits.max_single_position_pct ?? "--"}%`,
                ].map((item) => (
                  <span
                    key={item}
                    className="rounded-full border border-black/8 bg-white/70 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500"
                  >
                    {item}
                  </span>
                ))}
              </div>
            ) : null}
          </section>
          )}

          {alertModalOpen ? (
            <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 px-4 backdrop-blur-md dark:bg-black/65" role="presentation">
              <div ref={alertDialogRef} role="dialog" aria-modal="true" aria-labelledby="price-alert-title" tabIndex={-1} className="surface-panel w-full max-w-md rounded-[1.6rem] border border-black/8 p-6 dark:border-white/10 dark:bg-[#1c1c1e]">
                <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500 dark:text-slate-400">
                  Kursalarm
                </div>
                <h3 id="price-alert-title" className="mt-2 text-2xl text-slate-900 dark:text-white">{data.ticker} Kursalarm setzen</h3>
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  <button
                    onClick={() => setAlertDirection("above")}
                    aria-pressed={alertDirection === "above"}
                    className={`rounded-xl border px-4 py-3 text-sm font-bold transition-colors ${
                      alertDirection === "above"
                        ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/30 dark:text-emerald-400"
                        : "border-black/8 bg-white text-slate-600 transition-colors hover:bg-black/5 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10"
                    }`}
                  >
                    Oberhalb
                  </button>
                  <button
                    onClick={() => setAlertDirection("below")}
                    aria-pressed={alertDirection === "below"}
                    className={`rounded-xl border px-4 py-3 text-sm font-bold transition-colors ${
                      alertDirection === "below"
                        ? "border-red-500/20 bg-red-500/10 text-red-700 dark:border-red-500/30 dark:text-red-400"
                        : "border-black/8 bg-white text-slate-600 transition-colors hover:bg-black/5 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10"
                    }`}
                  >
                    Unterhalb
                  </button>
                </div>
                <div className="mt-4">
                  <label className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
                    Zielkurs
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={alertTarget}
                    onChange={(e) => setAlertTarget(e.target.value)}
                    className="mt-2 w-full rounded-xl border border-black/8 bg-white px-4 py-3 text-sm font-semibold text-slate-900 dark:border-white/10 dark:bg-white/5 dark:text-white"
                  />
                </div>
                <div className="mt-5 flex justify-end gap-3">
                  <button
                    onClick={() => setAlertModalOpen(false)}
                    className="rounded-xl border border-black/8 bg-white px-4 py-2.5 text-xs font-extrabold uppercase tracking-[0.14em] text-slate-700 transition-colors hover:bg-black/5 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                  >
                    Abbrechen
                  </button>
                  <button
                    onClick={createPriceAlert}
                    disabled={alertBusy}
                    className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-xs font-extrabold uppercase tracking-[0.14em] text-white disabled:opacity-50"
                  >
                    {alertBusy ? "Speichert..." : "Alarm speichern"}
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {/* In 10 Sekunden verstehen: 3-Ampel-Kurzcheck & Klartext-Fazit */}
          {(() => {
            const rsiVal = Number(data.technical_indicators?.rsi ?? data.analysis?.technical?.rsi);
            const hasRsi = Number.isFinite(rsiVal);
            const volAnnual = Number(data.volatility?.volatility_annual);
            const hasVol = Number.isFinite(volAnnual);
            const redFlagsCount = Array.isArray(data.risk_audit?.red_flags) ? data.risk_audit.red_flags.length : 0;
            const dcfUpside = Number(data.dcf_valuation?.upside_pct);
            const peVal = Number(fundamentals?.pe_ratio);
            const valStr = String(valuation || "").toLowerCase();

            // 1. Trend-Ampel
            const trendState: "green" | "amber" | "red" =
              technicalScore >= 60 ? "green" : technicalScore <= 40 ? "red" : "amber";
            const trendLabel =
              trendState === "green"
                ? "Aufwärtstrend"
                : trendState === "red"
                  ? "Abwärtstrend"
                  : "Seitwärts / Unklar";
            const trendHint = hasRsi
              ? rsiVal >= 70
                ? `RSI ${rsiVal.toFixed(0)} (kurzfristig heiß)`
                : rsiVal <= 30
                  ? `RSI ${rsiVal.toFixed(0)} (stark überverkauft)`
                  : `RSI ${rsiVal.toFixed(0)} (gesund)`
              : `Technik-Score ${technicalScore}/100`;

            // 2. Bewertungs-Ampel
            const valuationState: "green" | "amber" | "red" =
              valStr.includes("undervalued") || valStr.includes("günstig") || (Number.isFinite(dcfUpside) && dcfUpside >= 12)
                ? "green"
                : valStr.includes("overvalued") || valStr.includes("teuer") || (Number.isFinite(dcfUpside) && dcfUpside <= -15) || (Number.isFinite(peVal) && peVal > 45)
                  ? "red"
                  : "amber";
            const valuationLabel =
              valuationState === "green"
                ? "Günstig"
                : valuationState === "red"
                  ? "Teuer / Ambitioniert"
                  : "Fair bewertet";
            const valuationHint = Number.isFinite(dcfUpside)
              ? `Fair-Value ${dcfUpside >= 0 ? "+" : ""}${dcfUpside.toFixed(0)} %`
              : Number.isFinite(peVal) && peVal > 0
                ? `KGV ${peVal.toFixed(1)}`
                : localizeAnalysisLabel(valuation || "Neutral");

            // 3. Risiko-Ampel
            const riskState: "green" | "amber" | "red" =
              redFlagsCount >= 3 || (hasVol && volAnnual >= 45)
                ? "red"
                : redFlagsCount === 0 && (!hasVol || volAnnual <= 24)
                  ? "green"
                  : "amber";
            const riskLabel =
              riskState === "green" ? "Niedrig" : riskState === "red" ? "Hoch" : "Mittel";
            const riskHint = hasVol
              ? `Schwankung ${volAnnual.toFixed(0)} % p.a. · ${redFlagsCount} Warnung${redFlagsCount === 1 ? "" : "en"}`
              : `${redFlagsCount} Risikohinweis${redFlagsCount === 1 ? "" : "e"}`;

            // 1-Satz Klartext-Fazit
            const summarySentence =
              trendState === "green" && hasRsi && rsiVal >= 70
                ? `Der Trend von ${data.ticker} ist stark, aber kurzfristig heiß gelaufen (RSI ${rsiVal.toFixed(0)}) — besser auf einen kleinen Rücksetzer warten statt hinterherzuspringen.`
                : trendState === "green" && valuationState !== "red" && riskState !== "red"
                  ? `${data.ticker} zeigt einen sauberen Aufwärtstrend bei ${valuationLabel.toLowerCase()}er Bewertung und ${riskLabel.toLowerCase()}em Risiko — solides Umfeld für geplante Einstiege mit Stop-Loss.`
                  : trendState === "green" && valuationState === "red"
                    ? `${data.ticker} läuft stark im Aufwärtstrend, ist aber bereits teuer bewertet — nur mit engem Stop-Loss oder kleinerer Positionsgröße handeln.`
                    : trendState === "red" && valuationState === "green"
                      ? `${data.ticker} wirkt fundamental günstig, steckt aber noch im Abwärtstrend — erst auf eine Bodenbildung warten, nicht ins fallende Messer greifen.`
                      : trendState === "red"
                        ? `${data.ticker} befindet sich im Abwärtstrend mit ${riskLabel.toLowerCase()}em Risiko — aktuell eher beobachten oder nur für erfahrene Short-Setups geeignet.`
                        : `${data.ticker} bewegt sich seitwärts (${valuationLabel.toLowerCase()}, Risiko ${riskLabel.toLowerCase()}) — ideal für einen Kursalarm an Ausbruchs- oder Unterstützungsmarken.`;

            const dotClass = (s: "green" | "amber" | "red") =>
              s === "green"
                ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                : s === "red"
                  ? "bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.65)]"
                  : "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.65)]";

            const cardClass = (s: "green" | "amber" | "red") =>
              s === "green"
                ? "border-emerald-500/20 bg-emerald-500/8 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
                : s === "red"
                  ? "border-red-500/20 bg-red-500/8 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
                  : "border-amber-500/20 bg-amber-500/8 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200";

            return (
              <section className="surface-panel rounded-[1.6rem] border border-blue-500/20 p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles size={15} className="text-blue-500" />
                    <span className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-blue-600 dark:text-blue-400">
                      In 10 Sekunden verstehen
                    </span>
                  </div>
                  {onToggleCompactMode ? (
                    <button
                      type="button"
                      onClick={onToggleCompactMode}
                      className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white/80 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-slate-700 transition-colors hover:bg-black/5 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                    >
                      <Layers size={12} />
                      {compactMode ? "Kompakt-Ansicht · Profi-Module öffnen" : "Profi-Ansicht · Auf Kompakt kürzen"}
                    </button>
                  ) : null}
                </div>

                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <div className={`rounded-2xl border px-4 py-3 ${cardClass(trendState)}`}>
                    <div className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.16em] opacity-75">
                      <span className={`h-2.5 w-2.5 rounded-full ${dotClass(trendState)}`} />
                      <span>1. Trend</span>
                      <InfoTooltip term="RSI" />
                    </div>
                    <div className="mt-1.5 text-base font-black">{trendLabel}</div>
                    <div className="mt-0.5 text-xs font-semibold opacity-80">{trendHint}</div>
                  </div>

                  <div className={`rounded-2xl border px-4 py-3 ${cardClass(valuationState)}`}>
                    <div className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.16em] opacity-75">
                      <span className={`h-2.5 w-2.5 rounded-full ${dotClass(valuationState)}`} />
                      <span>2. Bewertung</span>
                    </div>
                    <div className="mt-1.5 text-base font-black">{valuationLabel}</div>
                    <div className="mt-0.5 text-xs font-semibold opacity-80">{valuationHint}</div>
                  </div>

                  <div className={`rounded-2xl border px-4 py-3 ${cardClass(riskState)}`}>
                    <div className="flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.16em] opacity-75">
                      <span className={`h-2.5 w-2.5 rounded-full ${dotClass(riskState)}`} />
                      <span>3. Risiko</span>
                      <InfoTooltip term="DRAWDOWN" />
                    </div>
                    <div className="mt-1.5 text-base font-black">{riskLabel}</div>
                    <div className="mt-0.5 text-xs font-semibold opacity-80">{riskHint}</div>
                  </div>
                </div>

                <div className="mt-3.5 rounded-xl border border-black/6 bg-slate-50/90 px-4 py-3 text-sm font-semibold leading-relaxed text-slate-800 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100">
                  <span className="mr-1.5 text-xs font-black uppercase tracking-wider text-blue-600 dark:text-blue-400">
                    Klartext-Fazit:
                  </span>
                  {summarySentence}
                </div>
              </section>
            );
          })()}

          {/* Risk Audit */}
          {(activeSection === "all" || activeSection === "financials") && data.risk_audit && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div
                className={`rounded-2xl border p-6 transition-all ${data.risk_audit.red_flags.length > 0 ? "bg-red-500/5 border-red-500/20 shadow-lg shadow-red-500/5" : "bg-emerald-500/5 border-emerald-500/20"}`}
              >
                <h3 className="mb-4 flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-red-700">
                  <Plus size={14} className="rotate-45" /> Risiko-Audit
                </h3>
                {data.risk_audit.red_flags.length > 0 ? (
                  <div className="space-y-3">
                    {data.risk_audit.red_flags.map((flag: any, i: number) => (
                      <div
                        key={i}
                        className="text-sm font-medium text-slate-700"
                      >
                        - {flag.flag}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-sm font-bold text-emerald-700">
                    Keine kritischen Warnsignale gefunden.
                  </div>
                )}
              </div>
              <div className="rounded-2xl border border-black/8 bg-black/[0.02] p-6 shadow-sm dark:border-white/10 dark:bg-white/5">
                <h3 className="mb-4 flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-slate-700 dark:text-slate-300">
                  <Plus size={14} /> Stärken
                </h3>
                <div className="space-y-3 text-sm font-medium text-slate-700 dark:text-slate-300">
                  {data.risk_audit.positive_signals?.map(
                    (s: any, i: number) => (
                      <div key={i}>+ {s.signal}</div>
                    ),
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Price Chart */}
          {(activeSection === "all" || activeSection === "chart") && (
            <>
              <PriceChart ticker={data.ticker} onStatsUpdate={handleStatsUpdate} />
              <ScalableOrderTicket
                ticker={data.ticker}
                companyName={data.company_name}
                currentPriceUsd={liveQuote?.price ?? price_data?.current_price}
                sourceCurrency={sourceCurrency}
                scoreValue={scoreValue}
                technicalScore={technicalScore}
                volumeRatio={
                  data.technical_indicators?.volume_ratio ??
                  data.analysis?.technical?.volume_ratio ??
                  price_data?.volume_ratio ??
                  null
                }
                daysToEarnings={
                  typeof data.earnings_catalyst?.days_until === "number"
                    ? data.earnings_catalyst.days_until
                    : typeof data.upcoming_earnings?.days_until === "number"
                      ? data.upcoming_earnings.days_until
                      : null
                }
                change1w={price_data?.change_1w}
                rsi={data.technical_indicators?.rsi ?? data.analysis?.technical?.rsi ?? null}
                volatilityAnnual={data.volatility?.volatility_annual}
                externalPreset={ticketPreset}
                portfolios={portfolios}
                onAddToPortfolio={onAddHolding}
              />
              {!compactMode && (
                <StrategyBacktester ticker={data.ticker} onApplyToTicket={setTicketPreset} />
              )}
            </>
          )}

          {/* Bull vs. Bear Debate Engine */}
          {!compactMode && (activeSection === "all" || activeSection === "news") && data.bull_bear_debate && (
            <BullBearDebate
              debate={data.bull_bear_debate}
              ticker={data.ticker}
              companyName={data.company_name}
            />
          )}

          {/* Interactive DCF & Fair-Value Rechner */}
          {!compactMode && (activeSection === "all" || activeSection === "valuation") && data.dcf_valuation && (
            <DCFValuationModel
              initialData={data.dcf_valuation}
              ticker={data.ticker}
              companyName={data.company_name}
              currentPrice={data.price_data?.current_price}
              currency={data.price_data?.currency}
            />
          )}

          {/* Insider & Superinvestor Radar */}
          {!compactMode && (activeSection === "all" || activeSection === "insiders") && data.insider_radar && (
            <InsiderSuperinvestorRadar
              data={data.insider_radar}
              ticker={data.ticker}
              companyName={data.company_name}
              currency={data.price_data?.currency}
            />
          )}

          {/* Options & Stillhalter-Strategie Scanner */}
          {!compactMode && (activeSection === "all" || activeSection === "chart") && (
            <OptionsIncomeScanner
              ticker={data.ticker}
              currentPrice={data.price_data?.current_price}
              currency={data.price_data?.currency}
              defaultIvPct={data.volatility?.volatility_annual}
            />
          )}

          {compactMode && onToggleCompactMode && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-blue-500/35 bg-blue-500/5 px-5 py-4">
              <div>
                <div className="text-xs font-extrabold uppercase tracking-[0.14em] text-blue-600 dark:text-blue-400">
                  Kompakt-Modus aktiv
                </div>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                  Backtester, Bull/Bear-Debatte, DCF-Rechner, Insider-Radar und Options-Scanner sind ausgeblendet, damit du dich auf Chart & Order-Ticket konzentrieren kannst.
                </p>
              </div>
              <button
                type="button"
                onClick={onToggleCompactMode}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-blue-700"
              >
                Alle Profi-Module anzeigen
              </button>
            </div>
          )}

          {(activeSection === "all" || activeSection === "valuation") && (
          <section className="surface-panel rounded-[2rem] p-5 sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500 dark:text-neutral-400">
                  Dossier-Einordnung
                </div>
                <h3 className="mt-2 text-3xl text-slate-900 dark:text-white">
                  Was für diese Aktie wirklich wichtig ist
                </h3>
                <p className="mobile-dossier-copy mt-2 max-w-3xl text-sm leading-7 text-slate-600 dark:text-neutral-300">
                  Kompakte Investment-Story aus Fundamentaldaten, Quartalsergebnissen, Bewertung, Analysten, Nachrichten und Risiko.
                  Keine Kaufempfehlung, sondern ein besserer Entscheidungsrahmen.
                </p>
              </div>
              <div className={`rounded-full border px-4 py-2 text-[11px] font-extrabold uppercase tracking-[0.16em] ${scoreTone(qualityScore)}`}>
                Qualität {Math.max(0, Math.min(100, qualityScore))}/100
              </div>
            </div>

            <div className="mt-6 space-y-4">
              <div className="grid gap-4 md:grid-cols-3">
                <div className="min-w-0 overflow-hidden rounded-[1.5rem] border border-emerald-500/16 bg-emerald-500/8 p-4 dark:border-emerald-500/30 dark:bg-emerald-500/10">
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-700 dark:text-emerald-400">
                    Positives Szenario
                  </div>
                  <p className="mt-3 break-words text-sm leading-6 text-slate-700 [hyphens:auto] dark:text-neutral-300">
                    {fundamentals?.revenue_growth && fundamentals.revenue_growth > 0
                      ? `Wachstum bleibt sichtbar (${formatRatioPercent(fundamentals.revenue_growth)} Umsatzwachstum), zudem spricht die positive Kurs- und Score-Struktur für selektive Stärke.`
                      : "Das positive Szenario braucht eine frische Umsatz- oder Margenbestätigung, sonst bleibt das Setup nur taktisch."}
                  </p>
                </div>
                <div className="min-w-0 overflow-hidden rounded-[1.5rem] border border-amber-500/16 bg-amber-500/8 p-4 dark:border-amber-500/30 dark:bg-amber-500/10">
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-amber-700 dark:text-amber-400">
                    Basisszenario
                  </div>
                  <p className="mt-3 break-words text-sm leading-6 text-slate-700 [hyphens:auto] dark:text-neutral-300">
                    {recommendation?.action
                      ? `Aktueller App-Case: ${localizeRecommendationAction(recommendation.action)}. Entscheidend ist, ob Trigger und nächster Ergebnis- oder Nachrichtenimpuls zusammenpassen.`
                      : "Neutrales Szenario: erst Preisreaktion und Datenbestätigung abwarten."}
                  </p>
                </div>
                <div className="min-w-0 overflow-hidden rounded-[1.5rem] border border-red-500/16 bg-red-500/8 p-4 dark:border-red-500/30 dark:bg-red-500/10">
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-red-700 dark:text-red-400">
                    Negatives Szenario
                  </div>
                  <p className="mt-3 break-words text-sm leading-6 text-slate-700 [hyphens:auto] dark:text-neutral-300">
                    {dossierRisks.length
                      ? dossierRisks.slice(0, 2).join(" ")
                      : "Das negative Szenario entsteht vor allem bei schwacher Anschlussdynamik, negativem Ausblick oder breiter Risikoaversion."}
                  </p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <MetricCard label="Revenue Growth" value={formatRatioPercent(fundamentals?.revenue_growth)} trend={(fundamentals?.revenue_growth || 0) >= 0 ? "up" : "down"} />
                <MetricCard label="FCF Yield" value={formatPercent(fcfYield)} trend={(fcfYield || 0) >= 0 ? "up" : "down"} />
                <MetricCard label="Analyst Upside" value={formatPercent(analystUpside)} trend={(analystUpside || 0) >= 0 ? "up" : "down"} />
                <MetricCard label="Net Debt" value={formatBigNumber(netDebt, formatStockCompact)} />
              </div>
            </div>

            <div className="mt-6 grid gap-4 lg:grid-cols-3">
              <div className="min-w-0 overflow-hidden rounded-[1.5rem] border border-black/8 bg-white/74 p-4">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500">
                  Katalysatoren
                </div>
                <div className="mt-3 space-y-2">
                  {dossierCatalysts.length ? dossierCatalysts.slice(0, 5).map((item: any, index: number) => (
                    <div key={`${item}-${index}`} className="break-words rounded-xl bg-black/[0.025] px-3 py-2 text-sm leading-6 text-slate-700 [hyphens:auto]">
                      {item}
                    </div>
                  )) : (
                    <div className="text-sm text-slate-500">Keine starken Katalysatoren im aktuellen Datenpaket.</div>
                  )}
                </div>
              </div>
              <div className="min-w-0 overflow-hidden rounded-[1.5rem] border border-black/8 bg-white/74 p-4">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500">
                  Risiken / Warnsignale
                </div>
                <div className="mt-3 space-y-2">
                  {dossierRisks.length ? dossierRisks.slice(0, 5).map((item: any, index: number) => (
                    <div key={`${item}-${index}`} className="break-words rounded-xl bg-red-500/7 px-3 py-2 text-sm leading-6 text-slate-700 [hyphens:auto]">
                      {item}
                    </div>
                  )) : (
                    <div className="text-sm text-slate-500">Keine harten Warnsignale aus den Kernkennzahlen erkannt.</div>
                  )}
                </div>
              </div>
              <div className="min-w-0 overflow-hidden rounded-[1.5rem] border border-black/8 bg-white/74 p-4">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500">
                  Fragen vor Handel / Kauf
                </div>
                <div className="mt-3 space-y-2">
                  {dossierQuestions.map((item) => (
                    <div key={item} className="break-words rounded-xl bg-[var(--accent-soft)] px-3 py-2 text-sm leading-6 text-slate-700 [hyphens:auto]">
                      {item}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
          )}

          {/* ETF Analysis Section */}
          {(activeSection === "all" || activeSection === "valuation") && data.etf_analysis && (
            <ETFComparison
              analysis={data.etf_analysis}
              onSelectTicker={onSelectTicker}
            />
          )}

          {/* Metrics Grid */}
          {(activeSection === "all" || activeSection === "valuation" || activeSection === "financials") && (
          <div className="analysis-secondary-grid grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
            <MetricCard
              label="Market Cap"
              value={formatBigNumber(fundamentals?.market_cap, formatStockCompact)}
              info="Börsenwert"
            />
            <MetricCard
              label="P/E Ratio"
              value={fundamentals?.pe_ratio?.toFixed(2)}
              trend={fundamentals?.pe_ratio < 20 ? "up" : "down"}
            />
            <MetricCard
              label="Rev Growth"
              value={formatRatioPercent(fundamentals?.revenue_growth)}
              trend="up"
            />
            <MetricCard
              label="Margin"
              value={formatRatioPercent(fundamentals?.profit_margin)}
              trend="up"
            />
          </div>
          )}

          {(activeSection === "all" || activeSection === "financials") && earningsHistory.length > 0 && (
            <section className="surface-panel rounded-[1.6rem] p-5">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
                    Quartalsergebnis zur Erwartung
                  </div>
                  <h3 className="mt-2 text-2xl font-black text-slate-900">
                    Ergebnis, Schätzung und Abweichung
                  </h3>
                </div>
                <div
                  className={`rounded-full border px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] ${
                    latestEarnings?.status === "beat"
                      ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/30 dark:text-emerald-400"
                      : latestEarnings?.status === "miss"
                        ? "border-red-500/20 bg-red-500/10 text-red-700 dark:border-red-500/30 dark:text-red-400"
                        : "border-amber-500/20 bg-amber-500/10 text-amber-700 dark:border-amber-500/30 dark:text-amber-400"
                  }`}
                >
                  {localizeAnalysisLabel(latestEarnings?.status || "inline")}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <MetricCard
                  label="Reported EPS"
                  value={latestEarnings?.reported_eps != null ? latestEarnings.reported_eps.toFixed(2) : "N/A"}
                  info={latestEarnings?.period}
                />
                <MetricCard
                  label="EPS Estimate"
                  value={latestEarnings?.eps_estimate != null ? latestEarnings.eps_estimate.toFixed(2) : "N/A"}
                />
                <MetricCard
                  label="EPS Surprise"
                  value={formatPercent(latestEarnings?.eps_surprise_pct)}
                  trend={(latestEarnings?.eps_surprise_pct || 0) >= 0 ? "up" : "down"}
                />
                <MetricCard
                  label="4Q Pattern"
                  value={`${earningsHistory.slice(0, 4).filter((item: any) => item.status === "beat").length} Beat / ${earningsHistory.slice(0, 4).filter((item: any) => item.status === "miss").length} Miss`}
                />
                <MetricCard
                  label="Revenue YoY"
                  value={formatRatioPercent(quarterlyRevenueYoY)}
                  trend={(quarterlyRevenueYoY || 0) >= 0 ? "up" : "down"}
                />
                <MetricCard
                  label="Forward EPS"
                  value={fundamentals?.forward_eps != null ? fundamentals.forward_eps.toFixed(2) : "N/A"}
                />
                <div className="surface-panel rounded-xl p-5">
                  <div className="mb-2 text-[10px] font-bold uppercase tracking-widest text-slate-500">
                    Ausblick
                  </div>
                  <div className="text-sm font-bold text-slate-900">
                    {localizeAnalysisText(guidanceSignal?.label || "No signal")}
                  </div>
                  {guidanceSignal?.sentiment === "positive" ? (
                    <div className="mt-2 text-[10px] font-bold text-emerald-700">↑ konstruktiv</div>
                  ) : guidanceSignal?.sentiment === "negative" ? (
                    <div className="mt-2 text-[10px] font-bold text-red-700">↓ Vorsicht</div>
                  ) : null}
                </div>
              </div>

              <div className="mt-4 rounded-[1.2rem] border border-black/8 bg-white/72 p-4 text-sm leading-7 text-slate-600">
                {guidanceSignal?.summary
                  ? localizeAnalysisText(guidanceSignal.summary)
                  : "Kein klares Ausblickssignal aus den jüngsten Nachrichtenquellen. Deshalb EPS immer zusammen mit Umsatztrend und Preisreaktion lesen."}
              </div>
            </section>
          )}

          {(activeSection === "all" || activeSection === "financials") && businessQualityChecks.length > 0 && (
            <section className="surface-panel rounded-[1.6rem] p-5">
              <div className="mb-4">
                <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500 dark:text-neutral-400">
                  Qualitätsprüfung des Geschäfts
                </div>
                <h3 className="mt-2 text-2xl font-black text-slate-900 dark:text-white">
                  Umsatz, Ergebnisse, Dividende und Cashflow auf einen Blick
                </h3>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {businessQualityChecks.map((check: any) => {
                  const status = String(check.status || "").toLowerCase();
                  const tone =
                    ["met", "beat", "solid"].includes(status)
                      ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-800 dark:border-emerald-500/30 dark:text-emerald-400"
                      : ["missed", "miss", "risk"].includes(status)
                        ? "border-red-500/20 bg-red-500/10 text-red-800 dark:border-red-500/30 dark:text-red-400"
                        : "border-amber-500/20 bg-amber-500/10 text-amber-800 dark:border-amber-500/30 dark:text-amber-400";
                  return (
                    <div key={check.label} className={`min-w-0 overflow-hidden rounded-[1.2rem] border p-4 ${tone}`}>
                      <div className="break-words text-[10px] font-extrabold uppercase tracking-[0.16em] opacity-75 [hyphens:auto]">
                        {localizeAnalysisText(check.label)}
                      </div>
                      <div className="mt-2 break-words text-xl font-black">
                        {localizeAnalysisText(check.value || "n/a")}
                      </div>
                      <div className="mt-2 text-xs font-bold uppercase tracking-[0.14em]">
                        {localizeAnalysisLabel(check.status || "unknown")}
                      </div>
                      <p className="mt-2 break-words text-sm leading-6 opacity-80 [hyphens:auto]">{localizeAnalysisText(check.detail)}</p>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {(activeSection === "all" || activeSection === "financials") && annualFinancials.length > 0 && (
            <section className="surface-panel rounded-[1.6rem] p-5">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500 dark:text-neutral-400">
                    Bilanz- und Cashflow-Analyse
                  </div>
                  <h3 className="mt-2 text-2xl font-black text-slate-900 dark:text-white">
                    Umsatz, Margen und Cashflow
                  </h3>
                </div>
                <div className="rounded-full border border-black/8 bg-white/70 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-neutral-400">
                  {financialStatements?.coverage?.annual_periods || annualFinancials.length} Jahresperioden
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
                <MetricCard
                  label="Umsatz"
                  value={formatBigNumber(latestAnnual?.revenue, formatStockCompact)}
                  info={latestAnnual?.period}
                />
                <MetricCard
                  label="Umsatz YoY"
                  value={formatRatioPercent(financialTrends?.revenue_yoy)}
                  trend={(financialTrends?.revenue_yoy || 0) >= 0 ? "up" : "down"}
                />
                <MetricCard
                  label="Umsatz CAGR"
                  value={formatRatioPercent(financialTrends?.revenue_cagr)}
                  trend={(financialTrends?.revenue_cagr || 0) >= 0 ? "up" : "down"}
                />
                <MetricCard
                  label="Quartal YoY"
                  value={formatRatioPercent(financialTrends?.quarterly_revenue_yoy)}
                  trend={(financialTrends?.quarterly_revenue_yoy || 0) >= 0 ? "up" : "down"}
                />
                <MetricCard
                  label="FCF-Marge"
                  value={formatRatioPercent(latestAnnual?.fcf_margin)}
                  trend={(latestAnnual?.fcf_margin || 0) >= 0 ? "up" : "down"}
                />
                <MetricCard
                  label="Op. Marge"
                  value={formatRatioPercent(latestAnnual?.operating_margin)}
                  trend={(latestAnnual?.operating_margin || 0) >= 0 ? "up" : "down"}
                />
              </div>

              <div className="mt-5 overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-xs sm:min-w-[760px] sm:text-sm">
                  <thead>
                    <tr className="border-b border-black/8 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:border-white/10 dark:text-neutral-400">
                      <th className="py-2 pr-4">Periode</th>
                      <th className="py-2 pr-4">Umsatz</th>
                      <th className="py-2 pr-4">Bruttomarge</th>
                      <th className="py-2 pr-4">Op. Marge</th>
                      <th className="py-2 pr-4">Nettoergebnis</th>
                      <th className="py-2 pr-4">Free Cashflow</th>
                      <th className="py-2 pr-4">Nettoverschuldung</th>
                    </tr>
                  </thead>
                  <tbody>
                    {annualFinancials.slice(0, 5).map((row: any) => (
                      <tr key={row.period} className="border-b border-black/5 text-slate-700 dark:border-white/5 dark:text-neutral-300">
                        <td className="py-3 pr-4 font-bold text-slate-900 dark:text-white">{row.period}</td>
                        <td className="py-3 pr-4 font-mono">{formatBigNumber(row.revenue, formatStockCompact)}</td>
                        <td className="py-3 pr-4 font-mono">{formatRatioPercent(row.gross_margin)}</td>
                        <td className="py-3 pr-4 font-mono">{formatRatioPercent(row.operating_margin)}</td>
                        <td className="py-3 pr-4 font-mono">{formatBigNumber(row.net_income, formatStockCompact)}</td>
                        <td className="py-3 pr-4 font-mono">{formatBigNumber(row.free_cashflow, formatStockCompact)}</td>
                        <td className="py-3 pr-4 font-mono">{formatBigNumber(row.net_debt, formatStockCompact)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Specialized Analysis (Potential & Rebound) */}
          {(activeSection === "all" || activeSection === "insiders" || activeSection === "chart") && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {data.potential && (
              <div className="glass-card rounded-2xl border-t-4 border-emerald-600/40 p-6">
                <h3 className="text-xl font-bold mb-4 flex items-center gap-2">
                  <span className="text-[var(--accent)]">Potential</span> Growth Potential
                </h3>
                <div className="space-y-4">
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-slate-500">Potential Score</span>
                    <span className="font-bold text-emerald-700">
                      {data.potential.score.toFixed(0)}/100
                    </span>
                  </div>
                  <p className="text-sm italic text-slate-600">
                    "{data.potential.summary}"
                  </p>
                </div>
              </div>
            )}
            {data.rebound && data.rebound.score > 0 && (
              <div className="glass-card rounded-2xl border-t-4 border-amber-600/40 p-6">
                <h3 className="text-xl font-bold mb-4 flex items-center gap-2">
                  <span className="text-amber-700">Rebound</span> Rebound Setup
                </h3>
                <div className="space-y-4">
                  <div className="flex justify-between items-center text-sm">
                    <span className="text-slate-500">Recovery Signal</span>
                    <span className="font-bold text-amber-700">
                      {data.rebound.score.toFixed(0)}/100
                    </span>
                  </div>
                  <p className="text-sm italic text-slate-600">
                    "{data.rebound.summary}"
                  </p>
                </div>
              </div>
            )}
          </div>
          )}

          {/* Detailed Analysis Blocks */}
          {(activeSection === "all" || activeSection === "financials") && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {Object.entries(analysis).map(([key, section]: [string, any]) => (
              <div
                key={key}
                className="glass-card rounded-2xl p-6 transition-transform hover:scale-[1.01]"
              >
                <div className="flex justify-between items-center mb-4">
                  <h3 className="text-lg font-bold">{localizeAnalysisLabel(section.category)}</h3>
                  <span
                    className={`rounded-md px-2 py-1 text-xs font-bold ${section.score > 20 ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : section.score < -20 ? "bg-red-500/10 text-red-700 dark:text-red-400" : "bg-amber-500/10 text-amber-700 dark:text-amber-400"}`}
                  >
                    {section.score.toFixed(0)}
                  </span>
                </div>
                <p className="mb-4 h-10 line-clamp-2 text-sm text-slate-500">
                  {localizeAnalysisText(section.summary)}
                </p>
                <div className="space-y-3">
                  {section.findings
                    ?.slice(0, 3)
                    .map((finding: any, idx: number) => (
                      <div
                        key={idx}
                        className="flex justify-between items-center text-xs"
                      >
                        <span className="text-slate-500">{localizeAnalysisLabel(finding.metric)}</span>
                        <span
                          className={`font-medium ${finding.rating?.includes("positive") ? "text-emerald-700" : finding.rating?.includes("negative") ? "text-red-700" : "text-slate-600"}`}
                        >
                          {formatFindingValue(finding.value)}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            ))}
          </div>
          )}

          {/* Performance Grid */}
          {(activeSection === "all" || activeSection === "chart") && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              { label: "1 Woche", value: price_data?.change_1w },
              { label: "1 Monat", value: price_data?.change_1m },
              { label: "6 Monate", value: price_data?.change_6m },
              { label: "1 Jahr", value: price_data?.change_1y },
            ].map((item) => (
              <div
                key={item.label}
                className="surface-panel rounded-xl p-4"
              >
                <div className="text-slate-500 text-[10px] font-bold uppercase tracking-widest mb-1">
                  {item.label}
                </div>
                <div
                  className={`text-xl font-mono font-bold ${(item.value || 0) >= 0 ? "text-emerald-700" : "text-red-700"}`}
                >
                  {formatPercent(item.value)}
                </div>
              </div>
            ))}
          </div>
          )}

          {(activeSection === "all" || activeSection === "news") && (
            <NewsFeed news={news} />
          )}

          <div className="surface-panel rounded-xl p-6">
            <p className="text-slate-500 text-sm text-center">
              Die Analyse dient nur zu Informationszwecken und stellt keine
              Anlageberatung dar.
            </p>
          </div>
        </div>
      </div>

      <aside className="analysis-side-panel min-w-0 xl:sticky xl:top-[7.25rem] xl:w-full xl:max-w-[21rem] xl:self-start xl:justify-self-end">
        <div className="surface-panel rounded-[2.2rem] p-6 sm:p-7">
          <div className="mb-8 flex items-center gap-4 text-slate-900 dark:text-white">
            <div className="flex h-14 w-14 items-center justify-center rounded-[1.35rem] bg-[#1d1d1f] text-white shadow-[0_8px_24px_rgba(0,0,0,0.14)] dark:bg-white dark:text-black">
              <svg
                className="h-7 w-7"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 15.5 8.5 11l3.2 3.2L20 6" />
                <path d="M16 6h4v4" />
                <path d="M5 19h14" opacity="0.55" />
              </svg>
            </div>
            <div>
              <h3 className="text-xl font-bold leading-none tracking-tight text-slate-900 dark:text-white">
                Broker Freund
              </h3>
              <div className="mt-2 flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">
                  Live | Marktbriefing
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div className="relative overflow-hidden rounded-2xl border border-black/8 bg-white/80 p-5 text-center dark:border-white/10 dark:bg-white/5">
              {(() => {
                const clamped = dataQuality.blocksDecision ? 0 : Math.max(0, Math.min(100, scoreValue));
                const radius = 50;
                const circumference = 2 * Math.PI * radius;
                const dashOffset = circumference * (1 - clamped / 100);
                const strokeColor =
                  dataQuality.blocksDecision
                    ? "#94a3b8"
                    : clamped >= 70
                      ? "#10b981"
                      : clamped >= 45
                        ? "#f59e0b"
                        : "#f43f5e";
                return (
                  <div className="mx-auto flex flex-col items-center">
                    <div className="relative flex h-32 w-32 items-center justify-center">
                      <svg className="h-32 w-32 -rotate-90" viewBox="0 0 120 120" aria-hidden="true">
                        <circle
                          cx="60"
                          cy="60"
                          r={radius}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="8"
                          className="text-slate-200 dark:text-white/10"
                        />
                        <circle
                          cx="60"
                          cy="60"
                          r={radius}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth="8"
                          strokeLinecap="round"
                          strokeDasharray={circumference}
                          strokeDashoffset={dashOffset}
                          className="transition-all duration-700"
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="font-mono text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                          {dataQuality.blocksDecision ? "--" : scoreValue.toFixed(0)}
                        </span>
                        <span className="text-[9px] font-bold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
                          von 100
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
                      Analyse-Score
                    </div>
                    <div className={`mt-2.5 inline-block rounded-full px-3.5 py-1 text-[11px] font-bold uppercase tracking-widest ${verdictTone}`}>
                      {dataQuality.blocksDecision
                        ? "Nicht freigegeben"
                        : localizeRecommendationAction(recommendation?.action || recommendation)}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="rounded-2xl border border-black/8 bg-white/80 p-4 dark:border-white/10 dark:bg-white/5">
              <h4 className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400"></span>
                Meine Einschätzung
              </h4>
              <div className="mt-2.5 text-sm font-medium leading-6 text-slate-700 dark:text-slate-200">
                &bdquo;{dataQuality.blocksDecision ? dataQuality.detail : data.verdict}&ldquo;
              </div>
            </div>

            <div className="grid gap-2.5">
              <div className="rounded-xl border border-black/8 bg-white/80 p-3.5 dark:border-white/10 dark:bg-white/5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Technisch
                  </span>
                  <span className="font-mono text-xs font-bold text-sky-600 dark:text-sky-400">
                    {dataQuality.blocksDecision ? "--" : `${technicalScore.toFixed(0)}%`}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                  <div
                    className="h-full rounded-full bg-sky-500 transition-all duration-500"
                    style={{ width: `${dataQuality.blocksDecision ? 0 : Math.max(0, Math.min(100, technicalScore))}%` }}
                  />
                </div>
              </div>
              <div className="rounded-xl border border-black/8 bg-white/80 p-3.5 dark:border-white/10 dark:bg-white/5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    Fundament
                  </span>
                  <span className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    {dataQuality.blocksDecision ? "--" : `${fundamentalScore.toFixed(0)}%`}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                    style={{ width: `${dataQuality.blocksDecision ? 0 : Math.max(0, Math.min(100, fundamentalScore))}%` }}
                  />
                </div>
              </div>
            </div>

            <button
              onClick={exportToPDF}
              className="group mb-20 flex w-full items-center justify-center gap-2 rounded-[1.4rem] border border-black/8 bg-[#1d1d1f] py-4 text-xs font-semibold uppercase tracking-widest text-white transition-all hover:bg-black dark:border-white/10 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200 xl:mb-16"
            >
              <Download
                size={16}
                className="text-white/60 transition-colors group-hover:text-white dark:text-slate-950/60 dark:group-hover:text-slate-950"
              />
              Dossier exportieren
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}

function NewsFeed({ news }: { news: any[] }) {
  if (!news || news.length === 0) return null;
  return (
    <div className="surface-panel rounded-xl p-6">
      <h3 className="mb-6 flex items-center gap-2 text-lg font-bold text-slate-900 dark:text-white">
        <FileText size={20} className="text-emerald-700 dark:text-emerald-400" /> Top-Nachrichten & Stimmung
      </h3>
      <div className="space-y-4">
        {news.slice(0, 5).map((item, i) => (
          <a
            key={i}
            href={item.link}
            target="_blank"
            rel="noopener noreferrer"
            className="block group cursor-pointer rounded-xl border border-black/8 bg-white/70 p-4 transition-all hover:bg-white dark:border-white/10 dark:bg-white/5 dark:hover:bg-white/10"
          >
            <h4 className="line-clamp-2 text-sm font-semibold text-slate-900 transition-colors group-hover:text-emerald-700 dark:text-white dark:group-hover:text-emerald-400">
              {item.title}
            </h4>
            <div className="flex items-center gap-2 mt-2">
              <span className="text-[10px] text-slate-500 font-semibold uppercase dark:text-slate-400">
                {item.source || item.publisher}
              </span>
              <span className="text-[10px] text-slate-400 font-semibold">·</span>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                {item.time || item.published}
              </span>
            </div>
          </a>
        ))}
      </div>
    </div>
  );
}

function MetricCard({
  label,
  value,
  trend,
  info,
}: {
  label: string;
  value: any;
  trend?: "up" | "down";
  info?: string;
}) {
  const help = METRIC_HELP[label] || info || "";
  const meta = info && info !== help ? info : "";
  const displayLabel = localizeAnalysisLabel(label);
  const displayValue = typeof value === "string" ? localizeAnalysisText(value) : value;

  return (
    <div className="surface-panel relative group rounded-xl p-5 transition-all hover:border-black/12">
      <div className="mb-2 flex items-center justify-between text-[10px] text-slate-500 font-bold uppercase tracking-widest">
        <span>{displayLabel}</span>
        {help ? (
          <span
            className="relative inline-flex h-5 w-5 items-center justify-center rounded-full border border-black/8 bg-white/70 text-[10px] text-slate-500 opacity-70 transition-opacity group-hover:opacity-100"
            title={help}
            aria-label={`${displayLabel}: ${help}`}
          >
            ?
            <span className="pointer-events-none absolute right-0 top-full z-30 mt-2 hidden w-64 rounded-[0.9rem] border border-black/8 dark:border-white/10 bg-white/96 dark:bg-slate-900 p-3 text-left text-[11px] font-semibold normal-case leading-5 tracking-normal text-slate-600 dark:text-slate-300 opacity-0 shadow-[0_16px_34px_rgba(15,23,42,0.14)] transition-opacity group-hover:block group-hover:opacity-100 group-focus-within:block group-focus-within:opacity-100">
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-900 dark:text-white">
                {displayLabel}
              </span>
              {help}
              {meta ? (
                <span className="mt-2 block text-[10px] font-medium uppercase tracking-[0.14em] text-slate-400">
                  {meta}
                </span>
              ) : null}
            </span>
          </span>
        ) : null}
      </div>
      <div className="text-xl font-mono font-bold text-slate-900 dark:text-white">
        {displayValue ?? "N/A"}
      </div>
      {trend && (
        <div
          className={`mt-2 text-[10px] font-semibold ${trend === "up" ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"}`}
        >
          {trend === "up" ? "↑ Positiv" : "↓ Kritisch"}
        </div>
      )}
    </div>
  );
}


