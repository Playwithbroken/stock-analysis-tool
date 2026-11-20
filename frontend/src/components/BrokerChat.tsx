import React, { useEffect, useRef, useState } from "react";
import { X, Send, Bot, User, ChevronUp, ChevronDown, ShieldAlert, Scale, Bell, ArrowUpRight, CheckCircle2 } from "lucide-react";
import { useCurrency } from "../context/CurrencyContext";

interface PreTradeCardData {
  symbol: string;
  spot_price: number;
  planned_amount: number;
  shares_count: number;
  stop_loss_price: number;
  stop_distance_pct: number;
  target_1_price: number;
  target_2_price: number;
  risk_at_stop: number;
  one_pct_risk_position: number;
  new_weight_pct: number;
  dcf_fair_value?: number | null;
  dcf_upside_pct?: number | null;
  fcf_method?: string | null;
  annual_vol_pct: number;
  status_badge: string;
  devil_checks: Array<{ label: string; tone: "good" | "warn" | "neutral" | string; text: string }>;
  expanded_by_default?: boolean;
}

interface ComparisonItemData {
  symbol: string;
  company_name?: string;
  price?: number | null;
  change_1w: number;
  score_100: number;
  tech_100: number;
  fund_100: number;
  dcf_fair_value?: number | null;
  dcf_upside_pct?: number | null;
  pe_ratio?: number | null;
  forward_pe?: number | null;
  revenue_growth_pct?: number | null;
  profit_margin_pct?: number | null;
  annual_vol_pct?: number | null;
  composite_points: number;
}

interface ComparisonCardData {
  items: ComparisonItemData[];
  winner_symbol: string;
  runner_up_symbol?: string;
  winner_reason: string;
}

interface InteractiveActionItem {
  id: string;
  type: "analyze_ticker" | "open_tab" | "prompt" | "create_alert" | string;
  ticker?: string;
  tab?: string;
  prompt?: string;
  target_price?: number;
  direction?: string;
  label: string;
  detail?: string;
}

interface Message {
  role: "user" | "oracle";
  content: string;
  engine_mode?: string;
  pre_trade?: PreTradeCardData | null;
  comparison?: ComparisonCardData | null;
  actions?: InteractiveActionItem[];
}

interface BrokerChatProps {
  currentTicker?: string | string[];
  activeTab?: string;
  contextSymbols?: string[];
  portfolioSnapshot?: any;
  liveQuotes?: Record<string, any>;
  signalScore?: any;
  morningBriefSummary?: any;
  learningSummary?: any;
  onAnalyzeTicker?: (ticker: string) => void;
  onOpenTab?: (tab: string) => void;
  onOpenHealth?: () => void;
  isInline?: boolean;
  initialMessage?: string;
  onClose?: () => void;
  isOpen?: boolean;
  setIsOpen?: (open: boolean) => void;
}

