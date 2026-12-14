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

const normalizeGermanText = (raw: string): string =>
  raw
    .replace(/\bErklaerung\b/g, "Erklärung")
    .replace(/\berklaeren\b/g, "erklären")
    .replace(/\bErklaere\b/g, "Erkläre")
    .replace(/\bNaechste\b/g, "Nächste")
    .replace(/\bnaechste\b/g, "nächste")
    .replace(/\bnaechsten\b/g, "nächsten")
    .replace(/\bpruefen\b/g, "prüfen")
    .replace(/\bPruefe\b/g, "Prüfe")
    .replace(/\bgeprueft\b/g, "geprüft")
    .replace(/\boeffnen\b/g, "öffnen")
    .replace(/\bgroesstes\b/g, "größtes")
    .replace(/\bgroesste\b/g, "größte")
    .replace(/\bGroesse\b/g, "Größe")
    .replace(/\bPositionsgroesse\b/g, "Positionsgröße")
    .replace(/\bfuer\b/g, "für")
    .replace(/\bFuer\b/g, "Für")
    .replace(/\bueber\b/g, "über")
    .replace(/\bUeber\b/g, "Über")
    .replace(/\bhoeher\b/g, "höher")
    .replace(/\bErhoehte\b/g, "Erhöhte")
    .replace(/\bbestaetigen\b/g, "bestätigen")
    .replace(/\bbestaetigt\b/g, "bestätigt")
    .replace(/\bbestaetigtem\b/g, "bestätigtem")
    .replace(/\bbestaetigten\b/g, "bestätigten")
    .replace(/\bBestaetigung\b/g, "Bestätigung")
    .replace(/\bDatenluecken\b/g, "Datenlücken")
    .replace(/\bDatenluecke\b/g, "Datenlücke")
    .replace(/\bLuecke\b/g, "Lücke")
    .replace(/\bduenn\b/g, "dünn")
    .replace(/\bgefaehrdet\b/g, "gefährdet")
    .replace(/\bschwaechste\b/g, "schwächste")
    .replace(/\bSchwaechste\b/g, "Schwächste")
    .replace(/\bstaerksten\b/g, "stärksten")
    .replace(/\bSektorstaerke\b/g, "Sektorstärke")
    .replace(/\bStaerke\b/g, "Stärke")
    .replace(/\bSchwaeche\b/g, "Schwäche")
    .replace(/\bFuehre\b/g, "Führe");

