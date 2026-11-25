import React, { useMemo, useState } from "react";
import { ShieldAlert, Globe2, TrendingDown } from "lucide-react";
import { useCurrency } from "../context/CurrencyContext";

interface PortfolioRiskCheckCardProps {
  holdings: any[];
  sectorAllocation?: Record<string, number>;
}

const STRESS_SCENARIOS = [
  { id: "nasdaq10", label: "Nasdaq -10 %", techShock: -0.1, otherShock: -0.04, fxShock: 0 },
  { id: "crash15", label: "Markt-Crash -15 %", techShock: -0.18, otherShock: -0.13, fxShock: 0 },
  { id: "eurusd5", label: "EUR/USD +5 % (USD schwächer)", techShock: 0, otherShock: 0, fxShock: -0.05 },
  { id: "rally10", label: "Bull-Rallye +10 %", techShock: 0.12, otherShock: 0.08, fxShock: 0 },
] as const;

export default function PortfolioRiskCheckCard({
  holdings,
  sectorAllocation,
}: PortfolioRiskCheckCardProps) {
  const { formatPrice } = useCurrency();
  const [scenarioId, setScenarioId] = useState<(typeof STRESS_SCENARIOS)[number]["id"]>("nasdaq10");

  const metrics = useMemo(() => {
    const valid = (holdings || []).filter((h) => Number(h?.position_value || 0) > 0);
    const totalValue = valid.reduce((sum, h) => sum + Number(h.position_value || 0), 0);
    if (totalValue <= 0) return null;

    let eurValue = 0;
    let usdValue = 0;
    let techValue = 0;
    let topHolding = { ticker: "", pct: 0 };

    for (const h of valid) {
      const val = Number(h.position_value || 0);
      const sym = String(h.ticker || "").toUpperCase();
      const isEu = [".DE", ".F", ".AS", ".PA", ".MI", ".MC"].some((sfx) => sym.endsWith(sfx));
      if (isEu) eurValue += val;
      else usdValue += val;

      const sector = String(h.sector || "").toLowerCase();
      const isTech =
        sector.includes("tech") ||
        sector.includes("communication") ||
        sector.includes("semiconductor") ||
        ["NVDA", "MSFT", "AAPL", "AMZN", "META", "GOOGL", "GOOG", "AMD", "AVGO", "PLTR", "ASML.AS", "SAP.DE"].includes(sym);
      if (isTech) techValue += val;

      const pct = (val / totalValue) * 100;
      if (pct > topHolding.pct) {
        topHolding = { ticker: sym, pct };
      }
    }

    const usdPct = (usdValue / totalValue) * 100;
    const eurPct = (eurValue / totalValue) * 100;
    const techPct = (techValue / totalValue) * 100;

    let topSector = { name: "Diversifiziert", pct: techPct };
    if (sectorAllocation && Object.keys(sectorAllocation).length > 0) {
      const entries = Object.entries(sectorAllocation).sort((a, b) => Number(b[1]) - Number(a[1]));
      if (entries[0]) {
        const rawVal = Number(entries[0][1]);
        const pct = rawVal <= 1 ? rawVal * 100 : rawVal > 100 ? (rawVal / totalValue) * 100 : rawVal;
        topSector = { name: entries[0][0], pct };
      }
    }

    const sc = STRESS_SCENARIOS.find((s) => s.id === scenarioId) || STRESS_SCENARIOS[0];
    let deltaValue = 0;
    for (const h of valid) {
      const val = Number(h.position_value || 0);
      const sym = String(h.ticker || "").toUpperCase();
      const isEu = [".DE", ".F", ".AS", ".PA", ".MI", ".MC"].some((sfx) => sym.endsWith(sfx));
      const sector = String(h.sector || "").toLowerCase();
      const isTech =
        sector.includes("tech") ||
        sector.includes("communication") ||
        ["NVDA", "MSFT", "AAPL", "AMZN", "META", "GOOGL", "AMD", "PLTR"].includes(sym);
      const eqShock = isTech ? sc.techShock : sc.otherShock;
      const fx = isEu ? 0 : sc.fxShock;
      deltaValue += val * (eqShock + fx);
    }
    const deltaPct = (deltaValue / totalValue) * 100;

    return {
      totalValue,
      usdPct,
      eurPct,
      techPct,
      topHolding,
      topSector,
      deltaValue,
      deltaPct,
      scenarioLabel: sc.label,
    };
  }, [holdings, sectorAllocation, scenarioId]);

  if (!metrics) return null;

  const hasConcentrationRisk = metrics.topHolding.pct >= 25 || metrics.techPct >= 45;

  return (
    <section className="surface-panel mt-6 rounded-[1.8rem] border border-black/8 p-5 dark:border-white/10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert size={16} className={hasConcentrationRisk ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"} />
          <h3 className="text-sm font-black uppercase tracking-[0.14em] text-slate-900 dark:text-white">
            Klumpenrisiko, Währung &amp; Stress-Test
          </h3>
        </div>
        <span
          className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] ${
            hasConcentrationRisk
              ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
              : "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
          }`}
        >
          {hasConcentrationRisk ? "Konzentration prüfen" : "Gut gestreut"}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Currency Exposure */}
        <div className="rounded-2xl border border-black/8 bg-white/75 p-4 dark:border-white/10 dark:bg-white/5">
          <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Globe2 size={12} /> Währungs-Mix
            </span>
            <span>USD {metrics.usdPct.toFixed(0)} % / EUR {metrics.eurPct.toFixed(0)} %</span>
          </div>
          <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
            <div className="bg-sky-500 transition-all" style={{ width: `${metrics.usdPct}%` }} />
            <div className="bg-emerald-500 transition-all" style={{ width: `${metrics.eurPct}%` }} />
          </div>
          <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-300">
            {metrics.usdPct > 70
              ? "Hohes US-Dollar-Währungsrisiko: Ein stärkerer Euro drückt die EUR-Rendite."
              : "Ausgewogener USD/EUR-Währungsmix im Depot."}
          </p>
        </div>

        {/* Concentration Check */}
        <div className="rounded-2xl border border-black/8 bg-white/75 p-4 dark:border-white/10 dark:bg-white/5">
          <div className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
            Einzeltitel- &amp; Tech-Klumpen
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Größte Position</div>
              <div className="mt-0.5 font-mono text-sm font-black text-slate-900 dark:text-white">
                {metrics.topHolding.ticker} ({metrics.topHolding.pct.toFixed(1)} %)
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Tech-Anteil</div>
              <div
                className={`mt-0.5 font-mono text-sm font-black ${
                  metrics.techPct >= 45 ? "text-amber-700 dark:text-amber-400" : "text-slate-900 dark:text-white"
                }`}
              >
                {metrics.techPct.toFixed(1)} %
              </div>
            </div>
          </div>
          <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
            Top-Sektor: <strong>{metrics.topSector.name}</strong> ({metrics.topSector.pct.toFixed(0)} %)
          </p>
        </div>

        {/* Interactive Stress-Test */}
        <div className="rounded-2xl border border-black/8 bg-white/75 p-4 dark:border-white/10 dark:bg-white/5">
          <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <TrendingDown size={12} /> Schnell-Stress-Test
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {STRESS_SCENARIOS.map((sc) => (
              <button
                key={sc.id}
                type="button"
                onClick={() => setScenarioId(sc.id)}
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition-colors ${
                  scenarioId === sc.id
                    ? "bg-slate-900 text-white dark:bg-white dark:text-black"
                    : "border border-black/10 text-slate-600 hover:bg-black/5 dark:border-white/15 dark:text-slate-300"
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>
          <div className="mt-2.5 flex items-baseline justify-between">
            <span className="text-xs text-slate-500 dark:text-slate-400">Simulierte Wirkung:</span>
            <span
              className={`font-mono text-base font-black ${
                metrics.deltaValue >= 0
                  ? "text-emerald-700 dark:text-emerald-400"
                  : "text-rose-700 dark:text-rose-400"
              }`}
            >
              {metrics.deltaValue >= 0 ? "+" : ""}
              {formatPrice(metrics.deltaValue)} ({metrics.deltaPct >= 0 ? "+" : ""}
              {metrics.deltaPct.toFixed(1)} %)
            </span>
          </div>
        </div>
      </div>

      {/* Real-Money Trade Review Journal Summary (from PortfolioSellModal) */}
      {(() => {
        let entries: any[] = [];
        try {
          const raw = localStorage.getItem("brokerfreund:realTradeJournal_v1");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) entries = parsed;
          }
        } catch {
          entries = [];
        }
        if (entries.length === 0) return null;
        const byTag: Record<string, { count: number; net: number }> = {};
        let totalNet = 0;
        let totalTax = 0;
        for (const e of entries) {
          const tag = String(e.tag || "Sonstiges");
          const net = Number(e.netProfit || 0);
          totalNet += net;
          totalTax += Number(e.tax || 0);
          if (!byTag[tag]) byTag[tag] = { count: 0, net: 0 };
          byTag[tag].count += 1;
          byTag[tag].net += net;
        }
        const tagRows = Object.entries(byTag).sort((a, b) => b[1].net - a[1].net);
        return (
          <div className="mt-4 rounded-2xl border border-black/8 bg-white/75 p-4 dark:border-white/10 dark:bg-white/5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
                Echtgeld-Trade-Tagebuch ({entries.length} Verkäufe · Fehler- &amp; Edge-Auswertung)
              </div>
              <div className="flex items-center gap-3 font-mono text-xs font-bold">
                <span className={totalNet >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"}>
                  Netto: {totalNet >= 0 ? "+" : ""}{totalNet.toFixed(2)} €
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  Steuer: -{totalTax.toFixed(2)} €
                </span>
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {tagRows.map(([tag, stats]) => (
                <div
                  key={tag}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${
                    stats.net >= 0
                      ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                      : "border-rose-500/20 bg-rose-500/10 text-rose-800 dark:text-rose-300"
                  }`}
                >
                  {tag} ({stats.count}×): <span className="font-mono">{stats.net >= 0 ? "+" : ""}{stats.net.toFixed(2)} €</span>
                </div>
              ))}
            </div>
          </div>
        );
      })()}
    </section>
  );
}
