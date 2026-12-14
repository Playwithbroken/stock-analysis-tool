import React, { Fragment, Suspense, lazy, useState, useEffect, useRef } from "react";
import PortfolioPerformance from "./PortfolioPerformance";
import PortfolioHeatmap from "./PortfolioHeatmap";
import AssetSuggestions from "./AssetSuggestions";
import AddHoldingModal from "./AddHoldingModal";
import PortfolioSellModal, { SellableHolding } from "./PortfolioSellModal";
import PortfolioRiskCheckCard from "./PortfolioRiskCheckCard";
import ScalableImportModal from "./ScalableImportModal";
import ProviderStatePanel, { useSlowProviderState } from "./ProviderStatePanel";
import { Plus, Download, LayoutGrid, RefreshCw, Trash2, Check, X, ShieldAlert, ShieldCheck, Sparkles, Scale, Coins, CalendarDays, Award, PieChart, Scissors, Layers, Compass, Target, AlertOctagon, Leaf, Droplets, Landmark, BarChart3, Flame, FileText } from "lucide-react";
import { Portfolio, Holding, PortfolioDataSource } from "../hooks/usePortfolios";
import { useCurrency } from "../context/CurrencyContext";
import useAccessibleDialog from "../hooks/useAccessibleDialog";

const DividendDashboard = lazy(() => import("./DividendDashboard"));
const RiskCorrelationMatrix = lazy(() => import("./RiskCorrelationMatrix"));
const PaperTradingPanel = lazy(() => import("./PaperTradingPanel"));
const RebalanceWizard = lazy(() => import("./RebalanceWizard"));
const BenchmarkComparison = lazy(() => import("./BenchmarkComparison"));
const StressTestSimulator = lazy(() => import("./StressTestSimulator"));
const DividendForecastSimulator = lazy(() => import("./DividendForecastSimulator"));
const EarningsRadar = lazy(() => import("./EarningsRadar"));
const PortfolioSuperinvestorRadar = lazy(() => import("./PortfolioSuperinvestorRadar"));
const ETFOverlapFeeDetector = lazy(() => import("./ETFOverlapFeeDetector"));
const TaxHarvestingManager = lazy(() => import("./TaxHarvestingManager"));
const OptionsIncomeScanner = lazy(() => import("./OptionsIncomeScanner"));
const MonteCarloSimulator = lazy(() => import("./MonteCarloSimulator"));
const FactorDecompositionRadar = lazy(() => import("./FactorDecompositionRadar"));
const EfficientFrontierOptimizer = lazy(() => import("./EfficientFrontierOptimizer"));
const TailRiskTerminal = lazy(() => import("./TailRiskTerminal"));
const ESGSustainabilityRadar = lazy(() => import("./ESGSustainabilityRadar"));
const LiquidityRiskSimulator = lazy(() => import("./LiquidityRiskSimulator"));
const CurrencyHedgingTerminal = lazy(() => import("./CurrencyHedgingTerminal"));
const BrinsonAttributionTerminal = lazy(() => import("./BrinsonAttributionTerminal"));
const FixedIncomeTerminal = lazy(() => import("./FixedIncomeTerminal"));
const RiskRatiosTerminal = lazy(() => import("./RiskRatiosTerminal"));
const CrisisScenarioTerminal = lazy(() => import("./CrisisScenarioTerminal"));
const InstitutionalReportGenerator = lazy(() => import("./InstitutionalReportGenerator"));

const PortfolioModuleFallback = () => (
  <div className="surface-panel rounded-[2rem] p-6 text-center text-xs font-semibold text-slate-500 dark:text-neutral-400">
    Modul wird geladen...
  </div>
);

interface PortfolioViewProps {
  portfolios: Portfolio[];
  dataSource: PortfolioDataSource;
  dataSourceMessage?: string;
  loading?: boolean;
  onCreatePortfolio: (name: string) => Promise<Portfolio>;
  onDeletePortfolio: (id: string) => void;
  onAddHolding: (portfolioId: string, holding: Holding) => Promise<void> | void;
  onUpdateHolding: (portfolioId: string, ticker: string, patch: Partial<Holding>) => void;
  onRemoveHolding: (portfolioId: string, ticker: string) => void;
  onAnalyzeStock: (ticker: string) => void;
  onRefresh: () => Promise<unknown> | unknown;
  onOpenKiXray?: (prompt: string) => void;
}

interface PortfolioAnalysis {
  holdings: any[];
  summary: {
    total_value: number;
    total_cost: number;
    gain_loss: number;
    gain_loss_pct: number;
    return_since_buy?: number;
    return_since_buy_pct?: number;
    num_holdings: number;
    avg_score: number;
    avg_holding_days?: number | null;
    sector_allocation: Record<string, number>;
  };
}

const PORTFOLIO_ANALYSIS_CACHE_TTL_MS = 5 * 60 * 1000;
const PORTFOLIO_ANALYSIS_CACHE_MAX = 8;
const portfolioAnalysisCache = new Map<string, { payload: PortfolioAnalysis; cachedAt: number }>();

function portfolioAnalysisKey(portfolio: Portfolio) {
  const holdings = [...portfolio.holdings]
    .map((holding) => ({
      ticker: holding.ticker.trim().toUpperCase(),
      shares: holding.shares,
      buyPrice: holding.buyPrice,
      purchaseDate: holding.purchaseDate || "",
    }))
    .sort((a, b) => a.ticker.localeCompare(b.ticker));
  return JSON.stringify({ id: portfolio.id, holdings });
}

function cachePortfolioAnalysis(key: string, payload: PortfolioAnalysis) {
  portfolioAnalysisCache.set(key, { payload, cachedAt: Date.now() });
  if (portfolioAnalysisCache.size > PORTFOLIO_ANALYSIS_CACHE_MAX) {
    const oldestKey = portfolioAnalysisCache.keys().next().value;
    if (oldestKey !== undefined) portfolioAnalysisCache.delete(oldestKey);
  }
}

interface PriceAlert {
  id: string;
  symbol: string;
  direction: "above" | "below";
  target_price: number;
  enabled: boolean;
  cooldown_minutes: number;
  last_triggered_at?: string | null;
}

interface ScalableIntegrationStatus {
  enabled: boolean;
  cli_installed: boolean;
  read_only: boolean;
  status: "never_synced" | "ok" | "error" | string;
  last_success_at?: string | null;
  last_attempt_at?: string | null;
  error_code?: string | null;
  error_message?: string | null;
  position_count?: number;
  managed_portfolio_id?: string;
  auto_sync_enabled?: boolean;
  auto_sync_interval_minutes?: number;
  next_sync_due_at?: string | null;
  snapshot_stale?: boolean;
  details?: {
    sync_mode?: string;
    cli_session_status?: string;
    last_live_quote_sync_at?: string;
    [key: string]: unknown;
  } | null;
}

interface AdvisoryProfile {
  advisory_profile_complete?: boolean;
  risk_tolerance?: string;
  loss_capacity?: string;
  experience_level?: string;
  max_single_position_pct?: number;
  max_portfolio_drawdown_pct?: number;
  preferred_strategy?: string;
}

interface PortfolioAdvisoryCheck {
  status: "ok" | "review" | "blocked" | string;
  decision: string;
  advisory_headline?: string;
  advisory_score: number;
  issues: string[];
  required_next_steps: string[];
  review_actions?: Array<{
    priority?: number;
    level?: "blocker" | "review" | "opportunity" | string;
    title?: string;
    detail?: string;
    next_step?: string;
    flag?: string;
  }>;
  risk_flags: string[];
  top_holding?: {
    ticker?: string;
    position_pct?: number;
    position_value?: number;
  } | null;
  portfolio_metrics?: {
    max_single_position_pct?: number;
    max_portfolio_drawdown_pct?: number;
  };
  profile_limits?: {
    risk_tolerance?: string;
    loss_capacity?: string;
    preferred_strategy?: string;
  };
}

const toFiniteNumber = (value: unknown): number | null => {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
};

const formatPercent = (value: unknown, digits = 2, fallback = "N/A"): string => {
  const number = toFiniteNumber(value);
  if (number == null) return fallback;
  const sign = number >= 0 ? "+" : "";
  return `${sign}${number.toFixed(digits)}%`;
};

const formatNumber = (value: unknown, digits = 1, fallback = "N/A"): string => {
  const number = toFiniteNumber(value);
  return number == null ? fallback : number.toFixed(digits);
};

const formatPurchaseDate = (value?: string | null): string => {
  if (!value) return "Kein Kaufdatum";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Kein Kaufdatum";
  return date.toLocaleDateString();
};

