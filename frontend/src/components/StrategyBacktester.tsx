import React, { useCallback, useEffect, useState } from "react";
import { InfoTooltip } from "./VisualHelpers";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Activity, ArrowUpRight, Play, RefreshCw } from "lucide-react";
import type { TicketPreset } from "./ScalableOrderTicket";

interface BacktestTrade {
  entry_date: string;
  exit_date: string;
  direction: "LONG" | "SHORT";
  shares: number;
  entry_price: number;
  exit_price: number;
  exit_reason: string;
  gross_eur: number;
  fees_eur: number;
  tax_eur: number;
  net_eur: number;
  r_multiple?: number;
  mae_r?: number;
  mfe_r?: number;
  is_oos?: boolean;
}

interface OosSlice {
  trades: number;
  win_rate_pct: number;
  profit_factor: number;
  net_eur: number;
  avg_r: number;
}

interface HonestyDiagnostics {
  execution_model: string;
  avg_r: number;
  sqn: number;
  sqn_label: string;
  sample_sufficient: boolean;
  avg_mae_r: number;
  avg_mfe_r: number;
  exit_efficiency_pct: number;
  gap_sl_count: number;
  in_sample_70: OosSlice;
  out_of_sample_30: OosSlice;
  oos_verdict: string;
}

interface BacktestResult {
  ticker: string;
  strategy: string;
  period: string;
  bars_tested: number;
  starting_capital_eur: number;
  ending_equity_net_eur: number;
  total_trades: number;
  wins: number;
  losses: number;
  win_rate_pct: number;
  profit_factor: number;
  expectancy_eur: number;
  max_drawdown_pct: number;
  gross_return_eur: number;
  total_fees_eur: number;
  total_tax_eur: number;
  loss_pool_remaining_eur: number;
  net_return_after_tax_eur: number;
  net_return_after_tax_pct: number;
  buy_and_hold_return_pct: number;
  suggested_stop_pct?: number;
  suggested_rr?: number;
  suggested_direction?: "LONG" | "SHORT";
  rules_summary?: {
    entry_rule: string;
    stop_model: string;
    exit_rule: string;
  };
  honesty_diagnostics?: HonestyDiagnostics;
  equity_curve: Array<{ date: string; strategy_net_eur: number; buy_hold_eur: number }>;
  recent_trades: BacktestTrade[];
}

const STRATEGIES = [
  { id: "combo_long_short", label: "LONG + SHORT Kombi" },
  { id: "momentum_breakout", label: "Momentum Breakout (Long)" },
  { id: "rsi_pullback", label: "RSI Pullback (Long)" },
  { id: "short_breakdown", label: "Breakdown (Short)" },
] as const;

