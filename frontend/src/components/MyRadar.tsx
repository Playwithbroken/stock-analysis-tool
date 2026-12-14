import React, { useEffect, useMemo, useState } from "react";
import MorningBriefPanel from "./MorningBriefPanel";
import PaperTradingPanel from "./PaperTradingPanel";
import SignalScoreboardPanel from "./SignalScoreboardPanel";
import SessionListsPanel from "./SessionListsPanel";
import TradingIntelligencePanel from "./TradingIntelligencePanel";
import LearningBoardPanel from "./LearningBoardPanel";
import useRealtimeFeed from "../hooks/useRealtimeFeed";
import { fetchJsonWithRetry } from "../lib/api";

interface MyRadarProps {
  onAnalyze: (ticker: string) => void;
  onOpenSignals: () => void;
}

interface WatchlistSnapshot {
  items: Array<{ kind: string; value: string }>;
  ticker_signals: any[];
  politician_signals: any[];
}

interface SignalHistoryItem {
  event_key: string;
  category: string;
  title: string;
  sent_at: string;
}

function RadarPlaceholder({
  label,
  description,
  compact = false,
}: {
  label: string;
  description: string;
  compact?: boolean;
}) {
  return (
    <div
      className={`surface-panel rounded-[2.2rem] border border-dashed border-black/8 bg-white/65 ${
        compact ? "p-5" : "p-6 sm:p-8"
      }`}
    >
      <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">{label}</div>
      <div className="mt-3 text-sm leading-7 text-slate-600">{description}</div>
    </div>
  );
}