const formatHoldingPeriod = (days?: number | null): string => {
  if (days == null || !Number.isFinite(days)) return "Kaufdatum fehlt";
  if (days <= 0) return "Heute";
  if (days < 30) return `${Math.round(days)}d`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}m`;
  const years = Math.floor(months / 12);
  const restMonths = months % 12;
  return restMonths > 0 ? `${years}y ${restMonths}m` : `${years}y`;
};

const recommendationLabel = (value?: string | null): string => {
  const normalized = String(value || "").trim().toUpperCase();
  if (normalized.includes("AVOID")) return "Meiden";
  if (normalized.includes("SELL")) return "Verkaufen";
  if (normalized.includes("BUY")) return "Kaufen";
  if (normalized.includes("ACCUMULATE")) return "Halten / Aufbauen";
  if (normalized.includes("HOLD")) return "Halten";
  if (normalized.includes("WATCH")) return "Beobachten";
  return value || "Beobachten";
};

const alertDirectionLabel = (value?: string | null): string =>
  String(value || "").toLowerCase() === "below" ? "Unterschreitet" : "Überschreitet";

const profileValueLabel = (value?: string | null): string => {
  const labels: Record<string, string> = {
    aggressive: "offensiv",
    conservative: "konservativ",
    high: "hoch",
    intermediate: "fortgeschritten",
    long_term: "langfristig",
    low: "niedrig",
    medium: "mittel",
    mixed: "gemischt",
    moderate: "moderat",
    short_term: "kurzfristig",
  };
  const normalized = String(value || "").trim().toLowerCase();
  return labels[normalized] || value || "offen";
};

const advisoryLevelLabel = (value?: string | null): string => {
  const labels: Record<string, string> = {
    blocker: "Sperre",
    opportunity: "Chance",
    review: "Prüfen",
  };
  const normalized = String(value || "").trim().toLowerCase();
  return labels[normalized] || value || "Prüfen";
};

export default function PortfolioView({
  portfolios,
  dataSource,
  dataSourceMessage,
  loading: portfoliosLoading = false,
  onCreatePortfolio,
  onDeletePortfolio,
  onAddHolding,
  onUpdateHolding,
  onRemoveHolding,
  onAnalyzeStock,
  onRefresh,
  onOpenKiXray,
}: PortfolioViewProps) {
  const { currency, formatPrice, convert, exchangeRate } = useCurrency();
  const [selectedPortfolio, setSelectedPortfolio] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showAddHoldingModal, setShowAddHoldingModal] = useState(false);
  const [sellModalHolding, setSellModalHolding] = useState<SellableHolding | null>(null);
  const [editingHoldingTicker, setEditingHoldingTicker] = useState<string | null>(null);
  const [editHoldingShares, setEditHoldingShares] = useState("");
  const [editHoldingBuyPrice, setEditHoldingBuyPrice] = useState("");
  const [editHoldingPurchaseDate, setEditHoldingPurchaseDate] = useState("");
  const [savingHoldingEdit, setSavingHoldingEdit] = useState(false);
  const [holdingEditNotice, setHoldingEditNotice] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [newPortfolioName, setNewPortfolioName] = useState("");
  const [newHolding, setNewHolding] = useState({
    ticker: "",
    shares: "",
    buyPrice: "",
  });
  const [analysis, setAnalysis] = useState<PortfolioAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [portfolioVerdict, setPortfolioVerdict] = useState<string | null>(null);
  const [creatingPortfolio, setCreatingPortfolio] = useState(false);
  const [createPortfolioError, setCreatePortfolioError] = useState<string | null>(null);
  const [createPortfolioNotice, setCreatePortfolioNotice] = useState<string | null>(null);
  const [refreshingPortfolios, setRefreshingPortfolios] = useState(false);
  const [scalableStatus, setScalableStatus] = useState<ScalableIntegrationStatus | null>(null);
  const [scalableFeedback, setScalableFeedback] = useState<{
    counts?: { total_transactions?: number; decisive?: number; aligned?: number; contrary?: number };
    alignment_rate_pct?: number | null;
    learning_insights?: { dominant_style?: string; summary_de?: string };
  } | null>(null);
  const [scalableSyncing, setScalableSyncing] = useState(false);
  const [scalableNotice, setScalableNotice] = useState("");
  const [showScalableImportModal, setShowScalableImportModal] = useState(false);
  const [scalableResetting, setScalableResetting] = useState(false);
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [newAlertSymbol, setNewAlertSymbol] = useState("");
  const [newAlertDirection, setNewAlertDirection] = useState<"above" | "below">("above");
  const [newAlertTarget, setNewAlertTarget] = useState("");
  const [alertLivePriceUsd, setAlertLivePriceUsd] = useState<number | null>(null);
  const [advisoryProfile, setAdvisoryProfile] = useState<AdvisoryProfile | null>(null);
  const [portfolioAdvisory, setPortfolioAdvisory] = useState<PortfolioAdvisoryCheck | null>(null);
  const [portfolioAdvisoryLoading, setPortfolioAdvisoryLoading] = useState(false);
  const [paperDashboard, setPaperDashboard] = useState<any>(null);
  const [paperDashboardLoading, setPaperDashboardLoading] = useState(false);
  const [paperDashboardError, setPaperDashboardError] = useState("");
  const [showRebalanceWizard, setShowRebalanceWizard] = useState(false);
  const [showStressTest, setShowStressTest] = useState(false);
  const [showDividendForecast, setShowDividendForecast] = useState(false);
  const [showEarningsRadar, setShowEarningsRadar] = useState(false);
  const [showSuperinvestors, setShowSuperinvestors] = useState(false);
  const [showETFOverlap, setShowETFOverlap] = useState(false);
  const [showTaxHarvesting, setShowTaxHarvesting] = useState(false);
  const [showOptionsIncome, setShowOptionsIncome] = useState(false);
  const [showMonteCarlo, setShowMonteCarlo] = useState(false);
  const [showFactors, setShowFactors] = useState(false);
  const [showOptimizer, setShowOptimizer] = useState(false);
  const [showTailRisk, setShowTailRisk] = useState(false);
  const [showESG, setShowESG] = useState(false);
  const [showLiquidity, setShowLiquidity] = useState(false);
  const [showCurrencyHedging, setShowCurrencyHedging] = useState(false);
  const [showBrinson, setShowBrinson] = useState(false);
  const [showFixedIncome, setShowFixedIncome] = useState(false);
  const [showRiskRatios, setShowRiskRatios] = useState(false);
  const [showCrisisScenarios, setShowCrisisScenarios] = useState(false);
  const [showInstitutionalReport, setShowInstitutionalReport] = useState(false);
  const [portfolioCategory, setPortfolioCategory] = useState<"positionen" | "performance" | "risiko" | "ertrag" | "alarme">("positionen");
  const paperDashboardSlow = useSlowProviderState(paperDashboardLoading, 5500);
  const createPortfolioDialogRef = useAccessibleDialog<HTMLDivElement>(
    showCreateModal,
    () => setShowCreateModal(false),
    "input",
  );

  const currentPortfolio = Array.isArray(portfolios)
    ? portfolios.find((p) => p.id === selectedPortfolio)
    : undefined;
  const isScalableManagedPortfolio =
    !!currentPortfolio && currentPortfolio.id === scalableStatus?.managed_portfolio_id;
  const isEditingHolding = (ticker?: string) => !!ticker && editingHoldingTicker === ticker;

  useEffect(() => {
    if (portfolios.length === 0) {
      if (selectedPortfolio) setSelectedPortfolio(null);
      return;
    }
    const selectedStillExists = portfolios.some((portfolio) => portfolio.id === selectedPortfolio);
    if (!selectedPortfolio || !selectedStillExists) {
      setSelectedPortfolio(portfolios[0].id);
    }
  }, [portfolios, selectedPortfolio]);

  useEffect(() => {
    if (selectedPortfolio && portfolios && Array.isArray(portfolios)) {
      const portfolio = portfolios.find((p) => p.id === selectedPortfolio);
      const isScalable = portfolio?.id === "scalable-capital-read-only" || portfolio?.id === scalableStatus?.managed_portfolio_id;
      if (portfolio && ((portfolio.holdings && portfolio.holdings.length > 0) || isScalable)) {
        analyzePortfolio(portfolio);
        if (portfolio.id !== "scalable-capital-read-only") {
          fetchPortfolioVerdict(selectedPortfolio);
        } else {
          setPortfolioVerdict(null);
        }
      } else {
        setAnalysis(null);
        setPortfolioVerdict(null);
      }
    } else {
      setAnalysis(null);
      setPortfolioVerdict(null);
    }
  }, [selectedPortfolio, portfolios, scalableStatus?.managed_portfolio_id]);

  const fetchScalableStatus = async () => {
    try {
      const [statusRes, fbRes] = await Promise.all([
        fetch("/api/integrations/scalable/status", { credentials: "same-origin" }),
        fetch("/api/integrations/scalable/transaction-feedback", { credentials: "same-origin" }),
      ]);
      if (statusRes.ok) {
        setScalableStatus(await statusRes.json());
      }
      if (fbRes.ok) {
        setScalableFeedback(await fbRes.json());
      }
    } catch {
      // This optional integration must never make the local portfolio unavailable.
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(fetchScalableStatus, 1200);
    return () => window.clearTimeout(timer);
  }, []);

  const syncScalablePortfolio = async () => {
    setScalableSyncing(true);
    setScalableNotice("Scalable-Positionen werden gelesen und mit der Brokerübersicht abgeglichen …");
    try {
      const response = await fetch("/api/integrations/scalable/sync", {
        method: "POST",
        credentials: "same-origin",
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const detail = payload?.detail;
        throw new Error(detail?.message || detail || `Scalable-Sync fehlgeschlagen (${response.status})`);
      }
      await fetchScalableStatus();
      await onRefresh();
      const managedId = payload?.status?.managed_portfolio_id || scalableStatus?.managed_portfolio_id;
      if (managedId) setSelectedPortfolio(String(managedId));
      setScalableNotice("Scalable-Portfolio wurde read-only synchronisiert und geprüft.");
    } catch (error) {
      setScalableNotice(error instanceof Error ? error.message : "Scalable-Sync fehlgeschlagen.");
      await fetchScalableStatus();
    } finally {
      setScalableSyncing(false);
    }
  };

  const handleLoadScalableSample = async () => {
    setScalableSyncing(true);
    setScalableNotice("Lade Scalable Musterdepot …");
    try {
      const response = await fetch("/api/integrations/scalable/load-sample", { method: "POST" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.detail?.message || payload.detail || "Fehler beim Laden");
      await fetchScalableStatus();
      await onRefresh();
      setSelectedPortfolio("scalable-capital-read-only");
      setScalableNotice("Scalable Musterdepot erfolgreich geladen.");
    } catch (err: any) {
      setScalableNotice(err.message || "Musterdepot konnte nicht geladen werden.");
    } finally {
      setScalableSyncing(false);
    }
  };

  const handleResetScalable = async () => {
    if (!window.confirm("Möchtest du die importierten Scalable-Positionen wirklich zurücksetzen?")) return;
    setScalableResetting(true);
    try {
      await fetch("/api/integrations/scalable/reset", { method: "POST" });
      await fetchScalableStatus();
      await onRefresh();
      setScalableNotice("Scalable-Positionen zurückgesetzt.");
    } catch {
      setScalableNotice("Fehler beim Zurücksetzen.");
    } finally {
      setScalableResetting(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const loadAlerts = async () => {
      setAlertsLoading(true);
      try {
        const response = await fetch("/api/alerts");
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = (await response.json()) as PriceAlert[];
        if (!cancelled) {
          setAlerts(Array.isArray(payload) ? payload : []);
        }
      } catch {
        if (!cancelled) setAlerts([]);
      } finally {
        if (!cancelled) setAlertsLoading(false);
      }
    };
    let interval: number | undefined;
    const timer = window.setTimeout(() => {
      void loadAlerts();
      interval = window.setInterval(loadAlerts, 30000);
    }, 700);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (interval !== undefined) window.clearInterval(interval);
    };
  }, []);

  const paperDashboardFetchedRef = useRef(false);

  const refreshPaperDashboard = async () => {
    setPaperDashboardLoading(true);
    setPaperDashboardError("");
    try {
      const response = await fetch("/api/trading/paper-dashboard?force_refresh=true");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      setPaperDashboard(payload || null);
    } catch {
      setPaperDashboard(null);
      setPaperDashboardError("Paper-Dashboard konnte vom Server nicht geladen werden.");
    } finally {
      setPaperDashboardLoading(false);
    }
  };

  useEffect(() => {
    if (paperDashboardFetchedRef.current) return;
    paperDashboardFetchedRef.current = true;
    let cancelled = false;
    const loadPaperDashboard = async () => {
      setPaperDashboardLoading(true);
      setPaperDashboardError("");
      try {
        const response = await fetch("/api/trading/paper-dashboard");
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = await response.json();
        if (!cancelled) setPaperDashboard(payload || null);
      } catch {
        if (!cancelled) {
          setPaperDashboard(null);
          setPaperDashboardError("Paper-Dashboard konnte vom Server nicht geladen werden.");
        }
      } finally {
        if (!cancelled) setPaperDashboardLoading(false);
      }
    };
    loadPaperDashboard();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const runPortfolioAdvisoryCheck = async () => {
      if (!analysis) {
        setPortfolioAdvisory(null);
        setPortfolioAdvisoryLoading(false);
        return;
      }
      setPortfolioAdvisoryLoading(true);
      try {
        const response = await fetch("/api/advisory/portfolio-check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            holdings: analysis.holdings,
            summary: analysis.summary,
          }),
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload) throw new Error("Portfolio advisory check failed");
        if (!cancelled) setPortfolioAdvisory(payload);
      } catch {
        if (!cancelled) setPortfolioAdvisory(null);
      } finally {
        if (!cancelled) setPortfolioAdvisoryLoading(false);
      }
    };
    runPortfolioAdvisoryCheck();
    return () => {
      cancelled = true;
    };
  }, [analysis]);

  useEffect(() => {
    let cancelled = false;
    const loadAdvisoryProfile = async () => {
      try {
        const response = await fetch("/api/advisory/profile");
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = await response.json();
        if (!cancelled) setAdvisoryProfile(payload);
      } catch {
        if (!cancelled) setAdvisoryProfile(null);
      }
    };
    const timer = window.setTimeout(loadAdvisoryProfile, 2400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const cleanSym = newAlertSymbol.trim().toUpperCase();
    if (!cleanSym) {
      setAlertLivePriceUsd(null);
      return;
    }
    const matchedHolding = analysis?.holdings?.find((h) => h.ticker?.toUpperCase() === cleanSym);
    if (matchedHolding?.current_price && Number.isFinite(Number(matchedHolding.current_price))) {
      setAlertLivePriceUsd(Number(matchedHolding.current_price));
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/quick/${encodeURIComponent(cleanSym)}`);
        if (res.ok) {
          const payload = await res.json();
          const p = Number(payload?.price);
          if (!cancelled && Number.isFinite(p) && p > 0) {
            setAlertLivePriceUsd(p);
          }
        }
      } catch {
        // ignore
      }
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [newAlertSymbol, analysis?.holdings]);

  const createPriceAlert = async () => {
    const symbol = newAlertSymbol.trim().toUpperCase();
    const rawTarget = Number(newAlertTarget);
    if (!symbol || !Number.isFinite(rawTarget) || rawTarget <= 0) {
      return;
    }
    const targetUsd = currency === "EUR" && exchangeRate > 0 ? rawTarget / exchangeRate : rawTarget;
    try {
      const response = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol,
          direction: newAlertDirection,
          target_price: Number(targetUsd.toFixed(4)),
          cooldown_minutes: 5,
          enabled: true,
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const created = (await response.json()) as PriceAlert;
      setAlerts((prev) => [created, ...prev]);
      setNewAlertSymbol("");
      setNewAlertTarget("");
    } catch {
      // keep UI stable without modal errors
    }
  };

  const toggleAlert = async (alert: PriceAlert) => {
    try {
      const response = await fetch(`/api/alerts/${alert.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !alert.enabled }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const updated = (await response.json()) as PriceAlert;
      setAlerts((prev) => prev.map((item) => (item.id === alert.id ? updated : item)));
    } catch {
      // ignore failed toggle
    }
  };

  const deleteAlert = async (alert: PriceAlert) => {
    try {
      const response = await fetch(`/api/alerts/${alert.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setAlerts((prev) => prev.filter((item) => item.id !== alert.id));
    } catch {
      // ignore failed delete
    }
  };

  const fetchPortfolioVerdict = async (id: string) => {
    try {
      const res = await fetch(`/api/portfolio/${id}/verdict`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setPortfolioVerdict(data.verdict ?? null);
    } catch {
      setPortfolioVerdict(null);
    }
  };

  const analyzePortfolio = async (portfolio: Portfolio, forceRefresh = false) => {
    const isScalable = portfolio.id === "scalable-capital-read-only" || portfolio.id === scalableStatus?.managed_portfolio_id;
    if (portfolio.holdings.length === 0 && !isScalable) return;

    const cacheKey = portfolioAnalysisKey(portfolio);
    const cached = portfolioAnalysisCache.get(cacheKey);
    if (!forceRefresh && cached && Date.now() - cached.cachedAt < PORTFOLIO_ANALYSIS_CACHE_TTL_MS) {
      setAnalysis(cached.payload);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/portfolio/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          portfolio_id: portfolio.id,
          holdings: portfolio.holdings.map((h) => ({
            ticker: h.ticker,
            shares: h.shares,
            buy_price: h.buyPrice,
            purchase_date: h.purchaseDate,
          })),
        }),
      });

      if (response.ok) {
        const data = (await response.json()) as PortfolioAnalysis;
        cachePortfolioAnalysis(cacheKey, data);
        setAnalysis(data);
        if (isScalable && data.holdings && data.holdings.length > 0 && portfolio.holdings.length === 0) {
          portfolio.holdings = data.holdings.map((h: any) => ({
            ticker: h.ticker,
            shares: h.shares,
            buyPrice: h.buy_price,
            purchaseDate: h.purchase_date,
          }));
        }
        if (isScalable) {
          void fetchScalableStatus();
        }
      }
    } catch {
      setAnalysis(null);
    } finally {
      setLoading(false);
    }
  };

  const handleCreatePortfolio = async () => {
    const name = newPortfolioName.trim();
    if (name) {
      setCreatingPortfolio(true);
      setCreatePortfolioError(null);
      setCreatePortfolioNotice("Portfolio wird gespeichert und danach serverseitig geprüft...");
      try {
        const created = await onCreatePortfolio(name);
        setSelectedPortfolio(created.id);
        setCreatePortfolioNotice(`Gespeichert und geprüft: ${created.name}`);
        setNewPortfolioName("");
        window.setTimeout(() => {
          setShowCreateModal(false);
          setCreatePortfolioNotice(null);
        }, 700);
      } catch (error) {
        setCreatePortfolioNotice(null);
        setCreatePortfolioError(error instanceof Error ? error.message : "Portfolio konnte nicht gespeichert werden.");
      } finally {
        setCreatingPortfolio(false);
      }
    }
  };

  const openEditHolding = (holding: Holding) => {
    setHoldingEditNotice(null);
    setEditingHoldingTicker(holding.ticker);
    setEditHoldingShares(String(holding.shares ?? ""));
    setEditHoldingBuyPrice(
      holding.buyPrice != null && Number.isFinite(Number(holding.buyPrice))
        ? convert(Number(holding.buyPrice), "USD").toFixed(2)
        : "",
    );
    setEditHoldingPurchaseDate(holding.purchaseDate?.slice(0, 10) || "");
  };

  const closeEditHolding = () => {
    setEditingHoldingTicker(null);
    setEditHoldingShares("");
    setEditHoldingBuyPrice("");
    setEditHoldingPurchaseDate("");
    setSavingHoldingEdit(false);
  };

  const saveHoldingEdit = async () => {
    if (!currentPortfolio || !editingHoldingTicker) return;
    const parsedShares = Number(editHoldingShares);
    const rawBuyPrice = editHoldingBuyPrice.trim() === "" ? undefined : Number(editHoldingBuyPrice);
    if (!Number.isFinite(parsedShares) || parsedShares <= 0) return;
    if (rawBuyPrice !== undefined && (!Number.isFinite(rawBuyPrice) || rawBuyPrice <= 0)) return;
    const parsedBuyPrice =
      rawBuyPrice !== undefined && currency === "EUR" && exchangeRate > 0
        ? rawBuyPrice / exchangeRate
        : rawBuyPrice;

    setSavingHoldingEdit(true);
    try {
      await onUpdateHolding(currentPortfolio.id, editingHoldingTicker, {
        shares: parsedShares,
        buyPrice: parsedBuyPrice,
        purchaseDate: editHoldingPurchaseDate || undefined,
      });
      setHoldingEditNotice({
        type: "success",
        message: `${editingHoldingTicker} wurde aktualisiert.`,
      });
      closeEditHolding();
    } catch (error) {
      setHoldingEditNotice({
        type: "error",
        message: error instanceof Error ? error.message : "Holding konnte nicht aktualisiert werden.",
      });
    } finally {
      setSavingHoldingEdit(false);
    }
  };

  const scoreTone = (score: number) =>
    score > 10 ? "text-emerald-700" : score < -10 ? "text-red-700" : "text-amber-700";

  const returnValue = analysis?.summary.return_since_buy ?? analysis?.summary.gain_loss ?? 0;
  const returnPct = analysis?.summary.return_since_buy_pct ?? analysis?.summary.gain_loss_pct ?? 0;
  const avgHoldingDays = analysis?.summary.avg_holding_days;
  const maxSinglePositionPct = Number(
    portfolioAdvisory?.portfolio_metrics?.max_single_position_pct ??
      advisoryProfile?.max_single_position_pct ??
      12.5,
  );
  const topHolding = analysis?.holdings
    ?.filter((holding) => !holding.error)
    .reduce<any | null>((top, holding) => {
      const value = Number(holding.position_value || 0);
      if (!top || value > Number(top.position_value || 0)) return holding;
      return top;
    }, null);
  const topHoldingPct =
    analysis?.summary.total_value && topHolding?.position_value
      ? (Number(topHolding.position_value) / Number(analysis.summary.total_value)) * 100
      : null;
  const localAdvisoryIssues = [
    advisoryProfile && !advisoryProfile.advisory_profile_complete
      ? "Beratungsprofil ist noch nicht bestätigt."
      : null,
    topHoldingPct != null && topHoldingPct > maxSinglePositionPct
      ? `${topHolding?.ticker} liegt bei ${formatNumber(topHoldingPct)}% und damit über dem Limit von ${formatNumber(maxSinglePositionPct)}%.`
      : null,
    analysis?.summary.num_holdings != null && analysis.summary.num_holdings > 0 && analysis.summary.num_holdings < 5
      ? "Weniger als 5 Positionen: Diversifikation ist noch dünn."
      : null,
    analysis?.summary.avg_score != null && analysis.summary.avg_score < 0
      ? "Durchschnittlicher Portfolio-Score ist negativ."
      : null,
  ].filter(Boolean) as string[];
  const advisoryIssues = portfolioAdvisory?.issues?.length ? portfolioAdvisory.issues : localAdvisoryIssues;
  const advisoryStatus =
    portfolioAdvisory?.status === "ok"
      ? "ok"
      : portfolioAdvisory?.status === "review" || portfolioAdvisory?.status === "blocked"
        ? "review"
        : portfolioAdvisoryLoading
          ? "loading"
          : !analysis
      ? "loading"
      : advisoryIssues.length
        ? "review"
        : "ok";
  const advisoryStatusCopy =
    advisoryStatus === "ok"
      ? "Portfolio passt zum aktuellen Beratungsrahmen."
      : advisoryStatus === "review"
        ? "Portfolio braucht Prüfung vor einer neuen Aktion."
        : "Portfolio wird geprüft.";
  const advisoryTone =
    advisoryStatus === "ok"
      ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-800"
      : "border-amber-500/25 bg-amber-500/10 text-amber-800";
  const advisoryTopHolding = portfolioAdvisory?.top_holding || topHolding;
  const advisoryTopHoldingPct =
    portfolioAdvisory?.top_holding?.position_pct != null
      ? Number(portfolioAdvisory.top_holding.position_pct)
      : topHoldingPct;
  const advisoryProfileLimits = portfolioAdvisory?.profile_limits;
  const advisoryHeadline =
    portfolioAdvisory?.advisory_headline ||
    (advisoryStatus === "ok"
      ? "Portfolio im Rahmen, neue Setups diszipliniert prüfen."
      : "Vor neuen Risiken diese Punkte prüfen.");
  const advisoryReviewActions =
    portfolioAdvisory?.review_actions?.length
      ? portfolioAdvisory.review_actions.slice(0, 3)
      : advisoryIssues.slice(0, 3).map((issue, index) => ({
          priority: 50 + index,
          level: "review",
        title: "Prüfpunkt",
          detail: issue,
          next_step: "These, Positionsgröße und Invalidierung dokumentieren.",
          flag: `local_${index}`,
        }));
  const advisoryActionTone = (level?: string) =>
    level === "blocker"
      ? "border-red-500/20 bg-red-500/10 text-red-800 dark:border-red-500/30 dark:text-red-300"
      : level === "opportunity"
        ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-800 dark:border-emerald-500/30 dark:text-emerald-300"
        : "border-amber-500/20 bg-amber-500/10 text-amber-800 dark:border-amber-500/30 dark:text-amber-300";
  const sourceCopy = (() => {
    if (dataSource === "server") {
      return {
        label: "Server gespeichert",
        detail: "SQLite/Server ist aktiv. Neue Portfolios bleiben nach Reload erhalten.",
        tone: "border-emerald-500/20 bg-emerald-500/10 text-emerald-800 dark:border-emerald-500/30 dark:text-emerald-300",
        dot: "bg-emerald-500",
      };
    }
    if (dataSource === "local-cache") {
      return {
        label: "Lokale Sicherung",
        detail: dataSourceMessage || "Serverdaten sind gerade nicht erreichbar. Änderungen bleiben im Browser-Fallback.",
        tone: "border-amber-500/20 bg-amber-500/10 text-amber-800 dark:border-amber-500/30 dark:text-amber-300",
        dot: "bg-amber-500",
      };
    }
    if (dataSource === "disabled") {
      return {
        label: "Gesperrt",
        detail: "Login erforderlich, bevor Portfolios geladen oder gespeichert werden.",
        tone: "border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/5 text-slate-700 dark:text-slate-300",
        dot: "bg-slate-400",
      };
    }
    return {
      label: "Bereit",
      detail: "Noch kein Portfolio gespeichert. Das nächste neue Portfolio wird serverseitig angelegt.",
      tone: "border-slate-300 bg-white text-slate-700",
      dot: "bg-slate-400",
    };
  })();
  const refreshPortfolioList = async () => {
    setRefreshingPortfolios(true);
    try {
      await onRefresh();
    } finally {
      setRefreshingPortfolios(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="surface-panel rounded-[2.4rem] p-6 sm:p-8">
        <div className="flex flex-col gap-6 xl:flex-row xl:items-end xl:justify-between">
          <div>
            <div className="text-[11px] font-extrabold uppercase tracking-[0.24em] text-slate-500">
              Portfolio-Zentrale
            </div>
            <h1 className="mt-2 text-4xl text-slate-900 sm:text-5xl">
              Klare Entscheidungen statt Datenchaos.
            </h1>
            <p className="mt-4 max-w-3xl text-base leading-7 text-slate-600">
              Klare Übersicht über Positionen, Risiko, Dividenden und Korrelationen in derselben
              visuellen Sprache wie dein Radar und Morning Briefing.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className={`flex max-w-md items-center gap-3 rounded-[1.2rem] border px-4 py-3 text-xs font-bold ${sourceCopy.tone}`}>
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${sourceCopy.dot}`} />
              <div>
                <div className="font-extrabold uppercase tracking-[0.14em]">{sourceCopy.label}</div>
                <div className="mt-1 normal-case leading-5 opacity-80">{sourceCopy.detail}</div>
              </div>
            </div>
            <button
              onClick={refreshPortfolioList}
              disabled={portfoliosLoading || refreshingPortfolios}
              className="inline-flex items-center gap-2 rounded-[1.2rem] border border-black/8 dark:border-white/10 bg-white dark:bg-white/10 px-4 py-3 text-xs font-extrabold uppercase tracking-[0.16em] text-slate-700 dark:text-slate-200 transition-colors hover:bg-black/5 dark:hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${portfoliosLoading || refreshingPortfolios ? "animate-spin" : ""}`} />
              Aktualisieren
            </button>
            <button
              onClick={() => {
                setCreatePortfolioError(null);
                setCreatePortfolioNotice(null);
                setShowCreateModal(true);
              }}
              className="rounded-[1.2rem] border border-black/8 dark:border-white/10 bg-white dark:bg-white/10 px-5 py-3 text-xs font-extrabold uppercase tracking-[0.18em] text-slate-700 dark:text-slate-200 transition-colors hover:bg-black/5 dark:hover:bg-white/15"
            >
              Neues Portfolio
            </button>
            {isScalableManagedPortfolio ? (
              <button
                onClick={() => setShowScalableImportModal(true)}
                className="rounded-full bg-[#0071e3] px-5 py-3 text-xs font-semibold uppercase tracking-[0.14em] text-white shadow-xs transition-colors hover:bg-[#0077ed]"
              >
                Scalable Positionen importieren
              </button>
            ) : currentPortfolio ? (
              <button
                onClick={() => setShowAddHoldingModal(true)}
                className="rounded-full bg-[#0071e3] px-5 py-3 text-xs font-semibold uppercase tracking-[0.14em] text-white shadow-xs transition-colors hover:bg-[#0077ed]"
              >
                Position hinzufügen
              </button>
            ) : null}
          </div>
        </div>

        {scalableStatus && (
          <div className="mt-6 flex flex-col gap-4 rounded-[1.5rem] border border-black/8 bg-black/[0.02] p-5 dark:border-white/10 dark:bg-white/5 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-700 dark:text-slate-300">
                <ShieldCheck className="h-4 w-4" />
                Scalable Capital · Read-only
              </div>
              <div className="mt-2 text-sm font-bold text-slate-900 dark:text-white">
                {!scalableStatus.enabled
                  ? "Integration ist vorbereitet, aber serverseitig noch nicht aktiviert."
                  : scalableStatus.position_count && scalableStatus.position_count > 0
                    ? `${scalableStatus.position_count} Positionen aktiv und überwacht.`
                    : !scalableStatus.cli_installed
                      ? "CLI nicht installiert – Nutze den CSV-Import oder die Schnelleingabe, um deine Aktien einzubinden."
                      : scalableStatus.status === "ok"
                        ? scalableStatus.snapshot_stale
                          ? `${scalableStatus.position_count || 0} Positionen vorhanden · Snapshot ist überfällig.`
                          : `${scalableStatus.position_count || 0} Positionen geprüft synchronisiert.`
                        : scalableStatus.error_message || "Bereit für den ersten Import oder Abgleich."}
              </div>
              <div className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-400">
                {scalableStatus.last_success_at
                  ? `Letzter gültiger Stand: ${new Date(scalableStatus.last_success_at).toLocaleString()}${
                      scalableStatus.details?.sync_mode === "live_market_quotes"
                        ? " · Live-Kurse & Scores aktiv (für neue Käufe/Verkäufe CSV oder CLI 2FA nutzen)"
                        : ""
                    }${
                      scalableStatus.auto_sync_enabled
                        ? ` · automatisch alle ${scalableStatus.auto_sync_interval_minutes || 15} Minuten`
                        : ""
                    }`
                  : "Importiere dein Scalable-Depot per CSV oder Schnelleingabe, um Kurse, Gewinne und Scores live zu analysieren."}
              </div>
              {scalableFeedback?.learning_insights?.summary_de && (scalableFeedback.counts?.total_transactions || 0) > 0 && (
                <div className="mt-2 rounded-xl border border-black/8 bg-white/60 px-3 py-2 text-xs text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
                  <span className="font-bold text-slate-900 dark:text-white">
                    Lern-Erkenntnis ({scalableFeedback.learning_insights.dominant_style}):
                  </span>{" "}
                  {scalableFeedback.learning_insights.summary_de}
                </div>
              )}
              {scalableNotice && <div className="mt-2 text-xs font-bold text-slate-900 dark:text-white">{scalableNotice}</div>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowScalableImportModal(true)}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-[#0071e3] px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.12em] text-white shadow-xs transition-colors hover:bg-[#0077ed]"
              >
                <Plus className="h-4 w-4" />
                CSV / Depot importieren
              </button>
              <button
                type="button"
                onClick={handleLoadScalableSample}
                disabled={scalableSyncing}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/12 px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.12em] text-amber-800 dark:text-amber-300 transition-colors hover:bg-amber-500/20 disabled:opacity-45"
              >
                <Sparkles className="h-4 w-4" />
                Musterdepot laden
              </button>
              <button
                type="button"
                onClick={syncScalablePortfolio}
                disabled={!scalableStatus.enabled || scalableSyncing}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full border border-black/10 bg-[#f5f5f7] px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.12em] text-[#1d1d1f] transition-colors hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7] dark:hover:bg-[#3a3a3c] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <RefreshCw className={`h-4 w-4 ${scalableSyncing ? "animate-spin" : ""}`} />
                {scalableSyncing ? "Synchronisiere …" : "Live-Sync"}
              </button>
            </div>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-black/6 pt-5 dark:border-white/10">
          <div className="flex flex-wrap gap-2">
            {portfolios.map((portfolio) => (
              <button
                key={portfolio.id}
                onClick={() => setSelectedPortfolio(portfolio.id)}
                className={`rounded-full px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.14em] transition-all ${
                  selectedPortfolio === portfolio.id
                    ? "bg-[#0071e3] text-white shadow-xs"
                    : "border border-black/8 bg-[#f5f5f7] text-[#1d1d1f] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7] dark:hover:bg-[#3a3a3c]"
                }`}
              >
                {portfolio.name} ({portfolio.holdings.length})
              </button>
            ))}
          </div>
          <div className="text-xs font-medium text-[#6e6e73] dark:text-[#a1a1a6]">
            {portfolios.length} {portfolios.length === 1 ? "Depot" : "Depots"} · {currentPortfolio?.holdings.length || 0} aktive Positionen
          </div>
        </div>
      </section>

      {currentPortfolio ? (
        <div className="space-y-6">
          <section className="surface-panel rounded-[2.2rem] p-6 sm:p-8">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#6e6e73] dark:text-[#a1a1a6]">
                  Aktives Portfolio
                </div>
                <h2 className="mt-1.5 text-3xl font-semibold tracking-tight text-[#1d1d1f] dark:text-white sm:text-4xl">
                  {currentPortfolio.name}
                </h2>
                <p className="mt-1 text-sm text-[#6e6e73] dark:text-[#a1a1a6]">
                  {currentPortfolio.holdings.length} Positionen im aktuellen Bestand.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  onClick={() => currentPortfolio && analyzePortfolio(currentPortfolio, true)}
                  disabled={loading || (currentPortfolio.holdings.length === 0 && !isScalableManagedPortfolio)}
                  className="rounded-full border border-black/10 bg-[#f5f5f7] px-4 py-2.5 text-xs font-semibold text-[#1d1d1f] transition-colors hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7] dark:hover:bg-[#3a3a3c] disabled:opacity-50"
                >
                  <span className="inline-flex items-center gap-2">
                    <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
                    {loading ? "Aktualisiert …" : "Aktualisieren"}
                  </span>
                </button>
                <button
                  onClick={() => window.open(`/api/portfolio/${selectedPortfolio}/export/csv`)}
                  className="rounded-full border border-black/10 bg-[#f5f5f7] px-4 py-2.5 text-xs font-semibold text-[#1d1d1f] transition-colors hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7] dark:hover:bg-[#3a3a3c]"
                >
                  <span className="inline-flex items-center gap-2">
                    <Download size={14} />
                    CSV Export
                  </span>
                </button>
                <button
                  onClick={() => setShowInstitutionalReport((prev) => !prev)}
                  disabled={!currentPortfolio || currentPortfolio.holdings.length === 0}
                  className={`rounded-full border px-4 py-2.5 text-xs font-semibold transition-colors ${
                    showInstitutionalReport
                      ? "border-[#0071e3] bg-[#0071e3] text-white"
                      : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7] dark:hover:bg-[#3a3a3c]"
                  } disabled:opacity-50`}
                >
                  <span className="inline-flex items-center gap-2">
                    <FileText size={14} />
                    {showInstitutionalReport ? "Factsheet schließen" : "Factsheet & PDF"}
                  </span>
                </button>
                {isScalableManagedPortfolio ? (
                  <>
                    <button
                      onClick={() => setShowScalableImportModal(true)}
                      className="rounded-full bg-[#0071e3] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#0077ed]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Plus size={14} />
                        Positionen importieren
                      </span>
                    </button>
                    <button
                      onClick={handleResetScalable}
                      disabled={scalableResetting}
                      className="rounded-full border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 dark:border-red-500/25 dark:bg-red-500/12 dark:text-red-300"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Trash2 size={14} />
                        {scalableResetting ? "Leere …" : "Depot leeren"}
                      </span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      onClick={() => setShowAddHoldingModal(true)}
                      className="rounded-full bg-[#0071e3] px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#0077ed]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Plus size={14} />
                        Position hinzufügen
                      </span>
                    </button>
                    <button
                      onClick={() => {
                        if (confirm("Dieses Portfolio wirklich löschen?")) {
                          onDeletePortfolio(currentPortfolio.id);
                          setSelectedPortfolio(null);
                        }
                      }}
                      className="rounded-full border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 dark:border-red-500/25 dark:bg-red-500/12 dark:text-red-300"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Trash2 size={14} />
                        Löschen
                      </span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {showInstitutionalReport && currentPortfolio && (
              <div className="mt-6">
                <InstitutionalReportGenerator
                  portfolioId={currentPortfolio.id}
                  portfolioName={currentPortfolio.name}
                  onAnalyzeStock={onAnalyzeStock}
                  onClose={() => setShowInstitutionalReport(false)}
                />
              </div>
            )}

            {analysis && (
              <div className="mt-6 grid gap-3.5 sm:grid-cols-2 xl:grid-cols-5">
                <div className="rounded-[1.35rem] border border-black/6 bg-[#f5f5f7]/80 p-5 dark:border-white/10 dark:bg-[#2c2c2e]/75">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6e6e73] dark:text-[#a1a1a6]">
                    Gesamtwert
                  </div>
                  <div className="mt-2 text-2xl font-bold tracking-tight text-[#1d1d1f] dark:text-white sm:text-3xl">
                    {formatPrice(analysis.summary.total_value)}
                  </div>
                </div>
                <div className="rounded-[1.35rem] border border-black/6 bg-[#f5f5f7]/80 p-5 dark:border-white/10 dark:bg-[#2c2c2e]/75">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6e6e73] dark:text-[#a1a1a6]">
                    Investiert
                  </div>
                  <div className="mt-2 text-2xl font-bold tracking-tight text-[#1d1d1f] dark:text-white sm:text-3xl">
                    {formatPrice(analysis.summary.total_cost)}
                  </div>
                </div>
                <div className="rounded-[1.35rem] border border-black/6 bg-[#f5f5f7]/80 p-5 dark:border-white/10 dark:bg-[#2c2c2e]/75">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6e6e73] dark:text-[#a1a1a6]">
                    Rendite seit Kauf
                  </div>
                  <div className={`mt-2 text-2xl font-bold tracking-tight sm:text-3xl ${returnValue >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
                    {formatPrice(returnValue)}
                  </div>
                  <div className={`mt-1 text-xs font-semibold ${returnPct >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
                    {formatPercent(returnPct)}
                  </div>
                </div>
                <div className="rounded-[1.35rem] border border-black/6 bg-[#f5f5f7]/80 p-5 dark:border-white/10 dark:bg-[#2c2c2e]/75">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6e6e73] dark:text-[#a1a1a6]">
                    Portfolio-Score
                  </div>
                  <div className={`mt-2 text-2xl font-bold tracking-tight sm:text-3xl ${scoreTone(analysis.summary.avg_score)}`}>
                    {formatNumber(analysis.summary.avg_score)}
                  </div>
                </div>
                <div className="rounded-[1.35rem] border border-black/6 bg-[#f5f5f7]/80 p-5 dark:border-white/10 dark:bg-[#2c2c2e]/75">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6e6e73] dark:text-[#a1a1a6]">
                    Positionen
                  </div>
                  <div className="mt-2 text-2xl font-bold tracking-tight text-[#1d1d1f] dark:text-white sm:text-3xl">
                    {analysis.summary.num_holdings}
                  </div>
                  {avgHoldingDays != null && (
                    <div className="mt-1 text-xs font-medium text-[#6e6e73] dark:text-[#a1a1a6]">
                      Ø Haltedauer {formatHoldingPeriod(avgHoldingDays)}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Apple Segmented Category Navigation */}
            <div className="mt-7 border-t border-black/6 pt-6 dark:border-white/10">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-xs font-semibold uppercase tracking-[0.14em] text-[#6e6e73] dark:text-[#a1a1a6]">
                  Ansicht & Werkzeuge nach Kategorie
                </div>
                <div className="text-xs text-[#6e6e73] dark:text-[#a1a1a6]">
                  Wähle einen Bereich für fokussierte Auswertungen und Spezial-Rechner
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5 rounded-2xl border border-black/6 bg-[#f5f5f7] p-1.5 dark:border-white/10 dark:bg-[#141416]">
                {([
                  { id: "positionen", label: "Positionen & Struktur", icon: LayoutGrid, badge: currentPortfolio.holdings.length },
                  { id: "performance", label: "Performance & Vergleich", icon: BarChart3 },
                  { id: "risiko", label: "Risiko & Stresstest", icon: ShieldAlert },
                  { id: "ertrag", label: "Ertrag & Steuern", icon: Coins },
                  { id: "alarme", label: "Alarme & Radar", icon: CalendarDays, badge: alerts.filter((item) => item.enabled).length || undefined },
                ] as const).map((tab) => {
                  const Icon = tab.icon;
                  const active = portfolioCategory === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPortfolioCategory(tab.id)}
                      className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all sm:flex-initial ${
                        active
                          ? "bg-[#0071e3] text-white shadow-xs"
                          : "text-[#1d1d1f] hover:bg-black/5 dark:text-[#f5f5f7] dark:hover:bg-white/10"
                      }`}
                    >
                      <Icon size={14} />
                      <span>{tab.label}</span>
                      {"badge" in tab && tab.badge ? (
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                            active
                              ? "bg-white/20 text-white"
                              : "bg-black/8 text-[#1d1d1f] dark:bg-white/15 dark:text-white"
                          }`}
                        >
                          {tab.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {holdingEditNotice && (
              <div
                className={`mt-5 rounded-[1.2rem] border px-4 py-3 text-sm font-semibold ${
                  holdingEditNotice.type === "success"
                    ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/30 dark:text-emerald-400"
                    : "border-red-500/20 bg-red-500/10 text-red-700 dark:border-red-500/30 dark:text-red-400"
                }`}
              >
                {holdingEditNotice.message}
              </div>
            )}
          </section>

          {showInstitutionalReport && currentPortfolio && (
            <Suspense fallback={<PortfolioModuleFallback />}>
              <InstitutionalReportGenerator
                portfolioId={currentPortfolio.id}
                portfolioName={currentPortfolio.name}
                onAnalyzeStock={onAnalyzeStock}
                onClose={() => setShowInstitutionalReport(false)}
              />
            </Suspense>
          )}

          {analysis && analysis.holdings.length > 0 ? (
            <Suspense fallback={<PortfolioModuleFallback />}>
              {/* KATEGORIE 1: POSITIONEN & STRUKTUR */}
              {portfolioCategory === "positionen" && (
                <div className="space-y-6">
                  <div className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-[1.6rem] px-5 py-4">
                    <div className="text-xs font-semibold text-[#6e6e73] dark:text-[#a1a1a6]">
                      Struktur-Werkzeuge:
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {onOpenKiXray && currentPortfolio ? (
                        <button
                          type="button"
                          onClick={() => {
                            const list = (currentPortfolio.holdings || [])
                              .slice(0, 15)
                              .map((h) => `${h.ticker} (${h.shares} Stk.)`)
                              .join(", ");
                            onOpenKiXray(
                              `Führe ein komplettes KI-Depot-Röntgen für mein Depot "${currentPortfolio.name}" (${list || "leer"}) durch: 1) Klumpenrisiken & Sektor-Korrelation, 2) Earnings-Minen der nächsten 14 Tage, 3) ETF-TER-Check & 4) konkrete Rebalancing- und Stop-Loss-Vorschläge in EUR.`,
                            );
                          }}
                          className="rounded-full border border-emerald-500/35 bg-emerald-500/12 px-3.5 py-2 text-xs font-bold text-emerald-800 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <Sparkles size={13} />
                            KI-Depot-Röntgen
                          </span>
                        </button>
                      ) : null}
                      <button
                        onClick={() => setShowRebalanceWizard((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showRebalanceWizard
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Scale size={13} />
                          Rebalancing-Rechner
                        </span>
                      </button>
                      <button
                        onClick={() => setShowETFOverlap((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showETFOverlap
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <PieChart size={13} />
                          ETF-Overlap & Gebühren
                        </span>
                      </button>
                      <button
                        onClick={() => setShowOptimizer((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showOptimizer
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Target size={13} />
                          Effizienz & MPT
                        </span>
                      </button>
                    </div>
                  </div>

                  {showRebalanceWizard && currentPortfolio && (
                    <RebalanceWizard
                      portfolioId={currentPortfolio.id}
                      portfolioName={currentPortfolio.name}
                      holdingsCount={currentPortfolio.holdings.length}
                      maxProfilePositionPct={maxSinglePositionPct}
                      onClose={() => setShowRebalanceWizard(false)}
                    />
                  )}
                  {showETFOverlap && currentPortfolio && (
                    <ETFOverlapFeeDetector
                      portfolioId={currentPortfolio.id}
                      onAnalyzeStock={onAnalyzeStock}
                    />
                  )}
                  {showOptimizer && currentPortfolio && (
                    <EfficientFrontierOptimizer
                      portfolioId={currentPortfolio.id}
                      onApplyTargets={(_targets, _strategyName) => {
                        setShowOptimizer(false);
                        setShowRebalanceWizard(true);
                      }}
                      onClose={() => setShowOptimizer(false)}
                    />
                  )}

                  {/* Positionen-Tabelle direkt als Hauptelement */}
                  <section className="surface-panel overflow-hidden rounded-[2rem] p-0">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/6 px-6 py-5 dark:border-white/10">
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#6e6e73] dark:text-[#a1a1a6]">
                          Bestand & Einzelwerte
                        </div>
                        <h3 className="mt-1 text-lg font-semibold text-[#1d1d1f] dark:text-white">
                          Positionen ({analysis.holdings.length})
                        </h3>
                      </div>
                    </div>
                    <div className="space-y-3 p-4 md:hidden">
                      {analysis.holdings.map((holding) => {
                        const holdingReturn = holding.return_since_buy ?? holding.gain_loss ?? 0;
                        const holdingReturnPct = holding.return_since_buy_pct ?? holding.gain_loss_pct ?? 0;
                        const hasEntry = holding.buy_price != null && Number.isFinite(Number(holding.buy_price));
                        const isEditing = isEditingHolding(holding.ticker);
                        return (
                          <div
                            key={`mobile-${holding.ticker}`}
                            className="rounded-[1.3rem] border border-black/8 bg-white/80 p-4 dark:border-white/10 dark:bg-white/5"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="font-extrabold text-slate-900 dark:text-white">{holding.ticker}</div>
                                <div className="truncate text-sm text-slate-500 dark:text-slate-400">{holding.name}</div>
                              </div>
                              <span className={`rounded-full px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] ${
                                holding.recommendation?.includes("BUY")
                                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                  : holding.recommendation?.includes("SELL") || holding.recommendation?.includes("AVOID")
                                    ? "bg-red-500/10 text-red-700 dark:text-red-400"
                                    : "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                              }`}>
                                {recommendationLabel(holding.recommendation)}
                              </span>
                            </div>

                            <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                              <div className="rounded-xl border border-black/6 bg-black/[0.02] px-3 py-2 dark:border-white/8 dark:bg-white/5">
                                <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">Anteile</div>
                                <div className="mt-1 font-bold text-slate-900 dark:text-white">{holding.shares}</div>
                              </div>
                              <div className="rounded-xl border border-black/6 bg-black/[0.02] px-3 py-2 dark:border-white/8 dark:bg-white/5">
                                <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">Wert</div>
                                <div className="mt-1 font-bold text-slate-900 dark:text-white">{formatPrice(holding.position_value || 0)}</div>
                              </div>
                              <div className="rounded-xl border border-black/6 bg-black/[0.02] px-3 py-2 dark:border-white/8 dark:bg-white/5">
                                <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">Kaufkurs</div>
                                <div className="mt-1 font-bold text-slate-900 dark:text-white">
                                  {hasEntry ? formatPrice(holding.buy_price) : "Kurs fehlt"}
                                </div>
                              </div>
                              <div className="rounded-xl border border-black/6 bg-black/[0.02] px-3 py-2 dark:border-white/8 dark:bg-white/5">
                                <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">Aktuell</div>
                                <div className="mt-1 font-bold text-slate-900 dark:text-white">{formatPrice(holding.current_price || 0)}</div>
                              </div>
                            </div>

                            <div className="mt-4 flex flex-wrap items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                              <span className="rounded-full border border-black/8 bg-white px-3 py-1 dark:border-white/10 dark:bg-white/5">
                                Kaufdatum {formatPurchaseDate(holding.purchase_date)}
                              </span>
                              <span className="rounded-full border border-black/8 bg-white px-3 py-1 dark:border-white/10 dark:bg-white/5">
                                Seit Kauf {formatHoldingPeriod(holding.holding_days)}
                              </span>
                              <span className={`rounded-full px-3 py-1 ${scoreTone(holding.score || 0)} bg-black/[0.04] dark:bg-white/10`}>
                                Score {formatNumber(holding.score, 0, "0")}
                              </span>
                            </div>
                            {!hasEntry && (
                              <button
                                type="button"
                                onClick={() => openEditHolding({
                                  ticker: holding.ticker,
                                  shares: holding.shares,
                                  buyPrice: holding.buy_price,
                                  purchaseDate: holding.purchase_date,
                                })}
                                className="mt-3 w-full rounded-xl border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-left text-xs font-semibold text-amber-800 dark:text-amber-400"
                              >
                                Kaufkurs fehlt: Einstand eintragen, damit Rendite seit Kauf korrekt berechnet wird.
                              </button>
                            )}

                            <div className="mt-4 flex items-end justify-between gap-3">
                              <div>
                                <div className={`text-base font-extrabold ${holdingReturn >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
                                  {formatPrice(holdingReturn)}
                                </div>
                                <div className={`text-xs font-bold ${holdingReturnPct >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
                                  {formatPercent(holdingReturnPct)}
                                </div>
                              </div>
                              <div className="flex gap-2">
                                <button
                                  onClick={() => onAnalyzeStock(holding.ticker)}
                                  className="rounded-xl border border-black/8 bg-white px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-700 transition-colors hover:bg-black/5 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                                >
                                  Analysieren
                                </button>
                                <button
                                  onClick={() => openEditHolding({
                                    ticker: holding.ticker,
                                    shares: holding.shares,
                                    buyPrice: holding.buy_price,
                                    purchaseDate: holding.purchase_date,
                                  })}
                                  className={`rounded-xl border px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.14em] transition-colors ${
                                    isEditing
                                      ? "border-[#0071e3] bg-[#0071e3] text-white"
                                      : "border-black/8 bg-white text-slate-700 hover:bg-black/5 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                                  }`}
                                >
                                  {isEditing ? "Bearbeitung" : "Bearbeiten"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSellModalHolding({
                                      ticker: holding.ticker,
                                      name: holding.name,
                                      shares: Number(holding.shares) || 0,
                                      buyPrice: holding.buy_price,
                                      currentPrice: holding.current_price,
                                      purchaseDate: holding.purchase_date,
                                    })
                                  }
                                  className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-amber-800 transition-colors hover:bg-amber-500/20 dark:text-amber-300"
                                >
                                  Verkaufen
                                </button>
                                <button
                                  onClick={() => onRemoveHolding(currentPortfolio.id, holding.ticker)}
                                  className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-red-700 transition-colors hover:bg-red-100 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20"
                                >
                                  Entfernen
                                </button>
                              </div>
                            </div>

                            {isEditing && (
                              <div className="mt-4 rounded-[1.2rem] border border-black/10 bg-[#f5f5f7] p-4 dark:border-white/10 dark:bg-[#2c2c2e]">
                                <div className="grid gap-3">
                                  <label className="block">
                                    <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500">
                                      Anteile
                                    </div>
                                    <input
                                      type="number"
                                      min="0"
                                      step="0.0001"
                                      value={editHoldingShares}
                                      onChange={(e) => setEditHoldingShares(e.target.value)}
                                      className="w-full rounded-xl border border-black/8 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800"
                                    />
                                  </label>
                                  <label className="block">
                                    <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
                                      <span>Kaufkurs ({currency})</span>
                                      {holding.current_price ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setEditHoldingBuyPrice(convert(Number(holding.current_price), "USD").toFixed(2))
                                          }
                                          className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-extrabold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
                                        >
                                          Live ({formatPrice(holding.current_price)}) übernehmen
                                        </button>
                                      ) : null}
                                    </div>
                                    <input
                                      type="number"
                                      min="0"
                                      step="0.0001"
                                      value={editHoldingBuyPrice}
                                      onChange={(e) => setEditHoldingBuyPrice(e.target.value)}
                                      placeholder="Optional"
                                      className="w-full rounded-xl border border-black/8 bg-white px-3 py-2.5 text-sm font-semibold tabular-nums text-slate-800 dark:border-white/10 dark:bg-[#1c1c1e] dark:text-white"
                                    />
                                  </label>
                                  <label className="block">
                                    <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500">
                                      Kaufdatum
                                    </div>
                                    <input
                                      type="date"
                                      value={editHoldingPurchaseDate}
                                      onChange={(e) => setEditHoldingPurchaseDate(e.target.value)}
                                      className="w-full rounded-xl border border-black/8 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800"
                                    />
                                  </label>
                                </div>
                                <div className="mt-4 flex justify-end gap-2">
                                  <button
                                    onClick={closeEditHolding}
                                    className="rounded-xl border border-black/8 bg-white px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-700"
                                  >
                                    <span className="inline-flex items-center gap-1">
                                      <X size={12} />
                                      Abbrechen
                                    </span>
                                  </button>
                                  <button
                                    onClick={saveHoldingEdit}
                                    disabled={savingHoldingEdit || !editHoldingShares.trim()}
                                    className="rounded-xl bg-[#0071e3] px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-white disabled:opacity-50"
                                  >
                                    <span className="inline-flex items-center gap-1">
                                      <Check size={12} />
                                      {savingHoldingEdit ? "Speichert" : "Speichern"}
                                    </span>
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="hidden overflow-x-auto md:block">
                      <table className="min-w-full">
                        <thead>
                          <tr className="border-b border-black/6 bg-black/[0.02] text-left text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-500 dark:border-white/8 dark:bg-white/[0.02] dark:text-slate-400">
                            <th className="px-6 py-4">Aktie</th>
                            <th className="px-4 py-4 text-right">Anteile</th>
                            <th className="px-4 py-4 text-right">Kaufdatum</th>
                            <th className="px-4 py-4 text-right">Haltedauer</th>
                            <th className="px-4 py-4 text-right">Kaufkurs</th>
                            <th className="px-4 py-4 text-right">Kurs</th>
                            <th className="px-4 py-4 text-right">Wert</th>
                            <th className="px-4 py-4 text-right">Seit Kauf</th>
                            <th className="px-4 py-4 text-right">Score</th>
                            <th className="px-4 py-4 text-center">Signal</th>
                            <th className="px-6 py-4 text-right">Verwalten</th>
                          </tr>
                        </thead>
                        <tbody>
                          {analysis.holdings.map((holding) => {
                            const holdingReturn = holding.return_since_buy ?? holding.gain_loss ?? 0;
                            const holdingReturnPct = holding.return_since_buy_pct ?? holding.gain_loss_pct ?? 0;
                            const hasEntry = holding.buy_price != null && Number.isFinite(Number(holding.buy_price));
                            const isEditing = isEditingHolding(holding.ticker);
                            return (
                              <Fragment key={`desktop-${holding.ticker}`}>
                                <tr key={holding.ticker} className="border-b border-black/6 last:border-b-0 hover:bg-black/[0.02] dark:border-white/8 dark:hover:bg-white/[0.02]">
                                  <td className="px-6 py-4">
                                    <div className="font-extrabold text-slate-900 dark:text-white">{holding.ticker}</div>
                                    <div className="max-w-[220px] truncate text-sm text-slate-500 dark:text-slate-400">{holding.name}</div>
                                  </td>
                                  <td className="px-4 py-4 text-right text-sm font-semibold text-slate-700 dark:text-slate-300">
                                    {holding.shares}
                                  </td>
                                  <td className="px-4 py-4 text-right text-sm font-semibold text-slate-700 dark:text-slate-300">
                                    {formatPurchaseDate(holding.purchase_date)}
                                  </td>
                                  <td className="px-4 py-4 text-right text-sm font-semibold text-slate-700 dark:text-slate-300">
                                    {formatHoldingPeriod(holding.holding_days)}
                                  </td>
                                  <td className="px-4 py-4 text-right text-sm font-semibold text-slate-700 dark:text-slate-300">
                                    {hasEntry ? formatPrice(holding.buy_price) : "Kaufkurs fehlt"}
                                  </td>
                                  <td className="px-4 py-4 text-right text-sm font-semibold text-slate-700 dark:text-slate-300">
                                    {formatPrice(holding.current_price || 0)}
                                  </td>
                                  <td className="px-4 py-4 text-right text-sm font-extrabold text-slate-900 dark:text-white">
                                    {formatPrice(holding.position_value || 0)}
                                  </td>
                                  <td className="px-4 py-4 text-right">
                                    <div className={`text-sm font-extrabold ${holdingReturn >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
                                      {formatPrice(holdingReturn)}
                                    </div>
                                    <div className={`text-xs font-bold ${holdingReturnPct >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
                                      {formatPercent(holdingReturnPct)}
                                    </div>
                                    {!hasEntry && (
                                      <div className="mt-0.5 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                        Bearbeiten für eine korrekte Rendite
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-4 py-4 text-right">
                                    <span className={`rounded-full px-3 py-1 text-xs font-extrabold ${scoreTone(holding.score || 0)} bg-black/[0.04] dark:bg-white/10`}>
                                      {formatNumber(holding.score, 0, "0")}
                                    </span>
                                  </td>
                                  <td className="px-4 py-4 text-center">
                                    <span
                                      className={`rounded-full px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] ${
                                        holding.recommendation?.includes("BUY")
                                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                          : holding.recommendation?.includes("SELL") || holding.recommendation?.includes("AVOID")
                                            ? "bg-red-500/10 text-red-700 dark:text-red-400"
                                            : "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                                      }`}
                                    >
                                      {recommendationLabel(holding.recommendation)}
                                    </span>
                                  </td>
                                  <td className="px-6 py-4">
                                    <div className="flex justify-end gap-2">
                                      <button
                                        onClick={() => onAnalyzeStock(holding.ticker)}
                                        className="rounded-xl border border-black/8 bg-white px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-700 transition-colors hover:bg-black/5 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                                      >
                                        Analysieren
                                      </button>
                                      <button
                                        onClick={() => openEditHolding({
                                          ticker: holding.ticker,
                                          shares: holding.shares,
                                          buyPrice: holding.buy_price,
                                          purchaseDate: holding.purchase_date,
                                        })}
                                        className={`rounded-xl border px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.14em] transition-colors ${
                                          isEditing
                                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                                            : "border-black/8 bg-white text-slate-700 hover:bg-black/5 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                                        }`}
                                      >
                                        {isEditing ? "Bearbeitung" : "Bearbeiten"}
                                      </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setSellModalHolding({
                                              ticker: holding.ticker,
                                              name: holding.name,
                                              shares: Number(holding.shares) || 0,
                                              buyPrice: holding.buy_price,
                                              currentPrice: holding.current_price,
                                              purchaseDate: holding.purchase_date,
                                            })
                                          }
                                          className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-amber-800 transition-colors hover:bg-amber-500/20 dark:text-amber-300"
                                        >
                                          Verkaufen
                                        </button>
                                        <button
                                          onClick={() => onRemoveHolding(currentPortfolio.id, holding.ticker)}
                                          className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-red-700 transition-colors hover:bg-red-100 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20"
                                        >
                                          Entfernen
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                  {isEditing && (
                                    <tr className="border-b border-black/6 bg-[#f5f5f7] dark:border-white/8 dark:bg-[#2c2c2e]">
                                      <td colSpan={11} className="px-6 py-4">
                                        <div className="grid gap-4 xl:grid-cols-[1fr_1fr_1fr_auto] xl:items-end">
                                          <label className="block">
                                            <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
                                              Anteile
                                            </div>
                                            <input
                                              type="number"
                                              min="0"
                                              step="0.0001"
                                              value={editHoldingShares}
                                              onChange={(e) => setEditHoldingShares(e.target.value)}
                                              className="w-full rounded-xl border border-black/8 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800 dark:border-white/10 dark:bg-[#1c1c1e] dark:text-white"
                                            />
                                          </label>
                                          <label className="block">
                                            <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
                                              <span>Kaufkurs ({currency})</span>
                                              {holding.current_price ? (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setEditHoldingBuyPrice(convert(Number(holding.current_price), "USD").toFixed(2))
                                                  }
                                                  className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-extrabold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
                                                >
                                                  Live ({formatPrice(holding.current_price)}) übernehmen
                                                </button>
                                              ) : null}
                                            </div>
                                          <input
                                            type="number"
                                            min="0"
                                            step="0.0001"
                                            value={editHoldingBuyPrice}
                                            onChange={(e) => setEditHoldingBuyPrice(e.target.value)}
                                            placeholder="Optional"
                                            className="w-full rounded-xl border border-black/8 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800 dark:border-white/10 dark:bg-[#1c1c1e] dark:text-white"
                                          />
                                        </label>
                                        <label className="block">
                                          <div className="mb-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
                                            Kaufdatum
                                          </div>
                                          <input
                                            type="date"
                                            value={editHoldingPurchaseDate}
                                            onChange={(e) => setEditHoldingPurchaseDate(e.target.value)}
                                            className="w-full rounded-xl border border-black/8 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800 dark:border-white/10 dark:bg-[#1c1c1e] dark:text-white"
                                          />
                                        </label>
                                        <div className="flex justify-end gap-2">
                                          <button
                                            onClick={closeEditHolding}
                                            className="rounded-xl border border-black/8 bg-white px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-700 transition-colors hover:bg-black/5 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                                          >
                                            <span className="inline-flex items-center gap-1">
                                              <X size={12} />
                                              Abbrechen
                                            </span>
                                          </button>
                                          <button
                                            onClick={saveHoldingEdit}
                                            disabled={savingHoldingEdit || !editHoldingShares.trim()}
                                            className="rounded-xl bg-[#0071e3] px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.14em] text-white disabled:opacity-50"
                                          >
                                            <span className="inline-flex items-center gap-1">
                                              <Check size={12} />
                                              {savingHoldingEdit ? "Speichert" : "Speichern"}
                                            </span>
                                          </button>
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  <div className="grid gap-6 lg:grid-cols-2">
                    <PortfolioHeatmap holdings={analysis.holdings} />
                    {Object.keys(analysis.summary.sector_allocation).length > 0 && (
                      <section className="surface-panel rounded-[2rem] p-6">
                        <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#6e6e73] dark:text-[#a1a1a6]">
                          Sektor-Allokation
                        </div>
                        <div className="mt-5 space-y-3">
                          {Object.entries(analysis.summary.sector_allocation)
                            .sort((a, b) => b[1] - a[1])
                            .map(([sector, pct]) => (
                              <div key={sector} className="grid items-center gap-3 md:grid-cols-[180px_1fr_70px]">
                                <div className="text-sm font-semibold text-[#1d1d1f] dark:text-white">{sector}</div>
                                <div className="h-2 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/10">
                                  <div
                                    className="h-full rounded-full bg-[#0071e3]"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <div className="text-right text-sm font-semibold text-[#6e6e73] dark:text-[#a1a1a6]">
                                  {formatNumber(pct)}%
                                </div>
                              </div>
                            ))}
                        </div>
                      </section>
                    )}
                  </div>

                  {portfolioVerdict && (
                    <div className="surface-panel flex items-start gap-4 rounded-[1.8rem] p-6">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#f5f5f7] text-[#1d1d1f] dark:bg-[#2c2c2e] dark:text-white">
                        <LayoutGrid size={20} />
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#6e6e73] dark:text-[#a1a1a6]">
                          Portfolio-Einordnung
                        </div>
                        <p className="mt-2 text-sm leading-6 text-[#1d1d1f] dark:text-[#f5f5f7]">{portfolioVerdict}</p>
                      </div>
                    </div>
                  )}

                  {analysis?.holdings?.length ? (
                    <PortfolioRiskCheckCard
                      holdings={analysis.holdings}
                      sectorAllocation={analysis.summary?.sector_allocation}
                    />
                  ) : null}
                </div>
              )}

              {/* KATEGORIE 2: PERFORMANCE & VERGLEICH */}
              {portfolioCategory === "performance" && (
                <div className="space-y-6">
                  <div className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-[1.6rem] px-5 py-4">
                    <div className="text-xs font-semibold text-[#6e6e73] dark:text-[#a1a1a6]">
                      Performance-Analyse:
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => setShowRiskRatios((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showRiskRatios
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <BarChart3 size={13} />
                          Performance-Ratios (Sharpe / Sortino)
                        </span>
                      </button>
                      <button
                        onClick={() => setShowBrinson((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showBrinson
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Award size={13} />
                          Performance-Attribution
                        </span>
                      </button>
                      <button
                        onClick={() => setShowFactors((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showFactors
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Compass size={13} />
                          Faktor-Attribution
                        </span>
                      </button>
                    </div>
                  </div>

                  {showRiskRatios && currentPortfolio && (
                    <RiskRatiosTerminal
                      portfolioId={currentPortfolio.id}
                      onAnalyzeStock={onAnalyzeStock}
                      onClose={() => setShowRiskRatios(false)}
                    />
                  )}
                  {showBrinson && currentPortfolio && (
                    <BrinsonAttributionTerminal
                      portfolioId={currentPortfolio.id}
                      onAnalyzeStock={onAnalyzeStock}
                      onClose={() => setShowBrinson(false)}
                    />
                  )}
                  {showFactors && currentPortfolio && (
                    <FactorDecompositionRadar
                      portfolioId={currentPortfolio.id}
                      onAnalyzeStock={onAnalyzeStock}
                      onClose={() => setShowFactors(false)}
                    />
                  )}

                  <BenchmarkComparison
                    portfolioId={selectedPortfolio!}
                    portfolioName={currentPortfolio?.name}
                  />

                  {isScalableManagedPortfolio ? (
                    <section className="surface-panel rounded-[2rem] p-6">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#6e6e73] dark:text-[#a1a1a6]">
                        Verifizierter Broker-Snapshot
                      </div>
                      <p className="mt-2 text-sm leading-6 text-[#1d1d1f] dark:text-[#f5f5f7]">
                        Aktueller Wert und FIFO-Einstand stammen direkt aus dem abgeglichenen Scalable-Snapshot.
                        Nutze den Benchmark-Vergleich oben für die historische Entwicklung deiner aktuellen Gewichtung gegen SPY, QQQ und DAX.
                      </p>
                    </section>
                  ) : (
                    <PortfolioPerformance portfolioId={selectedPortfolio!} />
                  )}
                </div>
              )}

              {/* KATEGORIE 3: RISIKO & STRESSTEST */}
              {portfolioCategory === "risiko" && (
                <div className="space-y-6">
                  <div className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-[1.6rem] px-5 py-4">
                    <div className="text-xs font-semibold text-[#6e6e73] dark:text-[#a1a1a6]">
                      Risiko-Simulatoren:
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => setShowStressTest((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showStressTest
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <ShieldAlert size={13} />
                          Crash-Simulator
                        </span>
                      </button>
                      <button
                        onClick={() => setShowCrisisScenarios((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showCrisisScenarios
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Flame size={13} />
                          Krisen-Stresstest
                        </span>
                      </button>
                      <button
                        onClick={() => setShowTailRisk((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showTailRisk
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <AlertOctagon size={13} />
                          Tail-Risk & VaR
                        </span>
                      </button>
                      <button
                        onClick={() => setShowMonteCarlo((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showMonteCarlo
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Layers size={13} />
                          Monte-Carlo (10k Pfade)
                        </span>
                      </button>
                      <button
                        onClick={() => setShowLiquidity((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showLiquidity
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Droplets size={13} />
                          Liquidität & Slippage
                        </span>
                      </button>
                      <button
                        onClick={() => setShowCurrencyHedging((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showCurrencyHedging
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Coins size={13} />
                          FX & Währungsrisiko
                        </span>
                      </button>
                    </div>
                  </div>

                  {showStressTest && currentPortfolio && (
                    <StressTestSimulator
                      portfolioId={currentPortfolio.id}
                      portfolioName={currentPortfolio.name}
                    />
                  )}
                  {showCrisisScenarios && currentPortfolio && (
                    <CrisisScenarioTerminal
                      portfolioId={currentPortfolio.id}
                      onAnalyzeStock={onAnalyzeStock}
                      onClose={() => setShowCrisisScenarios(false)}
                    />
                  )}
                  {showTailRisk && currentPortfolio && (
                    <TailRiskTerminal
                      portfolioId={currentPortfolio.id}
                      onAnalyzeStock={onAnalyzeStock}
                      onClose={() => setShowTailRisk(false)}
                    />
                  )}
                  {showMonteCarlo && currentPortfolio && (
                    <MonteCarloSimulator
                      portfolioId={currentPortfolio.id}
                      initialCapital={analysis?.summary.total_value}
                      onClose={() => setShowMonteCarlo(false)}
                    />
                  )}
                  {showLiquidity && currentPortfolio && (
                    <LiquidityRiskSimulator
                      portfolioId={currentPortfolio.id}
                      onAnalyzeStock={onAnalyzeStock}
                      onClose={() => setShowLiquidity(false)}
                    />
                  )}
                  {showCurrencyHedging && currentPortfolio && (
                    <CurrencyHedgingTerminal
                      portfolioId={currentPortfolio.id}
                      onAnalyzeStock={onAnalyzeStock}
                      onClose={() => setShowCurrencyHedging(false)}
                    />
                  )}

                  <section className="surface-panel rounded-[2rem] p-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#6e6e73] dark:text-[#a1a1a6]">
                          Portfolio-Beratungscheck
                        </div>
                        <h3 className="mt-2 text-2xl font-semibold text-[#1d1d1f] dark:text-white">
                          {advisoryHeadline}
                        </h3>
                        <p className="mt-2 max-w-3xl text-sm leading-6 text-[#6e6e73] dark:text-[#a1a1a6]">
                          Prüft Konzentration, Positionslimit, Diversifikation und Score gegen dein Beratungsprofil.
                        </p>
                      </div>
                      <div className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-[11px] font-bold uppercase tracking-[0.14em] ${advisoryTone}`}>
                        {advisoryStatus === "ok" ? <ShieldCheck size={16} /> : <ShieldAlert size={16} />}
                        {portfolioAdvisoryLoading ? "Prüft" : advisoryStatus === "ok" ? "Passt" : "Prüfen"}
                      </div>
                    </div>

                    <div className="mt-5 grid gap-3 lg:grid-cols-4">
                      <div className="rounded-2xl border border-black/6 bg-[#f5f5f7]/80 p-4 dark:border-white/10 dark:bg-[#2c2c2e]/75">
                        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#6e6e73] dark:text-[#a1a1a6]">
                          Status
                        </div>
                        <div className="mt-2 text-sm font-bold leading-6 text-[#1d1d1f] dark:text-white">{advisoryStatusCopy}</div>
                      </div>
                      <div className="rounded-2xl border border-black/6 bg-[#f5f5f7]/80 p-4 dark:border-white/10 dark:bg-[#2c2c2e]/75">
                        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#6e6e73] dark:text-[#a1a1a6]">
                          Top Position
                        </div>
                        <div className="mt-2 text-2xl font-bold text-[#1d1d1f] dark:text-white">
                          {advisoryTopHolding?.ticker || "n/a"}
                        </div>
                        <div className="mt-1 text-xs font-medium text-[#6e6e73] dark:text-[#a1a1a6]">
                          {advisoryTopHoldingPct != null ? `${formatNumber(advisoryTopHoldingPct)}% vom Portfolio` : "Keine Bewertung"}
                        </div>
                      </div>
                      <div className="rounded-2xl border border-black/6 bg-[#f5f5f7]/80 p-4 dark:border-white/10 dark:bg-[#2c2c2e]/75">
                        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#6e6e73] dark:text-[#a1a1a6]">
                          Positionslimit
                        </div>
                        <div className="mt-2 text-2xl font-bold text-[#1d1d1f] dark:text-white">
                          {formatNumber(maxSinglePositionPct)}%
                        </div>
                        <div className="mt-1 text-xs font-medium text-[#6e6e73] dark:text-[#a1a1a6]">
                          aus deinem Beratungsprofil
                        </div>
                      </div>
                      <div className="rounded-2xl border border-black/6 bg-[#f5f5f7]/80 p-4 dark:border-white/10 dark:bg-[#2c2c2e]/75">
                        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#6e6e73] dark:text-[#a1a1a6]">
                          Profil
                        </div>
                        <div className="mt-2 text-sm font-bold leading-6 text-[#1d1d1f] dark:text-white">
                          {profileValueLabel(advisoryProfileLimits?.preferred_strategy || advisoryProfile?.preferred_strategy || "mixed")} / {profileValueLabel(advisoryProfileLimits?.risk_tolerance || advisoryProfile?.risk_tolerance || "medium")}
                        </div>
                        <div className="mt-1 text-xs font-medium text-[#6e6e73] dark:text-[#a1a1a6]">
                          Verlusttragfähigkeit {profileValueLabel(advisoryProfileLimits?.loss_capacity || advisoryProfile?.loss_capacity || "medium")}
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 rounded-2xl border border-black/6 bg-[#f5f5f7]/60 p-4 dark:border-white/10 dark:bg-[#2c2c2e]/50">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#6e6e73] dark:text-[#a1a1a6]">
                          Priorisierte Prüfliste
                        </div>
                        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#1d1d1f] dark:text-white">
                          Score {portfolioAdvisoryLoading ? "--" : portfolioAdvisory?.advisory_score ?? "--"}/100
                        </div>
                      </div>
                      <div className="mt-3 grid gap-3 lg:grid-cols-3">
                        {advisoryReviewActions.map((item, index) => (
                          <div
                            key={`${item.flag || item.title || "review"}-${index}`}
                            className={`rounded-2xl border p-4 ${advisoryActionTone(item.level)}`}
                          >
                            <div className="text-[10px] font-bold uppercase tracking-[0.14em] opacity-75">
                              {advisoryLevelLabel(item.level)} #{index + 1}
                            </div>
                            <div className="mt-2 text-sm font-bold leading-5">
                              {item.title || "Prüfpunkt"}
                            </div>
                            <div className="mt-2 text-xs font-medium leading-5 opacity-90">
                              {item.detail || "Keine harte Bremse erkannt."}
                            </div>
                            <div className="mt-3 rounded-xl bg-white/80 px-3 py-2 text-xs font-semibold leading-5 text-[#1d1d1f] dark:bg-black/40 dark:text-[#f5f5f7]">
                              {item.next_step || "Trigger, Zielgewicht und Invalidierung dokumentieren."}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </section>

                  <RiskCorrelationMatrix portfolioId={selectedPortfolio!} />
                </div>
              )}

              {/* KATEGORIE 4: ERTRAG & STEUERN */}
              {portfolioCategory === "ertrag" && (
                <div className="space-y-6">
                  <div className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-[1.6rem] px-5 py-4">
                    <div className="text-xs font-semibold text-[#6e6e73] dark:text-[#a1a1a6]">
                      Cashflow & Steuer-Werkzeuge:
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => setShowTaxHarvesting((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showTaxHarvesting
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Scissors size={13} />
                          Steuer-Optimierer (FSA)
                        </span>
                      </button>
                      <button
                        onClick={() => setShowDividendForecast((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showDividendForecast
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Coins size={13} />
                          Dividenden-Schneeball
                        </span>
                      </button>
                      <button
                        onClick={() => setShowOptionsIncome((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showOptionsIncome
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Coins size={13} />
                          Options-Cashflow
                        </span>
                      </button>
                      <button
                        onClick={() => setShowFixedIncome((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showFixedIncome
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Landmark size={13} />
                          Zinsen & Duration
                        </span>
                      </button>
                    </div>
                  </div>

                  {showTaxHarvesting && currentPortfolio && (
                    <TaxHarvestingManager
                      portfolioId={currentPortfolio.id}
                      onAnalyzeStock={onAnalyzeStock}
                    />
                  )}
                  {showDividendForecast && currentPortfolio && (
                    <DividendForecastSimulator
                      portfolioId={currentPortfolio.id}
                      portfolioName={currentPortfolio.name}
                    />
                  )}
                  {showOptionsIncome && currentPortfolio && (
                    <OptionsIncomeScanner
                      portfolioId={currentPortfolio.id}
                      onAnalyzeStock={onAnalyzeStock}
                    />
                  )}
                  {showFixedIncome && currentPortfolio && (
                    <FixedIncomeTerminal
                      portfolioId={currentPortfolio.id}
                      onAnalyzeStock={onAnalyzeStock}
                      onClose={() => setShowFixedIncome(false)}
                    />
                  )}

                  <DividendDashboard portfolioId={selectedPortfolio!} />
                </div>
              )}

              {/* KATEGORIE 5: ALARME & RADAR */}
              {portfolioCategory === "alarme" && (
                <div className="space-y-6">
                  <div className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-[1.6rem] px-5 py-4">
                    <div className="text-xs font-semibold text-[#6e6e73] dark:text-[#a1a1a6]">
                      Radar & Nachhaltigkeit:
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => setShowEarningsRadar((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showEarningsRadar
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <CalendarDays size={13} />
                          Earnings-Radar
                        </span>
                      </button>
                      <button
                        onClick={() => setShowSuperinvestors((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showSuperinvestors
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Award size={13} />
                          Superinvestoren-Radar
                        </span>
                      </button>
                      <button
                        onClick={() => setShowESG((prev) => !prev)}
                        className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
                          showESG
                            ? "border-[#0071e3] bg-[#0071e3] text-white"
                            : "border-black/10 bg-[#f5f5f7] text-[#1d1d1f] hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Leaf size={13} />
                          ESG & Nachhaltigkeit
                        </span>
                      </button>
                    </div>
                  </div>

                  {showEarningsRadar && currentPortfolio && (
                    <EarningsRadar
                      portfolioId={currentPortfolio.id}
                      portfolioName={currentPortfolio.name}
                    />
                  )}
                  {showSuperinvestors && currentPortfolio && (
                    <PortfolioSuperinvestorRadar
                      portfolioId={currentPortfolio.id}
                      onSelectTicker={onAnalyzeStock}
                    />
                  )}
                  {showESG && currentPortfolio && (
                    <ESGSustainabilityRadar
                      portfolioId={currentPortfolio.id}
                      onAnalyzeStock={onAnalyzeStock}
                      onClose={() => setShowESG(false)}
                    />
                  )}

                  <section className="surface-panel rounded-[2rem] p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#6e6e73] dark:text-[#a1a1a6]">
                          Preisalarme
                        </div>
                        <p className="mt-1 text-sm text-[#6e6e73] dark:text-[#a1a1a6]">
                          Auslösung bei Kursberührung mit fünf Minuten Sperrzeit.
                        </p>
                      </div>
                      <div className="rounded-full border border-black/8 bg-[#f5f5f7] px-3 py-1 text-xs font-semibold text-[#1d1d1f] dark:border-white/10 dark:bg-[#2c2c2e] dark:text-white">
                        {alerts.filter((item) => item.enabled).length} aktiv
                      </div>
                    </div>

                    <div className="mt-4 grid gap-3 md:grid-cols-[1fr_180px_140px_auto]">
                      <input
                        value={newAlertSymbol}
                        onChange={(e) => setNewAlertSymbol(e.target.value.toUpperCase())}
                        placeholder="Ticker (z.B. AAPL)"
                        className="rounded-xl border border-black/10 bg-[#f5f5f7] px-4 py-3 text-sm font-semibold text-[#1d1d1f] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-white"
                      />
                      <select
                        value={newAlertDirection}
                        onChange={(e) => setNewAlertDirection(e.target.value as "above" | "below")}
                        className="rounded-xl border border-black/10 bg-[#f5f5f7] px-4 py-3 text-sm font-semibold text-[#1d1d1f] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-white"
                      >
                        <option value="above">Überschreitet</option>
                        <option value="below">Unterschreitet</option>
                      </select>
                      <input
                        value={newAlertTarget}
                        onChange={(e) => setNewAlertTarget(e.target.value)}
                        type="number"
                        step="0.01"
                        placeholder={`Zielkurs (${currency})`}
                        className="rounded-xl border border-black/10 bg-[#f5f5f7] px-4 py-3 text-sm font-semibold tabular-nums text-[#1d1d1f] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-white"
                      />
                      <button
                        onClick={createPriceAlert}
                        className="rounded-full bg-[#0071e3] px-5 py-3 text-xs font-semibold text-white transition-colors hover:bg-[#0077ed]"
                      >
                        Alarm hinzufügen
                      </button>
                    </div>
                    {alertLivePriceUsd !== null ? (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 font-extrabold text-emerald-700 dark:text-emerald-300">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          Live-Spot ({newAlertSymbol.trim().toUpperCase()}): {formatPrice(alertLivePriceUsd)}
                        </span>
                        {[
                          { label: "-5%", mult: 0.95, dir: "below" as const },
                          { label: "-2%", mult: 0.98, dir: "below" as const },
                          { label: "Spot", mult: 1.0, dir: newAlertDirection },
                          { label: "+2%", mult: 1.02, dir: "above" as const },
                          { label: "+5%", mult: 1.05, dir: "above" as const },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                              const convertedSpot = convert(alertLivePriceUsd, "USD");
                              setNewAlertTarget((convertedSpot * preset.mult).toFixed(2));
                              setNewAlertDirection(preset.dir);
                            }}
                            className="rounded-lg border border-black/10 dark:border-white/12 bg-white/80 dark:bg-white/10 px-2.5 py-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 transition-colors hover:bg-black/5 dark:hover:bg-white/20"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    ) : null}

                    <div className="mt-5 overflow-x-auto">
                      <table className="min-w-full">
                        <thead>
                          <tr className="border-b border-black/6 bg-black/[0.02] text-left text-[11px] font-semibold uppercase tracking-[0.16em] text-[#6e6e73] dark:border-white/8 dark:bg-white/[0.02] dark:text-[#a1a1a6]">
                            <th className="px-4 py-3">Ticker</th>
                            <th className="px-4 py-3">Regel</th>
                            <th className="px-4 py-3 text-right">Zielkurs</th>
                            <th className="px-4 py-3">Letzte Auslösung</th>
                            <th className="px-4 py-3 text-right">Status</th>
                            <th className="px-4 py-3 text-right">Verwalten</th>
                          </tr>
                        </thead>
                        <tbody>
                          {alertsLoading ? (
                            <tr>
                              <td className="px-4 py-4 text-sm text-[#6e6e73] dark:text-[#a1a1a6]" colSpan={6}>
                                Alerts werden geladen...
                              </td>
                            </tr>
                          ) : alerts.length === 0 ? (
                            <tr>
                              <td className="px-4 py-4 text-sm text-[#6e6e73] dark:text-[#a1a1a6]" colSpan={6}>
                                Noch keine Alerts vorhanden.
                              </td>
                            </tr>
                          ) : (
                            alerts.map((alert) => (
                              <tr key={alert.id} className="border-b border-black/6 last:border-b-0 dark:border-white/8">
                                <td className="px-4 py-4 text-sm font-bold text-[#1d1d1f] dark:text-white">{alert.symbol}</td>
                                <td className="px-4 py-4 text-sm font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">{alertDirectionLabel(alert.direction)}</td>
                                <td className="px-4 py-4 text-right text-sm font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                                  {formatPrice(alert.target_price)}
                                </td>
                                <td className="px-4 py-4 text-xs text-[#6e6e73] dark:text-[#a1a1a6]">
                                  {alert.last_triggered_at
                                    ? new Date(alert.last_triggered_at).toLocaleString()
                                    : "Noch nie"}
                                </td>
                                <td className="px-4 py-4 text-right">
                                  <span
                                    className={`rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-[0.14em] ${
                                      alert.enabled
                                        ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400"
                                        : "bg-black/6 text-[#6e6e73] dark:bg-white/10 dark:text-[#a1a1a6]"
                                    }`}
                                  >
                                    {alert.enabled ? "Aktiv" : "Pausiert"}
                                  </span>
                                </td>
                                <td className="px-4 py-4">
                                  <div className="flex justify-end gap-2">
                                    <button
                                      onClick={() => toggleAlert(alert)}
                                      className="rounded-full border border-black/10 bg-[#f5f5f7] px-3 py-1.5 text-[11px] font-semibold text-[#1d1d1f] transition-colors hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-white"
                                    >
                                      {alert.enabled ? "Pausieren" : "Aktivieren"}
                                    </button>
                                    <button
                                      onClick={() => deleteAlert(alert)}
                                      className="rounded-full border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] font-semibold text-red-700 transition-colors hover:bg-red-100 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300"
                                    >
                                      Löschen
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>

                  {selectedPortfolio && !isScalableManagedPortfolio && (
                    <AssetSuggestions
                      portfolioId={selectedPortfolio}
                      onAdd={(ticker: string) => {
                        setNewHolding({ ticker, shares: "1", buyPrice: "" });
                        setShowAddHoldingModal(true);
                      }}
                    />
                  )}
                </div>
              )}
            </Suspense>
          ) : (
            <section className="surface-panel rounded-[2.4rem] p-10 text-center">
              <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-[2rem] bg-black/[0.04] dark:bg-white/10">
                <Plus size={32} className="text-slate-400 dark:text-slate-300" />
              </div>
              <h3 className="mt-6 text-2xl text-slate-900 dark:text-white">Noch keine Positionen</h3>
              <p className="mx-auto mt-3 max-w-md text-sm leading-7 text-slate-500 dark:text-slate-400">
                Füge deine erste Position hinzu, um Rendite, Erträge, Risiko und Diversifikation auszuwerten.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <button
                  onClick={() => window.open(`/api/portfolio/${selectedPortfolio}/export/csv`)}
                  className="rounded-full border border-black/10 bg-[#f5f5f7] px-5 py-3 text-xs font-semibold text-[#1d1d1f] transition-colors hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#f5f5f7]"
                >
                  CSV exportieren
                </button>
                {!isScalableManagedPortfolio ? (
                  <button
                    onClick={() => setShowAddHoldingModal(true)}
                    className="rounded-full bg-[#0071e3] px-5 py-3 text-xs font-semibold text-white transition-colors hover:bg-[#0077ed]"
                  >
                    Aktie hinzufügen
                  </button>
                ) : (
                  <>
                    <button
                      onClick={() => setShowScalableImportModal(true)}
                      className="rounded-full bg-[#0071e3] px-5 py-3 text-xs font-semibold text-white transition-colors hover:bg-[#0077ed]"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Plus size={15} />
                        Positionen importieren
                      </span>
                    </button>
                    <button
                      onClick={handleLoadScalableSample}
                      disabled={scalableSyncing}
                      className="rounded-full border border-amber-500/20 bg-amber-500/10 px-5 py-3 text-xs font-semibold text-amber-800 dark:text-amber-300 transition-colors hover:bg-amber-500/20 disabled:opacity-50"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Sparkles size={15} />
                        Musterdepot laden (Sofort testen)
                      </span>
                    </button>
                  </>
                )}
              </div>
            </section>
          )}
        </div>
      ) : (
        <section className="surface-panel rounded-[2.6rem] p-10 text-center">
          <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-[2rem] bg-black/[0.04] dark:bg-white/10">
            <LayoutGrid size={34} className="text-slate-400 dark:text-slate-300" />
          </div>
          <h3 className="mt-6 text-3xl text-slate-900 dark:text-white">
            {portfolios.length === 0 ? "Erstelle dein erstes Portfolio" : "Portfolio auswählen"}
          </h3>
          <p className="mx-auto mt-4 max-w-xl text-base leading-7 text-slate-500 dark:text-slate-400">
            {portfolios.length === 0
              ? "Bündele Positionen, Allokation, Risiko und Entscheidungen an einem Ort."
              : "Wähle oben ein Portfolio aus, um die vollständige Arbeitsansicht zu öffnen."}
          </p>
          {portfolios.length === 0 && (
            <button
              onClick={() => {
                setCreatePortfolioError(null);
                setCreatePortfolioNotice(null);
                setShowCreateModal(true);
              }}
              className="mt-6 rounded-full bg-[#0071e3] px-6 py-3.5 text-xs font-semibold uppercase tracking-[0.14em] text-white transition-colors hover:bg-[#0077ed]"
            >
              Erstes Portfolio erstellen
            </button>
          )}
        </section>
      )}

      {paperDashboard ? (
        <Suspense fallback={<PortfolioModuleFallback />}>
          <PaperTradingPanel
            data={paperDashboard}
            onAnalyze={onAnalyzeStock}
            onRefresh={refreshPaperDashboard}
          />
        </Suspense>
      ) : (
        <ProviderStatePanel
          view="paper-trader"
          state={paperDashboardLoading ? (paperDashboardSlow ? "slow" : "loading") : paperDashboardError ? "error" : "empty"}
          title={
            paperDashboardLoading
              ? paperDashboardSlow
                ? "Paper-Lernkonto antwortet langsam"
                : "Paper-Lernkonto wird geladen"
              : paperDashboardError
                ? "Paper-Lernkonto nicht erreichbar"
                : "Noch keine Paper-Trading-Daten"
          }
          description={
            paperDashboardLoading
              ? "Demo-Trades, Geldfluss, Risikobuckets und Lernstände werden getrennt geladen."
              : paperDashboardError || "Der Provider hat geantwortet, aber noch keine Demo-Trades oder Lernstände geliefert."
          }
          source="Paper-Trading-Service"
          onRetry={() => void refreshPaperDashboard()}
          retryLabel="Paper-Daten neu laden"
        />
      )}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4 backdrop-blur-md dark:bg-black/65" role="presentation">
          <div ref={createPortfolioDialogRef} role="dialog" aria-modal="true" aria-labelledby="create-portfolio-title" tabIndex={-1} className="surface-panel w-full max-w-md rounded-[2rem] border border-black/8 p-6 dark:border-white/10 dark:bg-[#1c1c1e]">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500 dark:text-slate-400">
              Neues Portfolio
            </div>
            <h3 id="create-portfolio-title" className="mt-2 text-2xl text-slate-900 dark:text-white">Portfolio anlegen</h3>
            <input
              type="text"
              value={newPortfolioName}
              onChange={(e) => {
                setNewPortfolioName(e.target.value);
                setCreatePortfolioError(null);
              }}
              placeholder="Name des Portfolios"
              className="mt-5 w-full rounded-[1.2rem] border border-black/8 bg-white px-4 py-3 text-sm font-semibold text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-white"
              autoFocus
            />
            {createPortfolioError ? (
              <div role="alert" className="mt-3 rounded-[1rem] border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm font-bold text-red-700 dark:text-red-400">
                {createPortfolioError}
              </div>
            ) : null}
            {createPortfolioNotice ? (
              <div role="status" aria-live="polite" className="mt-3 rounded-[1rem] border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-sm font-bold text-emerald-700 dark:text-emerald-400">
                {createPortfolioNotice}
              </div>
            ) : null}
            <div className="mt-5 flex justify-end gap-3">
              <button
                onClick={() => {
                  setCreatePortfolioError(null);
                  setCreatePortfolioNotice(null);
                  setShowCreateModal(false);
                }}
                disabled={creatingPortfolio}
                className="rounded-[1rem] border border-black/8 bg-white px-4 py-2.5 text-xs font-extrabold uppercase tracking-[0.16em] text-slate-700 transition-colors hover:bg-black/5 dark:border-white/10 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
              >
                Abbrechen
              </button>
              <button
                onClick={handleCreatePortfolio}
                disabled={!newPortfolioName.trim() || creatingPortfolio}
                className="rounded-[1rem] bg-[#1d1d1f] px-4 py-2.5 text-xs font-extrabold uppercase tracking-[0.16em] text-white transition-colors hover:bg-black dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200 disabled:opacity-50"
              >
                {creatingPortfolio ? "Wird gespeichert..." : "Erstellen"}
              </button>
            </div>
          </div>
        </div>
      )}

      <AddHoldingModal
        isOpen={showAddHoldingModal}
        onClose={() => setShowAddHoldingModal(false)}
        onAdd={onAddHolding}
        portfolios={portfolios}
        initialTicker={newHolding.ticker}
        initialPrice={parseFloat(newHolding.buyPrice) || undefined}
      />

      <PortfolioSellModal
        isOpen={Boolean(sellModalHolding)}
        portfolioId={currentPortfolio?.id || "default"}
        holding={sellModalHolding}
        onClose={() => setSellModalHolding(null)}
        onAddTrancheSync={(ticker, totalShares, weightedAvgUsd) => {
          if (!currentPortfolio) return;
          onUpdateHolding(currentPortfolio.id, ticker, {
            shares: totalShares,
            buyPrice: Number(weightedAvgUsd.toFixed(4)),
          });
        }}
        onExecuteSale={(ticker, remainingShares, summary, newWeightedBuyPriceUsd) => {
          if (!currentPortfolio) return;
          if (remainingShares <= 0) {
            onRemoveHolding(currentPortfolio.id, ticker);
          } else {
            onUpdateHolding(currentPortfolio.id, ticker, {
              shares: remainingShares,
              ...(newWeightedBuyPriceUsd != null ? { buyPrice: newWeightedBuyPriceUsd } : {}),
            });
          }
          setHoldingEditNotice({ type: "success", message: summary });
        }}
      />

      <ScalableImportModal
        isOpen={showScalableImportModal}
        onClose={() => setShowScalableImportModal(false)}
        onSuccess={async () => {
          await fetchScalableStatus();
          await onRefresh();
          setSelectedPortfolio("scalable-capital-read-only");
          setScalableNotice("Scalable-Positionen erfolgreich importiert und live analysiert.");
        }}
      />

    </div>
  );
}