export default function BrokerChat({
  currentTicker,
  activeTab,
  contextSymbols,
  portfolioSnapshot,
  liveQuotes,
  signalScore,
  morningBriefSummary,
  learningSummary,
  onAnalyzeTicker,
  onOpenTab,
  onOpenHealth,
  isInline = false,
  initialMessage,
  onClose,
  isOpen: externalIsOpen,
  setIsOpen: externalSetIsOpen,
}: BrokerChatProps) {
  const { formatPrice, currencySymbol } = useCurrency();
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const isOpen = externalIsOpen !== undefined ? externalIsOpen : internalIsOpen;
  const setIsOpen =
    externalSetIsOpen !== undefined ? externalSetIsOpen : setInternalIsOpen;

  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [mobileSheetMode, setMobileSheetMode] = useState<"peek" | "full">("full");
  const [fabCompact, setFabCompact] = useState(false);
  const [createdAlerts, setCreatedAlerts] = useState<Record<string, boolean>>({});
  const [tradeCheckAmount, setTradeCheckAmount] = useState("2500");
  const [compareRightTicker, setCompareRightTicker] = useState("MSFT");
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMessages([
      {
        role: "oracle",
        content:
          initialMessage ||
          "Hallo. Ich bin dein Broker Freund Desk. Ich kann dir Portfolio, Live-Kurse, Morning Brief, Signale, Risiken und konkrete Trigger erklaeren. Frag mich z.B. warum ein Setup wichtig ist, was du beobachten sollst oder wo dein Risiko liegt.",
      },
    ]);
  }, [initialMessage]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (isInline || isOpen) return;

    let frame = 0;
    const updateFab = () => {
      frame = 0;
      setFabCompact(window.scrollY > 120);
    };
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(updateFab);
    };

    updateFab();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [isInline, isOpen]);

  useEffect(() => {
    if (isOpen) {
      setMobileSheetMode("full");
    }
  }, [isOpen]);

  useEffect(() => {
    if (isInline || !isOpen || typeof window === "undefined") return;
    const isDesktop = window.matchMedia("(min-width: 768px)").matches;
    if (isDesktop) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isInline, isOpen]);

  const submitMessage = async (rawMessage: string) => {
    const userMsg = rawMessage.trim();
    if (!userMsg || loading) return;

    setInput("");
    setMessages((prev) => [...prev, { role: "user", content: userMsg }]);
    setLoading(true);

    try {
      const response = await fetch("/api/oracle/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: userMsg,
          context_ticker: Array.isArray(currentTicker)
            ? currentTicker.join(",")
            : currentTicker,
          active_tab: activeTab,
          context_symbols: contextSymbols,
          portfolio_snapshot: portfolioSnapshot,
          live_quotes: liveQuotes,
          signal_score: signalScore,
          morning_brief_summary: morningBriefSummary,
          learning_summary: learningSummary,
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      setMessages((prev) => [
        ...prev,
        {
          role: "oracle",
          content: data.response ?? "Keine Antwort erhalten.",
          engine_mode: data.engine_mode,
          pre_trade: data.pre_trade || null,
          comparison: data.comparison || null,
          actions: Array.isArray(data.actions) ? data.actions : [],
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: "oracle",
          content:
            "Verbindung kurz unterbrochen. Versuch es direkt noch einmal.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSend = async () => {
    if (!input.trim() || loading) return;
    await submitMessage(input);
  };

  const latestOracleMessage =
    [...messages].reverse().find((message) => message.role === "oracle")?.content ||
    "Broker Freund analysiert gerade Markt, Signale und dein Setup.";

  const topSignalTicker =
    signalScore?.top_ideas?.find((item: any) => item?.ticker || item?.symbol)?.ticker ||
    signalScore?.top_ideas?.find((item: any) => item?.ticker || item?.symbol)?.symbol ||
    contextSymbols?.[0] ||
    (liveQuotes ? Object.keys(liveQuotes)[0] : "");
  const primaryTicker = Array.isArray(currentTicker) ? currentTicker[0] : currentTicker || topSignalTicker;
  const setupCount = Array.isArray(morningBriefSummary?.trade_setups)
    ? morningBriefSummary.trade_setups.length
    : 0;
  const congressCount = Array.isArray(morningBriefSummary?.congress_watch)
    ? morningBriefSummary.congress_watch.length
    : 0;
  const eventPingCount = Array.isArray(morningBriefSummary?.event_pings)
    ? morningBriefSummary.event_pings.length
    : 0;
  const earningsCount = Array.isArray(morningBriefSummary?.earnings_calendar)
    ? morningBriefSummary.earnings_calendar.length
    : 0;
  const productCatalystCount = Array.isArray(morningBriefSummary?.product_catalysts)
    ? morningBriefSummary.product_catalysts.length
    : 0;
  const moverCount =
    (morningBriefSummary?.market_movers?.gainers?.length || 0) +
    (morningBriefSummary?.market_movers?.losers?.length || 0);
  const forecastCount = learningSummary?.summary?.forecasts || learningSummary?.summary?.total || 0;
  const evaluatedCount = learningSummary?.summary?.evaluated || 0;

  const contextStats = [
    { label: "Setups", value: setupCount, active: setupCount > 0 },
    { label: "Congress", value: congressCount, active: congressCount > 0 },
    { label: "Events", value: eventPingCount, active: eventPingCount > 0 },
    { label: "Earnings", value: earningsCount, active: earningsCount > 0 },
    { label: "Products", value: productCatalystCount, active: productCatalystCount > 0 },
    { label: "Movers", value: moverCount, active: moverCount > 0 },
    { label: "Learning", value: evaluatedCount || forecastCount, active: Boolean(evaluatedCount || forecastCount) },
  ];

  const focusSymbol = String(primaryTicker || "AMZN").toUpperCase();

  const handleInteractiveAction = async (action: InteractiveActionItem) => {
    if (action.type === "analyze_ticker" && action.ticker && onAnalyzeTicker) {
      onAnalyzeTicker(action.ticker.toUpperCase());
      return;
    }
    if (action.type === "open_tab" && action.tab && onOpenTab) {
      onOpenTab(action.tab);
      return;
    }
    if (action.type === "prompt" && action.prompt) {
      await submitMessage(action.prompt);
      return;
    }
    if (action.type === "create_alert" && action.ticker && action.target_price) {
      try {
        const res = await fetch("/api/alerts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: action.ticker.toUpperCase(),
            direction: action.direction || "above",
            target_price: Number(action.target_price),
            cooldown_minutes: 5,
            enabled: true,
          }),
        });
        if (res.ok) {
          setCreatedAlerts((prev) => ({ ...prev, [action.id]: true }));
        }
      } catch {
        // ignore transient alert creation error
      }
    }
  };

  const deskCommands = [
    {
      label: "Trade-Check",
      detail: `${focusSymbol} Devil's Advocate`,
      disabled: loading,
      run: () =>
        void submitMessage(
          `Pre-Trade Check für ${focusSymbol}: Prüfe ${tradeCheckAmount || "2500"} ${currencySymbol} Einstieg, DCF-Sicherheitsmarge, Stop-Loss und Depot-Klumpenrisiko.`,
        ),
    },
    {
      label: "Head-to-Head",
      detail: `${focusSymbol} vs. ${compareRightTicker || "MSFT"}`,
      disabled: loading,
      run: () =>
        void submitMessage(
          `Vergleiche ${focusSymbol} vs ${(compareRightTicker || "MSFT").toUpperCase()} im Head-to-Head Battle nach Score, Owner-Earnings-DCF, KGV und Risiko.`,
        ),
    },
    {
      label: "Markets",
      detail: "Mover / Explorer",
      disabled: !onOpenTab || activeTab === "discovery",
      run: () => onOpenTab?.("discovery"),
    },
    {
      label: primaryTicker ? `${String(primaryTicker).toUpperCase()} Check` : "Analyze",
      detail: primaryTicker ? "Dossier + Chart" : "Suche starten",
      disabled: primaryTicker ? !onAnalyzeTicker : !onOpenTab,
      run: () => {
        if (primaryTicker && onAnalyzeTicker) {
          onAnalyzeTicker(String(primaryTicker).toUpperCase());
          return;
        }
        onOpenTab?.("analyze");
      },
    },
    {
      label: "Portfolio",
      detail: "Rendite / Risiko",
      disabled: !onOpenTab || activeTab === "portfolio",
      run: () => onOpenTab?.("portfolio"),
    },
    {
      label: "Briefing",
      detail: `${setupCount} Setups / ${eventPingCount} Events`,
      disabled: loading,
      run: () => void submitMessage("Erklaere mir das aktuelle Briefing: wichtigste Setups, Risiken, Datenluecken und was ich anklicken soll."),
    },
    {
      label: "Health",
      detail: "Scheduler / Daten",
      disabled: !onOpenHealth,
      run: () => onOpenHealth?.(),
    },
  ];

  const quickActions = [
    activeTab === "discovery"
      ? "Markets: Welche Karte soll ich zuerst pruefen?"
      : activeTab === "portfolio"
        ? "Portfolio: groesstes Risiko und naechste Aktion?"
        : activeTab === "analyze"
          ? "Analyse: Was ist der wichtigste Punkt?"
          : "Dashboard: Was ist heute wichtig?",
    currentTicker
      ? `Trigger fuer ${Array.isArray(currentTicker) ? currentTicker[0] : currentTicker}?`
      : activeTab === "discovery"
        ? "Beste Market-Idee und warum?"
        : activeTab === "portfolio"
          ? "Rendite seit Kauf pruefen?"
          : "Wichtigstes Setup heute?",
    currentTicker
      ? `Dossier ${Array.isArray(currentTicker) ? currentTicker[0] : currentTicker}: Umsatz, Margen, Bewertung?`
      : "Welche Prognose lag zuletzt daneben?",
    activeTab === "discovery"
      ? "Top Gewinner/Verlierer mit echtem Grund?"
      : activeTab === "portfolio"
        ? "Welche Holding ist heute gefaehrdet?"
        : "Welche News/Earnings sind wirklich wichtig?",
    "Warum ist das Briefing so gerankt?",
    "Welche Daten fehlen gerade?",
    "Welche Learnings verbessern heute die Signale?",
    "Wo ist heute das groesste Risiko?",
    "Welche Hedge-Idee ist heute am sinnvollsten?",
    activeTab === "discovery" ? "Erklaere mir Market Explorer vs Top Movers." : "Welche App-Aktion soll ich als naechstes machen?",
    activeTab === "portfolio" ? "Welche Position sollte ich wegen Rendite seit Kauf pruefen?" : "Welche Daten fehlen fuer eine saubere Entscheidung?",
  ];
  const visibleQuickActions = quickActions.slice(0, 6);
  const tabName =
    activeTab === "discovery"
      ? "Markets"
      : activeTab === "analyze"
        ? "Analyze"
        : activeTab === "portfolio"
          ? "Portfolio"
          : "Dashboard";
  const activeDataCount = contextStats.filter((item) => item.active).length;
  const dataReadiness =
    activeDataCount >= 4
      ? "Datenlage stark"
      : activeDataCount >= 2
        ? "Datenlage brauchbar"
        : "Datenlage duenn";
  const assistantFocus =
    activeTab === "discovery"
      ? "Ich kann Scanner-Karten priorisieren, Gewinner/Verlierer einordnen und sagen, welche Analyse sich lohnt."
      : activeTab === "analyze"
        ? "Ich kann Dossier, Chart, Umsatz, Bewertung, Trigger und Invalidierung Schritt fuer Schritt einordnen."
        : activeTab === "portfolio"
          ? "Ich kann Rendite seit Kauf, Positionsrisiko, Klumpenrisiken und naechste Watch-Aktionen erklaeren."
          : "Ich kann Morning Brief, Weltkarte, Setups, Events und Datenluecken zu einem Tagesplan verdichten.";
  const tabGuide =
    activeTab === "discovery"
      ? {
          title: "Markets Desk",
          steps: [
            "Erst Top Movers lesen: Gewinner/Verlierer nur mit Volumen, News oder Event bestaetigen.",
            "Dann Market Explorer nutzen: Signals, Screener, ETFs und Internals getrennt pruefen.",
            "Analyse erst starten, wenn Trigger, Risiko und Datenquelle klar sind.",
          ],
          prompt: "Fuehre mich durch Markets und sag mir, welche Karte ich jetzt als erstes pruefen soll.",
        }
      : activeTab === "analyze"
        ? {
            title: "Analyze Desk",
            steps: [
              "Dossier zuerst: Umsatz, Margen, Bewertung, Guidance und Risiken einordnen.",
              "Dann Chart: Trend, SMA, RSI, Volume und Kursverlauf gegen die These pruefen.",
              "Zum Schluss Trigger/Invalidierung definieren, nicht nur Score lesen.",
            ],
            prompt: currentTicker
              ? `Erklaere mir ${Array.isArray(currentTicker) ? currentTicker[0] : currentTicker} Schritt fuer Schritt: Dossier, Chart, Risiko, Trigger.`
              : "Erklaere mir, wie ich eine Analyse sauber lese.",
          }
        : activeTab === "portfolio"
          ? {
              title: "Portfolio Desk",
              steps: [
                "Rendite seit Kauf und Positionsgroesse zuerst pruefen.",
                "Dann Risiko-Cluster: gleiche Sektoren, gleiche Makro-Abhaengigkeit, gleiche Event-Gefahr.",
                "Am Ende konkrete Watchlist: halten, reduzieren, beobachten, nachkaufen nur mit Trigger.",
              ],
              prompt: "Pruefe mein Portfolio: Rendite seit Kauf, groesste Risiken und naechste sinnvolle Aktion.",
            }
          : {
              title: "Dashboard Desk",
              steps: [
                "Regime und World Map zuerst lesen: Risk-on/off/mixed bestimmt Positionsgroesse.",
                "Morning Brief nach Now/Next/Avoid und Event-Pings sortieren.",
                "Nur Setups weiterverfolgen, die News, Chart und Datenvertrauen gemeinsam bestaetigen.",
              ],
              prompt: "Erklaere mir das Dashboard und was ich heute wirklich beachten soll.",
            };

  const deskActions = [
    primaryTicker && onAnalyzeTicker
      ? {
          label: `${String(primaryTicker).toUpperCase()} analysieren`,
          action: () => onAnalyzeTicker(String(primaryTicker).toUpperCase()),
          tone: "bg-[#1d1d1f] text-white border-transparent hover:bg-black dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200",
        }
      : null,
    onOpenTab && activeTab !== "discovery"
      ? {
          label: "Markets oeffnen",
          action: () => {
            onOpenTab("discovery");
            if (!isInline) setMobileSheetMode("peek");
          },
          tone: "bg-white dark:bg-white/10 text-slate-700 dark:text-slate-200 border-black/8 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/15",
        }
      : null,
    onOpenTab && activeTab !== "portfolio"
      ? {
          label: "Portfolio pruefen",
          action: () => {
            onOpenTab("portfolio");
            if (!isInline) setMobileSheetMode("peek");
          },
          tone: "bg-white dark:bg-white/10 text-slate-700 dark:text-slate-200 border-black/8 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/15",
        }
      : null,
    onOpenTab && activeTab !== "analyze"
      ? {
          label: "Analyze Desk",
          action: () => {
            onOpenTab("analyze");
            if (!isInline) setMobileSheetMode("peek");
          },
          tone: "bg-white dark:bg-white/10 text-slate-700 dark:text-slate-200 border-black/8 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/15",
        }
      : null,
  ].filter(Boolean) as Array<{ label: string; action: () => void; tone: string }>;

  const contextLabel = currentTicker
    ? Array.isArray(currentTicker)
      ? currentTicker.join(", ")
      : currentTicker
    : activeTab
      ? `${activeTab} context`
    : "Marktueberblick";

  const activeContextStats = contextStats.filter((item) => item.active);
  const portfolioReturnPct = portfolioSnapshot?.summary?.return_since_buy_pct;
  const contextReadout = [
    `Tab: ${tabName}`,
    primaryTicker ? `Fokus: ${String(primaryTicker).toUpperCase()}` : null,
    portfolioSnapshot?.summary?.num_holdings
      ? `Portfolio: ${portfolioSnapshot.summary.num_holdings} Holdings${
          Number.isFinite(Number(portfolioReturnPct))
            ? ` / ${Number(portfolioReturnPct).toFixed(2)}% seit Kauf`
            : ""
        }`
      : null,
    morningBriefSummary?.macro_regime ? `Regime: ${morningBriefSummary.macro_regime}` : null,
    activeContextStats.length
      ? `Daten: ${activeContextStats.slice(0, 4).map((item) => `${item.label} ${item.value}`).join(" / ")}`
      : "Daten: Live-Kontext aktiv",
  ].filter(Boolean);

  const peekCards = [
    {
      label: "Setup",
      value: currentTicker ? "Fokus-Setup" : "Markt-Scan",
      detail: currentTicker
        ? `Priorisiere ${contextLabel} nur bei bestaetigtem Trigger.`
        : "Suche nach frischem Trigger, bevor du Momentum jagst.",
      tone:
        "border-black/6 bg-white/80 dark:border-white/10 dark:bg-white/5",
    },
    {
      label: "Risk",
      value: "Taktisch bleiben",
      detail:
        "Groesse klein halten, solange Newsflow oder Open-Richtung nicht sauber bestaetigt sind.",
      tone:
        "border-black/6 bg-white/80 dark:border-white/10 dark:bg-white/5",
    },
    {
      label: "Hedge",
      value: "Bereithalten",
      detail: currentTicker
        ? `Pruefe Hedge-Ideen gegen ${contextLabel}, falls das Setup kippt.`
        : "GLD, UUP oder TLT nur dann aktivieren, wenn Risiko wirklich hochzieht.",
      tone:
        "border-black/6 bg-white/80 dark:border-white/10 dark:bg-white/5",
    },
  ];

  const chatContent = (
    <div
      className={`${
        isInline
          ? "flex h-full flex-col"
          : `surface-panel fixed inset-x-2 top-auto z-50 flex w-auto max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-[1.75rem] border border-black/8 dark:border-white/10 bg-white/95 dark:bg-[#1c1c1e]/98 shadow-[0_-18px_48px_rgba(0,0,0,0.18)] dark:shadow-[0_-18px_48px_rgba(0,0,0,0.5)] backdrop-blur-3xl transition-[height,bottom] duration-300 ${mobileSheetMode === "full" ? "bottom-[var(--mobile-tabbar-bottom)] h-[min(82dvh,54rem)]" : "bottom-[var(--mobile-desk-bottom)] h-[min(43dvh,27rem)]"} lg:inset-y-0 lg:right-0 lg:left-auto lg:bottom-0 lg:top-0 lg:h-auto lg:w-full lg:max-w-md lg:rounded-none lg:rounded-l-[2rem] lg:border-l lg:border-t-0 lg:shadow-[-20px_0_50px_rgba(0,0,0,0.12)] dark:lg:shadow-[-20px_0_50px_rgba(0,0,0,0.5)] xl:max-w-[28rem] 2xl:max-w-[31rem]`
      }`}
    >
      {!isInline && (
        <div className="flex justify-center pt-2 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileSheetMode((prev) => (prev === "peek" ? "full" : "peek"))}
            className="flex items-center gap-2 rounded-full border border-black/8 dark:border-white/10 bg-white/80 dark:bg-white/10 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400"
            aria-label={mobileSheetMode === "peek" ? "Broker Desk erweitern" : "Broker Desk einklappen"}
          >
            <span className="h-1.5 w-10 rounded-full bg-slate-300 dark:bg-white/20" />
            {mobileSheetMode === "peek" ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      )}
      <div
        className={`flex items-center justify-between border-b border-black/8 dark:border-white/10 bg-white/70 dark:bg-white/5 p-4 sm:p-6 ${isInline ? "px-0 pt-0" : ""}`}
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-black/8 bg-black/[0.04] text-slate-800 dark:border-white/10 dark:bg-white/10 dark:text-white">
            <Bot size={20} />
          </div>
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">Broker Freund Desk</h3>
            <div className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
              <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-500 dark:text-slate-400">
                Live-Kontext
              </span>
            </div>
          </div>
        </div>
        {!isInline && (
          <button
            onClick={() => {
              setIsOpen(false);
              onClose?.();
            }}
            className="rounded-lg p-2 text-slate-500 dark:text-slate-400 transition-all hover:bg-black/[0.04] dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white"
          >
            <X size={20} />
          </button>
        )}
      </div>

      <div
        className={`flex-1 overflow-y-auto ${isInline ? "px-0 py-4" : "p-4 sm:p-6"} space-y-6 scrollbar-hide`}
      >
        {!isInline && mobileSheetMode === "peek" ? (
          <div className="space-y-4 lg:hidden">
            <div className="rounded-[1.3rem] border border-black/8 dark:border-white/10 bg-white/82 dark:bg-white/5 p-4">
              <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
                Desk-Snapshot
              </div>
              <div className="mt-3 text-sm leading-6 text-slate-700 dark:text-slate-200">
                {latestOracleMessage}
              </div>
              <div className="mt-3 rounded-[1rem] border border-black/8 dark:border-white/10 bg-black/[0.02] dark:bg-white/10 px-3 py-2 text-xs font-medium leading-5 text-slate-700 dark:text-slate-300">
                {assistantFocus}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {contextStats.slice(0, 6).map((item) => (
                <div
                  key={item.label}
                  className={`rounded-[1rem] border px-3 py-2 ${
                    item.active
                      ? "border-black/20 dark:border-white/20 bg-black/[0.04] dark:bg-white/15 text-slate-900 dark:text-white"
                      : "border-black/8 dark:border-white/10 bg-white/72 dark:bg-white/5 text-slate-400 dark:text-slate-500"
                  }`}
                >
                  <div className="text-[9px] font-semibold uppercase tracking-[0.14em]">
                    {item.label}
                  </div>
                  <div className="mt-1 text-sm font-bold">{item.value || 0}</div>
                </div>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-[1.15rem] border border-black/8 dark:border-white/10 bg-white/76 dark:bg-white/5 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
                  Kontext
                </div>
                <div className="mt-2 text-sm font-bold text-slate-900 dark:text-white">
                  {tabName}
                </div>
              </div>
              <div className="rounded-[1.15rem] border border-black/8 dark:border-white/10 bg-white/76 dark:bg-white/5 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
                  Daten
                </div>
                <div className="mt-2 text-sm font-bold text-slate-900 dark:text-white">
                  {dataReadiness}
                </div>
              </div>
              <div className="rounded-[1.15rem] border border-black/8 dark:border-white/10 bg-white/76 dark:bg-white/5 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
                  Naechster Schritt
                </div>
                <div className="mt-2 text-sm font-bold text-slate-900 dark:text-white">
                  Hochziehen oder Prompt waehlen
                </div>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {peekCards.map((card) => (
                <div
                  key={card.label}
                  className={`rounded-[1.2rem] border p-3 ${card.tone}`}
                >
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-neutral-400">
                    {card.label}
                  </div>
                  <div className="mt-2 text-sm font-bold text-slate-900 dark:text-white">
                    {card.value}
                  </div>
                  <div className="mt-2 text-[12px] leading-5 text-slate-600 dark:text-neutral-300">
                    {card.detail}
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                {primaryTicker && onAnalyzeTicker ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileSheetMode("full");
                      onAnalyzeTicker(String(primaryTicker).toUpperCase());
                    }}
                    className="rounded-[1.1rem] bg-[#1d1d1f] hover:bg-black dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200 px-4 py-3 text-left text-xs font-semibold uppercase tracking-[0.14em] text-white"
                  >
                    {String(primaryTicker).toUpperCase()} analysieren
                  </button>
                ) : null}
                {onOpenTab ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileSheetMode("full");
                      onOpenTab(activeTab === "discovery" ? "analyze" : "discovery");
                      if (activeTab !== "discovery") setMobileSheetMode("peek");
                    }}
                    className="rounded-[1.1rem] border border-black/8 dark:border-white/10 bg-white/78 dark:bg-white/10 px-4 py-3 text-left text-xs font-semibold uppercase tracking-[0.14em] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/15"
                  >
                    {activeTab === "discovery" ? "Analyze oeffnen" : "Markets oeffnen"}
                  </button>
                ) : null}
              </div>
              {quickActions.map((action) => (
                <button
                  key={action}
                  type="button"
                  onClick={() => {
                    setMobileSheetMode("full");
                    void submitMessage(action);
                  }}
                  className="block w-full rounded-[1.1rem] border border-black/8 dark:border-white/10 bg-white/78 dark:bg-white/10 px-4 py-3 text-left text-sm font-semibold text-slate-700 dark:text-slate-200 transition-colors hover:bg-slate-100 dark:hover:bg-white/15"
                >
                  {action}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            <div className="rounded-[1.2rem] border border-black/8 dark:border-white/10 bg-white/76 dark:bg-white/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
                    Kontextspeicher
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                    {contextLabel}
                  </div>
                </div>
                <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-emerald-700 dark:text-emerald-300">
                  {dataReadiness}
                </span>
              </div>
              <div className="mt-3 rounded-[1rem] border border-black/8 dark:border-white/10 bg-black/[0.02] dark:bg-white/10 px-3 py-2 text-xs font-medium leading-5 text-slate-700 dark:text-slate-300">
                {assistantFocus}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {contextReadout.map((item) => (
                  <span
                    key={String(item)}
                    className="rounded-full border border-black/8 dark:border-white/10 bg-white/82 dark:bg-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400"
                  >
                    {item}
                  </span>
                ))}
              </div>
            </div>
            <div className="rounded-[1.2rem] border border-black/8 dark:border-white/10 bg-white/70 dark:bg-white/5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
                    Aktueller Plan
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
                    {tabGuide.title}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void submitMessage(tabGuide.prompt)}
                  disabled={loading}
                  className="rounded-full border border-black/10 bg-white/80 dark:border-white/10 dark:bg-white/10 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-700 dark:text-slate-200 transition-colors hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black disabled:opacity-50"
                >
                  Seite erklaeren
                </button>
              </div>
              <div className="mt-3 grid gap-2">
                {tabGuide.steps.map((step, index) => (
                  <div
                    key={step}
                    className="flex gap-2 rounded-[0.9rem] border border-black/6 dark:border-white/10 bg-white/62 dark:bg-white/5 px-3 py-2 text-xs leading-5 text-slate-600 dark:text-slate-300"
                  >
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1d1d1f] dark:bg-white text-[10px] font-semibold text-white dark:text-slate-950">
                      {index + 1}
                    </span>
                    <span>{step}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Co-Pilot Quick Tools: Pre-Trade Devil's Advocate & Head-to-Head Battle */}
            <div className="rounded-[1.2rem] border border-black/8 dark:border-white/10 bg-white/76 dark:bg-white/5 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
                  Co-Pilot Direkt-Tools · {focusSymbol}
                </span>
                <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                  Quant + Live-DCF
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="flex items-center gap-1.5 rounded-xl border border-black/8 dark:border-white/10 bg-white/90 dark:bg-black/20 p-1.5">
                  <input
                    type="number"
                    min={100}
                    step={500}
                    value={tradeCheckAmount}
                    onChange={(e) => setTradeCheckAmount(e.target.value)}
                    aria-label="Geplanter Einsatz für Pre-Trade Check"
                    className="w-20 rounded-lg border border-black/8 dark:border-white/10 bg-transparent px-2 py-1 text-xs font-bold tabular-nums text-slate-900 dark:text-white focus:outline-none"
                  />
                  <span className="text-[10px] font-bold text-slate-400">{currencySymbol}</span>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() =>
                      void submitMessage(
                        `Pre-Trade Check für ${focusSymbol}: Prüfe ${tradeCheckAmount || "2500"} ${currencySymbol} Einstieg, DCF-Sicherheitsmarge, Stop-Loss und Depot-Klumpenrisiko.`,
                      )
                    }
                    className="ml-auto inline-flex items-center gap-1 rounded-lg bg-[#1d1d1f] dark:bg-white px-2.5 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-white dark:text-slate-950 transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <ShieldAlert size={11} />
                    Trade-Check
                  </button>
                </div>
                <div className="flex items-center gap-1.5 rounded-xl border border-black/8 dark:border-white/10 bg-white/90 dark:bg-black/20 p-1.5">
                  <span className="px-1.5 text-[11px] font-extrabold text-slate-700 dark:text-slate-200">{focusSymbol}</span>
                  <span className="text-[10px] font-bold text-slate-400">vs.</span>
                  <input
                    type="text"
                    value={compareRightTicker}
                    onChange={(e) => setCompareRightTicker(e.target.value.toUpperCase())}
                    aria-label="Vergleichs-Ticker für Head-to-Head Battle"
                    placeholder="MSFT"
                    className="w-16 rounded-lg border border-black/8 dark:border-white/10 bg-transparent px-2 py-1 text-xs font-bold uppercase text-slate-900 dark:text-white focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={loading || !compareRightTicker.trim()}
                    onClick={() =>
                      void submitMessage(
                        `Vergleiche ${focusSymbol} vs ${compareRightTicker.trim().toUpperCase()} im Head-to-Head Battle nach Score, Owner-Earnings-DCF, KGV und Risiko.`,
                      )
                    }
                    className="ml-auto inline-flex items-center gap-1 rounded-lg bg-[#1d1d1f] dark:bg-white px-2.5 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-white dark:text-slate-950 transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <Scale size={11} />
                    Battle
                  </button>
                </div>
              </div>
            </div>

            {messages.map((msg, i) => (
              <div
                key={i}
                className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`flex max-w-[94%] gap-3 ${msg.role === "user" ? "flex-row-reverse" : "w-full"}`}
                >
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                      msg.role === "user"
                        ? "border-black/10 bg-black/[0.04] text-slate-700 dark:border-white/10 dark:bg-white/10 dark:text-slate-200"
                        : "border-black/10 bg-[#1d1d1f] text-white dark:border-white/10 dark:bg-white dark:text-black"
                    }`}
                  >
                    {msg.role === "user" ? (
                      <User size={16} />
                    ) : (
                      <Bot size={16} />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div
                      className={`whitespace-pre-line rounded-2xl border p-4 text-sm leading-relaxed ${
                        msg.role === "user"
                          ? "border-black/10 bg-black/[0.04] text-slate-900 dark:border-white/10 dark:bg-white/10 dark:text-white"
                          : "border-black/8 bg-white/85 text-slate-800 dark:border-white/10 dark:bg-white/5 dark:text-slate-200"
                      }`}
                    >
                      {msg.role === "oracle" && msg.engine_mode ? (
                        <div className="mb-2 flex items-center justify-between gap-2 border-b border-black/6 dark:border-white/10 pb-1.5">
                          <span className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-slate-400 dark:text-slate-500">
                            {msg.engine_mode === "hybrid_llm" ? "Hybrid LLM + Live-Quant" : "Deterministische Quant-Engine"}
                          </span>
                          <span className="text-[9px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                            Fakten-Grounding aktiv
                          </span>
                        </div>
                      ) : null}
                      {msg.content}
                    </div>

                    {/* Upgrade 3: Head-to-Head Comparison Matrix Card */}
                    {msg.role === "oracle" && msg.comparison && msg.comparison.items?.length >= 2 ? (
                      <div className="rounded-2xl border border-black/10 dark:border-white/12 bg-white/95 dark:bg-[#14161b] p-3.5 shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/8 dark:border-white/10 pb-2.5">
                          <div className="flex items-center gap-1.5">
                            <Scale size={14} className="text-emerald-600 dark:text-emerald-400" />
                            <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-700 dark:text-slate-200">
                              Head-to-Head Matrix
                            </span>
                          </div>
                          <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                            Punktsieger: {msg.comparison.winner_symbol}
                          </span>
                        </div>
                        <div className="mt-3 grid grid-cols-2 gap-2.5">
                          {msg.comparison.items.slice(0, 2).map((item) => {
                            const isWinner = item.symbol === msg.comparison?.winner_symbol;
                            return (
                              <div
                                key={item.symbol}
                                className={`rounded-xl border p-2.5 ${
                                  isWinner
                                    ? "border-emerald-500/35 bg-emerald-500/[0.04] dark:border-emerald-500/40 dark:bg-emerald-500/[0.08]"
                                    : "border-black/8 bg-black/[0.015] dark:border-white/10 dark:bg-white/[0.03]"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className="text-xs font-black text-slate-900 dark:text-white">{item.symbol}</span>
                                  <span className="text-xs font-bold tabular-nums text-slate-700 dark:text-slate-200">
                                    {item.price != null ? formatPrice(item.price, undefined, "USD") : "n/a"}
                                  </span>
                                </div>
                                <div className="mt-2 space-y-1.5 text-[11px]">
                                  <div className="flex items-center justify-between">
                                    <span className="text-slate-500 dark:text-slate-400">Score</span>
                                    <span className="font-extrabold tabular-nums text-slate-900 dark:text-white">
                                      {item.score_100} / 100
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between text-[10px]">
                                    <span className="text-slate-400">Tech / Fund</span>
                                    <span className="font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                                      {item.tech_100}% / {item.fund_100}%
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between">
                                    <span className="text-slate-500 dark:text-slate-400">DCF Fair Value</span>
                                    <span className="font-bold tabular-nums text-slate-800 dark:text-slate-200">
                                      {item.dcf_fair_value != null ? formatPrice(item.dcf_fair_value, undefined, "USD") : "n/a"}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between">
                                    <span className="text-slate-500 dark:text-slate-400">DCF Potenzial</span>
                                    <span
                                      className={`font-extrabold tabular-nums ${
                                        (item.dcf_upside_pct ?? 0) >= 0
                                          ? "text-emerald-700 dark:text-emerald-400"
                                          : "text-red-600 dark:text-red-400"
                                      }`}
                                    >
                                      {item.dcf_upside_pct != null
                                        ? `${item.dcf_upside_pct >= 0 ? "+" : ""}${item.dcf_upside_pct.toFixed(1)}%`
                                        : "n/a"}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between">
                                    <span className="text-slate-500 dark:text-slate-400">KGV / Vola</span>
                                    <span className="font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                                      {item.pe_ratio != null ? `${item.pe_ratio.toFixed(1)}x` : "n/a"} ·{" "}
                                      {item.annual_vol_pct != null ? `${item.annual_vol_pct.toFixed(0)}%` : "n/a"}
                                    </span>
                                  </div>
                                </div>
                                {onAnalyzeTicker ? (
                                  <button
                                    type="button"
                                    onClick={() => onAnalyzeTicker(item.symbol)}
                                    className="mt-2.5 flex w-full items-center justify-center gap-1 rounded-lg border border-black/10 dark:border-white/15 bg-white dark:bg-white/10 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-800 dark:text-white hover:bg-black/5 dark:hover:bg-white/20"
                                  >
                                    <span>{item.symbol} öffnen</span>
                                    <ArrowUpRight size={11} />
                                  </button>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                        <p className="mt-2.5 text-[11px] font-medium leading-4 text-slate-600 dark:text-slate-300">
                          {msg.comparison.winner_reason}
                        </p>
                      </div>
                    ) : null}

                    {/* Upgrade 2: Pre-Trade Devil's Advocate & Position Sizing Card */}
                    {msg.role === "oracle" && msg.pre_trade ? (
                      <div className="rounded-2xl border border-black/10 dark:border-white/12 bg-white/95 dark:bg-[#14161b] p-3.5 shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/8 dark:border-white/10 pb-2">
                          <div className="flex items-center gap-1.5">
                            <ShieldAlert size={14} className="text-amber-600 dark:text-amber-400" />
                            <span className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-slate-700 dark:text-slate-200">
                              Pre-Trade Devil&apos;s Advocate · {msg.pre_trade.symbol}
                            </span>
                          </div>
                          <span className="rounded-full border border-black/10 dark:border-white/15 bg-black/[0.03] dark:bg-white/10 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                            {msg.pre_trade.status_badge}
                          </span>
                        </div>
                        <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
                          <div className="rounded-xl border border-black/6 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] p-2">
                            <div className="text-[9px] font-bold uppercase text-slate-400">Spot / DCF</div>
                            <div className="mt-0.5 text-xs font-black tabular-nums text-slate-900 dark:text-white">
                              {formatPrice(msg.pre_trade.spot_price, undefined, "USD")}
                            </div>
                            <div className="text-[10px] font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                              DCF: {msg.pre_trade.dcf_fair_value != null ? formatPrice(msg.pre_trade.dcf_fair_value, undefined, "USD") : "n/a"}
                            </div>
                          </div>
                          <div className="rounded-xl border border-red-500/20 bg-red-500/[0.04] p-2">
                            <div className="text-[9px] font-bold uppercase text-red-600 dark:text-red-400">ATR Stop-Loss</div>
                            <div className="mt-0.5 text-xs font-black tabular-nums text-red-700 dark:text-red-300">
                              {formatPrice(msg.pre_trade.stop_loss_price, undefined, "USD")}
                            </div>
                            <div className="text-[10px] font-semibold tabular-nums text-red-600/80 dark:text-red-400/80">
                              -{msg.pre_trade.stop_distance_pct.toFixed(1)}% · Risiko {formatPrice(msg.pre_trade.risk_at_stop, undefined, "USD")}
                            </div>
                          </div>
                          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] p-2">
                            <div className="text-[9px] font-bold uppercase text-emerald-700 dark:text-emerald-400">Ziel 1 / Ziel 2</div>
                            <div className="mt-0.5 text-xs font-black tabular-nums text-emerald-700 dark:text-emerald-300">
                              {formatPrice(msg.pre_trade.target_1_price, undefined, "USD")}
                            </div>
                            <div className="text-[10px] font-semibold tabular-nums text-emerald-600/80 dark:text-emerald-400/80">
                              2.5R: {formatPrice(msg.pre_trade.target_2_price, undefined, "USD")}
                            </div>
                          </div>
                        </div>
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/6 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] px-3 py-1.5 text-[11px]">
                          <span className="text-slate-500 dark:text-slate-400">
                            1%-Depot-Risiko-Positionsgröße:
                          </span>
                          <span className="font-extrabold tabular-nums text-slate-900 dark:text-white">
                            {formatPrice(msg.pre_trade.one_pct_risk_position, undefined, "USD")} · Depot-Anteil danach {msg.pre_trade.new_weight_pct.toFixed(1)}%
                          </span>
                        </div>
                        <div className="mt-2 space-y-1">
                          {msg.pre_trade.devil_checks.map((chk, cIdx) => (
                            <div
                              key={cIdx}
                              className={`flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-[11px] leading-4 ${
                                chk.tone === "warn"
                                  ? "bg-amber-500/10 text-amber-900 dark:text-amber-200"
                                  : chk.tone === "good"
                                    ? "bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
                                    : "bg-black/[0.03] dark:bg-white/[0.04] text-slate-700 dark:text-slate-300"
                              }`}
                            >
                              <span className="font-extrabold uppercase tracking-wider shrink-0">{chk.label}:</span>
                              <span>{chk.text}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {/* Upgrade 1: Interactive Click-to-Execute Action Cards */}
                    {msg.role === "oracle" && msg.actions && msg.actions.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {msg.actions.map((act) => {
                          const isAlertCreated = createdAlerts[act.id];
                          return (
                            <button
                              key={act.id}
                              type="button"
                              disabled={loading || isAlertCreated}
                              onClick={() => void handleInteractiveAction(act)}
                              className={`group inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-left text-[11px] font-bold transition-all ${
                                isAlertCreated
                                  ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                                  : "border-black/10 dark:border-white/12 bg-white/90 dark:bg-white/10 text-slate-800 dark:text-slate-100 hover:border-black/25 dark:hover:border-white/25 hover:bg-black/[0.04] dark:hover:bg-white/15"
                              }`}
                            >
                              {act.type === "create_alert" ? (
                                isAlertCreated ? (
                                  <CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400" />
                                ) : (
                                  <Bell size={12} className="text-amber-600 dark:text-amber-400" />
                                )
                              ) : (
                                <ArrowUpRight size={12} className="text-slate-400 group-hover:text-slate-800 dark:group-hover:text-white" />
                              )}
                              <span>{isAlertCreated ? "Kursalarm aktiviert" : act.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex justify-start">
                <div className="flex items-center gap-2 rounded-2xl border border-black/8 dark:border-white/10 bg-white/80 dark:bg-white/5 p-4">
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-500 dark:bg-slate-400"></span>
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-500 dark:bg-slate-400 [animation-delay:0.2s]"></span>
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-500 dark:bg-slate-400 [animation-delay:0.4s]"></span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </>
        )}
      </div>

      <div
        className={`${isInline ? "border-t border-black/8 dark:border-white/10 pt-4" : "border-t border-black/8 dark:border-white/10 bg-white/60 dark:bg-[#1c1c1e]/90 p-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:p-6 sm:pb-[calc(1rem+env(safe-area-inset-bottom))] lg:pb-6"}`}
      >
        {currentTicker && !isInline && (
          <div className="mb-4 flex items-center gap-2">
            <span className="rounded-md border border-black/10 dark:border-white/10 bg-black/[0.04] dark:bg-white/10 px-2 py-1 text-[10px] font-semibold uppercase tracking-widest text-slate-700 dark:text-slate-300">
              Kontext: {currentTicker}
            </span>
          </div>
        )}
        {!isInline && mobileSheetMode === "full" && deskActions.length ? (
          <div className="mb-3 flex gap-2 overflow-x-auto pb-1 no-scrollbar">
            {deskActions.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.action}
                className={`shrink-0 rounded-xl border px-3 py-2 text-[11px] font-extrabold uppercase tracking-[0.14em] ${item.tone}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : null}
        {(isInline || mobileSheetMode === "full") && (
          <div className="mb-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-black/8 dark:border-white/10 bg-white/70 dark:bg-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                {tabName} Desk
              </span>
              {primaryTicker ? (
                <span className="rounded-full border border-black/10 dark:border-white/10 bg-black/[0.04] dark:bg-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-800 dark:text-slate-200">
                  Fokus {String(primaryTicker).toUpperCase()}
                </span>
              ) : null}
              {portfolioSnapshot?.summary?.num_holdings ? (
                <span className="rounded-full border border-black/8 dark:border-white/10 bg-white/70 dark:bg-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                  {portfolioSnapshot.summary.num_holdings} Holdings
                </span>
              ) : null}
              {morningBriefSummary?.macro_regime ? (
                <span className="rounded-full border border-black/8 dark:border-white/10 bg-white/70 dark:bg-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                  {morningBriefSummary.macro_regime}
                </span>
              ) : null}
              {contextStats.filter((item) => item.active).slice(0, 5).map((item) => (
                <span
                  key={item.label}
                  className="rounded-full border border-black/10 dark:border-white/10 bg-black/[0.04] dark:bg-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-700 dark:text-slate-300"
                >
                  {item.label} {item.value}
                </span>
              ))}
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
              {deskCommands.map((command) => (
                <button
                  key={command.label}
                  type="button"
                  onClick={command.run}
                  disabled={command.disabled}
                  className="shrink-0 rounded-xl border border-black/10 dark:border-white/10 bg-white/80 dark:bg-white/10 px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-800 dark:text-slate-200 transition-colors hover:bg-black/5 dark:hover:bg-white/15 disabled:border-black/6 disabled:bg-white/50 dark:disabled:bg-white/5 disabled:text-slate-400"
                >
                  <span className="block">{command.label}</span>
                  <span className="mt-0.5 block text-[9px] font-medium tracking-[0.1em] text-slate-500 dark:text-slate-400">
                    {command.detail}
                  </span>
                </button>
              ))}
              {visibleQuickActions.map((action) => (
                <button
                  key={action}
                  type="button"
                  onClick={() => void submitMessage(action)}
                  disabled={loading}
                  className="shrink-0 rounded-xl border border-black/8 dark:border-white/10 bg-white/82 dark:bg-white/10 px-3 py-2 text-left text-[11px] font-medium text-slate-700 dark:text-slate-300 transition-colors hover:bg-black/5 dark:hover:bg-white/15 disabled:opacity-50"
                >
                  {action}
                </button>
              ))}
            </div>
          </div>
        )}
        {!isInline && mobileSheetMode === "peek" ? (
          <div className="grid gap-2 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileSheetMode("full")}
              className="w-full rounded-xl border border-black/8 dark:border-white/10 bg-white dark:bg-white/10 px-4 py-3 text-sm font-semibold text-slate-700 dark:text-slate-200 transition-colors hover:bg-black/5 dark:hover:bg-white/15"
            >
              Vollstaendige Desk-Ansicht oeffnen
            </button>
            {primaryTicker && onAnalyzeTicker ? (
              <button
                type="button"
                onClick={() => onAnalyzeTicker(String(primaryTicker).toUpperCase())}
                className="w-full rounded-xl bg-[#1d1d1f] hover:bg-black dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200 px-4 py-3 text-sm font-semibold uppercase tracking-[0.14em] text-white"
              >
                {String(primaryTicker).toUpperCase()} analysieren
              </button>
            ) : null}
          </div>
        ) : (
          <div className="relative">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSend()}
              placeholder="Frage nach Markt, Aktie, ETF oder Risiko..."
              className="w-full rounded-xl border border-black/8 dark:border-white/10 bg-white dark:bg-white/10 py-3.5 pl-4 pr-12 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-all focus:outline-none focus:ring-2 focus:ring-black/10 dark:focus:ring-white/20"
            />
            <button
              onClick={handleSend}
              disabled={!input.trim() || loading}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg bg-[#1d1d1f] p-2 text-white transition-all hover:bg-black dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200 disabled:opacity-50"
            >
              <Send size={18} />
            </button>
          </div>
        )}
        {!isInline && (
          <p className="mt-4 text-center text-[10px] text-slate-500 dark:text-slate-400">
            Broker Freund Desk analysiert Live-Daten. Keine direkte Anlageberatung.
          </p>
        )}
      </div>
    </div>
  );

  if (isInline) return chatContent;

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className={`broker-chat-fab group fixed z-40${isOpen ? " hidden" : ""} flex items-center gap-2.5 rounded-full border border-black/10 bg-[#1d1d1f] text-white shadow-[0_8px_24px_rgba(0,0,0,0.18)] backdrop-blur-xl transition-all duration-200 hover:translate-y-[-1px] hover:bg-black hover:shadow-[0_12px_30px_rgba(0,0,0,0.24)] active:translate-y-0 dark:border-white/15 dark:bg-[#1c1c1e] dark:shadow-[0_8px_24px_rgba(0,0,0,0.6)] dark:hover:bg-[#2c2c2e] dark:hover:border-white/25 ${fabCompact ? "opacity-90 scale-95" : "opacity-100 scale-100"} px-3 py-2 sm:px-4 sm:py-2.5`}
        aria-label="Broker Freund Desk öffnen"
      >
        {/* Bot Icon with live indicator */}
        <div className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-white sm:h-8 sm:w-8">
          <Bot size={16} className="text-white" />
          <span className="absolute -top-0.5 -right-0.5 flex h-2 w-2">
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
          </span>
        </div>

        {/* Text */}
        <div className="flex items-center gap-2 text-left">
          <span className="text-xs font-semibold tracking-tight text-white">
            Broker Freund
          </span>
          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-slate-300">
            KI Desk
          </span>
        </div>
      </button>

      {isOpen ? (
        <>
          <button
            type="button"
            aria-label="Close broker desk backdrop"
            onClick={() => {
              setIsOpen(false);
              onClose?.();
            }}
            className="fixed inset-0 z-40 bg-black/20 dark:bg-black/60 backdrop-blur-xs lg:hidden"
          />
          {chatContent}
        </>
      ) : null}
    </>
  );
}
