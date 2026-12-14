import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ComponentType, LazyExoticComponent } from "react";
import SearchBar, { normalizeTickerInput } from "./components/SearchBar";
import LoadingState from "./components/LoadingState";
import ErrorBoundary from "./components/ErrorBoundary";
import AdminHealthPanel from "./components/AdminHealthPanel";
import ProviderStatePanel, { useSlowProviderState } from "./components/ProviderStatePanel";
import { TopLongShortRadar } from "./components/TopLongShortRadar";
import AlarmCenterModal from "./components/AlarmCenterModal";
import AbbreviationHoverHelper from "./components/AbbreviationHoverHelper";
import { usePortfolios } from "./hooks/usePortfolios";
import type { Holding, Portfolio } from "./hooks/usePortfolios";
import { CurrencyProvider, useCurrency } from "./context/CurrencyContext";
import { ThemeProvider, useTheme } from "./context/ThemeContext";
import useRealtimeFeed from "./hooks/useRealtimeFeed";
import useMarketMovers from "./hooks/useMarketMovers";
import { fetchJsonWithRetry } from "./lib/api";
import { normalizeGeoRegions } from "./lib/geoRegions";
import {
  localizeMarketRegime,
  localizeResolutionConfidence,
  normalizeGermanDisplayText,
  stripDisplayEmojis,
} from "./lib/displayText";
import { getBriefLoadState, guardBriefForDecisions, isBriefDecisionCurrent } from "./lib/briefSafety";
import { Activity, ArrowDownRight, ArrowUpRight, Bell, Bot, Download, LockKeyhole, Moon, MoreHorizontal, Search, Smartphone, Sun, X, Zap } from "lucide-react";
import useInstallPrompt from "./hooks/useInstallPrompt";
import useAccessibleDialog from "./hooks/useAccessibleDialog";

const CHUNK_RELOAD_GUARD_KEY = "brokerfreund:chunk-reload-once";

function lazyWithChunkRetry<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      const mod = await loader();
      try {
        sessionStorage.removeItem(CHUNK_RELOAD_GUARD_KEY);
      } catch {
        // Ignore sessionStorage failures in hardened browsers.
      }
      return mod;
    } catch (error) {
      const message = String((error as { message?: string } | null)?.message ?? error ?? "");
      const isChunkError = /ChunkLoadError|Loading chunk|dynamically imported module|Failed to fetch/i.test(message);
      if (isChunkError) {
        let alreadyReloaded = false;
        try {
          alreadyReloaded = sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) === "1";
          if (!alreadyReloaded) {
            sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, "1");
            window.location.reload();
            await new Promise<never>(() => {});
          }
        } catch {
          window.location.reload();
          await new Promise<never>(() => {});
        }
      }
      throw error;
    }
  }) as LazyExoticComponent<T>;
}

const AnalysisResult = lazyWithChunkRetry(() => import("./components/AnalysisResult"));
const PortfolioView = lazyWithChunkRetry(() => import("./components/PortfolioView"));
const DiscoveryPanel = lazyWithChunkRetry(() => import("./components/DiscoveryPanel"));
const BrokerChat = lazyWithChunkRetry(() => import("./components/BrokerChat"));
const WorldMarketMap = lazyWithChunkRetry(() => import("./components/WorldMarketMap"));
const EdgeDashboardPanel = lazyWithChunkRetry(() => import("./components/EdgeDashboardPanel"));
const MorningBriefPanel = lazyWithChunkRetry(() => import("./components/MorningBriefPanel"));
const OnboardingWizard = lazyWithChunkRetry(() => import("./components/OnboardingWizard"));

interface AnalysisData {
  ticker: string;
  company_name: string;
  [key: string]: any;
}

interface TapeMover {
  symbol: string;
  price?: number | null;
  change?: number | null;
  label?: string;
  side: "winner" | "loser";
}

const normalizeTapeMover = (item: any, side: TapeMover["side"]): TapeMover | null => {
  const symbol = String(item?.ticker || item?.symbol || "").trim().toUpperCase();
  if (!symbol) return null;
  return {
    symbol,
    price: item?.price ?? item?.current_price ?? null,
    change: item?.change ?? item?.change_percent ?? item?.change_1d ?? null,
    label: item?.name || item?.label,
    side,
  };
};

const marketMoversToTape = (marketMovers: any, limit = 6): TapeMover[] => {
  const winners = Array.isArray(marketMovers?.gainers)
    ? marketMovers.gainers
        .slice(0, limit)
        .map((item: any) => normalizeTapeMover(item, "winner"))
        .filter(Boolean)
    : [];
  const losers = Array.isArray(marketMovers?.losers)
    ? marketMovers.losers
        .slice(0, limit)
        .map((item: any) => normalizeTapeMover(item, "loser"))
        .filter(Boolean)
    : [];
  return [...winners, ...losers] as TapeMover[];
};

interface AuthState {
  loading: boolean;
  authenticated: boolean;
  configured: boolean;
  profile: { display_name?: string; onboarding_done?: boolean } | null;
}

interface WatchlistSnapshot {
  items?: Array<{
    kind?: string;
    value?: string;
  }>;
}

type Tab = "dashboard" | "analyze" | "discovery" | "portfolio";
type MoversWindow = "1d" | "1w" | "1m";

const NAV_ITEMS: Array<{ id: Tab; label: string; short: string }> = [
  { id: "dashboard", label: "Übersicht", short: "Übersicht" },
  { id: "analyze", label: "Analyse", short: "Analyse" },
  { id: "discovery", label: "Märkte", short: "Märkte" },
  { id: "portfolio", label: "Portfolio", short: "Portfolio" },
];

function scheduleIdle(task: () => void, timeout = 1500) {
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof win.requestIdleCallback === "function") {
    const id = win.requestIdleCallback(task, { timeout });
    return () => {
      if (typeof win.cancelIdleCallback === "function") {
        win.cancelIdleCallback(id);
      }
    };
  }
  // Browsers without requestIdleCallback should still respect the caller's
  // intended delay. Starting every "idle" request after one second creates a
  // network/CPU spike exactly while the user is trying to interact with the UI.
  const timer = window.setTimeout(task, timeout);
  return () => window.clearTimeout(timer);
}

const ANALYSIS_CACHE_TTL_MS = 2 * 60 * 1000;
const ANALYSIS_CACHE_MAX = 12;
const analysisResponseCache = new Map<string, { payload: AnalysisData; cachedAt: number }>();

function getCachedAnalysis(ticker: string) {
  const key = ticker.trim().toUpperCase();
  const cached = analysisResponseCache.get(key);
  if (!cached) return null;
  if (Date.now() - cached.cachedAt >= ANALYSIS_CACHE_TTL_MS) {
    analysisResponseCache.delete(key);
    return null;
  }
  return cached.payload;
}

function cacheAnalysis(ticker: string, payload: AnalysisData) {
  const key = ticker.trim().toUpperCase();
  analysisResponseCache.delete(key);
  analysisResponseCache.set(key, { payload, cachedAt: Date.now() });
  if (analysisResponseCache.size > ANALYSIS_CACHE_MAX) {
    const oldestKey = analysisResponseCache.keys().next().value;
    if (oldestKey !== undefined) analysisResponseCache.delete(oldestKey);
  }
}