export default function MyRadar({ onAnalyze, onOpenSignals }: MyRadarProps) {
  const [watchlist, setWatchlist] = useState<WatchlistSnapshot | null>(null);
  const [history, setHistory] = useState<SignalHistoryItem[]>([]);
  const [brief, setBrief] = useState<any>(null);
  const [scoreboard, setScoreboard] = useState<any>(null);
  const [sessionLists, setSessionLists] = useState<any>(null);
  const [paperDashboard, setPaperDashboard] = useState<any>(null);
  const [tradingIntelligence, setTradingIntelligence] = useState<any>(null);
  const [learning, setLearning] = useState<any>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");

  const realtimeSymbols = useMemo(() => {
    const symbols = new Set<string>();
    for (const regionKey of ["asia", "europe", "usa"]) {
      for (const asset of brief?.regions?.[regionKey]?.assets || []) {
        if (asset?.ticker) symbols.add(String(asset.ticker).toUpperCase());
      }
    }
    for (const asset of brief?.macro_assets || []) {
      if (asset?.ticker) symbols.add(String(asset.ticker).toUpperCase());
    }
    for (const item of tradingIntelligence?.indicators || []) {
      if (item?.ticker) symbols.add(String(item.ticker).toUpperCase());
    }
    return Array.from(symbols);
  }, [brief, tradingIntelligence]);

  const hasRadarData = Boolean(brief || scoreboard || sessionLists || paperDashboard || tradingIntelligence);
  const { quotes: realtimeQuotes, connected: realtimeConnected } = useRealtimeFeed(
    realtimeSymbols,
    hasRadarData || realtimeSymbols.length > 0,
  );

  const fetchData = async (isBackgroundRefresh = false) => {
    if (isBackgroundRefresh) {
      setRefreshing(true);
    } else {
      setInitialLoading(true);
    }
    try {
      setLoadError("");
      const payload = await fetchJsonWithRetry<any>("/api/radar/bootstrap?limit=8", undefined, {
        retries: 2,
        retryDelayMs: 1200,
      });
      setWatchlist(payload.watchlist || null);
      setHistory(payload.history || []);
      setBrief(payload.brief || null);
      setScoreboard(payload.scoreboard || null);
      setSessionLists(payload.session_lists || null);
      setPaperDashboard(payload.paper_dashboard || null);
      setTradingIntelligence(payload.trading_intelligence || null);
      setLearning(payload.learning || null);
    } catch {
      setLoadError("Radar wird gerade aufgeweckt. Die Daten werden automatisch erneut geladen.");
    } finally {
      setInitialLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchData(false);
  }, []);

  useEffect(() => {
    const interval = window.setInterval(() => {
      fetchData(true).catch(() => undefined);
    }, 60000);
    return () => window.clearInterval(interval);
  }, []);

  const summary = useMemo(() => {
    const tickerEvents =
      watchlist?.ticker_signals?.reduce(
        (sum: number, item: any) => sum + (item.events?.length || 0),
        0,
      ) || 0;
    const politicianEvents =
      watchlist?.politician_signals?.reduce(
        (sum: number, item: any) => sum + (item.trades?.length || 0),
        0,
      ) || 0;
    return {
      watchItems: watchlist?.items?.length || 0,
      tickerEvents,
      politicianEvents,
    };
  }, [watchlist]);

  const topTicker = watchlist?.ticker_signals?.find((item: any) => item.events?.length);
  const topPolitical = watchlist?.politician_signals?.find((item: any) => item.trades?.length);
  const topPoliticalTrade = topPolitical?.trades?.[0];
  const topPoliticalPlaybook = topPolitical?.playbook;

  if (initialLoading && !hasRadarData) {
    return (
      <div className="space-y-6">
        <div className="surface-panel h-[16rem] animate-pulse rounded-[2.5rem]" />
        <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="surface-panel h-[22rem] animate-pulse rounded-[2.5rem]" />
          <div className="surface-panel h-[22rem] animate-pulse rounded-[2.5rem]" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {refreshing ? (
        <div className="rounded-[1.2rem] border border-black/8 bg-white/78 px-4 py-3 text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-500">
          Radar refresh in progress
        </div>
      ) : null}

      {loadError ? (
        <div className="rounded-[1.4rem] border border-amber-500/20 bg-amber-500/8 px-4 py-3 text-sm text-amber-800">
          {loadError}
        </div>
      ) : null}

      {brief ? (
        <MorningBriefPanel
          brief={brief}
          onAnalyze={onAnalyze}
          realtimeQuotes={realtimeQuotes}
          realtimeConnected={realtimeConnected}
          hideMap
        />
      ) : (
        <RadarPlaceholder
          label="Morning Brief"
          description="Der globale Opening-Brief wird gerade nachgeladen. Weltkarte, Makro-Layer und Session-Kontext erscheinen automatisch, sobald der Snapshot bereit ist."
        />
      )}

      <section className="surface-panel rounded-[1.8rem] border border-black/8 p-4 dark:border-white/10 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-[var(--accent)]">
                Mein Radar
              </span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] ${
                  realtimeConnected
                    ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                    : "border border-black/8 bg-white/70 text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400"
                }`}
              >
                {realtimeConnected ? "Live-Kurse aktiv" : "Standby"}
              </span>
            </div>
            <h1 className="mt-1.5 text-lg font-black tracking-tight text-slate-900 dark:text-white sm:text-xl">
              Watchlist, Insider, Berkshire &amp; Congress auf einen Blick
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 rounded-xl border border-black/8 bg-white/75 px-3 py-1.5 font-mono text-xs dark:border-white/10 dark:bg-white/5">
              <span className="text-slate-500 dark:text-slate-400">Watchlist</span>
              <strong className="text-slate-900 dark:text-white">{summary.watchItems}</strong>
              <span className="opacity-30">|</span>
              <span className="text-slate-500 dark:text-slate-400">Insider</span>
              <strong className="text-slate-900 dark:text-white">{summary.tickerEvents}</strong>
              <span className="opacity-30">|</span>
              <span className="text-slate-500 dark:text-slate-400">Congress</span>
              <strong className="text-slate-900 dark:text-white">{summary.politicianEvents}</strong>
            </div>
            <button
              onClick={onOpenSignals}
              className="h-8 rounded-xl bg-[var(--accent)] px-3.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-white transition hover:opacity-90"
            >
              Signale &amp; Radar
            </button>
            {topTicker?.ticker ? (
              <button
                onClick={() => onAnalyze(topTicker.ticker)}
                className="h-8 rounded-xl border border-black/10 bg-white px-3 text-[11px] font-bold text-slate-800 hover:bg-black/5 dark:border-white/15 dark:bg-white/10 dark:text-white"
              >
                {topTicker.ticker} analysieren ↗
              </button>
            ) : null}
          </div>
        </div>

        {/* Kompakte 3-Spalten-Kurzinfo statt riesiger Text-Blöcke */}
        <div className="mt-3 grid gap-2.5 md:grid-cols-3">
          <div className="rounded-xl border border-black/8 bg-white/75 p-3 text-xs text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300">
            <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              Top Insider-Signal
            </div>
            <div className="mt-1 font-semibold">
              {topTicker?.events?.[0]
                ? `${topTicker.ticker}: ${topTicker.events[0].action} · ${topTicker.events[0].owner_name} (${topTicker.events[0].trade_date})`
                : "Noch keine Insider-Meldungen in deiner Watchlist."}
            </div>
          </div>

          <div className="rounded-xl border border-black/8 bg-white/75 p-3 text-xs text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300">
            <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              Top Congress-Signal
            </div>
            <div className="mt-1 font-semibold">
              {topPoliticalTrade
                ? `${topPolitical.name}: ${topPoliticalPlaybook?.setup || topPoliticalTrade.action} ${topPoliticalTrade.ticker || topPoliticalTrade.asset} (${topPoliticalTrade.amount_range || "offen"} · ${topPoliticalTrade.delay_days ?? "?"}T Delay)`
                : "Noch keine Congress-Trades in deiner Watchlist."}
            </div>
          </div>

          <div className="rounded-xl border border-black/8 bg-white/75 p-3 text-xs text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300">
            <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              Letzter Alert ({history.length})
            </div>
            <div className="mt-1 truncate font-semibold">
              {history[0]
                ? `${history[0].title} (${new Date(history[0].sent_at).toLocaleDateString("de-DE")})`
                : "Noch keine gesendeten Alerts."}
            </div>
          </div>
        </div>
      </section>

      {scoreboard ? (
        <SignalScoreboardPanel data={scoreboard} onAnalyze={onAnalyze} onRefresh={() => fetchData(true)} />
      ) : (
        <RadarPlaceholder
          label="Signal Score Engine"
          description="Das Ranking fuer Equity-, ETF-, Crypto- und Political-Signale wird geladen."
          compact
        />
      )}
      {tradingIntelligence ? (
        <TradingIntelligencePanel
          data={tradingIntelligence}
          onAnalyze={onAnalyze}
          realtimeQuotes={realtimeQuotes}
          realtimeConnected={realtimeConnected}
        />
      ) : (
        <RadarPlaceholder
          label="Trading Intelligence"
          description="Indikatoren, Bias und Handelsregeln werden gerade aus den aktuellen Kursdaten aufgebaut."
          compact
        />
      )}
      {learning ? (
        <LearningBoardPanel data={learning} />
      ) : (
        <RadarPlaceholder
          label="Learning Board"
          description="Forecast-Tracking wird geladen. Nach den naechsten Briefings misst die App automatisch Treffer, Fehler und beste Signalquellen."
          compact
        />
      )}
      {paperDashboard ? (
        <PaperTradingPanel data={paperDashboard} onAnalyze={onAnalyze} onRefresh={() => fetchData(true)} />
      ) : (
        <RadarPlaceholder
          label="Paper Trading"
          description="Playbooks, Journal und Demo-Performance werden geladen."
          compact
        />
      )}
      {sessionLists ? (
        <SessionListsPanel
          data={sessionLists}
          onAnalyze={onAnalyze}
          realtimeQuotes={realtimeQuotes}
          realtimeConnected={realtimeConnected}
        />
      ) : (
        <RadarPlaceholder
          label="Session Lists"
          description="Pre-open-, post-open- und End-of-day-Listen fuer Asien, Europa und USA werden vorbereitet."
          compact
        />
      )}
    </div>
  );
}
