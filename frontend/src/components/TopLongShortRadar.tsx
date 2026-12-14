import React, { useCallback, useEffect, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Bell, BellRing, Check, RefreshCw, Send, X, Zap } from "lucide-react";
import { useCurrency } from "../context/CurrencyContext";
import ScalableOrderTicket from "./ScalableOrderTicket";
import { InfoTooltip, MiniSparkline, SetupTargetBar } from "./VisualHelpers";

interface RadarSetup {
  ticker: string;
  name: string;
  direction: "LONG" | "SHORT";
  score: number;
  spot_price?: number | null;
  entry_price?: number | null;
  stop_loss?: number | null;
  target_1?: number | null;
  target_2?: number | null;
  rr_ratio?: number | null;
  change_pct?: number | null;
  setup_type: string;
  reason: string;
  trigger: string;
  source: string;
}

interface RadarPayload {
  generated_at?: string;
  macro_regime?: string;
  top_longs: RadarSetup[];
  top_shorts: RadarSetup[];
  push_status?: {
    telegram_configured: boolean;
    browser_push_available: boolean;
    live_banner_active: boolean;
  };
}

interface TopLongShortRadarProps {
  onAnalyzeTicker: (ticker: string) => void;
  browserPushPermission: string;
  onRequestBrowserPush: () => Promise<void> | void;
  onPushTriggered?: () => void;
}