function scheduleIdleAfter(task: () => void, delay: number, idleTimeout = 1500) {
  let cancelIdle = () => {};
  const timer = window.setTimeout(() => {
    cancelIdle = scheduleIdle(task, idleTimeout);
  }, delay);
  return () => {
    window.clearTimeout(timer);
    cancelIdle();
  };
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isPageHidden() {
  return document.visibilityState === "hidden";
}

function shouldReduceBackgroundWork() {
  const connection = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  const effectiveType = String(connection?.effectiveType || "").toLowerCase();
  return Boolean(connection?.saveData) || /(^|-)2g$/.test(effectiveType);
}

let lazyScreensPreloadStarted = false;

function preloadLazyScreens() {
  if (lazyScreensPreloadStarted || isPageHidden() || shouldReduceBackgroundWork()) return;
  lazyScreensPreloadStarted = true;
  // Dashboard chunks are loaded by the active dashboard itself. Only warm the
  // likely next destinations, staggered so a low-end phone stays responsive.
  const loaders = [
    () => import("./components/AnalysisResult"),
    () => import("./components/DiscoveryPanel"),
    () => import("./components/PortfolioView"),
    () => import("./components/BrokerChat"),
  ];
  loaders.forEach((loader, index) => {
    window.setTimeout(() => {
      if (isPageHidden()) return;
      void loader().catch(() => undefined);
    }, 900 * index);
  });
}

function formatTickerPrice(value?: number | null) {
  if (value == null || !Number.isFinite(value)) return "...";
  if (Math.abs(value) >= 1000) return value.toFixed(0);
  if (Math.abs(value) >= 100) return value.toFixed(2);
  if (Math.abs(value) >= 1) return value.toFixed(2);
  return value.toFixed(4);
}

function formatTickerMove(value?: number | null) {
  if (value == null || !Number.isFinite(value)) return null;
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function HeaderTickerChip({
  symbol,
  quote,
  onSelect,
  isDuplicate,
}: {
  symbol: string;
  quote: any;
  onSelect?: (symbol: string) => void;
  isDuplicate?: boolean;
}) {
  const { formatPrice } = useCurrency();
  const previousPriceRef = useRef<number | null>(null);
  const [priceDirection, setPriceDirection] = useState<"up" | "down" | null>(null);

  useEffect(() => {
    const nextPrice = typeof quote?.price === "number" ? quote.price : null;
    const prevPrice = previousPriceRef.current;
    if (nextPrice == null) return;
    if (prevPrice != null && prevPrice !== nextPrice) {
      setPriceDirection(nextPrice > prevPrice ? "up" : "down");
      const timer = window.setTimeout(() => setPriceDirection(null), 950);
      previousPriceRef.current = nextPrice;
      return () => window.clearTimeout(timer);
    }
    previousPriceRef.current = nextPrice;
  }, [quote?.price]);

  const move = quote?.change_1w ?? quote?.change_pct ?? quote?.change_1d;
  const moveTone =
    move != null && move < 0
      ? "bg-rose-500/10 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400"
      : "bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400";
  const priceTone =
    priceDirection === "up"
      ? "ticker-chip-flash-up"
      : priceDirection === "down"
        ? "ticker-chip-flash-down"
        : "";
  const ArrowIcon = (move != null ? move < 0 : priceDirection === "down") ? ArrowDownRight : ArrowUpRight;

  return (
    <button
      type="button"
      onClick={() => onSelect?.(symbol)}
      tabIndex={isDuplicate ? -1 : 0}
      aria-hidden={isDuplicate ? true : undefined}
      className={`ticker-marquee-chip cursor-pointer text-xs font-bold transition-all hover:border-slate-400/50 dark:hover:border-white/25 ${
        isDuplicate ? "ticker-marquee-duplicate" : ""
      } ${priceTone}`}
    >
      <span className="uppercase tracking-tight text-slate-900 dark:text-slate-100">{symbol}</span>
      <span className="inline-flex items-center gap-1 font-mono text-xs text-slate-500 dark:text-slate-400">
        {priceDirection ? (
          <ArrowIcon
            size={11}
            className={priceDirection === "up" ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}
          />
        ) : null}
        {typeof quote?.price === "number" ? formatPrice(quote.price) : "..."}
      </span>
      {move != null ? (
        <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold tracking-tight ${moveTone}`}>
          <ArrowIcon size={11} />
          {formatTickerMove(move)}
        </span>
      ) : null}
    </button>
  );
}

function AnalyzerLoadingPanel({ ticker }: { ticker?: string }) {
  const label = ticker ? ticker.toUpperCase() : "Dossier";
  return (
    <section className="analyzer-loading-panel surface-panel rounded-[2rem] p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500 dark:text-slate-400">
            Analyse-Dossier
          </div>
          <h3 className="mt-2 text-2xl text-slate-900 dark:text-white sm:text-3xl">
            {label} wird aufgebaut
          </h3>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600 dark:text-slate-300">
            Kursdaten, Fundamentaldaten, Beratungsrahmen und Chart werden getrennt geladen, damit die App nicht leer wirkt.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 rounded-full border border-[var(--accent)]/20 bg-[var(--accent-soft)] px-4 py-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-[var(--accent)]">
          <Activity size={14} className="animate-pulse" />
            Wird geladen
        </div>
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="rounded-[1.5rem] border border-black/8 bg-white/68 p-4 dark:border-white/10 dark:bg-white/5">
          <div className="h-48 rounded-[1.1rem] bg-slate-200/70 loading-pulse dark:bg-white/10 sm:h-64" />
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {["Kursverlauf", "Risiko", "Trigger"].map((item) => (
              <div key={item} className="rounded-[1rem] border border-black/8 bg-white/70 p-3 dark:border-white/10 dark:bg-white/5">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">{item}</div>
                <div className="mt-3 h-3 w-3/4 rounded-full bg-slate-200 loading-pulse dark:bg-white/10" />
                <div className="mt-2 h-3 w-1/2 rounded-full bg-slate-200 loading-pulse dark:bg-white/10" />
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-[1.5rem] border border-black/8 bg-white/72 p-4 dark:border-white/10 dark:bg-white/5">
          <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
            Ladeschritte
          </div>
          <div className="mt-4 space-y-3">
            {["Symbol auflösen", "Datenquelle prüfen", "Dossier berechnen", "Ansicht stabilisieren"].map((step, index) => (
              <div key={step} className="flex items-center gap-3 text-sm font-semibold text-slate-700 dark:text-slate-300">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-black text-[var(--accent)]">
                  {index + 1}
                </span>
                {step}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function LoginScreen({
  configured,
  onLogin,
  status,
}: {
  configured: boolean;
  onLogin: (password: string, rememberDevice: boolean) => Promise<void>;
  status: string;
}) {
  const [password, setPassword] = useState("");
  const [rememberDevice, setRememberDevice] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    if (!password.trim()) return;
    setSubmitting(true);
    try {
      await onLogin(password, rememberDevice);
      setPassword("");
    } catch {
      // The parent exposes the concrete login error below the form.
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-base)] px-4 py-10 text-[var(--text-primary)] sm:px-6">
      <div className="layout-shell max-w-[1680px]">
        <div className="surface-panel relative overflow-hidden rounded-[2.8rem] p-6 sm:p-8 lg:p-10">
          <div className="grid gap-8 lg:grid-cols-[1.15fr_0.85fr]">
            <div className="order-last space-y-6 lg:order-first">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#101114] text-white dark:bg-white dark:text-black">
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l5-5 4 4 7-8" />
                </svg>
              </div>
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-[0.28em] text-slate-500 dark:text-slate-400">
                  Privater Arbeitsbereich
                </div>
                <h1 className="mt-3 max-w-3xl text-3xl leading-none text-slate-900 dark:text-white sm:text-5xl lg:text-6xl">
                  Marktinformationen, geschützt in deinem privaten Arbeitsbereich.
                </h1>
                <p className="mt-5 max-w-2xl text-base leading-7 text-slate-600 dark:text-slate-300">
                  Die App ist für den privaten Einzelbetrieb abgesichert: Zugangscode, geschützte API,
                  kontrollierte Herkunftsfreigaben und keine offenen Alarm-Endpunkte.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                {[
                  "API hinter Session-Cookie",
                  "Zugriffe auf erlaubte Domains begrenzt",
                  "Alarme und Einstellungen geschützt",
                ].map((item) => (
                  <div key={item} className="rounded-[1.6rem] border border-black/8 bg-white/75 p-4 text-sm font-semibold text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
                    {item}
                  </div>
                ))}
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                {[
                  ["Signale zuerst", "Morning Briefing, Watchlist und Echtzeitdaten direkt im Startpfad."],
                  ["Privat", "Nur dein Arbeitsbereich, keine offene Mehrbenutzerfläche."],
                  ["Handlungsbereit", "Score, Paper-Trading und Sitzungslisten in einem Ablauf."],
                ].map(([title, body]) => (
                  <div
                    key={title}
                    className="rounded-[1.7rem] border border-black/8 bg-white/75 p-5 dark:border-white/10 dark:bg-white/5"
                  >
                    <div className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400">
                      {title}
                    </div>
                    <div className="mt-3 text-sm leading-6 text-slate-700 dark:text-slate-300">{body}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="order-first surface-strong rounded-[2.4rem] p-6 sm:p-8 lg:order-last border border-white/12 bg-gradient-to-b from-[#181b26] to-[#0e1017] shadow-[0_24px_64px_rgba(0,0,0,0.6)]">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.22em] text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Sicherer Zugang
              </div>
              <div className="mt-4 text-3xl font-black tracking-tight text-white">
                Zugangscode eingeben
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-300">
                {configured
                  ? "Nur mit autorisierter lokaler Session wird der private Arbeitsbereich geladen."
                  : status.includes("automatisch erneut geprüft")
                    ? "Der Server startet noch. Die Verbindung wird im Hintergrund erneut geprüft."
                  : "Der Server braucht noch APP_ACCESS_PASSWORD und APP_SESSION_SECRET."}
              </p>
              <div className="mt-6 space-y-3">
                <div className="relative">
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") submit();
                    }}
                    aria-label="6-stelliger Zugangscode"
                    className="login-password-input w-full rounded-[1.2rem] border px-4 py-3.5 text-sm font-semibold tracking-wider text-white outline-none"
                    placeholder="6-stelliger Zugangscode"
                    autoFocus
                  />
                </div>
                <label className="flex items-center gap-2.5 rounded-[1rem] border border-white/12 bg-white/[0.04] px-3.5 py-2.5 text-xs font-medium text-slate-200 cursor-pointer hover:bg-white/[0.07] transition-colors">
                  <input
                    type="checkbox"
                    checked={rememberDevice}
                    onChange={(e) => setRememberDevice(e.target.checked)}
                    className="h-4 w-4 rounded border-white/30 bg-transparent text-emerald-500 focus:ring-emerald-500/30"
                  />
                  Auf diesem Gerät angemeldet bleiben (7 Tage)
                </label>
                <button
                  onClick={submit}
                  disabled={submitting || !configured}
                  className="login-submit-btn w-full rounded-[1.2rem] px-4 py-3.5 text-xs font-extrabold uppercase tracking-[0.18em] shadow-lg disabled:opacity-50"
                >
                  {submitting ? "Zugang wird autorisiert..." : "Arbeitsbereich entsperren"}
                </button>
              </div>
              <div className="mt-6 grid grid-cols-2 gap-3">
                <div className="rounded-[1.2rem] border border-white/10 bg-white/[0.04] p-4">
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
                    Zugangsmodell
                  </div>
                  <div className="mt-1.5 text-sm font-bold text-white">Ein privater Zugangscode</div>
                </div>
                <div className="rounded-[1.2rem] border border-white/10 bg-white/[0.04] p-4">
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
                    Plattform
                  </div>
                  <div className="mt-1.5 text-sm font-bold text-white">Für Web und Smartphone</div>
                </div>
              </div>
              {status ? (
                <div className={`mt-4 rounded-xl border p-3.5 text-xs font-semibold leading-relaxed ${
                  status.includes("401") || status.includes("403")
                    ? "border-rose-500/30 bg-rose-500/15 text-rose-200"
                    : status.includes("500")
                    ? "border-amber-500/30 bg-amber-500/15 text-amber-200"
                    : "border-emerald-500/30 bg-emerald-500/15 text-emerald-200"
                }`}>
                  {status.includes("500")
                    ? "Keine Verbindung zum Server. Bitte den Backend-Status prüfen."
                    : status.includes("401") || status.includes("403")
                      ? "Der eingegebene Zugangscode ist ungültig. Bitte erneut versuchen."
                      : status}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function AppContent() {
  const ONBOARDING_DISMISSED_AT_KEY = "onboardingDismissedAt";
  const ONBOARDING_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
  const ONBOARDING_NUDGE_ENABLED = false;
  const { theme, setTheme } = useTheme();
  const toggleTheme = () =>
    setTheme(
      theme === "premium-light"
        ? "dark"
        : theme === "dark"
          ? "terminal-hud"
          : "premium-light",
    );
  const installPrompt = useInstallPrompt();
  const [activeTab, setActiveTab] = useState<Tab>(() => {
    return (localStorage.getItem("activeTab") as Tab) || "dashboard";
  });
  const [uiMode, setUiMode] = useState<"compact" | "pro">(() => {
    try {
      return localStorage.getItem("brokerfreund:uiMode") === "compact" ? "compact" : "pro";
    } catch {
      return "pro";
    }
  });
  const [abbrHoverEnabled, setAbbrHoverEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem("brokerfreund:abbrHover") !== "0";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("brokerfreund:uiMode", uiMode);
    } catch {
      // ignore storage errors
    }
  }, [uiMode]);
  useEffect(() => {
    try {
      localStorage.setItem("brokerfreund:abbrHover", abbrHoverEnabled ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, [abbrHoverEnabled]);
  const [analysis, setAnalysis] = useState<AnalysisData | null>(() => {
    const saved = localStorage.getItem("lastAnalysis");
    return saved ? JSON.parse(saved) : null;
  });
  const [loading, setLoading] = useState(false);
  const [pendingAnalysisTicker, setPendingAnalysisTicker] = useState("");
  const [lastRequestedTicker, setLastRequestedTicker] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [searchResolution, setSearchResolution] = useState<{
    query: string;
    ticker: string;
    name?: string;
    confidence?: string;
  } | null>(null);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isHealthOpen, setIsHealthOpen] = useState(false);
  const [isAlarmCenterOpen, setIsAlarmCenterOpen] = useState(false);
  const [isHeaderMenuOpen, setIsHeaderMenuOpen] = useState(false);
  const [showMarketStrips, setShowMarketStrips] = useState<boolean>(() => {
    try {
      return localStorage.getItem("brokerfreund:showMarketStrips") !== "0";
    } catch {
      return true;
    }
  });
  const toggleMarketStrips = () => {
    setShowMarketStrips((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("brokerfreund:showMarketStrips", next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  };
  const [isQuickSearchOpen, setIsQuickSearchOpen] = useState(false);
  const [quickSearchQuery, setQuickSearchQuery] = useState("");
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [hideOnboardingNudge, setHideOnboardingNudge] = useState(false);
  const [auth, setAuth] = useState<AuthState>({
    loading: true,
    authenticated: false,
    configured: false,
    profile: null,
  });
  const [authStatus, setAuthStatus] = useState("");
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [marketMoversWindow, setMarketMoversWindow] = useState<MoversWindow>("1w");
  const { items: tapeMovers, status: marketMoversStatus, retry: retryMarketMovers } = useMarketMovers(marketMoversWindow, auth.authenticated, marketMoversToTape);
  const [globalBrief, setGlobalBrief] = useState<any>(null);
  const [regionalSnapshot, setRegionalSnapshot] = useState<any>(null);
  const [globalBriefStatus, setGlobalBriefStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [briefReloadTick, setBriefReloadTick] = useState(0);
  const [signalScoreContext, setSignalScoreContext] = useState<any>(null);
  const [learningContext, setLearningContext] = useState<any>(null);
  const [tradingEdge, setTradingEdge] = useState<any>(null);
  const [tradingEdgeLoading, setTradingEdgeLoading] = useState(false);
  const [dashboardFocus, setDashboardFocus] = useState<"all" | "brief" | "map">("all");

  // TradingView-style global keyboard shortcuts (Ctrl+K Quick Search, Alt+B KI Desk, Esc Close)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsQuickSearchOpen((prev) => !prev);
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setIsChatOpen((prev) => !prev);
        return;
      }
      if (e.key === "Escape") {
        if (isQuickSearchOpen) setIsQuickSearchOpen(false);
        else if (isAlarmCenterOpen) setIsAlarmCenterOpen(false);
        else if (isChatOpen) setIsChatOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isQuickSearchOpen, isAlarmCenterOpen, isChatOpen]);
  const [selectedGeoRegion, setSelectedGeoRegion] = useState("Europe");
  const [watchlist, setWatchlist] = useState<WatchlistSnapshot | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchRequestIdRef = useRef(0);
  const briefRequestIdRef = useRef(0);
  const discoveryAnalyzeEnabledAtRef = useRef(0);
  const installHelpDialogRef = useAccessibleDialog<HTMLDivElement>(
    showInstallHelp,
    () => setShowInstallHelp(false),
  );
  const globalBriefSlow = useSlowProviderState(
    globalBriefStatus === "loading" || globalBriefStatus === "idle",
    6500,
  );

  const {
    portfolios,
    loading: portfolioLoading,
    dataSource: portfolioDataSource,
    dataSourceMessage: portfolioDataSourceMessage,
    createPortfolio,
    deletePortfolio,
    addHolding,
    updateHolding,
    removeHolding,
    needsRestore,
    cachedPortfolios,
    restoreFromCache,
    discardRestore,
    refresh: refreshPortfolios,
  } = usePortfolios(auth.authenticated);

  const { currency, setCurrency, formatPrice } = useCurrency();
  const safeWatchlistItems = Array.isArray(watchlist?.items) ? watchlist.items : [];
  const safePortfolios: Portfolio[] = Array.isArray(portfolios) ? portfolios : [];
  const getSafeHoldings = (portfolio: Portfolio): Holding[] =>
    Array.isArray(portfolio?.holdings) ? portfolio.holdings : [];
  const watchlistTickerSymbols = safeWatchlistItems
    .filter((item) => item.kind === "ticker" && item.value)
    .map((item) => (item.value || "").toUpperCase());
  const portfolioTickerSymbols = safePortfolios
    .flatMap((portfolio) => getSafeHoldings(portfolio))
    .map((holding) => (holding.ticker || "").toUpperCase())
    .filter(Boolean);
  const briefWatchlistSymbols = Array.isArray((globalBrief as any)?.watchlist_impact)
    ? ((globalBrief as any).watchlist_impact as any[])
        .map((item) => String(item?.ticker || "").toUpperCase())
        .filter(Boolean)
    : [];
  const userTrackedSymbols = Array.from(
    new Set([
      ...watchlistTickerSymbols,
      ...portfolioTickerSymbols,
      ...briefWatchlistSymbols,
    ].filter(Boolean) as string[]),
  ).slice(0, 20);
  const headerFallbackSymbols = ["SPY", "QQQ", "AAPL", "NVDA", "MSFT", "AMZN", "META", "BTC-USD", "GLD"];
  const favoriteSymbols = userTrackedSymbols.length ? userTrackedSymbols : headerFallbackSymbols;
  const favoriteMarqueeBase = useMemo(() => {
    const base = favoriteSymbols.length > 0 ? favoriteSymbols : headerFallbackSymbols;
    const minItems = 8;
    if (base.length >= minItems) return base;
    const repeated: string[] = [];
    while (repeated.length < minItems) {
      repeated.push(...base);
    }
    return repeated;
  }, [favoriteSymbols]);
  const favoriteTapeLabel = userTrackedSymbols.length ? "Watchlist / Portfolio" : "Marktüberblick";
  const {
    quotes: headerQuotes,
    connected: headerRealtimeConnected,
    connectionState: headerConnectionState,
    transportMode: headerTransportMode,
    liveAlerts: wsLiveAlerts,
  } = useRealtimeFeed(favoriteSymbols, auth.authenticated);
  const portfolioSnapshotForChat = useMemo(() => {
    const holdings = safePortfolios.flatMap((portfolio) =>
      getSafeHoldings(portfolio).map((holding) => {
        const ticker = String(holding.ticker || "").toUpperCase();
        const shares = Number(holding.shares || 0);
        const buyPrice = holding.buyPrice != null ? Number(holding.buyPrice) : null;
        const quotePrice = headerQuotes?.[ticker]?.price != null ? Number(headerQuotes[ticker].price) : null;
        const currentValue = quotePrice != null ? quotePrice * shares : null;
        const costBasis = buyPrice != null ? buyPrice * shares : null;
        const returnSinceBuy = currentValue != null && costBasis != null ? currentValue - costBasis : null;
        const returnSinceBuyPct =
          quotePrice != null && buyPrice != null && buyPrice > 0 ? ((quotePrice / buyPrice) - 1) * 100 : null;
        return {
          ticker,
          shares,
          buy_price: buyPrice,
          purchase_date: holding.purchaseDate ?? null,
          current_price: quotePrice,
          current_value: currentValue,
          return_since_buy: returnSinceBuy,
          return_since_buy_pct: returnSinceBuyPct,
          portfolio: portfolio.name,
        };
      }),
    );
    const totalValue = holdings.reduce((sum, holding) => sum + Number(holding.current_value || 0), 0);
    const totalCost = holdings.reduce((sum, holding) => {
      const buyPrice = holding.buy_price;
      return sum + (buyPrice != null ? buyPrice * Number(holding.shares || 0) : 0);
    }, 0);
    const totalReturn = holdings.reduce((sum, holding) => sum + Number(holding.return_since_buy || 0), 0);
    return {
      summary: {
        num_holdings: holdings.length,
        portfolios: safePortfolios.length,
        total_value: totalValue || null,
        return_since_buy: totalReturn || null,
        return_since_buy_pct: totalCost > 0 ? (totalReturn / totalCost) * 100 : null,
      },
      holdings: holdings.slice(0, 50),
    };
  }, [headerQuotes, safePortfolios]);
  const decisionBrief = useMemo(() => guardBriefForDecisions(globalBrief), [globalBrief]);
  const briefSummaryForChat = useMemo(
    () =>
      decisionBrief
        ? {
            headline: decisionBrief.headline,
            opening_bias: decisionBrief.opening_bias,
            macro_regime: decisionBrief.macro_regime,
            quality: decisionBrief.quality || null,
            decision_gate: decisionBrief.decision_gate || { allowed: true },
            trade_setups: (decisionBrief.trade_setups || []).slice(0, 5),
            setup_board: decisionBrief.setup_board || null,
            learning_adjustments: decisionBrief.learning_adjustments || [],
            congress_watch: (decisionBrief.congress_watch || []).slice(0, 5),
            event_pings: (decisionBrief.event_pings || []).slice(0, 5),
            earnings_calendar: (decisionBrief.earnings_calendar || []).slice(0, 8),
            earnings_results: (decisionBrief.earnings_results || []).slice(0, 6),
            market_movers: {
              gainers: (decisionBrief.market_movers?.gainers || []).slice(0, 6),
              losers: (decisionBrief.market_movers?.losers || []).slice(0, 6),
            },
            product_catalysts: (decisionBrief.product_catalysts || []).slice(0, 6),
            watchlist_impact: (decisionBrief.watchlist_impact || []).slice(0, 8),
            prediction_signals: (decisionBrief.prediction_signals || []).slice(0, 6),
          }
        : null,
    [decisionBrief],
  );

  const [liveWebAlerts, setLiveWebAlerts] = useState<any[]>([]);
  const [dismissedAlertIds, setDismissedAlertIds] = useState<string[]>([]);
  const [bootstrapActiveTrades, setBootstrapActiveTrades] = useState<any[]>([]);
  const [bootstrapRsLeaders, setBootstrapRsLeaders] = useState<any[]>([]);
  const [bootstrapSuitabilityMap, setBootstrapSuitabilityMap] = useState<Record<string, any>>({});
  const prefetchedTickersRef = useRef<Set<string>>(new Set());
  const [browserPushPermission, setBrowserPushPermission] = useState<string>(() =>
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported",
  );

  useEffect(() => {
    if (Array.isArray(wsLiveAlerts) && wsLiveAlerts.length > 0) {
      setLiveWebAlerts((prev) => {
        const merged = [...wsLiveAlerts, ...prev];
        return merged.filter((item, index, arr) => item?.id && arr.findIndex((x) => x?.id === item.id) === index).slice(0, 12);
      });
    }
  }, [wsLiveAlerts]);

  // Instant Dashboard Bootstrap: hydrates cached brief, scoreboard, trading_edge, learning, active_trades, RS, and suitability in 1 call
  useEffect(() => {
    if (!auth.authenticated) return;
    let cancelled = false;
    fetch("/api/dashboard/bootstrap?fast=true")
      .then((res) => (res.ok ? res.json() : null))
      .then((boot) => {
        if (cancelled || !boot) return;
        if (boot.brief) {
          setGlobalBrief((prev: any) => prev || boot.brief);
          setGlobalBriefStatus((prev) => (prev === "loading" ? "ready" : prev));
          if (boot.brief.regions) {
            setRegionalSnapshot((prev: any) => prev || { regions: boot.brief.regions, macro: boot.brief.macro });
          }
        }
        if (boot.scoreboard) {
          setSignalScoreContext((prev: any) => prev || boot.scoreboard);
        }
        if (boot.trading_edge) {
          setTradingEdge((prev: any) => prev || boot.trading_edge);
          setTradingEdgeLoading(false);
        }
        if (boot.learning) {
          setLearningContext((prev: any) => prev || boot.learning);
        }
        if (Array.isArray(boot.active_trades?.trades)) {
          setBootstrapActiveTrades(boot.active_trades.trades);
        }
        if (Array.isArray(boot.relative_strength?.leaders)) {
          setBootstrapRsLeaders(boot.relative_strength.leaders);
        }
        if (boot.suitability_map && typeof boot.suitability_map === "object") {
          setBootstrapSuitabilityMap(boot.suitability_map);
        }
        if (Array.isArray(boot.live_alerts) && boot.live_alerts.length > 0) {
          setLiveWebAlerts((prev) => (prev.length > 0 ? prev : boot.live_alerts));
        }
      })
      .catch(() => {
        // fallback to normal individual loaders
      });
    return () => {
      cancelled = true;
    };
  }, [auth.authenticated]);

  const prefetchTickerDossier = (rawTicker: string) => {
    const normalized = normalizeTickerInput(rawTicker);
    if (!normalized || prefetchedTickersRef.current.has(normalized)) return;
    if (getCachedAnalysis(normalized)) {
      prefetchedTickersRef.current.add(normalized);
      return;
    }
    prefetchedTickersRef.current.add(normalized);
    void fetch(`/api/history/${encodeURIComponent(normalized)}?period=6mo&interval=1d`).catch(() => undefined);
    void fetch(`/api/analyze/${encodeURIComponent(normalized)}?fast=true`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.ticker && !getCachedAnalysis(normalized)) {
          cacheAnalysis(normalized, data as AnalysisData);
        }
      })
      .catch(() => undefined);
  };

  const requestBrowserPushPermission = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    try {
      const perm = await Notification.requestPermission();
      setBrowserPushPermission(perm);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!auth.authenticated) return;
    let cancelled = false;
    const seenIdsKey = "broker_freund_notified_web_alerts_v1";
    const pollLiveAlerts = async () => {
      if (isPageHidden()) return;
      try {
        const res = await fetch("/api/alerts/live-feed?limit=8");
        if (!res.ok) return;
        const payload = await res.json();
        const items = Array.isArray(payload?.alerts) ? payload.alerts : [];
        if (cancelled) return;
        setLiveWebAlerts(items);
        if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
          let notified: string[] = [];
          try {
            notified = JSON.parse(sessionStorage.getItem(seenIdsKey) || "[]");
          } catch {
            notified = [];
          }
          let changed = false;
          for (const item of items.slice(0, 3)) {
            const id = String(item?.id || "");
            if (!id || notified.includes(id)) continue;
            notified.push(id);
            changed = true;
            const dirLabel = item?.trade_direction ? ` [${item.trade_direction}]` : "";
            try {
              new Notification(`${stripDisplayEmojis(item?.title || "Live Markt-Signal")}${dirLabel}`, {
                body: stripDisplayEmojis(item?.message || ""),
                tag: id,
              });
            } catch {
              // ignore notification error
            }
          }
          if (changed) {
            sessionStorage.setItem(seenIdsKey, JSON.stringify(notified.slice(-40)));
          }
        }
      } catch {
        // ignore transient network errors
      }
    };
    const cancelInitial = scheduleIdleAfter(pollLiveAlerts, 900);
    const interval = window.setInterval(pollLiveAlerts, 25000);
    return () => {
      cancelled = true;
      cancelInitial();
      window.clearInterval(interval);
    };
  }, [auth.authenticated]);

  useEffect(() => {
    if (!auth.authenticated) return;

    let cancelled = false;

    const loadWatchlist = async () => {
      if (isPageHidden()) return;
      try {
        const payload = await fetchJsonWithRetry<WatchlistSnapshot>("/api/signals/watchlist", undefined, {
          retries: 0,
          retryDelayMs: 250,
          timeoutMs: 4500,
        });
        if (!cancelled) {
          setWatchlist(payload || { items: [] });
        }
      } catch {
        if (!cancelled) {
          setWatchlist({ items: [] });
        }
      }
    };

    loadWatchlist();
    const watchlistInterval = window.setInterval(loadWatchlist, 90000);
    return () => {
      cancelled = true;
      window.clearInterval(watchlistInterval);
    };
  }, [auth.authenticated]);

  useEffect(() => {
    if (!auth.authenticated) return;
    let cancelled = false;
    const loadSignalContext = async () => {
      if (isPageHidden()) return;
      try {
        const payload = await fetchJsonWithRetry<any>("/api/signals/scoreboard", undefined, {
          retries: 1,
          retryDelayMs: 700,
        });
        if (!cancelled) {
          setSignalScoreContext(payload);
        }
      } catch {
        if (!cancelled) {
          setSignalScoreContext(null);
        }
      }
    };
    const cancelIdle = scheduleIdleAfter(loadSignalContext, 1800);
    const interval = window.setInterval(loadSignalContext, 120000);
    return () => {
      cancelled = true;
      cancelIdle();
      window.clearInterval(interval);
    };
  }, [auth.authenticated]);

  useEffect(() => {
    if (!auth.authenticated) return;

    let cancelled = false;
    const loadLearningContext = async () => {
      if (isPageHidden()) return;
      try {
        const payload = await fetchJsonWithRetry<any>("/api/learning/forecasts", undefined, {
          retries: 1,
          retryDelayMs: 700,
          timeoutMs: 12000,
        });
        if (!cancelled) {
          setLearningContext(payload);
        }
      } catch {
        if (!cancelled) {
          setLearningContext(null);
        }
      }
    };
    const cancelIdle = scheduleIdleAfter(loadLearningContext, 3500);
    const interval = window.setInterval(loadLearningContext, 180000);
    return () => {
      cancelled = true;
      cancelIdle();
      window.clearInterval(interval);
    };
  }, [auth.authenticated]);

  useEffect(() => {
    if (!auth.authenticated) return;
    let cancelled = false;
    const controller = new AbortController();

    const warmBackgroundData = async () => {
      if (isPageHidden() || shouldReduceBackgroundWork()) return;
      // Only preload UI screen chunks on idle; avoid hitting heavy backend discovery
      // endpoints (/stars, /sentiment-heatmap) until the user opens the Markets tab.
      const ticker = analysis?.ticker?.toUpperCase();
      if (ticker && activeTab === "analyze") {
        const historyPath = `/api/history/${encodeURIComponent(ticker)}?period=1mo&interval=1d`;
        await fetchJsonWithRetry<any>(historyPath, { signal: controller.signal }, {
          retries: 0,
          retryDelayMs: 250,
          timeoutMs: 9000,
        }).catch(() => undefined);
      }
      if (cancelled) return;
      preloadLazyScreens();
    };

    const cancelIdle = scheduleIdleAfter(() => {
      void warmBackgroundData();
    }, 3500);

    return () => {
      cancelled = true;
      controller.abort();
      cancelIdle();
    };
  }, [auth.authenticated, analysis?.ticker, activeTab]);

  useEffect(() => {
    if (!auth.authenticated) return;
    let cancelled = false;

    const loadRegions = async () => {
      if (isPageHidden()) return;
      try {
        const payload = await fetchJsonWithRetry<any>("/api/market/regions", undefined, {
          retries: 1,
          retryDelayMs: 500,
          timeoutMs: 7000,
        });
        if (!cancelled) {
          setRegionalSnapshot(payload);
          setSelectedGeoRegion(payload?.regions?.europe?.label || payload?.regions?.asia?.label || "Europe");
        }
      } catch {
        if (!cancelled) setRegionalSnapshot(null);
      }
    };

    const cancelIdle = scheduleIdleAfter(() => {
      void loadRegions();
    }, 900);
    const interval = window.setInterval(loadRegions, 90000);
    return () => {
      cancelled = true;
      cancelIdle();
      window.clearInterval(interval);
    };
  }, [auth.authenticated, briefReloadTick]);

  useEffect(() => {
    if (!auth.authenticated) return;

    let cancelled = false;
    let retryTimeout: number | undefined;
    let retryDelayMs = 12000;

    const loadGlobalBrief = async () => {
      if (isPageHidden()) return;
      let displayableBriefLoaded = false;
      let currentBriefLoaded = false;
      const requestId = briefRequestIdRef.current + 1;
      briefRequestIdRef.current = requestId;
      if (!cancelled) setGlobalBriefStatus("loading");
      const timeoutGuard = window.setTimeout(() => {
        if (!cancelled && briefRequestIdRef.current === requestId && !displayableBriefLoaded) {
          setGlobalBriefStatus("error");
        }
      }, 45000);
      try {
        try {
          const fastPayload = await fetchJsonWithRetry<any>("/api/market/morning-brief?fast=true", undefined, {
            retries: 2,
            retryDelayMs: 600,
            timeoutMs: 15000,
          });
          if (!cancelled && briefRequestIdRef.current === requestId) {
            setGlobalBrief(fastPayload);
            if (fastPayload?.regions) {
              setRegionalSnapshot((prev: any) => prev || { regions: fastPayload.regions, macro: fastPayload.macro });
            }
            setSelectedGeoRegion(fastPayload?.regions?.europe?.label || fastPayload?.regions?.usa?.label || "Europe");
            const fastState = getBriefLoadState(fastPayload);
            displayableBriefLoaded = fastState.displayable;
            currentBriefLoaded = fastState.current;
            setGlobalBriefStatus(displayableBriefLoaded ? "ready" : "loading");
          }
        } catch (fastErr) {
          console.warn("Fast morning brief load failed, continuing to full fetch:", fastErr);
        }

        // Only trigger the heavy un-cached brief build if fast brief wasn't already current
        if (!currentBriefLoaded) {
          await new Promise((resolve) => window.setTimeout(resolve, 300));
          const payload = await fetchJsonWithRetry<any>("/api/market/morning-brief", undefined, {
            retries: 2,
            retryDelayMs: 800,
            timeoutMs: 35000,
          });
          if (!cancelled && briefRequestIdRef.current === requestId) {
            const fullState = getBriefLoadState(payload);
            const fullBriefDisplayable = fullState.displayable;
            const fullBriefCurrent = fullState.current;
            if (fullBriefCurrent || !displayableBriefLoaded) {
              setGlobalBrief(payload);
              setSelectedGeoRegion(payload?.regions?.europe?.label || payload?.regions?.usa?.label || "Europe");
            }
            displayableBriefLoaded = displayableBriefLoaded || fullBriefDisplayable;
            currentBriefLoaded = currentBriefLoaded || fullBriefCurrent;
            if (currentBriefLoaded) retryDelayMs = 12000;
            setGlobalBriefStatus(displayableBriefLoaded ? "ready" : "error");
          }
        } else {
          retryDelayMs = 12000;
        }
      } catch {
        if (!cancelled && briefRequestIdRef.current === requestId && !displayableBriefLoaded) {
          setGlobalBriefStatus("error");
        }
      } finally {
        window.clearTimeout(timeoutGuard);
        if (!cancelled && briefRequestIdRef.current === requestId && !currentBriefLoaded) {
          window.clearTimeout(retryTimeout);
          const delay = retryDelayMs;
          retryDelayMs = Math.min(retryDelayMs * 2, 60000);
          retryTimeout = window.setTimeout(() => {
            if (isPageHidden() || !navigator.onLine) return;
            void loadGlobalBrief();
          }, delay);
        }
      }
    };

    loadGlobalBrief();
    const interval = window.setInterval(loadGlobalBrief, 300000);
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimeout);
      window.clearInterval(interval);
    };
  }, [auth.authenticated, briefReloadTick]);

  // Trading edge - heavy payload, loaded separately with own spinner.
  // Refresh every 5 min; backend caches per-component (10min - 6h).
  useEffect(() => {
    if (!auth.authenticated || activeTab !== "dashboard") return;
    let cancelled = false;
    const loadEdge = async () => {
      setTradingEdgeLoading(true);
      try {
        const payload = await fetchJsonWithRetry<any>("/api/market/trading-edge", undefined, {
          retries: 1,
          retryDelayMs: 1000,
          timeoutMs: 15000,
        });
        if (!cancelled) setTradingEdge(payload);
      } catch {
        if (!cancelled) setTradingEdge(null);
      } finally {
        if (!cancelled) setTradingEdgeLoading(false);
      }
    };
    const cancelIdle = scheduleIdleAfter(loadEdge, 5000);
    const interval = window.setInterval(loadEdge, 300000);
    return () => {
      cancelled = true;
      cancelIdle();
      window.clearInterval(interval);
    };
  }, [auth.authenticated, activeTab]);

  const refreshAuth = async (timeoutMs = 6000) => {
    const payload = await fetchJsonWithRetry<any>("/api/auth/status", undefined, {
      retries: 0,
      timeoutMs,
    });
    setAuth({
      loading: false,
      authenticated: Boolean(payload.authenticated),
      configured: Boolean(payload.configured),
      profile: payload.profile || null,
    });
  };

  useEffect(() => {
    let cancelled = false;
    let retryTimeout: number | undefined;
    let checkAttempt = 0;

    const checkAuth = async () => {
      try {
        await refreshAuth(checkAttempt === 0 ? 12000 : 20000);
        if (!cancelled) setAuthStatus("");
      } catch {
        if (cancelled) return;
        checkAttempt += 1;
        const reconnecting = checkAttempt < 2;
        setAuth({
          loading: reconnecting,
          authenticated: false,
          configured: false,
          profile: null,
        });
        setAuthStatus("Server wird noch verbunden. Der Zugang wird automatisch erneut geprüft.");
        retryTimeout = window.setTimeout(checkAuth, reconnecting ? 2500 : 12000);
      }
    };

    void checkAuth();
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimeout);
    };
  }, []);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("app:auth-state", {
        detail: { authenticated: auth.authenticated },
      }),
    );
  }, [auth.authenticated]);

  useEffect(() => {
    // Silent start: onboarding should never auto-block app opening.
    setShowOnboarding(false);
  }, [auth.authenticated, auth.profile]);

  useEffect(() => {
    const onUnauthorized = () => {
      setAuth((prev) => ({ ...prev, authenticated: false }));
      setAuthStatus("Session abgelaufen. Bitte erneut anmelden.");
    };
    window.addEventListener("app:unauthorized", onUnauthorized);
    return () => window.removeEventListener("app:unauthorized", onUnauthorized);
  }, []);

  useEffect(() => {
    localStorage.setItem("activeTab", activeTab);
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === "discovery") {
      // Guard against click-through when switching tabs:
      // prevents accidental immediate jump into Analyze.
      discoveryAnalyzeEnabledAtRef.current = Date.now() + 2800;
    }
  }, [activeTab]);

  useEffect(() => {
    if (analysis) {
      localStorage.setItem("lastAnalysis", JSON.stringify(analysis));
    }
  }, [analysis]);

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
    };
  }, []);

  const handleLogin = async (password: string, rememberDevice: boolean) => {
    setAuthStatus("");
    const payload = await fetchJsonWithRetry<any>(
      "/api/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, remember_device: rememberDevice }),
      },
      { retries: 0, timeoutMs: 12000 },
    );
    setAuth({
      loading: false,
      authenticated: true,
      configured: true,
      profile: payload.profile || null,
    });
  };

  const loginAction = async (password: string, rememberDevice: boolean) => {
    try {
      await handleLogin(password, rememberDevice);
    } catch (err) {
      const statusCode = (err as Error & { status?: number } | null)?.status;
      setAuthStatus(
        statusCode === 401
          ? "Der Zugangscode ist nicht korrekt."
          : statusCode === 429
            ? "Zu viele Versuche. Bitte warte bis die Zugangssperre abgelaufen ist."
            : err instanceof Error
              ? err.message
              : "Der Zugang konnte nicht geprüft werden.",
      );
      throw err;
    }
  };

  const handleLogout = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Network error - clear local session anyway
    }
    setAuth((prev) => ({ ...prev, authenticated: false }));
    setAuthStatus("Abgemeldet.");
  };

  const shouldResolveBeforeAnalyze = (raw: string, normalized: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return false;
    if (trimmed.includes("(") && trimmed.includes(")")) return false;
    const compactInput = trimmed.replace(/^[#$]+/, "");
    const directTickerShape = /^[A-Z0-9.^=-]{1,12}$/.test(compactInput);
    if (directTickerShape && normalized.length <= 12) return false;
    if (/^[a-z][a-z0-9.-]{2,20}$/.test(compactInput) && normalized === compactInput.toUpperCase()) return true;
    return (
      /\s/.test(trimmed) ||
      /[&+]/.test(trimmed) ||
      trimmed.length > 12 ||
      normalized.split("-").length > 2 ||
      trimmed !== trimmed.toUpperCase()
    );
  };

  const resolveTickerForAnalyze = async (raw: string, controller: AbortController) => {
    const normalized = normalizeTickerInput(raw);
    if (!normalized || !shouldResolveBeforeAnalyze(raw, normalized)) {
      setSearchResolution(null);
      return normalized;
    }
    try {
      const payload = await fetchJsonWithRetry<any>(
        `/api/search/resolve?q=${encodeURIComponent(raw.trim())}`,
        { signal: controller.signal },
        { retries: 1, retryDelayMs: 200, timeoutMs: 4500 },
      );
      const bestTicker = payload?.ticker || normalizeTickerInput(payload?.normalized || "");
      if (bestTicker && bestTicker !== normalized) {
        setSearchResolution({
          query: raw.trim(),
          ticker: bestTicker,
          name: payload?.name,
          confidence: payload?.confidence,
        });
      } else {
        setSearchResolution(null);
      }
      return bestTicker || normalized;
    } catch {
      setSearchResolution(null);
      return normalized;
    }
  };

  const handleSearch = async (ticker: string, forceRefresh = false) => {
    const requestId = searchRequestIdRef.current + 1;
    searchRequestIdRef.current = requestId;
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setLoading(true);
    setError(null);
    setSearchResolution(null);
    setAnalysis(null);
    setActiveTab("analyze");

    let searchTicker = normalizeTickerInput(ticker);
    setLastRequestedTicker(searchTicker || ticker);
    setPendingAnalysisTicker(searchTicker || ticker);
    try {
      searchTicker = await resolveTickerForAnalyze(ticker, controller);
      if (controller.signal.aborted || searchRequestIdRef.current !== requestId || !searchTicker) return;
      setLastRequestedTicker(searchTicker);
      setPendingAnalysisTicker(searchTicker);
      const cached = forceRefresh ? null : getCachedAnalysis(searchTicker);
      if (cached) {
        setAnalysis(cached);
        setLoading(false);
        setPendingAnalysisTicker("");
        return;
      }

      // Fast-First Turbo Dossier (<1.5s): render core analysis immediately, then enrich with full dossier
      try {
        const fastData = await fetchJsonWithRetry<any>(
          `/api/analyze/${encodeURIComponent(searchTicker)}?fast=true`,
          { signal: controller.signal },
          { retries: 0, retryDelayMs: 250, timeoutMs: 12000 },
        );
        if (!controller.signal.aborted && searchRequestIdRef.current === requestId && fastData?.ticker) {
          setAnalysis(fastData);
          setLoading(false);
          setPendingAnalysisTicker("");
        }
      } catch {
        // continue to full analysis fetch
      }

      const data = await fetchJsonWithRetry<any>(
        `/api/analyze/${encodeURIComponent(searchTicker)}`,
        { signal: controller.signal },
        { retries: 0, retryDelayMs: 400, timeoutMs: 45000 },
      );
      if (controller.signal.aborted || searchRequestIdRef.current !== requestId) return;
      cacheAnalysis(searchTicker, data as AnalysisData);
      setAnalysis(data);
    } catch (err) {
      if (controller.signal.aborted || searchRequestIdRef.current !== requestId) return;
      const message = err instanceof Error ? err.message : "An error occurred";
      setAnalysis((prev) => {
        if (!prev) {
          if (message.toLowerCase().includes("timeout")) {
            setError(`Die Analyse für ${searchTicker} dauert zu lange. Bitte erneut starten oder den Ticker direkt eingeben.`);
          } else {
            setError(`Die Analyse für ${searchTicker} konnte nicht geladen werden. ${message}`);
          }
        }
        return prev;
      });
    } finally {
      if (!controller.signal.aborted && searchRequestIdRef.current === requestId) {
        setLoading(false);
        setPendingAnalysisTicker("");
      }
    }
  };

  const handleDiscoveryAnalyze = (ticker: string) => {
    if (Date.now() < discoveryAnalyzeEnabledAtRef.current) return;
    void handleSearch(ticker);
  };

  const selectTab = (tab: Tab) => {
    if (tab === "discovery") {
      // Reset click-through guard on every explicit discovery tab click.
      discoveryAnalyzeEnabledAtRef.current = Date.now() + 2800;
    }
    setActiveTab(tab);
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: "auto" });
      document.getElementById("main-content")?.focus({ preventScroll: true });
    });
  };

  const handleInstallApp = async () => {
    if (installPrompt.canInstall) {
      await installPrompt.install();
      return;
    }
    setShowInstallHelp(true);
  };

  if (auth.loading) {
    return (
      <div className="min-h-screen">
        <LoadingState label={authStatus || "Arbeitsbereich wird verbunden..."} />
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <LoginScreen
        configured={auth.configured}
        onLogin={loginAction}
        status={authStatus}
      />
    );
  }

  const showHero = activeTab === "analyze" && !analysis && !loading;
  const geoRegions = normalizeGeoRegions(regionalSnapshot?.regions || decisionBrief?.regions);
  const onboardingDone = Boolean(auth.profile?.onboarding_done);
  const onboardingDismissedAtRaw = localStorage.getItem(ONBOARDING_DISMISSED_AT_KEY);
  const onboardingDismissedAt = onboardingDismissedAtRaw ? Number(onboardingDismissedAtRaw) : 0;
  const onboardingInCooldown =
    Number.isFinite(onboardingDismissedAt) &&
    onboardingDismissedAt > 0 &&
    Date.now() - onboardingDismissedAt < ONBOARDING_DISMISS_COOLDOWN_MS;
  const showOnboardingNudge = !onboardingDone && !onboardingInCooldown && !hideOnboardingNudge;
  const shouldShowOnboardingNudge = ONBOARDING_NUDGE_ENABLED && showOnboardingNudge;
  const activeNavItem = NAV_ITEMS.find((item) => item.id === activeTab) || NAV_ITEMS[0];
  const headerStatusLabel = headerRealtimeConnected ? headerConnectionState : headerTransportMode;
  const briefDecisionCurrent = isBriefDecisionCurrent(globalBrief);
  const hasCurrentGeoData =
    Boolean(regionalSnapshot?.quality?.current) ||
    (briefDecisionCurrent &&
      Object.values(decisionBrief?.regions || {}).some(
        (region: any) => Array.isArray(region?.assets) && region.assets.length > 0,
      ));
  const macroRegimeLabel = localizeMarketRegime(decisionBrief?.macro_regime);
  const briefCommandStats = [
    ["Setups", decisionBrief?.trade_setups?.length || 0, "border-black/6 bg-slate-100/80 text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-slate-200"],
    ["Ereignisse", decisionBrief?.event_pings?.length || 0, "border-black/6 bg-slate-100/80 text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-slate-200"],
    ["Kongress", decisionBrief?.congress_watch?.length || 0, "border-black/6 bg-slate-100/80 text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-slate-200"],
    ["Quartalszahlen", decisionBrief?.earnings_calendar?.length || 0, "border-black/6 bg-slate-100/80 text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-slate-200"],
    ["Produkte", decisionBrief?.product_catalysts?.length || 0, "border-black/6 bg-slate-100/80 text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-slate-200"],
  ];
  const dashboardPriorityCards = [
    {
      label: "Jetzt wichtig",
      title:
        (globalBrief && !briefDecisionCurrent ? "Briefing aktualisieren, bevor du handelst" : "") ||
        normalizeGermanDisplayText(decisionBrief?.opening_bias) ||
        normalizeGermanDisplayText(decisionBrief?.headline) ||
        "Noch kein klares Marktsignal",
      detail:
        globalBrief && !briefDecisionCurrent
          ? "Setups und Ereignisse sind bis zu einem frischen Datenstand gesperrt."
          : decisionBrief?.macro_regime
          ? `Regime: ${macroRegimeLabel}`
          : "Die Datenquelle lädt Setups, Ereignisse und Portfolio-Bezug.",
      tone: "border-black/6 bg-white/80 text-slate-900 shadow-xs dark:border-white/10 dark:bg-white/5 dark:text-white",
    },
    {
      label: "Nächste Prüfung",
      title:
        decisionBrief?.trade_setups?.[0]?.ticker ||
        decisionBrief?.watchlist_impact?.[0]?.ticker ||
        decisionBrief?.product_catalysts?.[0]?.ticker ||
        "Watchlist",
      detail:
        normalizeGermanDisplayText(decisionBrief?.trade_setups?.[0]?.thesis) ||
        normalizeGermanDisplayText(decisionBrief?.watchlist_impact?.[0]?.reason) ||
        normalizeGermanDisplayText(decisionBrief?.product_catalysts?.[0]?.title) ||
        "Nur starke Signale werden in Analyse und Märkte vertieft.",
      tone: "border-black/6 bg-white/80 text-slate-900 shadow-xs dark:border-white/10 dark:bg-white/5 dark:text-white",
    },
    {
      label: "Risiko",
      title:
        normalizeGermanDisplayText(decisionBrief?.risk_note) ||
        normalizeGermanDisplayText(decisionBrief?.event_pings?.[0]?.title) ||
        "Keine harte Bremse",
      detail:
        normalizeGermanDisplayText(decisionBrief?.event_pings?.[0]?.summary) ||
        normalizeGermanDisplayText(decisionBrief?.opening_read?.summary) ||
        "Bei unklaren Daten erst beobachten, dann handeln.",
      tone: "border-black/6 bg-white/80 text-slate-900 shadow-xs dark:border-white/10 dark:bg-white/5 dark:text-white",
    },
  ];
  const favoriteTape = (
    <div className="ticker-marquee-wrap header-favorites-tape flex items-center gap-2.5 rounded-[1.15rem] border border-black/8 bg-white/52 px-2.5 py-1.5 shadow-[0_8px_24px_rgba(17,24,39,0.035)] dark:border-white/10 dark:bg-white/5 sm:px-3">
      <div
        className={`z-10 shrink-0 rounded-full px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] ${
          headerRealtimeConnected
            ? "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
            : "bg-white/80 text-slate-600 ring-1 ring-black/8 dark:bg-white/10 dark:text-slate-300 dark:ring-white/10"
        }`}
      >
        {headerRealtimeConnected
          ? `${favoriteTapeLabel} · ${headerConnectionState}`
          : `${favoriteTapeLabel} · ${headerTransportMode}`}
      </div>
      <div className="header-movers-scroll min-w-0 flex-1 overflow-x-auto no-scrollbar" role="region" aria-label="Watchlist und Portfolio Ticker-Laufband">
        <div className="ticker-marquee-track">
          {[...favoriteMarqueeBase, ...favoriteMarqueeBase].map((symbol, index) => (
            <HeaderTickerChip
              key={`fav-${symbol}-${index}`}
              symbol={symbol}
              quote={headerQuotes[symbol]}
              onSelect={(sym) => void handleSearch(sym)}
              isDuplicate={index >= favoriteMarqueeBase.length}
            />
          ))}
        </div>
      </div>
    </div>
  );
  const moversTape = (
    <div className="ticker-marquee-wrap header-movers-tape rounded-[1.15rem] border border-black/8 bg-white/52 px-2 py-1.5 shadow-[0_8px_24px_rgba(17,24,39,0.035)] dark:border-white/10 dark:bg-white/5 sm:px-3">
      <div className="header-movers-meta flex items-center justify-between gap-3 px-1">
        <div className="flex min-w-0 items-baseline gap-2.5">
          <div className="text-xs font-semibold leading-none text-slate-600 dark:text-slate-300">
            Marktbewegungen
          </div>
          <div className="hidden truncate text-[10px] font-semibold leading-none text-slate-400 sm:block">
            Gewinner &amp; Verlierer
          </div>
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2">
          <div className="hidden text-[9px] font-bold uppercase leading-none tracking-[0.14em] text-slate-400 lg:block">
            Zeitraum
          </div>
          <div className="header-movers-periods flex rounded-full border border-black/8 bg-white/65 p-0.5 dark:border-white/10 dark:bg-white/5" role="group" aria-label="Zeitraum der Marktbewegungen">
            {(["1d", "1w", "1m"] as MoversWindow[]).map((window) => (
              <button
                key={window}
                type="button"
                onClick={() => setMarketMoversWindow(window)}
                aria-pressed={marketMoversWindow === window}
                aria-label={`${({ "1d": "1 Tag", "1w": "1 Woche", "1m": "1 Monat" })[window]}: Marktbewegungen anzeigen`}
                className={`min-h-10 min-w-10 rounded-full px-2.5 py-1 text-[10px] font-extrabold uppercase leading-none tracking-[0.14em] transition-colors sm:min-h-8 ${
                  marketMoversWindow === window
                    ? "bg-[#101114] text-white dark:bg-white dark:text-slate-950"
                    : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                }`}
              >
                {window === "1d" ? "1T" : window.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="header-movers-scroll" role="region" aria-label="Gewinner und Verlierer" aria-busy={marketMoversStatus === "loading"} tabIndex={0}>
      {marketMoversStatus !== "ready" ? (
        <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 px-1 py-1 text-xs text-slate-600">
          <span role="status">
            {marketMoversStatus === "loading" ? "Marktbewegungen werden geladen…"
              : marketMoversStatus === "empty" ? "Keine Marktbewegungen für diesen Zeitraum verfügbar."
              : marketMoversStatus === "stale" ? "Gespeicherte Werte dieses Zeitraums – Aktualisierung fehlgeschlagen."
              : "Marktbewegungen konnten für diesen Zeitraum nicht geladen werden."}
          </span>
          {marketMoversStatus !== "loading" ? (
            <button type="button" onClick={retryMarketMovers} className="min-h-8 rounded-lg border border-black/10 px-2 font-semibold" aria-label="Marktbewegungen erneut laden">Erneut laden</button>
          ) : null}
        </div>
      ) : null}
      <div className="ticker-marquee-track">
        {[...tapeMovers, ...tapeMovers].map((item, index) => {
          const isWinner = item.side === "winner";
          const ArrowIcon = isWinner ? ArrowUpRight : ArrowDownRight;
          return (
            <button
              type="button"
              onClick={() => void handleSearch(item.symbol)}
              key={`${item.side}-${item.symbol}-${index}`}
              tabIndex={index >= tapeMovers.length ? -1 : 0}
              className={`ticker-marquee-chip cursor-pointer transition-all hover:border-slate-400/50 dark:hover:border-white/25 ${
                index >= tapeMovers.length ? "ticker-marquee-duplicate" : ""
              }`}
              aria-hidden={index >= tapeMovers.length ? true : undefined}
            >
              <span className="text-xs font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {item.symbol}
              </span>
              {item.price != null ? (
                <span className="font-mono text-xs text-slate-400 dark:text-slate-500">
                  {formatPrice(item.price)}
                </span>
              ) : null}
              <span
                className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold tracking-tight ${
                  isWinner
                    ? "bg-emerald-500/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400"
                    : "bg-rose-500/10 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400"
                }`}
              >
                <ArrowIcon size={11} />
                {typeof item.change === "number"
                  ? `${item.change >= 0 ? "+" : ""}${item.change.toFixed(2)}%`
                  : "Move"}
              </span>
            </button>
          );
        })}
      </div>
      </div>
    </div>
  );
  const mobileMarketTape = (
    <section className="mobile-market-tape lg:hidden">
      <div className="rounded-[1.25rem] border border-black/8 bg-white/72 p-2.5 shadow-[0_12px_30px_rgba(17,24,39,0.06)] backdrop-blur-xl dark:border-white/10 dark:bg-white/5">
        {favoriteTape}
        {activeTab === "dashboard" && moversTape ? (
          <div className="mt-2">
            {moversTape}
          </div>
        ) : null}
      </div>
    </section>
  );

  return (
    <div className="min-h-screen pb-20 text-[var(--text-primary)] md:pb-8">
      <a href="#main-content" className="skip-link">Zum Hauptinhalt springen</a>
      <header className="sticky top-0 z-50 header-gradient pointer-events-none bg-transparent">
        <div className="mobile-topbar-shell px-3 pb-2 pt-[calc(0.55rem+env(safe-area-inset-top))] xl:hidden">
          <div className="mobile-topbar pointer-events-auto relative flex h-[54px] items-center justify-between gap-2 rounded-[1.15rem] px-2.5 sm:px-3.5">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[0.85rem] bg-[#101114] text-white dark:bg-white dark:text-[#101114]">
                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l5-5 4 4 7-8" />
                </svg>
              </div>
              <div className="min-w-0">
                <div className="truncate text-[9px] font-extrabold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
                  Broker Freund
                </div>
                <div className="truncate text-[13px] font-semibold leading-tight text-slate-950 dark:text-white md:hidden">
                  {activeNavItem.label}
                </div>
              </div>
            </div>

            {/* Tablet (md..xl): Clean centered navigation tabs */}
            <nav
              aria-label="Hauptnavigation"
              className="hidden shrink-0 items-center gap-1 rounded-full bg-[#f5f5f7] p-1 ring-1 ring-black/6 dark:bg-white/10 dark:ring-white/10 md:flex"
            >
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    selectTab(item.id);
                    setIsHeaderMenuOpen(false);
                  }}
                  aria-current={activeTab === item.id ? "page" : undefined}
                  className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold tracking-tight transition-all ${
                    activeTab === item.id
                      ? "bg-[#1d1d1f] text-white shadow-2xs dark:bg-white dark:text-[#1d1d1f]"
                      : "text-[#6e6e73] hover:text-[#1d1d1f] dark:text-slate-300 dark:hover:text-white"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <div className="flex shrink-0 items-center gap-1.5">
              <span
                className={`flex h-2 w-2 rounded-full ${
                  headerRealtimeConnected ? "bg-emerald-500 shadow-[0_0_0_3px_rgba(16,185,129,0.14)]" : "bg-amber-500"
                }`}
                role="status"
                aria-label={`Marktdaten: ${headerStatusLabel}`}
                title={`Marktdaten: ${headerStatusLabel}`}
              />
              <button
                type="button"
                onClick={() => setIsQuickSearchOpen(true)}
                aria-label="Schnellsuche öffnen"
                title="Schnellsuche (Strg+K)"
                className="mobile-topbar-icon"
              >
                <Search size={14} />
              </button>
              <button
                type="button"
                onClick={() => setCurrency(currency === "USD" ? "EUR" : "USD")}
                aria-label={`Währung auf ${currency === "USD" ? "EUR" : "USD"} wechseln`}
                className="mobile-topbar-button px-2 py-1.5 text-[10px]"
              >
                {currency}
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Darstellung wechseln (Hell / Dunkel / Terminal HUD)"
                title={
                  theme === "terminal-hud"
                    ? "Terminal HUD aktiv"
                    : theme === "dark"
                      ? "Dunkel aktiv"
                      : "Hell aktiv"
                }
                className="mobile-topbar-icon"
              >
                {theme === "terminal-hud" ? (
                  <span className="text-[9px] font-black tracking-tighter text-cyan-400">HUD</span>
                ) : theme === "dark" ? (
                  <Sun size={14} />
                ) : (
                  <Moon size={14} />
                )}
              </button>
              <button
                type="button"
                onClick={() => setIsHeaderMenuOpen((v) => !v)}
                aria-label="Weitere Optionen"
                aria-expanded={isHeaderMenuOpen}
                title="Menü (Alarme, KI Desk, Status, Sperren)"
                className={`mobile-topbar-icon ${
                  isHeaderMenuOpen ? "bg-[#101114] text-white dark:bg-white dark:text-[#101114]" : ""
                }`}
              >
                <MoreHorizontal size={15} />
              </button>
            </div>

            {/* Compact Popover Menu for secondary mobile/tablet actions (portaled to body so header overflow/backdrop never clips it) */}
            {isHeaderMenuOpen && typeof document !== "undefined"
              ? createPortal(
                  <>
                    <div
                      className="fixed inset-0 z-[255] bg-black/20 backdrop-blur-[1px]"
                      onClick={() => setIsHeaderMenuOpen(false)}
                      aria-hidden="true"
                    />
                    <div className="fixed right-3 top-16 z-[260] w-60 rounded-2xl border border-black/10 bg-white/95 p-1.5 shadow-2xl backdrop-blur-xl dark:border-white/15 dark:bg-[#14171c]/98">
                <button
                  type="button"
                  onClick={() => {
                    setIsHeaderMenuOpen(false);
                    setIsAlarmCenterOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-black/5 dark:text-slate-100 dark:hover:bg-white/10"
                >
                  <Bell size={14} className="text-amber-500" />
                  <span>Alarm-Center</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsHeaderMenuOpen(false);
                    setIsChatOpen((prev) => !prev);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-black/5 dark:text-slate-100 dark:hover:bg-white/10"
                >
                  <Bot size={14} className="text-emerald-500" />
                  <span>Broker Freund KI Desk</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUiMode((prev) => (prev === "compact" ? "pro" : "compact"));
                    setIsHeaderMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-black/5 dark:text-slate-100 dark:hover:bg-white/10"
                >
                  <span>Ansichtsmodus</span>
                  <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-bold text-blue-600 dark:text-blue-400">
                    {uiMode === "compact" ? "Kompakt" : "Profi"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAbbrHoverEnabled((prev) => !prev);
                    setIsHeaderMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-black/5 dark:text-slate-100 dark:hover:bg-white/10"
                >
                  <span>Abkürzungen bei Hover</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${abbrHoverEnabled ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-slate-500/15 text-slate-500"}`}>
                    {abbrHoverEnabled ? "An" : "Aus"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsHeaderMenuOpen(false);
                    handleInstallApp();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-black/5 dark:text-slate-100 dark:hover:bg-white/10"
                >
                  {installPrompt.installed ? <Smartphone size={14} className="text-emerald-500" /> : <Download size={14} />}
                  <span>{installPrompt.installed ? "App installiert" : "Als App installieren"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsHeaderMenuOpen(false);
                    setIsHealthOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-black/5 dark:text-slate-100 dark:hover:bg-white/10"
                >
                  <Activity size={14} className="text-sky-500" />
                  <span>System-Status</span>
                </button>
                <div className="my-1 border-t border-black/8 dark:border-white/10" />
                <button
                  type="button"
                  onClick={() => {
                    setIsHeaderMenuOpen(false);
                    handleLogout();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                >
                  <LockKeyhole size={14} />
                  <span>Arbeitsbereich sperren</span>
                </button>
              </div>
                  </>,
                  document.body,
                )
              : null}
          </div>
        </div>

        <div className="layout-shell hidden px-3 pb-2 pt-2.5 xl:block sm:px-6 xl:px-8 2xl:px-10">
          <div className="app-shell app-shell-header app-shell-header-compact pointer-events-auto rounded-[1.4rem] px-3 py-2.5 sm:rounded-[1.7rem] sm:px-4">
            <div className="flex items-center justify-between gap-3">
              {/* Brand */}
              <div className="flex min-w-0 shrink-0 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[0.8rem] bg-[#101114] text-white dark:bg-white dark:text-[#101114]">
                  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l5-5 4 4 7-8" />
                  </svg>
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[10px] font-extrabold uppercase tracking-[0.2em] text-slate-600 dark:text-slate-300">
                    Broker Freund
                  </div>
                  <div className="hidden truncate text-xs font-semibold text-slate-900 dark:text-white 2xl:block">
                    Marktintelligenz-Terminal
                  </div>
                </div>
              </div>

              {/* Primary Navigation Tabs - always protected with shrink-0 & generous spacing */}
              <nav
                aria-label="Hauptnavigation"
                className="flex shrink-0 items-center gap-1 rounded-full bg-[#f5f5f7] p-1 ring-1 ring-black/6 dark:bg-white/10 dark:ring-white/10"
              >
                {NAV_ITEMS.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => selectTab(item.id)}
                    aria-current={activeTab === item.id ? "page" : undefined}
                    className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-semibold tracking-tight transition-all ${
                      activeTab === item.id
                        ? "bg-[#1d1d1f] text-white font-semibold shadow-2xs dark:bg-white dark:text-[#1d1d1f]"
                        : "text-[#6e6e73] hover:text-[#1d1d1f] dark:text-slate-300 dark:hover:text-white"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </nav>

              {/* Right Utility Cluster - compact icons on xl (1280..1535px), full labels on 2xl (1536px+) */}
              <div className="flex min-w-0 shrink-0 items-center justify-end gap-1.5">
                {/* Quick Search */}
                <button
                  type="button"
                  onClick={() => setIsQuickSearchOpen(true)}
                  aria-label="Schnellsuche öffnen (Strg+K)"
                  title="Schnellsuche (Strg+K)"
                  className="inline-flex h-8 items-center gap-1.5 rounded-[0.85rem] border border-[var(--line-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-all hover:bg-[var(--bg-panel)]"
                >
                  <Search size={13} className="text-slate-500 dark:text-slate-400" />
                  <kbd className="hidden rounded bg-black/[0.06] px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-600 dark:bg-white/10 dark:text-slate-300 2xl:inline">
                    Strg+K
                  </kbd>
                </button>

                {/* Alarm Center */}
                <button
                  type="button"
                  onClick={() => setIsAlarmCenterOpen(true)}
                  aria-label="Alarm-Center öffnen"
                  title="Alle Kurs-, TP- & SL-Alarme verwalten"
                  className="inline-flex h-8 items-center gap-1.5 rounded-[0.85rem] border border-[var(--line-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs font-semibold text-[var(--text-primary)] transition-all hover:bg-[var(--bg-panel)]"
                >
                  <Bell size={13} className="text-amber-600 dark:text-amber-400" />
                  <span className="hidden 2xl:inline">Alarme</span>
                </button>

                {/* Broker Freund KI Desk */}
                <button
                  type="button"
                  onClick={() => setIsChatOpen((prev) => !prev)}
                  aria-label="Broker Freund KI Desk öffnen"
                  className={`inline-flex h-8 items-center gap-1.5 rounded-[0.85rem] border px-2.5 text-xs font-semibold tracking-tight transition-all ${
                    isChatOpen
                      ? "border-black/20 bg-[#1d1d1f] text-white shadow-sm dark:bg-white dark:text-slate-900"
                      : "border-[var(--line-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-panel)]"
                  }`}
                  title="Broker Freund KI Desk öffnen"
                >
                  <Bot size={14} className={isChatOpen ? "text-white dark:text-slate-900" : "text-slate-700 dark:text-slate-300"} />
                  <span className="shrink-0 whitespace-nowrap rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700 dark:text-emerald-400">
                    KI Desk
                  </span>
                </button>

                {/* Kompakt / Profi Toggle */}
                <div
                  className="flex h-8 items-center rounded-[0.85rem] bg-[var(--bg-elevated)] p-0.5 ring-1 ring-[var(--line-subtle)]"
                  title="Kompakt = nur Wichtigstes (Ampel, Chart, Order-Ticket) · Profi = alle Analyse-Module"
                >
                  <button
                    type="button"
                    onClick={() => setUiMode("compact")}
                    aria-pressed={uiMode === "compact"}
                    className={`rounded-[0.65rem] px-2 py-1 text-[10px] font-extrabold uppercase tracking-[0.06em] transition-all ${
                      uiMode === "compact"
                        ? "bg-blue-600 text-white shadow-xs"
                        : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                    }`}
                  >
                    Kompakt
                  </button>
                  <button
                    type="button"
                    onClick={() => setUiMode("pro")}
                    aria-pressed={uiMode === "pro"}
                    className={`rounded-[0.65rem] px-2 py-1 text-[10px] font-extrabold uppercase tracking-[0.06em] transition-all ${
                      uiMode === "pro"
                        ? "bg-[#101114] text-white dark:bg-white dark:text-black"
                        : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                    }`}
                  >
                    Profi
                  </button>
                </div>

                {/* Abkürzungs-Erklärung per Hover Toggle (A-Z) */}
                <button
                  type="button"
                  onClick={() => setAbbrHoverEnabled((prev) => !prev)}
                  aria-pressed={abbrHoverEnabled}
                  aria-label="Abkürzungen beim Hovern erklären an/aus"
                  title={
                    abbrHoverEnabled
                      ? "Abkürzungs-Erklärung beim Hovern: AN (klicken zum Ausschalten)"
                      : "Abkürzungs-Erklärung beim Hovern: AUS (klicken zum Einschalten)"
                  }
                  className={`inline-flex h-8 items-center justify-center rounded-[0.85rem] border px-2 text-[10px] font-extrabold tracking-tight transition-all ${
                    abbrHoverEnabled
                      ? "border-blue-500/35 bg-blue-500/12 text-blue-600 dark:border-blue-400/35 dark:bg-blue-500/15 dark:text-blue-300"
                      : "border-[var(--line-subtle)] bg-[var(--bg-elevated)] text-slate-400 hover:text-slate-700 dark:hover:text-white"
                  }`}
                >
                  A-Z
                </button>

                {/* USD / EUR Toggle */}
                <div className="flex h-8 items-center rounded-[0.85rem] bg-[var(--bg-elevated)] p-0.5 ring-1 ring-[var(--line-subtle)]">
                  <button
                    onClick={() => setCurrency("USD")}
                    aria-label="Währung auf USD wechseln"
                    aria-pressed={currency === "USD"}
                    className={`rounded-[0.65rem] px-2 py-1 text-[10px] font-extrabold uppercase tracking-[0.1em] transition-all ${
                      currency === "USD" ? "bg-[#101114] text-white dark:bg-white dark:text-black" : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                    }`}
                  >
                    USD
                  </button>
                  <button
                    onClick={() => setCurrency("EUR")}
                    aria-label="Währung auf EUR wechseln"
                    aria-pressed={currency === "EUR"}
                    className={`rounded-[0.65rem] px-2 py-1 text-[10px] font-extrabold uppercase tracking-[0.1em] transition-all ${
                      currency === "EUR" ? "bg-[#101114] text-white dark:bg-white dark:text-black" : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                    }`}
                  >
                    EUR
                  </button>
                </div>

                {/* Theme Selector: compact cycle button on xl, full 3-way on 2xl */}
                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label="Darstellung wechseln (Hell / Dunkel / Terminal HUD)"
                  title="Darstellung wechseln (Hell / Dunkel / HUD)"
                  className="inline-flex h-8 items-center justify-center rounded-[0.85rem] border border-[var(--line-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[10px] font-extrabold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-panel)] 2xl:hidden"
                >
                  {theme === "terminal-hud" ? (
                    <span className="text-cyan-400">HUD</span>
                  ) : theme === "dark" ? (
                    <Moon size={14} className="text-[#4da3ff]" />
                  ) : (
                    <Sun size={14} />
                  )}
                </button>
                <div
                  className="hidden h-8 items-center rounded-[0.85rem] border border-[var(--line-subtle)] bg-[var(--bg-elevated)] p-0.5 2xl:flex"
                  role="group"
                  aria-label="Darstellungsmodus wählen"
                >
                  <button
                    type="button"
                    onClick={() => setTheme("premium-light")}
                    aria-label="Heller Modus"
                    aria-pressed={theme === "premium-light"}
                    title="Heller Modus"
                    className={`rounded-[0.65rem] px-2 py-1 transition-colors ${
                      theme === "premium-light"
                        ? "bg-[#101114] text-white"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Sun size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme("dark")}
                    aria-label="Dunkler Modus"
                    aria-pressed={theme === "dark"}
                    title="Dunkler Modus"
                    className={`rounded-[0.65rem] px-2 py-1 transition-colors ${
                      theme === "dark"
                        ? "bg-[#0071e3] text-white shadow-xs"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Moon size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme("terminal-hud")}
                    aria-label="Terminal HUD Modus"
                    aria-pressed={theme === "terminal-hud"}
                    title="Terminal HUD (SMART Data Visualization)"
                    className={`rounded-[0.65rem] px-2 py-1 text-[10px] font-extrabold uppercase tracking-[0.12em] transition-colors ${
                      theme === "terminal-hud"
                        ? "bg-cyan-400 text-[#031018] shadow-[0_0_12px_rgba(34,211,238,0.45)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    HUD
                  </button>
                </div>

                {/* Install / Status / Lock: crisp icon buttons on xl, full labels on 2xl */}
                <button
                  onClick={handleInstallApp}
                  aria-label={installPrompt.installed ? "App ist installiert" : "Als App installieren"}
                  className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[0.85rem] border px-2.5 text-[10px] font-bold uppercase tracking-[0.12em] transition-colors ${
                    installPrompt.installed
                      ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                      : "border-[var(--line-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-panel)]"
                  }`}
                  title={installPrompt.installed ? "App ist installiert" : "Als App installieren"}
                >
                  {installPrompt.installed ? <Smartphone size={13} /> : <Download size={13} />}
                  <span className="hidden 2xl:inline">{installPrompt.installed ? "Installiert" : "Installieren"}</span>
                </button>
                <button
                  onClick={() => setIsHealthOpen(true)}
                  aria-label="Statuszentrum öffnen"
                  title="System-Status"
                  className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[0.85rem] border border-[var(--line-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-panel)]"
                >
                  <Activity size={13} />
                  <span className="hidden 2xl:inline">Status</span>
                </button>
                <button
                  onClick={handleLogout}
                  aria-label="Arbeitsbereich sperren"
                  title="Arbeitsbereich sperren"
                  className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[0.85rem] border border-[var(--line-subtle)] bg-[var(--bg-elevated)] px-2.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-panel)]"
                >
                  <LockKeyhole size={13} />
                  <span className="hidden 2xl:inline">Sperren</span>
                </button>
              </div>
            </div>
            {showMarketStrips ? (
              <div className="desktop-market-strip mt-1.5">
                <div className="desktop-favorite-tape min-w-0">{favoriteTape}</div>
                {moversTape ? <div className="desktop-movers-tape min-w-0">{moversTape}</div> : null}
              </div>
            ) : null}
            <div className="mt-1 flex justify-end">
              <button
                type="button"
                onClick={toggleMarketStrips}
                className="text-[10px] font-semibold tracking-wide text-slate-400 transition hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200"
              >
                {showMarketStrips ? "▲ Ticker-Bänder ausblenden" : "▼ Ticker-Bänder einblenden"}
              </button>
            </div>
          </div>
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className={`content-shell px-4 pt-3 transition-all duration-300 sm:px-6 lg:pt-5 xl:px-8 2xl:px-10 ${
          isChatOpen ? "xl:pr-[32rem] 2xl:pr-[36rem]" : ""
        }`}
      >
        {mobileMarketTape}
        {(() => {
          const freshEarningsAlerts = ((decisionBrief?.earnings_results as any[]) || [])
            .filter((er) => er && er.freshness === "fresh" && (er.days_since ?? 99) <= 1 && (er.trade_direction === "LONG" || er.trade_direction === "SHORT"))
            .map((er) => ({
              id: `er-flash-${er.ticker}-${er.period || "live"}`,
              ticker: er.ticker,
              trade_direction: er.trade_direction,
              title: `${er.ticker} Earnings/Umsatz Flash (${String(er.status || "").toUpperCase()})`,
              message: er.summary || "",
              entry_trigger: er.entry_trigger || "",
              stop_loss: er.stop_loss,
              target_1: er.target_1,
              reaction_pct: er.extended_change_pct,
            }));
          const combinedAlerts = [...liveWebAlerts, ...freshEarningsAlerts].filter(
            (a, idx, arr) =>
              a &&
              a.id &&
              !dismissedAlertIds.includes(String(a.id)) &&
              arr.findIndex((x) => x?.id === a.id || (x?.ticker && x.ticker === a.ticker && x?.trade_direction === a.trade_direction)) === idx,
          );
          if (combinedAlerts.length === 0 && browserPushPermission !== "default") return null;
          const topAlert = combinedAlerts[0];
          const isShort = topAlert?.trade_direction === "SHORT";
          const isLong = topAlert?.trade_direction === "LONG";
          const formatAlertText = (rawText?: string) => {
            if (!rawText) return "";
            const cleaned = stripDisplayEmojis(rawText)
              .replace(/[─━—]{2,}/g, "·")
              .replace(/Abruf:\s*\/orb\b.*$/i, "")
              .replace(/\s+/g, " ")
              .trim();
            return cleaned.replace(/\$\s*(\d+(?:[.,]\d+)?)/g, (_match, numStr) => {
              const val = parseFloat(String(numStr).replace(",", "."));
              return Number.isFinite(val) ? formatPrice(val, undefined, "USD") : _match;
            });
          };
          const extractedAlertTickers = (() => {
            const set = new Set<string>();
            if (topAlert?.ticker) set.add(String(topAlert.ticker).trim().toUpperCase());
            const msgText = String(topAlert?.message || "");
            const matches = msgText.match(/\b([A-Z]{2,5}(?:\.[A-Z]{1,2})?)(?=\s*:\s*\$)/g) || [];
            for (const m of matches) {
              if (!["HIGH", "LOW", "ORB", "SCAN", "LONG", "SHORT"].includes(m)) {
                set.add(m);
              }
            }
            return Array.from(set).slice(0, 3);
          })();
          return (
            <div className="mb-4 space-y-2">
              {topAlert ? (
                <div
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 shadow-xs ${
                    isShort
                      ? "border-rose-500/25 bg-white text-[#1d1d1f] dark:border-rose-500/35 dark:bg-rose-950/25 dark:text-white"
                      : isLong
                        ? "border-emerald-500/25 bg-white text-[#1d1d1f] dark:border-emerald-500/35 dark:bg-emerald-950/25 dark:text-white"
                        : "border-black/8 bg-white text-[#1d1d1f] dark:border-white/12 dark:bg-white/5 dark:text-white"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white ${
                          isShort ? "bg-rose-600" : isLong ? "bg-emerald-600" : "bg-[#0071e3]"
                        }`}
                      >
                        {isShort ? <ArrowDownRight size={11} strokeWidth={2.2} /> : isLong ? <ArrowUpRight size={11} strokeWidth={2.2} /> : <Zap size={11} strokeWidth={2.2} />}
                        {isShort ? "LIVE SHORT-SIGNAL" : isLong ? "LIVE LONG-SIGNAL" : "LIVE PUSH-SIGNAL"}
                      </span>
                      <span className="text-xs font-semibold">{formatAlertText(topAlert.title)}</span>
                      {typeof topAlert.reaction_pct === "number" && Math.abs(topAlert.reaction_pct) >= 0.2 ? (
                        <span className={`text-xs font-semibold ${topAlert.reaction_pct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                          ({topAlert.reaction_pct >= 0 ? "+" : ""}{topAlert.reaction_pct.toFixed(2)}% Live)
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-[#6e6e73] dark:text-slate-200">{formatAlertText(topAlert.message)}</p>
                    {topAlert.entry_trigger ? (
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] font-semibold text-[#1d1d1f] dark:text-slate-200">
                        <span>Trigger: {formatAlertText(topAlert.entry_trigger)}</span>
                        {typeof topAlert.stop_loss === "number" ? <span>Stop: {formatPrice(topAlert.stop_loss, undefined, "USD")}</span> : null}
                        {typeof topAlert.target_1 === "number" ? <span>Ziel 1: {formatPrice(topAlert.target_1, undefined, "USD")}</span> : null}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {browserPushPermission === "default" ? (
                      <button
                        type="button"
                        onClick={requestBrowserPushPermission}
                        className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-[#f5f5f7] px-3 py-1.5 text-[11px] font-medium text-[#1d1d1f] transition hover:bg-[#e8e8ed] dark:border-white/15 dark:bg-white/10 dark:text-white"
                      >
                        <Bell size={12} strokeWidth={1.9} className="text-[#0071e3]" /> Browser-Push aktivieren
                      </button>
                    ) : null}
                    {extractedAlertTickers.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => {
                          setActiveTab("analyze");
                          handleSearch(sym);
                        }}
                        className="rounded-full bg-[#0071e3] px-3.5 py-1.5 text-[11px] font-medium text-white transition hover:bg-[#0077ed]"
                      >
                        {sym} öffnen ↗
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setDismissedAlertIds((prev) => [...prev, String(topAlert.id)])}
                      className="rounded-full p-1.5 text-[#86868b] transition hover:bg-black/5 hover:text-[#1d1d1f] dark:hover:bg-white/10 dark:hover:text-white"
                      title="Ausblenden"
                    >
                      <X size={14} strokeWidth={1.9} />
                    </button>
                  </div>
                </div>
              ) : browserPushPermission === "default" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-black/8 bg-white px-4 py-2.5 text-xs shadow-2xs dark:border-white/10 dark:bg-white/5">
                  <span className="inline-flex items-center gap-2 font-normal text-[#6e6e73] dark:text-slate-300">
                    <Zap size={13.5} strokeWidth={1.9} className="shrink-0 text-[#0071e3]" />
                    <span>
                      Echtzeit-Alerts laufen über <strong className="font-semibold text-[#1d1d1f] dark:text-white">Telegram</strong> + <strong className="font-semibold text-[#1d1d1f] dark:text-white">Live Website-Push</strong>. Aktiviere Browser-Push für sofortige Popups bei offenen Tabs:
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={requestBrowserPushPermission}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#0071e3] px-3.5 py-1.5 text-[11px] font-medium text-white transition hover:bg-[#0077ed]"
                  >
                    <Bell size={12} strokeWidth={1.9} /> Browser-Push erlauben
                  </button>
                </div>
              ) : null}
            </div>
          );
        })()}
        {activeTab === "dashboard" ? (
          <div className="space-y-8">
            {shouldShowOnboardingNudge ? (
              <section className="rounded-[1.6rem] border border-black/8 bg-white/80 dark:bg-white/5 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
                      Optionale Einrichtung
                    </div>
                    <div className="mt-1 text-sm font-semibold text-slate-800 dark:text-white">
                      Die Ersteinrichtung ist optional und blockiert den Start nicht.
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowOnboarding(true)}
                      className="rounded-[0.9rem] bg-[var(--accent)] px-3 py-2 text-xs font-extrabold uppercase tracking-[0.14em] text-white"
                    >
                      Jetzt einrichten
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        localStorage.setItem(ONBOARDING_DISMISSED_AT_KEY, String(Date.now()));
                        setHideOnboardingNudge(true);
                      }}
                      className="rounded-[0.9rem] border border-black/10 bg-white px-3 py-2 text-xs font-extrabold uppercase tracking-[0.14em] text-slate-600 dark:border-white/10 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15"
                    >
                      Später
                    </button>
                  </div>
                </div>
              </section>
            ) : null}

            <ErrorBoundary>
              <Suspense fallback={<LoadingState />}>
                <EdgeDashboardPanel
                  signalScore={signalScoreContext}
                  learning={learningContext}
                  tradingEdge={tradingEdge}
                  globalBrief={decisionBrief}
                  portfolios={portfolios}
                  quotes={headerQuotes}
                  bootstrapActiveTrades={bootstrapActiveTrades}
                  bootstrapRsLeaders={bootstrapRsLeaders}
                  bootstrapSuitabilityMap={bootstrapSuitabilityMap}
                  onPrefetchTicker={prefetchTickerDossier}
                  loading={
                    globalBriefStatus === "loading" ||
                    tradingEdgeLoading ||
                    !signalScoreContext ||
                    !learningContext
                  }
                  onAnalyzeTicker={(ticker) => {
                    setActiveTab("analyze");
                    handleSearch(ticker);
                  }}
                  onOpenPortfolio={() => selectTab("portfolio")}
                  onOpenMarkets={() => selectTab("discovery")}
                  compactMode={uiMode === "compact"}
                />
              </Suspense>
            </ErrorBoundary>

            <section className="surface-panel dashboard-command-panel dashboard-guide-panel hidden rounded-2xl px-4 py-3 sm:block">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
                    Marktstatus
                  </span>
                  <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] ${
                    headerRealtimeConnected
                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                      : "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                  }`}>
                    Daten: {headerStatusLabel}
                  </span>
                  {globalBrief?.macro_regime ? (
                    <span className="rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-amber-700 dark:text-amber-400">
                      Regime: {macroRegimeLabel}
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {briefCommandStats.map(([label, value, tone]) => (
                    <div key={String(label)} className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] ${tone}`}>
                      <span className="opacity-75">{label}</span>
                      <span className="font-mono text-xs font-extrabold">{value}</span>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setIsChatOpen(true)}
                    className="rounded-lg bg-[#101114] px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-white transition-colors hover:bg-black dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
                  >
                    Broker Freund
                  </button>
                </div>
              </div>
            </section>

            <div className="dashboard-section-label">
              <span>Heute wichtig</span>
              <span>3 Prioritäten, danach Details</span>
            </div>
            <div className="dashboard-priority-strip">
              {dashboardPriorityCards.map((item) => (
                <div key={item.label} className={`dashboard-priority-card ${item.tone}`}>
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.16em] opacity-70">
                    {item.label}
                  </div>
                  <div className="mt-2 line-clamp-1 text-base font-semibold text-slate-950 dark:text-white">
                    {String(item.title).slice(0, 96)}
                  </div>
                  <div className="mt-1 line-clamp-2 text-xs font-semibold leading-5 text-slate-600 dark:text-slate-300">
                    {String(item.detail).slice(0, 180)}
                  </div>
                </div>
              ))}
            </div>

            <ErrorBoundary>
              <TopLongShortRadar
                onAnalyzeTicker={(ticker) => {
                  setActiveTab("analyze");
                  handleSearch(ticker);
                }}
                browserPushPermission={browserPushPermission}
                onRequestBrowserPush={requestBrowserPushPermission}
                onPushTriggered={() => {
                  void fetch("/api/alerts/live-feed?limit=8")
                    .then((r) => (r.ok ? r.json() : null))
                    .then((payload) => {
                      if (Array.isArray(payload?.alerts)) {
                        setLiveWebAlerts(payload.alerts);
                      }
                    })
                    .catch(() => {});
                }}
              />
            </ErrorBoundary>

            {uiMode === "compact" ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-blue-500/35 bg-blue-500/5 px-5 py-4">
                <div>
                  <div className="text-xs font-extrabold uppercase tracking-[0.14em] text-blue-600 dark:text-blue-400">
                    Kompakt-Modus aktiv
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                    Weltkarte, Geopolitik-Layer und tiefes Morning Briefing sind ausgeblendet, damit du dich auf Trading-Ampel &amp; Top-Setups konzentrieren kannst.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setUiMode("pro")}
                  className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-blue-700"
                >
                  Profi-Module einblenden (Weltkarte &amp; Briefing)
                </button>
              </div>
            ) : (
            <>
            <div className="surface-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/8 bg-white/85 px-4 py-2.5 dark:border-white/10 dark:bg-[#141416]/90">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-900 dark:text-white">
                  Detailanalyse
                </span>
                <span className="hidden text-xs font-medium text-slate-500 dark:text-slate-400 sm:inline">
                  · PC-Vollbreiten-Ansicht ohne Quetschung
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "all", label: "Beide Module (Vollbreite)" },
                    { id: "map", label: "Weltkarte & Geopolitik (3D/2D)" },
                    { id: "brief", label: "Morning Briefing & Setups" },
                  ] as const
                ).map((tab) => {
                  const isActive = dashboardFocus === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setDashboardFocus(tab.id)}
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
            </div>
            <div className="dashboard-intel-grid">
                {(dashboardFocus === "all" || dashboardFocus === "map") && (
                <div id="world-market-map" className="dashboard-map-slot scroll-mt-24">
                  <ErrorBoundary>
                    <Suspense fallback={<LoadingState />}>
                      <div className="space-y-3">
                      {!geoRegions.length ? (
                        <ProviderStatePanel
                          view="dashboard-map"
                          state={
                            globalBriefStatus === "error"
                              ? "error"
                              : globalBriefStatus === "ready"
                                ? "empty"
                                : globalBriefSlow
                                  ? "slow"
                                  : "loading"
                          }
                          title={globalBriefStatus === "ready" ? "Keine belastbaren Regionen im aktuellen Brief" : "Weltkarten-Daten sind noch nicht belastbar"}
                          description="Die Karte und ihre Werkzeuge bleiben verfügbar. Unbestätigte Ersatzwerte werden nicht als live dargestellt."
                          source="Morning Brief"
                          onRetry={() => setBriefReloadTick((prev) => prev + 1)}
                          retryLabel="Feed neu laden"
                          compact
                        />
                      ) : null}
                      <WorldMarketMap
                        regions={geoRegions}
                        selectedRegion={selectedGeoRegion}
                        onSelectRegion={setSelectedGeoRegion}
                        dataCurrent={hasCurrentGeoData}
                        news={decisionBrief?.top_news || []}
                        eventLayer={decisionBrief?.event_layer || []}
                        eventPings={decisionBrief?.event_pings || []}
                        watchlistImpact={decisionBrief?.watchlist_impact || []}
                        contrarianSignals={decisionBrief?.contrarian_signals || []}
                        openingTimeline={decisionBrief?.opening_timeline || []}
                        onAnalyze={(t) => {
                          selectTab("analyze");
                          handleSearch(t);
                        }}
                        focusTicker={analysis?.ticker}
                      />
                      </div>
                    </Suspense>
                  </ErrorBoundary>
                </div>
                )}
                {(dashboardFocus === "all" || dashboardFocus === "brief") && (
                decisionBrief ? (
                  <ErrorBoundary>
                    <Suspense fallback={<LoadingState />}>
                      <div className="dashboard-brief-slot">
                        <MorningBriefPanel
                          brief={decisionBrief}
                          onAnalyze={(t) => {
                            setActiveTab("analyze");
                            handleSearch(t);
                          }}
                          hideMap
                        />
                      </div>
                    </Suspense>
                  </ErrorBoundary>
                ) : globalBriefStatus === "loading" || globalBriefStatus === "idle" ? (
                  <ProviderStatePanel
                    view="dashboard-brief"
                    state={globalBriefSlow ? "slow" : "loading"}
                    title={globalBriefSlow ? "Briefing dauert länger als erwartet" : "Briefing wird aufgebaut"}
                    description="News, Marktreaktionen und Entscheidungsgates werden getrennt geladen. Das Dashboard bleibt währenddessen bedienbar."
                    source="News- und Marktdaten"
                    onRetry={() => setBriefReloadTick((prev) => prev + 1)}
                    retryLabel="Neu anfordern"
                  />
                ) : (
                  <ProviderStatePanel
                    view="dashboard-brief"
                    state="error"
                    title="Briefing gerade nicht verfügbar"
                    description="Die Weltkarte bleibt nutzbar. Lade nur den Briefing-Feed erneut, ohne andere Ansichten zu blockieren."
                    source="News- und Marktdaten"
                    onRetry={() => setBriefReloadTick((prev) => prev + 1)}
                    retryLabel="Briefing neu laden"
                  />
                )
                )}
            </div>
            </>
            )}
          </div>
        ) : activeTab === "analyze" ? (
          <>
            {showHero && (
              <section className="mb-8 space-y-6">
                <div>
                  <SearchBar onSearch={handleSearch} loading={loading} inputRef={searchInputRef} />
                </div>
              </section>
            )}

            {!showHero && (
              <div className="mb-8">
                <SearchBar onSearch={handleSearch} loading={loading} />
              </div>
            )}

            {searchResolution && (
              <div className="surface-panel mb-8 flex flex-wrap items-center justify-between gap-3 rounded-[1.35rem] border border-emerald-500/18 bg-emerald-500/[0.06] px-4 py-3 text-sm text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                <div>
                  <span className="font-extrabold">Aufgelöst:</span>{" "}
                  <span className="text-emerald-800 dark:text-emerald-300">{searchResolution.query}</span>{" "}
                  <span className="text-emerald-700 dark:text-emerald-400">{"->"}</span>{" "}
                  <span className="font-black text-emerald-950 dark:text-white">{searchResolution.ticker}</span>
                  {searchResolution.name ? (
                    <span className="text-emerald-800 dark:text-emerald-300"> / {searchResolution.name}</span>
                  ) : null}
                </div>
                <span className="rounded-full border border-emerald-500/20 bg-white/70 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                  {localizeResolutionConfidence(searchResolution.confidence)}
                </span>
              </div>
            )}

            {error && (
              <div className="mb-8">
                <ProviderStatePanel
                  view="analyzer"
                  state="error"
                  title="Analyse konnte nicht vollständig geladen werden"
                  description={error}
                  source={lastRequestedTicker || "Analyse-Provider"}
                  onRetry={lastRequestedTicker ? () => void handleSearch(lastRequestedTicker, true) : undefined}
                  retryLabel="Analyse erneut starten"
                />
              </div>
            )}

            {loading && <AnalyzerLoadingPanel ticker={pendingAnalysisTicker} />}

            {analysis && !loading && (
              <div className="space-y-8">
                <ErrorBoundary>
                  <Suspense fallback={<LoadingState />}>
                    <AnalysisResult
                      data={analysis}
                      portfolios={portfolios}
                      onAddHolding={addHolding}
                      onOpenChat={() => setIsChatOpen(true)}
                      onSelectTicker={handleSearch}
                      compactMode={uiMode === "compact"}
                      onToggleCompactMode={() => setUiMode((prev) => (prev === "compact" ? "pro" : "compact"))}
                    />
                  </Suspense>
                </ErrorBoundary>
              </div>
            )}

            {!analysis && !loading && !error && (
              <section className="grid gap-4 xl:grid-cols-[1.1fr_0.9fr]">
                <div className="surface-panel rounded-[2rem] p-6">
                  <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500 dark:text-slate-400">
                    Analyse-Start
                  </div>
                  <h3 className="mt-3 text-2xl text-slate-900 dark:text-white">
                    Erst suchen, dann Analyse, Signale und Handlungsrahmen gemeinsam prüfen.
                  </h3>
                  <div className="mt-6 grid gap-3 sm:grid-cols-3">
                    {[
                      {
                        title: "Öffentliche Signale",
                        body: "Berkshire, Kongress und weitere öffentliche Meldungen mit sichtbarer Verzögerung.",
                        cta: "Märkte öffnen",
                        action: () => selectTab("discovery"),
                      },
                      {
                        title: "Klare Einordnung",
                        body: "Ruhigere Scores und klare Priorisierung von Risiko, Bewertung und Momentum.",
                        cta: "Analyse starten",
                        action: () => {
                          searchInputRef.current?.focus();
                        },
                      },
                      {
                        title: "Privater Zugang",
                        body: "Geschützter Einzelzugang mit Sitzung und abgesicherten Triggern.",
                        cta: "Portfolio öffnen",
                        action: () => selectTab("portfolio"),
                      },
                    ].map((item) => (
                      <button
                        key={item.title}
                        type="button"
                        onClick={item.action}
                        className="rounded-[1.4rem] border border-black/8 bg-white/75 p-4 text-left transition-all hover:border-black/14 hover:bg-white hover:shadow-[0_16px_34px_rgba(15,23,42,0.08)] dark:border-white/10 dark:bg-white/5 dark:hover:border-white/20 dark:hover:bg-white/10"
                      >
                        <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
                          {item.title}
                        </div>
                        <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">{item.body}</p>
                        <div className="mt-4 inline-flex rounded-full border border-black/8 bg-white px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[var(--accent)] dark:border-white/10 dark:bg-white/5">
                          {item.cta}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
                <div className="rounded-[2rem] border border-black/8 bg-white/80 p-6 dark:border-white/10 dark:bg-white/5">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-500 dark:text-slate-400">
                    Arbeitsablauf
                  </div>
                  <div className="mt-4 space-y-3">
                    {[
                      {
                        copy: "1. Aktie, ETF oder Kryptowährung suchen.",
                        cta: "Suche fokussieren",
                        action: () => {
                          const searchInput = document.querySelector<HTMLInputElement>('input[placeholder="AAPL, NVDA, ASML, BTC-USD"]');
                          searchInput?.focus();
                        },
                      },
                      {
                        copy: "2. Live-Kurs, Score-Kontext und Risikoprofil prüfen.",
                        cta: "Märkte öffnen",
                        action: () => selectTab("discovery"),
                      },
                      {
                        copy: "3. Nur bei bestätigtem Setup zu Paper-Trading oder Signalen wechseln.",
                        cta: "Portfolio öffnen",
                        action: () => selectTab("portfolio"),
                      },
                    ].map((item) => (
                      <button
                        key={item.copy}
                        type="button"
                        onClick={item.action}
                        className="rounded-[1.3rem] border border-black/8 bg-white/78 p-4 text-left text-sm text-slate-700 transition-all hover:border-black/14 hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:border-white/20 dark:hover:bg-white/10"
                      >
                        <div>{item.copy}</div>
                        <div className="mt-3 inline-flex rounded-full border border-black/8 bg-white px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[var(--accent)] dark:border-white/10 dark:bg-white/5">
                          {item.cta}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            )}
          </>
        ) : activeTab === "discovery" ? (
          <ErrorBoundary>
            <Suspense fallback={<LoadingState />}>
              <DiscoveryPanel onAnalyze={handleDiscoveryAnalyze} />
            </Suspense>
          </ErrorBoundary>
        ) : (
          <ErrorBoundary>
            {portfolioLoading && safePortfolios.length === 0 ? (
              <div className="mb-4">
                <ProviderStatePanel
                  view="portfolio"
                  state="loading"
                  title="Portfolios werden verbunden"
                  description="Serverbestand und lokale Sicherung werden abgeglichen. Es wird nichts überschrieben, solange die Quelle nicht bestätigt ist."
                  source="Portfolio-Speicher"
                />
              </div>
            ) : null}
            {portfolioDataSource !== "server" && portfolioDataSource !== "empty" ? (
              <div className="mb-4">
                <ProviderStatePanel
                  view="portfolio"
                  state="degraded"
                  title={portfolioDataSource === "local-cache" ? "Lokale Portfolio-Sicherung aktiv" : "Portfolio-Quelle eingeschränkt"}
                  description={portfolioDataSourceMessage || "Serverdaten sind gerade nicht verfügbar; bestehende lokale Daten bleiben erhalten."}
                  source="Portfolio-Speicher"
                  onRetry={() => void refreshPortfolios()}
                  retryLabel="Server erneut prüfen"
                />
              </div>
            ) : null}
            {needsRestore && cachedPortfolios.length > 0 && (
              <div className="mb-4 rounded-[1.4rem] border border-amber-400/30 bg-amber-50 p-5 shadow-sm dark:border-amber-500/30 dark:bg-amber-500/10">
                <div className="flex flex-wrap items-start gap-4">
                  <div className="flex-1">
                    <div className="text-sm font-extrabold text-amber-800 dark:text-amber-300">Portfolios wiederherstellen</div>
                    <p className="mt-1 text-sm text-amber-700 dark:text-amber-400">
                      Der Server wurde neu gestartet und die Daten wurden zurückgesetzt.
                      Es wurden <strong>{cachedPortfolios.length} Portfolio{cachedPortfolios.length > 1 ? "s" : ""}</strong> lokal gespeichert -
                      sollen sie wiederhergestellt werden?
                    </p>
                    <div className="mt-1 text-xs text-amber-600 dark:text-amber-400/80">
                      {cachedPortfolios.map(p => `${p.name} (${p.holdings.length} Positionen)`).join(" / ")}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={restoreFromCache}
                      className="rounded-[0.9rem] bg-amber-500 px-4 py-2 text-xs font-extrabold uppercase tracking-[0.14em] text-white hover:bg-amber-600"
                    >
                      Wiederherstellen
                    </button>
                    <button
                      onClick={discardRestore}
                      className="rounded-[0.9rem] border border-amber-300 bg-white px-4 py-2 text-xs font-extrabold uppercase tracking-[0.14em] text-amber-700 hover:bg-amber-50 dark:border-white/10 dark:bg-white/10 dark:text-amber-300 dark:hover:bg-white/15"
                    >
                      Verwerfen
                    </button>
                  </div>
                </div>
              </div>
            )}
            <Suspense fallback={<LoadingState />}>
              <PortfolioView
                portfolios={portfolios}
                dataSource={portfolioDataSource}
                dataSourceMessage={portfolioDataSourceMessage}
                loading={portfolioLoading}
                onCreatePortfolio={createPortfolio}
                onDeletePortfolio={deletePortfolio}
                onAddHolding={addHolding}
                onUpdateHolding={updateHolding}
                onRemoveHolding={removeHolding}
                onRefresh={refreshPortfolios}
                onAnalyzeStock={(ticker) => {
                  setActiveTab("analyze");
                  handleSearch(ticker);
                }}
                onOpenKiXray={(prompt) => {
                  setIsChatOpen(true);
                  window.setTimeout(() => {
                    window.dispatchEvent(new CustomEvent("brokerfreund:chat-prompt", { detail: { prompt } }));
                  }, 150);
                }}
              />
            </Suspense>
          </ErrorBoundary>
        )}
      </main>

      <nav aria-label="Hauptnavigation" className="mobile-tabbar fixed inset-x-2 z-50 mx-auto w-auto max-w-md rounded-[1.35rem] p-1.5 lg:hidden">
        <div className="grid grid-cols-4 gap-1">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              onClick={() => selectTab(item.id)}
              aria-current={activeTab === item.id ? "page" : undefined}
              className={`mobile-tabbar-button rounded-[0.95rem] px-1.5 py-2.5 text-center text-[10px] font-semibold uppercase tracking-[0.1em] transition-all ${
                activeTab === item.id
                  ? "bg-[#0071e3] text-white shadow-2xs"
                  : "text-[#1d1d1f] hover:bg-black/[0.05] dark:text-[#d2d2d7] dark:hover:bg-white/10 dark:hover:text-white"
              }`}
            >
              {item.short}
            </button>
          ))}
        </div>
      </nav>

      <footer className="border-t border-black/6 bg-white/50 dark:border-white/8 dark:bg-transparent">
        <div className="layout-shell px-4 py-6 text-center text-sm text-slate-500 dark:text-slate-400 sm:px-6 xl:px-8 2xl:px-10">
          Broker Freund {__APP_VERSION__} Beta. Privater Einzelarbeitsbereich. Informationen sind ein Entscheidungsrahmen, keine Gewinnzusage.
        </div>
      </footer>

      <ErrorBoundary fallback={<></>}>
        <Suspense fallback={null}>
          <BrokerChat
            currentTicker={analysis?.ticker}
            activeTab={activeTab}
            contextSymbols={favoriteSymbols}
            portfolioSnapshot={portfolioSnapshotForChat}
            liveQuotes={headerQuotes}
            signalScore={signalScoreContext}
            morningBriefSummary={briefSummaryForChat}
            learningSummary={learningContext}
            onAnalyzeTicker={(ticker) => {
              setIsChatOpen(false);
              setActiveTab("analyze");
              handleSearch(ticker);
            }}
            onOpenTab={(tab) => selectTab(tab as Tab)}
            onOpenHealth={() => setIsHealthOpen(true)}
            isOpen={isChatOpen}
            setIsOpen={setIsChatOpen}
          />
        </Suspense>
      </ErrorBoundary>

      <AdminHealthPanel isOpen={isHealthOpen} onClose={() => setIsHealthOpen(false)} />

      <Suspense fallback={null}>
        <OnboardingWizard
          isOpen={showOnboarding}
          onCreatePortfolio={createPortfolio}
          onComplete={async () => {
            setShowOnboarding(false);
            localStorage.removeItem(ONBOARDING_DISMISSED_AT_KEY);
            await refreshAuth().catch(() => undefined);
          }}
          onDismiss={() => {
            localStorage.setItem(ONBOARDING_DISMISSED_AT_KEY, String(Date.now()));
            setShowOnboarding(false);
          }}
        />
      </Suspense>
      <AbbreviationHoverHelper enabled={abbrHoverEnabled} />
      <AlarmCenterModal
        isOpen={isAlarmCenterOpen}
        onClose={() => setIsAlarmCenterOpen(false)}
        onSelectTicker={(ticker) => {
          setActiveTab("analyze");
          void handleSearch(ticker);
        }}
        quotes={headerQuotes}
      />

      {isQuickSearchOpen && (
        <div
          className="fixed inset-0 z-[90] flex items-start justify-center bg-black/50 px-4 pt-[12vh] backdrop-blur-md dark:bg-black/75"
          role="presentation"
          onClick={() => setIsQuickSearchOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Schnellsuche"
            onClick={(e) => e.stopPropagation()}
            className="surface-panel w-full max-w-lg rounded-2xl border border-black/10 p-4 shadow-2xl dark:border-white/15 dark:bg-[#16171b]"
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cleaned = normalizeTickerInput(quickSearchQuery);
                if (!cleaned) return;
                setIsQuickSearchOpen(false);
                setQuickSearchQuery("");
                setActiveTab("analyze");
                void handleSearch(cleaned);
              }}
              className="flex items-center gap-2 border-b border-black/8 pb-3 dark:border-white/10"
            >
              <Search size={16} className="shrink-0 text-slate-400" />
              <input
                type="text"
                autoFocus
                value={quickSearchQuery}
                onChange={(e) => setQuickSearchQuery(e.target.value)}
                placeholder="Ticker oder Aktie eingeben (z. B. NVDA, AMZN, SAP.DE) + Enter..."
                className="w-full bg-transparent text-sm font-semibold text-slate-900 outline-none placeholder:text-slate-400 dark:text-white"
              />
              <kbd className="rounded bg-black/[0.06] px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-500 dark:bg-white/10 dark:text-slate-400">
                ESC
              </kbd>
            </form>
            <div className="mt-3">
              <div className="mb-1.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-400">
                Schnellzugriff
              </div>
              <div className="flex flex-wrap gap-1.5">
                {["NVDA", "AMZN", "MSFT", "AAPL", "META", "SAP.DE", "RHM.DE"].map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => {
                      setIsQuickSearchOpen(false);
                      setQuickSearchQuery("");
                      setActiveTab("analyze");
                      void handleSearch(sym);
                    }}
                    className="rounded-lg border border-black/10 bg-white/80 px-2.5 py-1 font-mono text-xs font-bold text-slate-800 hover:bg-slate-900 hover:text-white dark:border-white/12 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/20"
                  >
                    {sym}
                  </button>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-black/8 pt-2.5 text-[11px] text-slate-500 dark:border-white/10 dark:text-slate-400">
                <div className="flex flex-wrap gap-1.5">
                  {NAV_ITEMS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        selectTab(item.id);
                        setIsQuickSearchOpen(false);
                      }}
                      className="rounded-md bg-black/[0.04] px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-black/10 dark:bg-white/10 dark:text-slate-200"
                    >
                      {item.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setIsQuickSearchOpen(false);
                      setIsAlarmCenterOpen(true);
                    }}
                    className="rounded-md bg-amber-500/15 px-2 py-1 text-[11px] font-bold text-amber-800 dark:text-amber-300"
                  >
                    Alarme
                  </button>
                </div>
                <span className="font-mono text-[10px]">Alt+B: KI Desk</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {showInstallHelp && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 px-4 backdrop-blur-md dark:bg-black/65"
          onClick={() => setShowInstallHelp(false)}
          role="presentation"
        >
          <div
            ref={installHelpDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-help-title"
            tabIndex={-1}
            className="surface-panel w-full max-w-md rounded-2xl border border-black/8 p-6 sm:p-7 shadow-2xl dark:border-white/10 dark:bg-[#1c1c1e]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-black/[0.04] text-[#1d1d1f] dark:bg-white/10 dark:text-white">
                <Smartphone size={18} />
              </div>
              <div>
                <div id="install-help-title" className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">App installieren</div>
                <p className="mt-2 text-sm leading-6 text-slate-500 dark:text-slate-400">
                  Wenn kein Installationsdialog erscheint, nutze im Browser-Menü den Punkt
                  "App installieren" oder "Zum Startbildschirm hinzufügen".
                </p>
              </div>
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-black/8 bg-black/[0.02] p-4 text-xs leading-5 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
                Desktop: Menü in Chrome oder Edge öffnen und "App installieren" wählen.
              </div>
              <div className="rounded-xl border border-black/8 bg-black/[0.02] p-4 text-xs leading-5 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
                iPhone: Teilen-Dialog öffnen und "Zum Home-Bildschirm" wählen.
              </div>
            </div>
            <button
              onClick={() => setShowInstallHelp(false)}
              className="mt-6 w-full rounded-xl bg-[#1d1d1f] py-3 text-xs font-bold uppercase tracking-[0.14em] text-white hover:bg-black dark:bg-white dark:text-black dark:hover:bg-white/90"
            >
              Verstanden
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <CurrencyProvider>
        <AppContent />
      </CurrencyProvider>
    </ThemeProvider>
  );
}