export default function StrategyBacktester({
  ticker,
  onApplyToTicket,
}: {
  ticker: string;
  onApplyToTicket?: (preset: TicketPreset) => void;
}) {
  const [strategy, setStrategy] = useState<string>("combo_long_short");
  const [period, setPeriod] = useState<"1y" | "2y" | "5y">("2y");
  const [rrRatio, setRrRatio] = useState<number>(2.0);
  const [useAtrStop, setUseAtrStop] = useState<boolean>(true);
  const [useRegimeFilter, setUseRegimeFilter] = useState<boolean>(true);
  const [useSmartCushion, setUseSmartCushion] = useState<boolean>(true);
  const [appliedToast, setAppliedToast] = useState<boolean>(false);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const runBacktest = useCallback(async () => {
    if (!ticker) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/backtest/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticker,
          strategy,
          period,
          starting_capital_eur: 10000,
          risk_pct: 1.0,
          rr_ratio: rrRatio,
          venue: "eix",
          use_atr_stop: useAtrStop,
          use_regime_filter: useRegimeFilter,
          use_smart_cushion: useSmartCushion,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json?.detail || "Backtest fehlgeschlagen.");
      } else {
        setResult(json);
      }
    } catch {
      setError("Netzwerkfehler beim Backtest.");
    } finally {
      setLoading(false);
    }
  }, [ticker, strategy, period, rrRatio, useAtrStop, useRegimeFilter, useSmartCushion]);

  useEffect(() => {
    void runBacktest();
  }, [runBacktest]);

  const hasEdge = result ? result.expectancy_eur > 0 && result.profit_factor >= 1.15 : false;

  return (
    <section className="surface-panel min-w-0 overflow-hidden rounded-[1.8rem] border border-black/8 p-5 dark:border-white/10 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/8 pb-4 dark:border-white/10">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/12 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-indigo-700 dark:text-indigo-300">
            <Activity size={11} />
            Walk-Forward Strategie-Backtester (inkl. EIX PRIME+ &amp; 26,375 % Steuer)
          </div>
          <h3 className="mt-2 text-lg font-black text-slate-900 dark:text-white sm:text-xl">
            Statistischer Signal-Beweis für {ticker}
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Kausale Simulation ohne Lookahead-Bias auf echten Tageskerzen – inkl. Spread, Scalable PRIME+ Gebühr &amp; dt. Verlusttopf/Steuer (ohne Freibetrag).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {result ? (
            <span
              className={`rounded-full border px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.12em] ${
                hasEdge
                  ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                  : "border-amber-500/35 bg-amber-500/15 text-amber-800 dark:text-amber-300"
              }`}
            >
              {hasEdge ? "POSITIVE EDGE BESTÄTIGT" : "KEINE KLARE EDGE – SELEKTIV HANDELN"}
            </span>
          ) : null}
          {result && onApplyToTicket ? (
            <button
              type="button"
              onClick={() => {
                onApplyToTicket({
                  direction: result.suggested_direction || (strategy === "short_breakdown" ? "SHORT" : "LONG"),
                  stopPct: result.suggested_stop_pct || 3.0,
                  rrRatio: result.suggested_rr || rrRatio,
                  label: `Backtest (${STRATEGIES.find((s) => s.id === strategy)?.label || strategy})`,
                  ts: Date.now(),
                });
                setAppliedToast(true);
                window.setTimeout(() => setAppliedToast(false), 2200);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/12 px-3 text-xs font-bold text-emerald-800 hover:bg-emerald-500/20 dark:text-emerald-300"
            >
              <ArrowUpRight size={13} />
              {appliedToast ? "Ins Ticket geladen!" : "Ins Order-Ticket laden"}
            </button>
          ) : null}
          <button
            type="button"
            disabled={loading}
            onClick={() => void runBacktest()}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-bold text-white hover:bg-black disabled:opacity-50 dark:bg-white/15 dark:hover:bg-white/25"
          >
            {loading ? <RefreshCw size={13} className="animate-spin" /> : <Play size={13} />}
            {loading ? "Simuliert..." : "Neu testen"}
          </button>
        </div>
      </div>

      {/* Controls */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {STRATEGIES.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStrategy(s.id)}
              className={`h-7 rounded-lg px-2.5 text-[11px] font-bold transition-colors ${
                strategy === s.id
                  ? "bg-slate-900 text-white dark:bg-emerald-500/20 dark:text-emerald-300 dark:ring-1 dark:ring-emerald-500/40"
                  : "border border-black/10 bg-white/80 text-slate-600 hover:bg-white dark:border-white/12 dark:bg-white/5 dark:text-slate-300"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(["1y", "2y", "5y"] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`h-7 rounded-lg px-2.5 font-mono text-[11px] font-bold ${
                period === p
                  ? "bg-slate-900 text-white dark:bg-white dark:text-black"
                  : "border border-black/10 text-slate-600 dark:border-white/15 dark:text-slate-300"
              }`}
            >
              {p === "1y" ? "1J" : p === "2y" ? "2J" : "5J"}
            </button>
          ))}
          {[2.0, 2.5, 3.0].map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRrRatio(r)}
              className={`h-7 rounded-lg px-2 font-mono text-[11px] font-bold ${
                rrRatio === r
                  ? "bg-indigo-600 text-white"
                  : "border border-black/10 text-slate-600 dark:border-white/15 dark:text-slate-300"
              }`}
            >
              CRV {r}:1
            </button>
          ))}
        </div>
      </div>

      {/* Institutional Engine Toggles + Transparent Rules Box */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setUseAtrStop((v) => !v)}
          className={`rounded-lg border px-2.5 py-1 text-[10px] font-bold transition ${
            useAtrStop
              ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
              : "border-black/10 text-slate-500 dark:border-white/15 dark:text-slate-400"
          }`}
        >
          {useAtrStop ? "✓" : "○"} 1,5× ATR-Stop
        </button>
        <button
          type="button"
          onClick={() => setUseRegimeFilter((v) => !v)}
          className={`rounded-lg border px-2.5 py-1 text-[10px] font-bold transition ${
            useRegimeFilter
              ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
              : "border-black/10 text-slate-500 dark:border-white/15 dark:text-slate-400"
          }`}
        >
          {useRegimeFilter ? "✓" : "○"} SMA200-Trendfilter
        </button>
        <button
          type="button"
          onClick={() => setUseSmartCushion((v) => !v)}
          className={`rounded-lg border px-2.5 py-1 text-[10px] font-bold transition ${
            useSmartCushion
              ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
              : "border-black/10 text-slate-500 dark:border-white/15 dark:text-slate-400"
          }`}
        >
          {useSmartCushion ? "✓" : "○"} Smart-Cushion (-0,25R ab +1R)
        </button>
      </div>

      {result?.rules_summary ? (
        <div className="mt-3 grid gap-2 rounded-xl border border-black/8 bg-white/70 px-3.5 py-2.5 text-[11px] text-slate-600 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-300 md:grid-cols-3">
          <div>
            <span className="font-extrabold uppercase tracking-[0.1em] text-[9px] text-slate-500 dark:text-slate-400">Einstieg: </span>
            {result.rules_summary.entry_rule}
          </div>
          <div>
            <span className="font-extrabold uppercase tracking-[0.1em] text-[9px] text-slate-500 dark:text-slate-400">Stop-Modell: </span>
            {result.rules_summary.stop_model}
          </div>
          <div>
            <span className="font-extrabold uppercase tracking-[0.1em] text-[9px] text-slate-500 dark:text-slate-400">Ausstieg: </span>
            {result.rules_summary.exit_rule}
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="mt-4 rounded-xl border border-rose-500/25 bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
          {error}
        </div>
      ) : null}

      {result ? (
        <>
          {/* 6 KPI Cards */}
          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl border border-black/8 bg-white/80 p-3 dark:border-white/10 dark:bg-black/25">
              <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                Trades / Treffer
              </div>
              <div className="mt-1 font-mono text-sm font-black text-slate-900 dark:text-white">
                {result.total_trades} · {result.win_rate_pct.toFixed(1)} %
              </div>
              <div className="text-[10px] text-slate-500">{result.wins}W / {result.losses}L</div>
            </div>

            <div className="rounded-xl border border-black/8 bg-white/80 p-3 dark:border-white/10 dark:bg-black/25">
              <div className="flex items-center text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                <span>Profit-Faktor</span>
                <InfoTooltip term="PROFIT_FACTOR" />
              </div>
              <div
                className={`mt-1 font-mono text-sm font-black ${
                  result.profit_factor >= 1.2 ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"
                }`}
              >
                {result.profit_factor.toFixed(2)}
              </div>
              <div className="text-[10px] text-slate-500">Ziel ≥ 1.25</div>
            </div>

            <div className="rounded-xl border border-black/8 bg-white/80 p-3 dark:border-white/10 dark:bg-black/25">
              <div className="flex items-center text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                <span>Expectancy / Trade</span>
                <InfoTooltip term="EXPECTANCY" />
              </div>
              <div
                className={`mt-1 font-mono text-sm font-black ${
                  result.expectancy_eur >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"
                }`}
              >
                {result.expectancy_eur >= 0 ? "+" : ""}{result.expectancy_eur.toFixed(2)} €
              </div>
              <div className="text-[10px] text-slate-500">Netto nach Steuer</div>
            </div>

            <div className="rounded-xl border border-black/8 bg-white/80 p-3 dark:border-white/10 dark:bg-black/25">
              <div className="flex items-center text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                <span>Max. Drawdown</span>
                <InfoTooltip term="DRAWDOWN" />
              </div>
              <div className="mt-1 font-mono text-sm font-black text-rose-700 dark:text-rose-400">
                -{result.max_drawdown_pct.toFixed(2)} %
              </div>
              <div className="text-[10px] text-slate-500">auf 10.000 € Start</div>
            </div>

            <div className="rounded-xl border border-black/8 bg-white/80 p-3 dark:border-white/10 dark:bg-black/25">
              <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                Steuer &amp; Reibung
              </div>
              <div className="mt-1 font-mono text-sm font-black text-slate-900 dark:text-white">
                -{(result.total_tax_eur + result.total_fees_eur).toFixed(0)} €
              </div>
              <div className="text-[10px] text-slate-500">
                Steuer {result.total_tax_eur.toFixed(0)} € · Geb. {result.total_fees_eur.toFixed(0)} €
              </div>
            </div>

            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 dark:border-emerald-500/30">
              <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-emerald-800 dark:text-emerald-300">
                Netto nach Steuer
              </div>
              <div
                className={`mt-1 font-mono text-sm font-black ${
                  result.net_return_after_tax_eur >= 0 ? "text-emerald-800 dark:text-emerald-300" : "text-rose-700 dark:text-rose-400"
                }`}
              >
                {result.net_return_after_tax_eur >= 0 ? "+" : ""}{result.net_return_after_tax_eur.toFixed(0)} € ({result.net_return_after_tax_pct >= 0 ? "+" : ""}{result.net_return_after_tax_pct.toFixed(1)} %)
              </div>
              <div className="text-[10px] text-slate-600 dark:text-slate-300">
                Buy&amp;Hold: {result.buy_and_hold_return_pct >= 0 ? "+" : ""}{result.buy_and_hold_return_pct.toFixed(1)} %
              </div>
            </div>
          </div>

          {/* Honest Backtest Diagnostics: 70/30 Out-of-Sample Blind-Test + SQN + MAE/MFE */}
          {result.honesty_diagnostics ? (
            <div className="mt-4 grid gap-2.5 rounded-2xl border border-black/8 bg-white/75 p-3.5 text-xs dark:border-white/10 dark:bg-white/[0.03] lg:grid-cols-3">
              <div className="rounded-xl border border-black/6 bg-black/[0.02] p-3 dark:border-white/8 dark:bg-black/20">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                    <span>System-Qualität (SQN) &amp; Stichprobe</span>
                    <InfoTooltip term="SQN" />
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-black ${
                      !result.honesty_diagnostics.sample_sufficient
                        ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                        : result.honesty_diagnostics.sqn >= 2.0 && result.honesty_diagnostics.sqn < 5.0
                          ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                          : "bg-rose-500/15 text-rose-800 dark:text-rose-300"
                    }`}
                  >
                    SQN {result.honesty_diagnostics.sqn.toFixed(2)}
                  </span>
                </div>
                <div className="mt-1.5 font-semibold text-slate-800 dark:text-slate-200">
                  {result.honesty_diagnostics.sqn_label}
                </div>
                <div className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                  Ø R-Multiple: <strong className="font-mono">{result.honesty_diagnostics.avg_r >= 0 ? "+" : ""}{result.honesty_diagnostics.avg_r.toFixed(2)}R</strong> · {result.honesty_diagnostics.execution_model}
                </div>
              </div>

              <div className="rounded-xl border border-black/6 bg-black/[0.02] p-3 dark:border-white/8 dark:bg-black/20">
                <div className="flex items-center text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                  <span>MAE / MFE &amp; Exit-Effizienz</span>
                  <InfoTooltip term="MAE" />
                  <InfoTooltip term="MFE" />
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono text-xs font-bold text-slate-900 dark:text-white">
                  <span className="text-rose-700 dark:text-rose-400">MAE -{result.honesty_diagnostics.avg_mae_r.toFixed(2)}R</span>
                  <span className="text-emerald-700 dark:text-emerald-400">MFE +{result.honesty_diagnostics.avg_mfe_r.toFixed(2)}R</span>
                  <span>Effizienz {result.honesty_diagnostics.exit_efficiency_pct.toFixed(0)} %</span>
                </div>
                <div className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                  Overnight Gap-Stops (GAP-SL): <strong className="font-mono">{result.honesty_diagnostics.gap_sl_count}</strong>
                </div>
              </div>

              <div className="rounded-xl border border-black/6 bg-black/[0.02] p-3 dark:border-white/8 dark:bg-black/20">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                    70/30 Blind-Test (Out-of-Sample)
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[9px] font-extrabold uppercase ${
                      result.honesty_diagnostics.oos_verdict.startsWith("ROBUST")
                        ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                        : result.honesty_diagnostics.oos_verdict.startsWith("OVERFITTING")
                          ? "bg-rose-500/15 text-rose-800 dark:text-rose-300"
                          : "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                    }`}
                  >
                    {result.honesty_diagnostics.oos_verdict}
                  </span>
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-2 font-mono text-[10px]">
                  <div>
                    <span className="text-slate-500">Train 70 %:</span>{" "}
                    <strong>{result.honesty_diagnostics.in_sample_70.trades}T · PF {result.honesty_diagnostics.in_sample_70.profit_factor.toFixed(2)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Blind 30 %:</span>{" "}
                    <strong className={result.honesty_diagnostics.out_of_sample_30.net_eur >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"}>
                      {result.honesty_diagnostics.out_of_sample_30.trades}T · PF {result.honesty_diagnostics.out_of_sample_30.profit_factor.toFixed(2)}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* Equity Curve Chart */}
          {result.equity_curve?.length > 1 ? (
            <div className="mt-4 h-52 w-full rounded-2xl border border-black/8 bg-white/70 p-3 dark:border-white/10 dark:bg-black/20">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={result.equity_curve}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.18} />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} minTickGap={36} />
                  <YAxis
                    orientation="right"
                    domain={["auto", "auto"]}
                    tick={{ fontSize: 10 }}
                    tickFormatter={(v) => `${Number(v).toFixed(0)}€`}
                  />
                  <Tooltip
                    formatter={(val: any, name: any) => [
                      `${Number(val).toFixed(2)} €`,
                      name === "strategy_net_eur" ? "Strategie (Netto n. Steuer)" : "Buy & Hold (Brutto)",
                    ]}
                  />
                  <Line
                    type="monotone"
                    dataKey="strategy_net_eur"
                    stroke="#10b981"
                    strokeWidth={2.2}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="buy_hold_eur"
                    stroke="#94a3b8"
                    strokeWidth={1.4}
                    strokeDasharray="4 4"
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : null}

          {/* Recent Simulated Trades */}
          {result.recent_trades?.length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[580px] text-left text-xs">
                <thead>
                  <tr className="border-b border-black/8 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:border-white/10 dark:text-slate-400">
                    <th className="py-2 pr-3">Zeitraum</th>
                    <th className="py-2 pr-3">Typ</th>
                    <th className="py-2 pr-3">Stk.</th>
                    <th className="py-2 pr-3">Entry → Exit (€)</th>
                    <th className="py-2 pr-3">Grund</th>
                    <th className="py-2 pr-3 text-right">Steuer</th>
                    <th className="py-2 text-right">Netto (€)</th>
                  </tr>
                </thead>
                <tbody>
                  {result.recent_trades.slice(0, 6).map((tr, idx) => (
                    <tr key={`${tr.entry_date}-${idx}`} className="border-b border-black/5 dark:border-white/5">
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {tr.entry_date} → {tr.exit_date}
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-extrabold ${
                            tr.direction === "LONG"
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                          }`}
                        >
                          {tr.direction}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-mono">{tr.shares}</td>
                      <td className="py-2 pr-3 font-mono">
                        {tr.entry_price.toFixed(2)} → {tr.exit_price.toFixed(2)}
                      </td>
                      <td className="py-2 pr-3 font-semibold text-slate-600 dark:text-slate-300">{tr.exit_reason}</td>
                      <td className="py-2 pr-3 text-right font-mono text-slate-500">-{tr.tax_eur.toFixed(2)}</td>
                      <td
                        className={`py-2 text-right font-mono font-bold ${
                          tr.net_eur >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"
                        }`}
                      >
                        {tr.net_eur >= 0 ? "+" : ""}{tr.net_eur.toFixed(2)} €
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