export function TopLongShortRadar({
  onAnalyzeTicker,
  browserPushPermission,
  onRequestBrowserPush,
  onPushTriggered,
}: TopLongShortRadarProps) {
  const { formatPrice } = useCurrency();
  const [data, setData] = useState<RadarPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [pushBusy, setPushBusy] = useState<string | null>(null);
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);
  const [armedTickers, setArmedTickers] = useState<Record<string, boolean>>({});
  const [armingTicker, setArmingTicker] = useState<string | null>(null);
  const [paperOpenedTickers, setPaperOpenedTickers] = useState<Record<string, boolean>>({});
  const [quickTicketSetup, setQuickTicketSetup] = useState<RadarSetup | null>(null);
  const [paperBusyTicker, setPaperBusyTicker] = useState<string | null>(null);
  const [autoPushEnabled, setAutoPushEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem("brokerfreund:autoPushTopSetups") === "1";
    } catch {
      return false;
    }
  });

  const toggleAutoPush = () => {
    setAutoPushEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("brokerfreund:autoPushTopSetups", next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  };

  const loadRadar = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/signals/top-long-short");
      if (res.ok) {
        const json = await res.json();
        setData(json);
      }
    } catch {
      // ignore transient network errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRadar();
  }, [loadRadar]);

  // Auto-Push interval (every 15 minutes) when enabled
  useEffect(() => {
    if (!autoPushEnabled) return;
    const timer = window.setInterval(() => {
      void fetch("/api/alerts/push-top-setups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "top_setups" }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          if (json?.ok) {
            onPushTriggered?.();
            void loadRadar();
          }
        })
        .catch(() => {});
    }, 15 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [autoPushEnabled, loadRadar, onPushTriggered]);

  const triggerPush = async (mode: "test" | "top_setups" | "single", ticker?: string, direction?: "LONG" | "SHORT") => {
    const busyKey = mode === "single" ? `single:${ticker}` : mode;
    setPushBusy(busyKey);
    setPushFeedback(null);
    try {
      const res = await fetch("/api/alerts/push-top-setups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, ticker, direction }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        const tgInfo = json.channels?.telegram ? " + Telegram" : "";
        // Also fire immediate native browser notification if permitted
        if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
          const first = Array.isArray(json.alerts) ? json.alerts[0] : null;
          if (first) {
            try {
              new Notification(`${first.title || "Broker Freund Push"}`, {
                body: first.line || "Neues LONG/SHORT Setup aktiv.",
              });
            } catch {
              // ignore browser notification error
            }
          }
        }
        setPushFeedback(
          mode === "test"
            ? `Test-Push gesendet (Web-Banner${browserPushPermission === "granted" ? " + Browser-Push" : ""}${tgInfo}).`
            : `${json.pushed_count || 1} Setup(s) gepusht (Web-Banner${browserPushPermission === "granted" ? " + Browser-Push" : ""}${tgInfo}).`,
        );
        onPushTriggered?.();
      } else {
        setPushFeedback(json.message || "Push konnte nicht gesendet werden.");
      }
    } catch {
      setPushFeedback("Netzwerkfehler beim Senden des Push-Signals.");
    } finally {
      setPushBusy(null);
    }
  };

  const armSetupAlerts = async (setup: RadarSetup) => {
    if (!setup.target_1 && !setup.stop_loss) return;
    setArmingTicker(setup.ticker);
    try {
      const requests: Promise<Response>[] = [];
      if (setup.target_1) {
        requests.push(
          fetch("/api/alerts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              symbol: setup.ticker,
              target_price: Number(setup.target_1),
              direction: setup.direction === "LONG" ? "above" : "below",
              enabled: true,
              cooldown_minutes: 5,
            }),
          }),
        );
      }
      if (setup.stop_loss) {
        requests.push(
          fetch("/api/alerts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              symbol: setup.ticker,
              target_price: Number(setup.stop_loss),
              direction: setup.direction === "LONG" ? "below" : "above",
              enabled: true,
              cooldown_minutes: 5,
            }),
          }),
        );
      }
      await Promise.all(requests);
      setArmedTickers((prev) => ({ ...prev, [setup.ticker]: true }));
    } catch {
      // ignore
    } finally {
      setArmingTicker(null);
    }
  };

  const openPaperTrade = async (setup: RadarSetup) => {
    const entry = Number(setup.entry_price || setup.spot_price || 0);
    if (!entry) return;
    setPaperBusyTicker(setup.ticker);
    try {
      const qty = Math.max(1, Math.round(1000 / entry));
      const res = await fetch("/api/trading/paper-trades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticker: setup.ticker,
          asset_class: "equity",
          direction: setup.direction === "SHORT" ? "short" : "long",
          setup_type: setup.setup_type || "top_radar",
          thesis: setup.reason,
          entry_price: Number(entry.toFixed(2)),
          stop_price: setup.stop_loss ? Number(setup.stop_loss) : undefined,
          target_price: setup.target_1 ? Number(setup.target_1) : undefined,
          quantity: qty,
          confidence_score: setup.score,
          leverage: 1,
        }),
      });
      if (res.ok) {
        setPaperOpenedTickers((prev) => ({ ...prev, [setup.ticker]: true }));
        setPushFeedback(`Paper-Trade eröffnet: ${setup.ticker} ${setup.direction} (${qty} Stk. @ ${formatPrice(entry, undefined, "USD")}).`);
      }
    } catch {
      // ignore
    } finally {
      setPaperBusyTicker(null);
    }
  };

  const renderSetupCard = (setup: RadarSetup) => {
    const isLong = setup.direction === "LONG";
    const isArmed = Boolean(armedTickers[setup.ticker]);
    const isArming = armingTicker === setup.ticker;
    const isPushingThis = pushBusy === `single:${setup.ticker}`;

    return (
      <div
        key={`${setup.direction}-${setup.ticker}`}
        className={`min-w-0 overflow-hidden rounded-2xl border p-4 transition-all ${
          isLong
            ? "border-emerald-500/20 bg-emerald-500/[0.04] dark:border-emerald-500/25 dark:bg-emerald-500/[0.06]"
            : "border-rose-500/20 bg-rose-500/[0.04] dark:border-rose-500/25 dark:bg-rose-500/[0.06]"
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-base font-black text-slate-900 dark:text-white">
                {setup.ticker}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] ${
                  isLong
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                }`}
              >
                {isLong ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}
                {setup.direction}
              </span>
              <span className="rounded-full border border-black/8 bg-white/75 px-2 py-0.5 text-[10px] font-bold text-slate-600 dark:border-white/10 dark:bg-white/10 dark:text-slate-300">
                {setup.setup_type}
              </span>
            </div>
            <div className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
              {setup.name !== setup.ticker ? setup.name : setup.source}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {setup.change_pct != null ? (
              <span
                className={`font-mono text-xs font-bold ${
                  setup.change_pct >= 0
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-rose-700 dark:text-rose-400"
                }`}
              >
                {setup.change_pct >= 0 ? "+" : ""}
                {setup.change_pct.toFixed(2)}%
              </span>
            ) : null}
            <span className="rounded-lg bg-slate-900 px-2 py-0.5 font-mono text-[11px] font-extrabold text-white dark:bg-white/15 dark:text-white">
              {setup.score}/100
            </span>
          </div>
        </div>

        {/* 4-column Entry / Stop / Target / CRV bar */}
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="min-w-0 rounded-xl border border-black/8 bg-white/80 px-2.5 py-2 dark:border-white/10 dark:bg-black/25">
            <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              Einstieg
            </div>
            <div className="mt-0.5 truncate font-mono text-xs font-bold text-slate-900 dark:text-white">
              {setup.entry_price ? formatPrice(setup.entry_price, undefined, "USD") : "Markt"}
            </div>
          </div>
          <div className="min-w-0 rounded-xl border border-black/8 bg-white/80 px-2.5 py-2 dark:border-white/10 dark:bg-black/25">
            <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-rose-600 dark:text-rose-400">
              Stop-Loss
            </div>
            <div className="mt-0.5 truncate font-mono text-xs font-bold text-rose-700 dark:text-rose-300">
              {setup.stop_loss ? formatPrice(setup.stop_loss, undefined, "USD") : "n/a"}
            </div>
          </div>
          <div className="min-w-0 rounded-xl border border-black/8 bg-white/80 px-2.5 py-2 dark:border-white/10 dark:bg-black/25">
            <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-emerald-600 dark:text-emerald-400">
              Zielkurs (TP)
            </div>
            <div className="mt-0.5 truncate font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300">
              {setup.target_1 ? formatPrice(setup.target_1, undefined, "USD") : "n/a"}
            </div>
          </div>
          <div className="min-w-0 rounded-xl border border-black/8 bg-white/80 px-2.5 py-2 dark:border-white/10 dark:bg-black/25">
            <div className="flex items-center text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              <span>CRV</span>
              <InfoTooltip term="CRV" />
            </div>
            <div className="mt-0.5 truncate font-mono text-xs font-bold text-slate-900 dark:text-white">
              {setup.rr_ratio ? `${setup.rr_ratio.toFixed(1)}:1` : "2.0:1"}
            </div>
          </div>
        </div>

        {/* Visuelles Zielfernrohr (Stop-Loss <-> Einstieg <-> Zielkurs) & Trend-Sparkline */}
        <div className="mt-2 flex items-end gap-3">
          <div className="min-w-0 flex-1">
            <SetupTargetBar
              direction={setup.direction}
              stopLoss={setup.stop_loss}
              entry={setup.entry_price}
              spot={setup.spot_price}
              target={setup.target_1}
            />
          </div>
          <MiniSparkline
            values={
              isLong
                ? [100, 99.2, 100.5, 101.8, 101.1, 102.9, 100 + Math.max(2, setup.change_pct ?? 3.5)]
                : [100, 100.6, 99.4, 98.5, 99.1, 97.6, 100 + Math.min(-2, setup.change_pct ?? -3.5)]
            }
            positive={isLong}
            width={64}
            height={22}
          />
        </div>

        <p className="mt-2.5 break-words text-xs leading-5 text-slate-700 dark:text-slate-300">
          {setup.reason}
        </p>
        <div className="mt-1.5 break-words rounded-lg bg-black/[0.03] px-2.5 py-1.5 text-[11px] leading-5 text-slate-600 dark:bg-white/[0.04] dark:text-slate-300">
          <span className="font-bold text-slate-800 dark:text-slate-100">Trigger:</span> {setup.trigger}
        </div>

        {/* Action Row */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setQuickTicketSetup(setup)}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-extrabold text-white transition-colors hover:bg-emerald-700"
            title="Order-Ticket sofort als Overlay öffnen (ohne Seitenwechsel)"
          >
            <Zap size={12} />
            Schnell-Ticket
          </button>
          <button
            type="button"
            onClick={() => onAnalyzeTicker(setup.ticker)}
            className="h-7 rounded-lg bg-slate-900 px-3 text-[11px] font-bold text-white transition-colors hover:bg-black dark:bg-white/15 dark:text-white dark:hover:bg-white/25"
          >
            Analyse &amp; Chart ↗
          </button>
          <button
            type="button"
            disabled={isArming || isArmed || (!setup.target_1 && !setup.stop_loss)}
            onClick={() => void armSetupAlerts(setup)}
            className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold transition-colors ${
              isArmed
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "border-black/10 bg-white/80 text-slate-700 hover:bg-white dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
            }`}
          >
            {isArmed ? <Check size={12} /> : <Bell size={12} />}
            {isArmed ? "TP & SL aktiv" : isArming ? "Speichert..." : "TP & SL Alarm"}
          </button>
          <button
            type="button"
            disabled={paperBusyTicker === setup.ticker || Boolean(paperOpenedTickers[setup.ticker]) || !(setup.entry_price || setup.spot_price)}
            onClick={() => void openPaperTrade(setup)}
            className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold transition-colors ${
              paperOpenedTickers[setup.ticker]
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "border-sky-500/30 bg-sky-500/10 text-sky-800 hover:bg-sky-500/20 dark:text-sky-300"
            }`}
          >
            {paperOpenedTickers[setup.ticker] ? <Check size={12} /> : null}
            {paperOpenedTickers[setup.ticker] ? "Paper-Trade aktiv" : paperBusyTicker === setup.ticker ? "Eröffnet..." : "Als Paper-Trade"}
          </button>
          <button
            type="button"
            disabled={Boolean(pushBusy)}
            onClick={() => void triggerPush("single", setup.ticker, setup.direction)}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-black/10 bg-white/80 px-2.5 text-[11px] font-bold text-slate-700 transition-colors hover:bg-white disabled:opacity-50 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
          >
            <Send size={11} />
            {isPushingThis ? "Sendet..." : "Pushen"}
          </button>
        </div>
      </div>
    );
  };

  return (
    <section className="surface-panel min-w-0 overflow-hidden rounded-[1.8rem] border border-black/8 p-5 dark:border-white/10 sm:p-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/8 pb-4 dark:border-white/10">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-300">
              <BellRing size={11} />
              Live Push-Radar
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] ${
                browserPushPermission === "granted"
                  ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300"
              }`}
            >
              Browser-Push: {browserPushPermission === "granted" ? "Aktiv" : browserPushPermission === "denied" ? "Blockiert" : "Bereit"}
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] ${
                data?.push_status?.telegram_configured
                  ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-black/10 bg-black/[0.03] text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
              }`}
            >
              Telegram: {data?.push_status?.telegram_configured ? "Verbunden" : "Optional (.env)"}
            </span>
          </div>
          <h3 className="mt-2 text-xl font-black tracking-tight text-slate-900 dark:text-white sm:text-2xl">
            Top LONG &amp; SHORT Trading-Setups
          </h3>
          <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
            Gefilterte Ausbruchs- und Breakdown-Kandidaten mit Einstieg, Stop-Loss, Zielkurs und 1-Klick-Push.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {browserPushPermission === "default" ? (
            <button
              type="button"
              onClick={() => void onRequestBrowserPush()}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-indigo-600 px-3 text-xs font-bold text-white transition-colors hover:bg-indigo-700"
            >
              <BellRing size={13} />
              Browser-Push erlauben
            </button>
          ) : null}
          <button
            type="button"
            onClick={toggleAutoPush}
            className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors ${
              autoPushEnabled
                ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                : "border-black/10 bg-white/80 text-slate-700 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15"
            }`}
          >
            <BellRing size={13} />
            Auto-Push 15m: {autoPushEnabled ? "AN" : "AUS"}
          </button>
          <button
            type="button"
            disabled={Boolean(pushBusy)}
            onClick={() => void triggerPush("test")}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/10 bg-white/80 px-3 text-xs font-bold text-slate-700 transition-colors hover:bg-white disabled:opacity-50 dark:border-white/15 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15"
          >
            <Bell size={13} />
            {pushBusy === "test" ? "Testet..." : "Test-Push senden"}
          </button>
          <button
            type="button"
            disabled={Boolean(pushBusy)}
            onClick={() => void triggerPush("top_setups")}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-bold text-white transition-colors hover:bg-black disabled:opacity-50 dark:bg-emerald-500/20 dark:text-emerald-300 dark:ring-1 dark:ring-emerald-500/40 dark:hover:bg-emerald-500/30"
          >
            <Send size={13} />
            {pushBusy === "top_setups" ? "Pusht..." : "Top-Setups pushen"}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadRadar()}
            aria-label="Top Long/Short Radar aktualisieren"
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-black/10 bg-white/80 text-slate-600 transition-colors hover:bg-white disabled:opacity-50 dark:border-white/15 dark:bg-white/10 dark:text-slate-300 dark:hover:bg-white/15"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {pushFeedback ? (
        <div className="mt-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
          {pushFeedback}
        </div>
      ) : null}

      {/* Two-Column PC Grid: Top 3 LONG | Top 3 SHORT */}
      <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
        {/* LONG Column */}
        <div className="min-w-0 space-y-3">
          <div className="flex items-center justify-between px-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-400">
              <ArrowUpRight size={14} />
              Top 3 LONG-Setups (Aufwärts-Momentum)
            </span>
            <span className="text-[11px] font-semibold text-slate-400">
              {data?.top_longs?.length || 0} aktiv
            </span>
          </div>
          {loading && !data ? (
            <div className="rounded-2xl border border-black/8 bg-white/60 p-6 text-center text-xs text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400">
              Scanne aktuelle LONG-Ausbrüche...
            </div>
          ) : data?.top_longs?.length ? (
            data.top_longs.map(renderSetupCard)
          ) : (
            <div className="rounded-2xl border border-black/8 bg-white/60 p-5 text-xs text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400">
              Aktuell kein bestätigtes LONG-Ausbruchs-Setup im Filter – defensives Marktumfeld beachten.
            </div>
          )}
        </div>

        {/* SHORT Column */}
        <div className="min-w-0 space-y-3">
          <div className="flex items-center justify-between px-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.16em] text-rose-700 dark:text-rose-400">
              <ArrowDownRight size={14} />
              Top 3 SHORT-Setups (Abwärts-Breakdown)
            </span>
            <span className="text-[11px] font-semibold text-slate-400">
              {data?.top_shorts?.length || 0} aktiv
            </span>
          </div>
          {loading && !data ? (
            <div className="rounded-2xl border border-black/8 bg-white/60 p-6 text-center text-xs text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400">
              Scanne aktuelle SHORT-Breakdowns...
            </div>
          ) : data?.top_shorts?.length ? (
            data.top_shorts.map(renderSetupCard)
          ) : (
            <div className="rounded-2xl border border-black/8 bg-white/60 p-5 text-xs text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400">
              Aktuell kein bestätigtes SHORT-Breakdown-Setup im Filter.
            </div>
          )}
        </div>
      </div>
      {/* Instant Quick-Order-Ticket Drawer */}
      {quickTicketSetup ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-6"
          onClick={() => setQuickTicketSetup(null)}
        >
          <div
            className="relative max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-[2rem] bg-[var(--bg-canvas)] p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between px-3 pt-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-400">
                <Zap size={13} />
                Schnell-Order-Drawer · {quickTicketSetup.ticker} ({quickTicketSetup.direction})
              </span>
              <button
                type="button"
                onClick={() => setQuickTicketSetup(null)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-black/10 bg-white/80 text-slate-700 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-white"
                aria-label="Schnell-Ticket schließen"
              >
                <X size={15} />
              </button>
            </div>
            <ScalableOrderTicket
              ticker={quickTicketSetup.ticker}
              companyName={quickTicketSetup.name}
              currentPriceUsd={quickTicketSetup.entry_price || quickTicketSetup.spot_price || 0}
              sourceCurrency={
                [".DE", ".F", ".AS", ".PA", ".MI", ".MC"].some((sfx) =>
                  quickTicketSetup.ticker.toUpperCase().endsWith(sfx),
                )
                  ? "EUR"
                  : "USD"
              }
              scoreValue={quickTicketSetup.score}
              externalPreset={(() => {
                const entry = Number(quickTicketSetup.entry_price || quickTicketSetup.spot_price || 0);
                const sl = Number(quickTicketSetup.stop_loss || 0);
                const stopPct =
                  entry > 0 && sl > 0
                    ? Math.max(1.5, Math.min(10.0, (Math.abs(entry - sl) / entry) * 100))
                    : 3.5;
                return {
                  direction: quickTicketSetup.direction,
                  stopPct: Number(stopPct.toFixed(2)),
                  rrRatio: Number(quickTicketSetup.rr_ratio || 2.0),
                  label: `Radar: ${quickTicketSetup.setup_type}`,
                  ts: Date.now(),
                };
              })()}
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}