function StructuredOracleText({
  content,
  hasRichCards,
}: {
  content: string;
  hasRichCards: boolean;
}) {
  const clean = normalizeGermanText(content || "");
  const lines = clean
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  let thesis = "";
  let explanation = "";
  let risk = "";
  let trigger = "";
  let invalidation = "";
  const extraBullets: string[] = [];

  for (const line of lines) {
    if (line.startsWith("These:")) {
      thesis = line.replace(/^These:\s*/i, "");
    } else if (line.startsWith("Erklärung:")) {
      explanation = line.replace(/^Erklärung:\s*/i, "");
    } else if (line.startsWith("Risiko:")) {
      risk = line.replace(/^Risiko:\s*/i, "");
    } else if (line.startsWith("Trigger:")) {
      trigger = line.replace(/^Trigger:\s*/i, "");
    } else if (line.startsWith("Invalidierung:")) {
      invalidation = line.replace(/^Invalidierung:\s*/i, "");
    } else if (
      line.startsWith("Beobachtbare Levels:") ||
      line.startsWith("Nächste Schritte:") ||
      line.startsWith("App-Aktionen:") ||
      line.startsWith("Head-to-Head Vergleich") ||
      line.startsWith("Pre-Trade Devil") ||
      line.startsWith("Dossier:")
    ) {
      // skip raw section headers when rendering structured view
      continue;
    } else if (line.startsWith("- ") || /^\d+\.\s/.test(line)) {
      extraBullets.push(line.replace(/^-\s*/, ""));
    } else if (!thesis) {
      thesis = line;
    } else {
      extraBullets.push(line);
    }
  }

  if (!thesis && !explanation && !trigger) {
    return <div className="text-[13px] leading-relaxed text-slate-800 dark:text-slate-200">{clean}</div>;
  }

  return (
    <div className="space-y-2.5 text-left">
      {thesis ? (
        <p className="text-[13px] font-semibold leading-snug text-slate-900 dark:text-white">
          {thesis}
        </p>
      ) : null}
      {explanation ? (
        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          {explanation}
        </p>
      ) : null}
      {(trigger || invalidation) ? (
        <div className="grid gap-1.5 rounded-xl border border-slate-200/80 bg-slate-100/70 p-2.5 text-xs dark:border-white/10 dark:bg-white/[0.04]">
          {trigger ? (
            <div className="leading-snug">
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">Trigger: </span>
              <span className="text-slate-700 dark:text-slate-200">{trigger}</span>
            </div>
          ) : null}
          {invalidation ? (
            <div className="leading-snug">
              <span className="font-semibold text-rose-600 dark:text-rose-400">Invalidierung: </span>
              <span className="text-slate-700 dark:text-slate-200">{invalidation}</span>
            </div>
          ) : null}
        </div>
      ) : null}
      {risk ? (
        <div className="rounded-lg border border-slate-200/70 bg-slate-50/80 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-600 dark:border-white/8 dark:bg-white/[0.03] dark:text-slate-300">
          <span className="font-semibold text-slate-800 dark:text-slate-100">Kontext & Risiko: </span>
          {risk}
        </div>
      ) : null}
      {extraBullets.length > 0 ? (
        hasRichCards ? (
          <details className="rounded-lg border border-slate-200/70 bg-slate-50/60 px-2.5 py-1.5 text-xs dark:border-white/8 dark:bg-white/[0.02]">
            <summary className="cursor-pointer list-none font-medium text-slate-600 dark:text-slate-300">
              Weitere Details & Levels anzeigen ({extraBullets.length}) ▾
            </summary>
            <ul className="mt-2 space-y-1 border-t border-slate-200/60 pt-2 text-[11px] leading-relaxed text-slate-600 dark:border-white/8 dark:text-slate-300">
              {extraBullets.slice(0, 8).map((item, idx) => (
                <li key={idx} className="flex gap-1.5">
                  <span className="text-slate-400">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : (
          <ul className="space-y-1 pt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {extraBullets.slice(0, 6).map((item, idx) => (
              <li key={idx} className="flex gap-1.5">
                <span className="text-slate-400">•</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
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
  const [showContextDetails, setShowContextDetails] = useState(false);
  const [showFooterPrompts, setShowFooterPrompts] = useState(false);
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
    setShowFooterPrompts(false);
    setShowContextDetails(false);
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

  useEffect(() => {
    const onPrompt = (ev: Event) => {
      const prompt = (ev as CustomEvent<{ prompt?: string }>)?.detail?.prompt;
      if (prompt) setInput(prompt);
    };
    window.addEventListener("brokerfreund:chat-prompt", onPrompt);
    return () => window.removeEventListener("brokerfreund:chat-prompt", onPrompt);
  }, []);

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
            {/* Compact 1-line collapsible Context & Guide Header */}
            <div className="rounded-xl border border-slate-200/90 dark:border-white/10 bg-slate-100/70 dark:bg-white/[0.04] px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                  <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                    {contextLabel}
                  </span>
                  <span className="rounded-md border border-slate-200 dark:border-white/10 bg-slate-200/60 dark:bg-white/[0.07] px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    {tabName}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void submitMessage(tabGuide.prompt)}
                    disabled={loading}
                    className="inline-flex h-7 items-center rounded-lg border border-slate-200/90 bg-slate-100 px-2.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-200/80 dark:border-white/12 dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.14] disabled:opacity-45"
                  >
                    Seite erklären
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowContextDetails((v) => !v)}
                    aria-expanded={showContextDetails}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200/90 bg-slate-100 px-2.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-200/80 dark:border-white/12 dark:bg-white/[0.05] dark:text-slate-300 dark:hover:bg-white/[0.12]"
                  >
                    <span>{showContextDetails ? "Schließen" : "Plan"}</span>
                    {showContextDetails ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                  </button>
                </div>
              </div>

              {showContextDetails ? (
                <div className="mt-2.5 space-y-2 border-t border-slate-200/80 dark:border-white/10 pt-2.5">
                  <div className="rounded-lg border border-slate-200/70 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03] px-3 py-2 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                    {normalizeGermanText(assistantFocus)}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {contextReadout.map((item) => (
                      <span
                        key={String(item)}
                        className="rounded-md border border-slate-200/80 dark:border-white/10 bg-slate-100 dark:bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300"
                      >
                        {item}
                      </span>
                    ))}
                  </div>
                  <div className="grid gap-1.5">
                    {tabGuide.steps.map((step, index) => (
                      <div
                        key={step}
                        className="flex items-start gap-2 rounded-lg border border-slate-200/60 dark:border-white/8 bg-slate-50/70 dark:bg-white/[0.03] px-2.5 py-1.5 text-xs leading-snug text-slate-600 dark:text-slate-300"
                      >
                        <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-slate-800 dark:bg-white/15 text-[10px] font-bold text-white dark:text-slate-100">
                          {index + 1}
                        </span>
                        <span>{normalizeGermanText(step)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {/* Co-Pilot Quick Tools: Full-width clean rows so buttons & inputs never cramp */}
            <div className="rounded-xl border border-slate-200/90 dark:border-white/10 bg-slate-100/70 dark:bg-white/[0.04] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                  Co-Pilot Direkt-Tools · {focusSymbol}
                </span>
                <span className="rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  Live-DCF & Risiko
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2">
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/90 dark:border-white/10 bg-slate-50/90 dark:bg-black/25 px-2.5 py-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Einsatz:</span>
                    <input
                      type="number"
                      min={100}
                      step={500}
                      value={tradeCheckAmount}
                      onChange={(e) => setTradeCheckAmount(e.target.value)}
                      aria-label="Geplanter Einsatz für Pre-Trade Check"
                      className="w-20 rounded-md border border-slate-300/80 dark:border-white/15 bg-transparent px-2 py-1 text-xs font-semibold tabular-nums text-slate-900 dark:text-white focus:outline-none"
                    />
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{currencySymbol}</span>
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() =>
                      void submitMessage(
                        `Pre-Trade Check für ${focusSymbol}: Prüfe ${tradeCheckAmount || "2500"} ${currencySymbol} Einstieg, DCF-Sicherheitsmarge, Stop-Loss und Depot-Klumpenrisiko.`,
                      )
                    }
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-500/25 dark:border-emerald-500/35 dark:bg-emerald-500/20 dark:text-emerald-200 dark:hover:bg-emerald-500/30 disabled:opacity-45"
                  >
                    <ShieldAlert size={13} />
                    <span>Trade-Check</span>
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/90 dark:border-white/10 bg-slate-50/90 dark:bg-black/25 px-2.5 py-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Duell:</span>
                    <span className="text-xs font-bold text-slate-800 dark:text-white">{focusSymbol}</span>
                    <span className="text-xs text-slate-400">vs.</span>
                    <input
                      type="text"
                      value={compareRightTicker}
                      onChange={(e) => setCompareRightTicker(e.target.value.toUpperCase())}
                      aria-label="Vergleichs-Ticker für Head-to-Head Battle"
                      placeholder="MSFT"
                      className="w-16 rounded-md border border-slate-300/80 dark:border-white/15 bg-transparent px-2 py-1 text-xs font-semibold uppercase text-slate-900 dark:text-white focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={loading || !compareRightTicker.trim()}
                    onClick={() =>
                      void submitMessage(
                        `Vergleiche ${focusSymbol} vs ${compareRightTicker.trim().toUpperCase()} im Head-to-Head Battle nach Score, Owner-Earnings-DCF, KGV und Risiko.`,
                      )
                    }
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300/90 bg-slate-200/75 px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-300/80 dark:border-white/15 dark:bg-white/[0.10] dark:text-slate-100 dark:hover:bg-white/[0.18] disabled:opacity-45"
                  >
                    <Scale size={13} />
                    <span>Battle starten</span>
                  </button>
                </div>
              </div>
            </div>

            {messages.map((msg, i) => {
              const hasRichCards = Boolean(
                msg.role === "oracle" && ((msg.comparison && msg.comparison.items?.length >= 2) || msg.pre_trade),
              );
              return (
                <div
                  key={i}
                  className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`flex max-w-full gap-2.5 ${msg.role === "user" ? "flex-row-reverse" : "w-full"}`}
                  >
                    <div
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                        msg.role === "user"
                          ? "border-slate-200 bg-slate-100 text-slate-700 dark:border-white/12 dark:bg-white/10 dark:text-slate-200"
                          : "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/20 dark:text-emerald-300"
                      }`}
                    >
                      {msg.role === "user" ? (
                        <User size={14} />
                      ) : (
                        <Bot size={15} />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div
                        className={`rounded-xl border p-3.5 text-[13px] leading-relaxed ${
                          msg.role === "user"
                            ? "border-slate-200 bg-slate-100/90 text-slate-900 dark:border-white/12 dark:bg-white/[0.08] dark:text-white"
                            : "border-slate-200/90 bg-slate-50/90 text-slate-800 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-200"
                        }`}
                      >
                        {msg.role === "oracle" && msg.engine_mode ? (
                          <div className="mb-2 flex items-center justify-between gap-2 border-b border-slate-200/70 dark:border-white/10 pb-1.5">
                            <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                              {msg.engine_mode === "hybrid_llm" ? "Hybrid LLM + Live-Quant" : "Quant-Engine"}
                            </span>
                            <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                              Live-Daten geprüft
                            </span>
                          </div>
                        ) : null}
                        {msg.role === "oracle" ? (
                          <StructuredOracleText content={msg.content} hasRichCards={hasRichCards} />
                        ) : (
                          normalizeGermanText(msg.content)
                        )}
                      </div>

                      {/* Upgrade 3: Head-to-Head Comparison Matrix (Clean 3-Column Institutional Table) */}
                      {msg.role === "oracle" && msg.comparison && msg.comparison.items?.length >= 2 ? (
                        <div className="rounded-xl border border-slate-200/90 dark:border-white/12 bg-slate-50/95 dark:bg-white/[0.04] p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-white/10 pb-2.5">
                            <div className="flex items-center gap-1.5">
                              <Scale size={14} className="text-emerald-600 dark:text-emerald-400" />
                              <span className="text-xs font-bold text-slate-900 dark:text-white">
                                Head-to-Head Vergleich
                              </span>
                            </div>
                            <span className="rounded-md border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              Punktsieger: {msg.comparison.winner_symbol}
                            </span>
                          </div>

                          {(() => {
                            const [left, right] = msg.comparison.items.slice(0, 2);
                            const rows = [
                              {
                                label: "Aktueller Kurs",
                                leftVal: left.price != null ? formatPrice(left.price, undefined, "USD") : "n/a",
                                rightVal: right.price != null ? formatPrice(right.price, undefined, "USD") : "n/a",
                              },
                              {
                                label: "Analyse-Score",
                                leftVal: `${left.score_100} / 100`,
                                rightVal: `${right.score_100} / 100`,
                                highlightWinner: true,
                              },
                              {
                                label: "Technik / Fundament",
                                leftVal: `${left.tech_100}% / ${left.fund_100}%`,
                                rightVal: `${right.tech_100}% / ${right.fund_100}%`,
                              },
                              {
                                label: "DCF Fair Value",
                                leftVal: left.dcf_fair_value != null ? formatPrice(left.dcf_fair_value, undefined, "USD") : "n/a",
                                rightVal: right.dcf_fair_value != null ? formatPrice(right.dcf_fair_value, undefined, "USD") : "n/a",
                              },
                              {
                                label: "DCF-Potenzial",
                                leftVal:
                                  left.dcf_upside_pct != null
                                    ? `${left.dcf_upside_pct >= 0 ? "+" : ""}${left.dcf_upside_pct.toFixed(1)}%`
                                    : "n/a",
                                rightVal:
                                  right.dcf_upside_pct != null
                                    ? `${right.dcf_upside_pct >= 0 ? "+" : ""}${right.dcf_upside_pct.toFixed(1)}%`
                                    : "n/a",
                                isPct: true,
                                leftPos: (left.dcf_upside_pct ?? 0) >= 0,
                                rightPos: (right.dcf_upside_pct ?? 0) >= 0,
                              },
                              {
                                label: "KGV / Jahres-Vola",
                                leftVal: `${left.pe_ratio != null ? `${left.pe_ratio.toFixed(1)}x` : "n/a"} · ${left.annual_vol_pct != null ? `${left.annual_vol_pct.toFixed(0)}%` : "n/a"}`,
                                rightVal: `${right.pe_ratio != null ? `${right.pe_ratio.toFixed(1)}x` : "n/a"} · ${right.annual_vol_pct != null ? `${right.annual_vol_pct.toFixed(0)}%` : "n/a"}`,
                              },
                            ];

                            return (
                              <div className="mt-2.5">
                                <div className="grid grid-cols-[1.15fr_1fr_1fr] items-center border-b border-slate-200/70 dark:border-white/10 pb-1.5 text-xs font-bold">
                                  <span className="text-slate-500 dark:text-slate-400">Kennzahl</span>
                                  <span className="text-right text-slate-900 dark:text-white">{left.symbol}</span>
                                  <span className="text-right text-slate-900 dark:text-white">{right.symbol}</span>
                                </div>
                                <div className="divide-y divide-slate-200/60 dark:divide-white/8 text-xs">
                                  {rows.map((r) => (
                                    <div key={r.label} className="grid grid-cols-[1.15fr_1fr_1fr] items-center py-1.5">
                                      <span className="text-slate-500 dark:text-slate-400">{r.label}</span>
                                      <span
                                        className={`text-right font-semibold tabular-nums ${
                                          r.isPct
                                            ? r.leftPos
                                              ? "text-emerald-700 dark:text-emerald-400"
                                              : "text-rose-600 dark:text-rose-400"
                                            : "text-slate-900 dark:text-slate-100"
                                        }`}
                                      >
                                        {r.leftVal}
                                      </span>
                                      <span
                                        className={`text-right font-semibold tabular-nums ${
                                          r.isPct
                                            ? r.rightPos
                                              ? "text-emerald-700 dark:text-emerald-400"
                                              : "text-rose-600 dark:text-rose-400"
                                            : "text-slate-900 dark:text-slate-100"
                                        }`}
                                      >
                                        {r.rightVal}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                                {onAnalyzeTicker ? (
                                  <div className="mt-3 grid grid-cols-2 gap-2">
                                    {[left, right].map((item) => (
                                      <button
                                        key={item.symbol}
                                        type="button"
                                        onClick={() => onAnalyzeTicker(item.symbol)}
                                        className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-slate-200/90 bg-slate-100 px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-200/80 dark:border-white/15 dark:bg-white/[0.08] dark:text-slate-100 dark:hover:bg-white/[0.15]"
                                      >
                                        <span>{item.symbol} öffnen</span>
                                        <ArrowUpRight size={13} />
                                      </button>
                                    ))}
                                  </div>
                                ) : null}
                              </div>
                            );
                          })()}
                          <p className="mt-2.5 border-t border-slate-200/70 dark:border-white/10 pt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                            {msg.comparison.winner_reason}
                          </p>
                        </div>
                      ) : null}

                      {/* Upgrade 2: Pre-Trade Devil's Advocate & Position Sizing Card (2x2 KPI Grid) */}
                      {msg.role === "oracle" && msg.pre_trade ? (
                        <div className="rounded-xl border border-slate-200/90 dark:border-white/12 bg-slate-50/95 dark:bg-white/[0.04] p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-white/10 pb-2.5">
                            <div className="flex items-center gap-1.5">
                              <ShieldAlert size={14} className="text-amber-600 dark:text-amber-400" />
                              <span className="text-xs font-bold text-slate-900 dark:text-white">
                                Pre-Trade Risiko-Check · {msg.pre_trade.symbol}
                              </span>
                            </div>
                            <span className="rounded-md border border-slate-300/80 dark:border-white/15 bg-slate-200/70 dark:bg-white/[0.08] px-2 py-0.5 text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                              {msg.pre_trade.status_badge}
                            </span>
                          </div>

                          <div className="mt-2.5 grid grid-cols-2 gap-2">
                            <div className="rounded-lg border border-slate-200/80 dark:border-white/10 bg-slate-100/70 dark:bg-white/[0.03] p-2.5">
                              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Spot-Kurs / DCF Fair Value</div>
                              <div className="mt-1 text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                                {formatPrice(msg.pre_trade.spot_price, undefined, "USD")}
                              </div>
                              <div className="mt-0.5 text-[11px] font-medium tabular-nums text-slate-500 dark:text-slate-400">
                                DCF: {msg.pre_trade.dcf_fair_value != null ? formatPrice(msg.pre_trade.dcf_fair_value, undefined, "USD") : "n/a"}
                              </div>
                            </div>

                            <div className="rounded-lg border border-rose-500/25 bg-rose-500/[0.06] p-2.5">
                              <div className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
                                ATR Stop-Loss (-{msg.pre_trade.stop_distance_pct.toFixed(1)}%)
                              </div>
                              <div className="mt-1 text-sm font-bold tabular-nums text-rose-700 dark:text-rose-300">
                                {formatPrice(msg.pre_trade.stop_loss_price, undefined, "USD")}
                              </div>
                              <div className="mt-0.5 text-[11px] font-medium tabular-nums text-rose-600/90 dark:text-rose-300/80">
                                Risiko am Stop: {formatPrice(msg.pre_trade.risk_at_stop, undefined, "USD")}
                              </div>
                            </div>

                            <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] p-2.5">
                              <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                                Take-Profit Ziele (1.5R / 2.5R)
                              </div>
                              <div className="mt-1 text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                                {formatPrice(msg.pre_trade.target_1_price, undefined, "USD")}
                              </div>
                              <div className="mt-0.5 text-[11px] font-medium tabular-nums text-emerald-600/90 dark:text-emerald-300/80">
                                Ziel 2 (2.5R): {formatPrice(msg.pre_trade.target_2_price, undefined, "USD")}
                              </div>
                            </div>

                            <div className="rounded-lg border border-slate-200/80 dark:border-white/10 bg-slate-100/70 dark:bg-white/[0.03] p-2.5">
                              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                1%-Depot-Risiko-Größe
                              </div>
                              <div className="mt-1 text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                                {formatPrice(msg.pre_trade.one_pct_risk_position, undefined, "USD")}
                              </div>
                              <div className="mt-0.5 text-[11px] font-medium tabular-nums text-slate-500 dark:text-slate-400">
                                Depot-Anteil danach: {msg.pre_trade.new_weight_pct.toFixed(1)}%
                              </div>
                            </div>
                          </div>

                          <div className="mt-2.5 space-y-1.5">
                            {msg.pre_trade.devil_checks.map((chk, cIdx) => {
                              // Localize embedded USD numbers in DCF/Stop checks to active display currency
                              let displayText = chk.text;
                              if (chk.label === "DCF-Bewertung" && msg.pre_trade) {
                                const sp = formatPrice(msg.pre_trade.spot_price, undefined, "USD");
                                const fv = msg.pre_trade.dcf_fair_value != null ? formatPrice(msg.pre_trade.dcf_fair_value, undefined, "USD") : "n/a";
                                const up = msg.pre_trade.dcf_upside_pct ?? 0;
                                displayText =
                                  up >= 15
                                    ? `Kurs (${sp}) liegt unter DCF Fair Value (${fv}) · ${up >= 0 ? "+" : ""}${up.toFixed(1)}% Bewertungspuffer.`
                                    : up >= -5
                                      ? `Kurs (${sp}) nahe am DCF Fair Value (${fv}, ${up >= 0 ? "+" : ""}${up.toFixed(1)}%). Einstieg in Tranchen bevorzugen.`
                                      : `Kurs (${sp}) liegt ${Math.abs(up).toFixed(1)}% über DCF Fair Value (${fv}). Keine Sicherheitsmarge.`;
                              } else if (chk.label === "Volatilität & Stop" && msg.pre_trade) {
                                displayText = `Jahres-Vola ${msg.pre_trade.annual_vol_pct.toFixed(1)}% · Technischer Stop bei ${formatPrice(msg.pre_trade.stop_loss_price, undefined, "USD")} (-${msg.pre_trade.stop_distance_pct.toFixed(1)}%).`;
                              }
                              return (
                                <div
                                  key={cIdx}
                                  className={`rounded-lg px-2.5 py-1.5 text-xs leading-relaxed ${
                                    chk.tone === "warn"
                                      ? "border border-amber-500/25 bg-amber-500/10 text-amber-900 dark:text-amber-200"
                                      : chk.tone === "good"
                                        ? "border border-emerald-500/25 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
                                        : "border border-slate-200/70 dark:border-white/8 bg-slate-100/70 dark:bg-white/[0.03] text-slate-700 dark:text-slate-300"
                                  }`}
                                >
                                  <span className="font-bold">{chk.label}: </span>
                                  <span>{displayText}</span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}

                      {/* Upgrade 1: Interactive Click-to-Execute Action Chips (Consistent h-8 Pills) */}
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
                                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                                  isAlertCreated
                                    ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                                    : "border-slate-200/90 bg-slate-100/90 text-slate-700 hover:bg-slate-200/80 dark:border-white/12 dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.14]"
                                }`}
                              >
                                {act.type === "create_alert" ? (
                                  isAlertCreated ? (
                                    <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400" />
                                  ) : (
                                    <Bell size={13} className="text-amber-600 dark:text-amber-400" />
                                  )
                                ) : (
                                  <ArrowUpRight size={13} className="text-slate-400 dark:text-slate-300" />
                                )}
                                <span>
                                  {isAlertCreated
                                    ? "Kursalarm aktiviert"
                                    : act.type === "create_alert" && act.ticker && act.target_price
                                      ? `Alarm ${act.ticker} > ${formatPrice(act.target_price, undefined, "USD")}`
                                      : act.label}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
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
        className={`${isInline ? "border-t border-slate-200/80 dark:border-white/10 pt-3" : "border-t border-slate-200/80 dark:border-white/10 bg-slate-50/95 dark:bg-[#16171b]/98 px-4 py-3 pb-[calc(0.65rem+env(safe-area-inset-bottom))] sm:px-5 sm:py-3.5"}`}
      >
        {(isInline || mobileSheetMode === "full") && (
          <div className="mb-2.5">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {deskCommands.slice(0, 4).map((command) => (
                  <button
                    key={command.label}
                    type="button"
                    onClick={command.run}
                    disabled={command.disabled}
                    className="inline-flex h-7 items-center rounded-lg border border-slate-200/90 bg-slate-100 px-2.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-200/80 dark:border-white/12 dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.14] disabled:opacity-45"
                  >
                    {command.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowFooterPrompts((v) => !v)}
                aria-expanded={showFooterPrompts}
                className="shrink-0 inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200/90 bg-slate-100 px-2.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-200/80 dark:border-white/12 dark:bg-white/[0.05] dark:text-slate-300 dark:hover:bg-white/[0.12]"
              >
                <span>{showFooterPrompts ? "Schließen" : "Fragen"}</span>
                {showFooterPrompts ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
              </button>
            </div>

            {showFooterPrompts ? (
              <div className="mt-2 flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pt-2 border-t border-slate-200/70 dark:border-white/10">
                {visibleQuickActions.map((action) => (
                  <button
                    key={action}
                    type="button"
                    onClick={() => void submitMessage(action)}
                    disabled={loading}
                    className="rounded-lg border border-slate-200/90 bg-slate-100/90 px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-200/80 dark:border-white/12 dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.14] disabled:opacity-50"
                  >
                    {normalizeGermanText(action)}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}
        {!isInline && mobileSheetMode === "peek" ? (
          <div className="grid gap-2 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileSheetMode("full")}
              className="w-full rounded-xl border border-slate-200/90 bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-700 dark:border-white/12 dark:bg-white/10 dark:text-slate-200"
            >
              Vollständige Desk-Ansicht öffnen
            </button>
          </div>
        ) : (
          <div className="relative">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSend()}
              placeholder="Frage nach Markt, Aktie, ETF oder Risiko..."
              className="w-full rounded-xl border border-slate-200/90 dark:border-white/12 bg-slate-100/80 dark:bg-white/[0.06] py-2.5 pl-3.5 pr-11 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
            />
            <button
              onClick={handleSend}
              disabled={!input.trim() || loading}
              aria-label="Nachricht senden"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/20 text-emerald-700 transition-colors hover:bg-emerald-500/30 dark:border-emerald-500/40 dark:bg-emerald-500/25 dark:text-emerald-200 disabled:opacity-40"
            >
              <Send size={15} />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  if (isInline) return chatContent;

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className={`broker-chat-fab group fixed z-40${isOpen ? " hidden" : " xl:hidden"} flex items-center gap-2.5 rounded-full border border-black/10 bg-[#1d1d1f] text-white shadow-[0_8px_24px_rgba(0,0,0,0.18)] backdrop-blur-xl transition-all duration-200 hover:translate-y-[-1px] hover:bg-black hover:shadow-[0_12px_30px_rgba(0,0,0,0.24)] active:translate-y-0 dark:border-white/15 dark:bg-[#1c1c1e] dark:shadow-[0_8px_24px_rgba(0,0,0,0.6)] dark:hover:bg-[#2c2c2e] dark:hover:border-white/25 ${fabCompact ? "opacity-90 scale-95" : "opacity-100 scale-100"} px-3 py-2 sm:px-4 sm:py-2.5`}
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
