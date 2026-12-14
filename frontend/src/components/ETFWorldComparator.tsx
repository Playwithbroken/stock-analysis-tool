import React, { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Award,
  Check,
  Copy,
  Scale,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { InfoTooltip, MetricBar, MiniSparkline } from "./VisualHelpers";

export interface EtfCatalogEntry {
  ticker: string;
  name: string;
  wkn: string;
  isin: string;
  provider: string;
  category: "Welt" | "USA" | "Tech/Sektor" | "Europa" | "Schwellenländer" | "Dividende" | "Geldmarkt/Gold";
  ter: number; // % p.a.
  trackingDiff: number; // % p.a. (negative = beats index!)
  fundSizeB: number; // Mrd. EUR
  distribution: "Thesaurierend" | "Ausschüttend";
  replication: "Physisch (Sampling)" | "Physisch (Voll)" | "Synthetisch (Swap)";
  teilfreistellungPct: number; // 30% Aktien-ETF (§20 InvStG), 0% Geldmarkt, 100% Gold >1J
  taxNote: string;
  holdingsCount: number;
  usaWeightPct: number;
  topHoldings: string[];
  ret1y: number;
  ret3yPa: number;
  ret5yPa: number;
  maxDrawdownPct: number;
  scalablePrime: boolean;
  liveChange1w?: number | null;
}

const CURATED_ETFS: EtfCatalogEntry[] = [
  {
    ticker: "VWCE.DE",
    name: "Vanguard FTSE All-World UCITS ETF (Acc)",
    wkn: "A2PKXG",
    isin: "IE00BK5BQT80",
    provider: "Vanguard",
    category: "Welt",
    ter: 0.22,
    trackingDiff: -0.02,
    fundSizeB: 17.8,
    distribution: "Thesaurierend",
    replication: "Physisch (Sampling)",
    teilfreistellungPct: 30,
    taxNote: "30 % Teilfreistellung (§ 20 InvStG)",
    holdingsCount: 3640,
    usaWeightPct: 62,
    topHoldings: ["Apple", "Microsoft", "Nvidia"],
    ret1y: 24.8,
    ret3yPa: 11.4,
    ret5yPa: 12.1,
    maxDrawdownPct: -21.6,
    scalablePrime: true,
  },
  {
    ticker: "VWRL.DE",
    name: "Vanguard FTSE All-World UCITS ETF (Dist)",
    wkn: "A1JX52",
    isin: "IE00B3RBWM25",
    provider: "Vanguard",
    category: "Welt",
    ter: 0.22,
    trackingDiff: -0.01,
    fundSizeB: 15.9,
    distribution: "Ausschüttend",
    replication: "Physisch (Sampling)",
    teilfreistellungPct: 30,
    taxNote: "30 % Teilfreistellung (§ 20 InvStG)",
    holdingsCount: 3640,
    usaWeightPct: 62,
    topHoldings: ["Apple", "Microsoft", "Nvidia"],
    ret1y: 24.7,
    ret3yPa: 11.3,
    ret5yPa: 12.0,
    maxDrawdownPct: -21.6,
    scalablePrime: true,
  },
  {
    ticker: "EUNL.DE",
    name: "iShares Core MSCI World UCITS ETF (Acc)",
    wkn: "A0RPWH",
    isin: "IE00B4L5Y983",
    provider: "iShares",
    category: "Welt",
    ter: 0.20,
    trackingDiff: -0.04,
    fundSizeB: 84.5,
    distribution: "Thesaurierend",
    replication: "Physisch (Sampling)",
    teilfreistellungPct: 30,
    taxNote: "30 % Teilfreistellung (§ 20 InvStG)",
    holdingsCount: 1410,
    usaWeightPct: 71,
    topHoldings: ["Apple", "Nvidia", "Microsoft"],
    ret1y: 26.6,
    ret3yPa: 12.2,
    ret5yPa: 13.1,
    maxDrawdownPct: -22.8,
    scalablePrime: true,
  },
  {
    ticker: "SPYI.DE",
    name: "SPDR MSCI ACWI IMI UCITS ETF (Acc)",
    wkn: "A1JJTD",
    isin: "IE00B3YLTY66",
    provider: "SPDR",
    category: "Welt",
    ter: 0.17,
    trackingDiff: -0.08,
    fundSizeB: 2.3,
    distribution: "Thesaurierend",
    replication: "Physisch (Sampling)",
    teilfreistellungPct: 30,
    taxNote: "30 % Teilfreistellung (§ 20 InvStG)",
    holdingsCount: 3550,
    usaWeightPct: 61,
    topHoldings: ["Apple", "Microsoft", "Nvidia"],
    ret1y: 24.2,
    ret3yPa: 10.9,
    ret5yPa: 11.8,
    maxDrawdownPct: -22.1,
    scalablePrime: true,
  },
  {
    ticker: "SXR8.DE",
    name: "iShares Core S&P 500 UCITS ETF (Acc)",
    wkn: "A0YEDG",
    isin: "IE00B5BMR087",
    provider: "iShares",
    category: "USA",
    ter: 0.07,
    trackingDiff: -0.25,
    fundSizeB: 102.4,
    distribution: "Thesaurierend",
    replication: "Physisch (Voll)",
    teilfreistellungPct: 30,
    taxNote: "30 % Teilfreistellung (§ 20 InvStG)",
    holdingsCount: 503,
    usaWeightPct: 100,
    topHoldings: ["Apple", "Nvidia", "Microsoft"],
    ret1y: 31.4,
    ret3yPa: 14.3,
    ret5yPa: 15.6,
    maxDrawdownPct: -24.4,
    scalablePrime: true,
  },
  {
    ticker: "SXRV.DE",
    name: "iShares Nasdaq 100 UCITS ETF (Acc)",
    wkn: "A0F5UF",
    isin: "IE00B53SZB19",
    provider: "iShares",
    category: "Tech/Sektor",
    ter: 0.33,
    trackingDiff: 0.15,
    fundSizeB: 18.2,
    distribution: "Thesaurierend",
    replication: "Physisch (Voll)",
    teilfreistellungPct: 30,
    taxNote: "30 % Teilfreistellung (§ 20 InvStG)",
    holdingsCount: 101,
    usaWeightPct: 97,
    topHoldings: ["Apple", "Nvidia", "Microsoft"],
    ret1y: 34.2,
    ret3yPa: 16.5,
    ret5yPa: 20.4,
    maxDrawdownPct: -32.8,
    scalablePrime: true,
  },
  {
    ticker: "VVSM.DE",
    name: "VanEck Semiconductor UCITS ETF (Acc)",
    wkn: "A2QC5J",
    isin: "IE00BMC38736",
    provider: "VanEck",
    category: "Tech/Sektor",
    ter: 0.35,
    trackingDiff: 0.22,
    fundSizeB: 2.7,
    distribution: "Thesaurierend",
    replication: "Physisch (Voll)",
    teilfreistellungPct: 30,
    taxNote: "30 % Teilfreistellung (§ 20 InvStG)",
    holdingsCount: 25,
    usaWeightPct: 76,
    topHoldings: ["Nvidia", "Broadcom", "TSMC"],
    ret1y: 42.6,
    ret3yPa: 22.8,
    ret5yPa: 25.1,
    maxDrawdownPct: -39.5,
    scalablePrime: true,
  },
  {
    ticker: "IS3N.DE",
    name: "iShares Core MSCI EM IMI UCITS ETF (Acc)",
    wkn: "A111X9",
    isin: "IE00BKM4GZ66",
    provider: "iShares",
    category: "Schwellenländer",
    ter: 0.18,
    trackingDiff: 0.05,
    fundSizeB: 21.4,
    distribution: "Thesaurierend",
    replication: "Physisch (Sampling)",
    teilfreistellungPct: 30,
    taxNote: "30 % Teilfreistellung (§ 20 InvStG)",
    holdingsCount: 3120,
    usaWeightPct: 0,
    topHoldings: ["TSMC", "Tencent", "Samsung"],
    ret1y: 14.6,
    ret3yPa: 2.8,
    ret5yPa: 4.9,
    maxDrawdownPct: -29.4,
    scalablePrime: true,
  },
  {
    ticker: "EXSA.DE",
    name: "iShares STOXX Europe 600 UCITS ETF (Dist)",
    wkn: "263530",
    isin: "DE0002635307",
    provider: "iShares",
    category: "Europa",
    ter: 0.20,
    trackingDiff: -0.18,
    fundSizeB: 7.4,
    distribution: "Ausschüttend",
    replication: "Physisch (Voll)",
    teilfreistellungPct: 30,
    taxNote: "30 % Teilfreistellung (§ 20 InvStG)",
    holdingsCount: 600,
    usaWeightPct: 0,
    topHoldings: ["Novo Nordisk", "ASML", "SAP"],
    ret1y: 12.1,
    ret3yPa: 7.4,
    ret5yPa: 8.2,
    maxDrawdownPct: -23.1,
    scalablePrime: true,
  },
  {
    ticker: "EXS1.DE",
    name: "iShares Core DAX UCITS ETF (Acc)",
    wkn: "593393",
    isin: "DE0005933931",
    provider: "iShares",
    category: "Europa",
    ter: 0.16,
    trackingDiff: 0.12,
    fundSizeB: 6.9,
    distribution: "Thesaurierend",
    replication: "Physisch (Voll)",
    teilfreistellungPct: 30,
    taxNote: "30 % Teilfreistellung (§ 20 InvStG)",
    holdingsCount: 40,
    usaWeightPct: 0,
    topHoldings: ["SAP", "Siemens", "Allianz"],
    ret1y: 19.8,
    ret3yPa: 10.6,
    ret5yPa: 9.7,
    maxDrawdownPct: -26.8,
    scalablePrime: true,
  },
  {
    ticker: "VGWD.DE",
    name: "Vanguard FTSE All-World High Dividend Yield (Dist)",
    wkn: "A1T8FV",
    isin: "IE00B8GKDB10",
    provider: "Vanguard",
    category: "Dividende",
    ter: 0.29,
    trackingDiff: 0.04,
    fundSizeB: 5.8,
    distribution: "Ausschüttend",
    replication: "Physisch (Sampling)",
    teilfreistellungPct: 30,
    taxNote: "30 % Teilfreistellung (§ 20 InvStG)",
    holdingsCount: 2050,
    usaWeightPct: 44,
    topHoldings: ["Broadcom", "JPMorgan", "Exxon Mobil"],
    ret1y: 18.4,
    ret3yPa: 10.1,
    ret5yPa: 10.2,
    maxDrawdownPct: -19.2,
    scalablePrime: true,
  },
  {
    ticker: "TDIV.AS",
    name: "VanEck Morningstar Developed Markets Dividend Leaders",
    wkn: "A2JAHJ",
    isin: "NL0011683594",
    provider: "VanEck",
    category: "Dividende",
    ter: 0.38,
    trackingDiff: 0.14,
    fundSizeB: 1.5,
    distribution: "Ausschüttend",
    replication: "Physisch (Voll)",
    teilfreistellungPct: 30,
    taxNote: "30 % Teilfreistellung (§ 20 InvStG)",
    holdingsCount: 100,
    usaWeightPct: 24,
    topHoldings: ["TotalEnergies", "Verizon", "Allianz"],
    ret1y: 19.6,
    ret3yPa: 12.4,
    ret5yPa: 13.4,
    maxDrawdownPct: -18.5,
    scalablePrime: true,
  },
  {
    ticker: "DBX0AN.DE",
    name: "Xtrackers II EUR Overnight Rate Swap UCITS ETF",
    wkn: "DBX0AN",
    isin: "LU0290358497",
    provider: "Xtrackers",
    category: "Geldmarkt/Gold",
    ter: 0.10,
    trackingDiff: 0.02,
    fundSizeB: 13.4,
    distribution: "Thesaurierend",
    replication: "Synthetisch (Swap)",
    teilfreistellungPct: 0,
    taxNote: "0 % Teilfreistellung (voller 26,375 % Satz)",
    holdingsCount: 1,
    usaWeightPct: 0,
    topHoldings: ["€STR Overnight Swap"],
    ret1y: 3.6,
    ret3yPa: 2.6,
    ret5yPa: 1.4,
    maxDrawdownPct: -0.6,
    scalablePrime: true,
  },
  {
    ticker: "EWG2.DE",
    name: "EUWAX Gold II ETC (Physisch hinterlegt)",
    wkn: "EWG2LD",
    isin: "DE000EWG2LD7",
    provider: "Börse Stuttgart",
    category: "Geldmarkt/Gold",
    ter: 0.00,
    trackingDiff: 0.00,
    fundSizeB: 1.9,
    distribution: "Thesaurierend",
    replication: "Physisch (Voll)",
    teilfreistellungPct: 100,
    taxNote: "Steuerfrei nach >1 Jahr Haltedauer (§ 23 EStG)",
    holdingsCount: 1,
    usaWeightPct: 0,
    topHoldings: ["Physisches Gold (Auslieferungsanspruch)"],
    ret1y: 32.5,
    ret3yPa: 16.2,
    ret5yPa: 14.1,
    maxDrawdownPct: -15.4,
    scalablePrime: true,
  },
];

const POPULAR_PRESETS: Array<{ label: string; tickers: string[] }> = [
  { label: "Welt-Duell: All-World vs. MSCI World vs. ACWI IMI", tickers: ["VWCE.DE", "EUNL.DE", "SPYI.DE"] },
  { label: "USA & Tech: MSCI World vs. S&P 500 vs. Nasdaq 100", tickers: ["EUNL.DE", "SXR8.DE", "SXRV.DE"] },
  { label: "Dividende: High Dividend vs. Dividend Leaders vs. All-World Dist", tickers: ["VGWD.DE", "TDIV.AS", "VWRL.DE"] },
  { label: "Sicherheit & Parken: DBX0AN vs. EUWAX Gold II vs. All-World", tickers: ["DBX0AN.DE", "EWG2.DE", "VWCE.DE"] },
];

const CATEGORIES = [
  "Alle",
  "Welt",
  "USA",
  "Tech/Sektor",
  "Europa",
  "Schwellenländer",
  "Dividende",
  "Geldmarkt/Gold",
] as const;

const fmtEur = (n: number) =>
  n.toLocaleString("de-DE", { maximumFractionDigits: 0 }) + " €";

const fmtDe = (n: number, dec = 2) =>
  n.toLocaleString("de-DE", { minimumFractionDigits: dec, maximumFractionDigits: dec });

/**
 * 10-year Sparplan & Lump-Sum Net Calculator including TER drag & German tax (26.375% * (1 - Teilfreistellung), strictly NO Freibetrag)
 */
function simulateEtfOutcome(
  etf: EtfCatalogEntry,
  initialEur: number,
  monthlyEur: number,
  years: number,
) {
  const grossAnnual = Math.max(0.005, etf.ret5yPa / 100);
  const netAnnual = Math.max(0.001, grossAnnual - etf.ter / 100);
  const rMonth = Math.pow(1 + netAnnual, 1 / 12) - 1;
  const rGrossMonth = Math.pow(1 + grossAnnual, 1 / 12) - 1;
  const months = years * 12;

  let valNet = initialEur;
  let valGross = initialEur;
  for (let m = 0; m < months; m++) {
    valNet = (valNet + monthlyEur) * (1 + rMonth);
    valGross = (valGross + monthlyEur) * (1 + rGrossMonth);
  }
  const invested = initialEur + monthlyEur * months;
  const gainBeforeTax = Math.max(0, valNet - invested);
  const effTaxRate = 0.26375 * (1 - etf.teilfreistellungPct / 100);
  const taxEur = gainBeforeTax * effTaxRate;
  const endNetAfterTax = valNet - taxEur;
  const terDragEur = Math.max(0, valGross - valNet);

  return {
    invested,
    endNetAfterTax,
    taxEur,
    terDragEur,
    effTaxRatePct: effTaxRate * 100,
  };
}

interface ETFWorldComparatorProps {
  backendEtfs?: any[];
  onAnalyze: (ticker: string) => void;
}

export default function ETFWorldComparator({
  backendEtfs = [],
  onAnalyze,
}: ETFWorldComparatorProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("Alle");
  const [distFilter, setDistFilter] = useState<"Alle" | "Thesaurierend" | "Ausschüttend">("Alle");
  const [sortBy, setSortBy] = useState<"ter" | "ret5y" | "fundSize" | "usaLow">("ter");
  const [compareTickers, setCompareTickers] = useState<string[]>(["VWCE.DE", "EUNL.DE", "SXR8.DE"]);
  const [initialEur, setInitialEur] = useState<number>(10000);
  const [monthlyEur, setMonthlyEur] = useState<number>(300);
  const [years, setYears] = useState<number>(10);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [portfolioWeights, setPortfolioWeights] = useState<Record<string, number>>({
    "EUNL.DE": 70,
    "IS3N.DE": 30,
  });

  const applyMixPreset = (weights: Record<string, number>) => {
    setPortfolioWeights(weights);
    setCompareTickers(Object.keys(weights).slice(0, 3));
  };

  // Merge live 1w performance from backend /api/discovery/etfs into curated Finanzfluss-grade catalog
  const catalog = useMemo<EtfCatalogEntry[]>(() => {
    const liveMap = new Map<string, any>();
    for (const item of backendEtfs || []) {
      if (item?.ticker) liveMap.set(String(item.ticker).toUpperCase(), item);
    }
    return CURATED_ETFS.map((e) => {
      const live = liveMap.get(e.ticker.toUpperCase());
      return {
        ...e,
        liveChange1w: typeof live?.change === "number" ? live.change : null,
      };
    });
  }, [backendEtfs]);

  const portfolioMixSummary = useMemo(() => {
    const entries = Object.entries(portfolioWeights)
      .map(([tkr, w]) => ({ etf: catalog.find((e) => e.ticker === tkr), w: Math.max(0, Number(w) || 0) }))
      .filter((item): item is { etf: EtfCatalogEntry; w: number } => Boolean(item.etf && item.w > 0));
    const totalW = entries.reduce((acc, item) => acc + item.w, 0) || 1;
    let weightedTer = 0;
    let weightedUsa = 0;
    let weightedRet5y = 0;
    let weightedEndNet = 0;
    const rows = entries.map(({ etf, w }) => {
      const share = w / totalW;
      const pct = Math.round(share * 100);
      const monthlyShare = monthlyEur * share;
      const sim = simulateEtfOutcome(etf, initialEur * share, monthlyShare, years);
      weightedTer += etf.ter * share;
      weightedUsa += etf.usaWeightPct * share;
      weightedRet5y += etf.ret5yPa * share;
      weightedEndNet += sim.endNetAfterTax;
      return { etf, pct, monthlyShare, endNet: sim.endNetAfterTax };
    });
    return { rows, weightedTer, weightedUsa, weightedRet5y, weightedEndNet };
  }, [portfolioWeights, catalog, initialEur, monthlyEur, years]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog
      .filter((e) => {
        if (category !== "Alle" && e.category !== category) return false;
        if (distFilter !== "Alle" && e.distribution !== distFilter) return false;
        if (
          q &&
          !e.ticker.toLowerCase().includes(q) &&
          !e.name.toLowerCase().includes(q) &&
          !e.wkn.toLowerCase().includes(q) &&
          !e.isin.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "ter") return a.ter - b.ter;
        if (sortBy === "ret5y") return b.ret5yPa - a.ret5yPa;
        if (sortBy === "fundSize") return b.fundSizeB - a.fundSizeB;
        return a.usaWeightPct - b.usaWeightPct;
      });
  }, [catalog, query, category, distFilter, sortBy]);

  const comparedEtfs = useMemo(
    () =>
      compareTickers
        .map((t) => catalog.find((e) => e.ticker === t))
        .filter((e): e is EtfCatalogEntry => Boolean(e)),
    [compareTickers, catalog],
  );

  const toggleCompare = (ticker: string) => {
    setCompareTickers((prev) => {
      if (prev.includes(ticker)) return prev.filter((t) => t !== ticker);
      if (prev.length >= 3) return [...prev.slice(1), ticker];
      return [...prev, ticker];
    });
  };

  const copyText = (key: string, val: string) => {
    navigator.clipboard?.writeText(val).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1400);
    }).catch(() => {});
  };

  const minTer = comparedEtfs.length ? Math.min(...comparedEtfs.map((e) => e.ter)) : null;
  const maxRet5y = comparedEtfs.length ? Math.max(...comparedEtfs.map((e) => e.ret5yPa)) : null;
  const maxFundSize = comparedEtfs.length ? Math.max(...comparedEtfs.map((e) => e.fundSizeB)) : null;
  const maxHoldings = comparedEtfs.length ? Math.max(...comparedEtfs.map((e) => e.holdingsCount)) : null;

  return (
    <div className="space-y-6">
      {/* Header & Finanzfluss-Style Preset Duels */}
      <section className="surface-panel rounded-[1.8rem] border border-black/8 p-5 dark:border-white/10 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-300">
              <Scale size={11} />
              ETF-Welt · Finanzfluss-Vergleich &amp; Scalable PRIME+ (0 € Sparplan)
            </div>
            <h2 className="mt-2 text-xl font-black tracking-tight text-slate-900 dark:text-white sm:text-2xl">
              ETFs Seite an Seite vergleichen (TER, TD, 30 % Teilfreistellung &amp; Sparplan-Netto)
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Wähle bis zu 3 ETFs für den direkten Vergleich inkl. WKN-Copy, USA-Klumpen-Check und Netto-Endwert nach 26,375 % AbgSt (ohne Freibetrag).
            </p>
          </div>
        </div>

        {/* Beliebte 1-Klick-Vergleiche */}
        <div className="mt-4 flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
            <Sparkles size={11} /> Beliebte Duelle:
          </span>
          {POPULAR_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => setCompareTickers(preset.tickers)}
              className="rounded-lg border border-black/10 bg-white/80 px-2.5 py-1 text-[11px] font-bold text-slate-700 transition hover:border-emerald-500/40 hover:bg-white dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Direktvergleichs-Tabelle (bis zu 3 ETFs nebeneinander) */}
        {comparedEtfs.length > 0 ? (
          <div className="mt-5 overflow-x-auto rounded-2xl border border-black/8 bg-white/80 dark:border-white/10 dark:bg-black/20">
            {/* Sparplan-Parameter-Leiste */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/8 bg-black/[0.02] px-4 py-2.5 text-xs dark:border-white/10 dark:bg-white/[0.03]">
              <span className="font-extrabold uppercase tracking-[0.14em] text-[10px] text-slate-600 dark:text-slate-300">
                Sparplan- &amp; Steuer-Simulation:
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Start (€)
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={initialEur}
                    onChange={(e) => setInitialEur(Math.max(0, Number(e.target.value) || 0))}
                    className="w-20 rounded-lg border border-black/10 bg-white px-2 py-0.5 font-mono text-xs font-bold text-slate-900 dark:border-white/15 dark:bg-white/10 dark:text-white"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Sparplan/Monat (€)
                  <input
                    type="number"
                    min={0}
                    step={50}
                    value={monthlyEur}
                    onChange={(e) => setMonthlyEur(Math.max(0, Number(e.target.value) || 0))}
                    className="w-20 rounded-lg border border-black/10 bg-white px-2 py-0.5 font-mono text-xs font-bold text-slate-900 dark:border-white/15 dark:bg-white/10 dark:text-white"
                  />
                </label>
                <div className="inline-flex rounded-lg border border-black/10 bg-white p-0.5 dark:border-white/15 dark:bg-white/10">
                  {[5, 10, 20].map((yr) => (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => setYears(yr)}
                      className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-bold ${
                        years === yr
                          ? "bg-slate-900 text-white dark:bg-white dark:text-black"
                          : "text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      {yr}J
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-black/8 dark:border-white/10">
                  <th className="w-44 p-3 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                    Kennzahl
                  </th>
                  {comparedEtfs.map((etf) => (
                    <th key={etf.ticker} className="p-3 align-top">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-xs font-black text-white dark:bg-white dark:text-slate-950">
                              {etf.ticker}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(`wkn-${etf.ticker}`, etf.wkn)}
                              className="inline-flex items-center gap-1 rounded-md border border-black/10 bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600 hover:bg-black/5 dark:border-white/15 dark:bg-white/10 dark:text-slate-200"
                              title={`WKN ${etf.wkn} kopieren`}
                            >
                              {copiedKey === `wkn-${etf.ticker}` ? <Check size={10} /> : <Copy size={10} />}
                              {etf.wkn}
                            </button>
                          </div>
                          <div className="mt-1 line-clamp-2 text-[11px] font-bold text-slate-900 dark:text-white">
                            {etf.name}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleCompare(etf.ticker)}
                          className="rounded-full p-1 text-slate-400 hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
                          title="Aus Vergleich entfernen"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-black/6 dark:divide-white/8">
                {/* TER */}
                <tr>
                  <td className="p-3 font-bold text-slate-600 dark:text-slate-300">
                    Kosten (TER p.a.)
                    <InfoTooltip term="TER" placement="bottom" />
                  </td>
                  {comparedEtfs.map((etf) => (
                    <td key={etf.ticker} className="p-3 font-mono font-black">
                      <span className={etf.ter === minTer ? "text-emerald-700 dark:text-emerald-400" : "text-slate-900 dark:text-white"}>
                        {fmtDe(etf.ter)} %
                      </span>
                      {etf.ter === minTer ? (
                        <span className="ml-1.5 inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-sans text-[9px] font-extrabold text-emerald-700 dark:text-emerald-300">
                          <Award size={9} /> Günstigste
                        </span>
                      ) : null}
                    </td>
                  ))}
                </tr>

                {/* Tracking Difference */}
                <tr>
                  <td className="p-3 font-bold text-slate-600 dark:text-slate-300">
                    Tracking-Differenz (TD)
                    <InfoTooltip term="TD" placement="bottom" />
                  </td>
                  {comparedEtfs.map((etf) => (
                    <td key={etf.ticker} className="p-3 font-mono font-bold">
                      <span className={etf.trackingDiff <= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-slate-700 dark:text-slate-300"}>
                        {etf.trackingDiff > 0 ? `+${fmtDe(etf.trackingDiff)}` : fmtDe(etf.trackingDiff)} %
                      </span>
                      <span className="ml-1 font-sans text-[10px] font-normal text-slate-400">
                        {etf.trackingDiff < 0 ? "(schlägt Index)" : ""}
                      </span>
                    </td>
                  ))}
                </tr>

                {/* Performance 1J / 3J / 5J */}
                <tr>
                  <td className="p-3 font-bold text-slate-600 dark:text-slate-300">Rendite (1J / 3J / 5J p.a.)</td>
                  {comparedEtfs.map((etf) => {
                    const y1 = 100 * (1 + etf.ret5yPa / 100);
                    const y2 = y1 * (1 + etf.ret5yPa / 100);
                    const y3 = y2 * (1 + etf.ret3yPa / 100);
                    const y4 = y3 * (1 + etf.ret3yPa / 100);
                    const y5 = y4 * (1 + etf.ret1y / 100);
                    return (
                      <td key={etf.ticker} className="p-3 font-mono">
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-black text-slate-900 dark:text-white">
                            5J: <span className={etf.ret5yPa === maxRet5y ? "text-emerald-700 dark:text-emerald-400" : ""}>+{fmtDe(etf.ret5yPa, 1)} % p.a.</span>
                            {etf.ret5yPa === maxRet5y ? (
                              <span className="ml-1.5 inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-sans text-[9px] font-extrabold text-emerald-700 dark:text-emerald-300">
                                <Award size={9} /> Top 5J
                              </span>
                            ) : null}
                          </div>
                          <MiniSparkline
                            values={[100, y1, y2, y3, y4, y5]}
                            positive={etf.ret5yPa >= 0}
                            width={56}
                            height={20}
                          />
                        </div>
                        <MetricBar
                          value={Math.max(0, etf.ret5yPa)}
                          max={Math.max(25, maxRet5y || 25)}
                          colorClass={etf.ret5yPa === maxRet5y ? "bg-emerald-500" : "bg-blue-500"}
                        />
                        <div className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                          1J: +{fmtDe(etf.ret1y, 1)} % · 3J: +{fmtDe(etf.ret3yPa, 1)} % p.a.
                        </div>
                      </td>
                    );
                  })}
                </tr>

                {/* Risiko / Max Drawdown */}
                <tr>
                  <td className="p-3 font-bold text-slate-600 dark:text-slate-300">
                    Max. Drawdown (5J)
                    <InfoTooltip term="DRAWDOWN" />
                  </td>
                  {comparedEtfs.map((etf) => (
                    <td key={etf.ticker} className="p-3 font-mono font-bold text-rose-700 dark:text-rose-400">
                      {fmtDe(etf.maxDrawdownPct, 1)} %
                    </td>
                  ))}
                </tr>

                {/* Fondsvolumen & Replikation */}
                <tr>
                  <td className="p-3 font-bold text-slate-600 dark:text-slate-300">Volumen &amp; Replikation</td>
                  {comparedEtfs.map((etf) => (
                    <td key={etf.ticker} className="p-3">
                      <div className="font-mono font-bold text-slate-900 dark:text-white">
                        {fmtDe(etf.fundSizeB, 1)} Mrd. €
                        {etf.fundSizeB === maxFundSize ? (
                          <span className="ml-1.5 rounded-full bg-indigo-500/15 px-1.5 py-0.5 font-sans text-[9px] font-extrabold text-indigo-700 dark:text-indigo-300">
                            Größter
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        {etf.distribution} · {etf.replication}
                      </div>
                    </td>
                  ))}
                </tr>

                {/* USA Klumpen & Streuung */}
                <tr>
                  <td className="p-3 font-bold text-slate-600 dark:text-slate-300">USA-Anteil &amp; Streuung</td>
                  {comparedEtfs.map((etf) => (
                    <td key={etf.ticker} className="p-3">
                      <div className="flex items-center justify-between font-mono text-[11px] font-bold">
                        <span>USA {etf.usaWeightPct} %</span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {etf.holdingsCount.toLocaleString("de-DE")} Pos.
                          {etf.holdingsCount === maxHoldings ? " ★" : ""}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                        <div
                          className={`h-full rounded-full ${
                            etf.usaWeightPct >= 75 ? "bg-amber-500" : "bg-emerald-500"
                          }`}
                          style={{ width: `${Math.min(100, etf.usaWeightPct)}%` }}
                        />
                      </div>
                      <div className="mt-1 truncate text-[10px] text-slate-500 dark:text-slate-400">
                        Top 3: {etf.topHoldings.join(", ")}
                      </div>
                    </td>
                  ))}
                </tr>

                {/* Deutsche Steuer (§20 InvStG) */}
                <tr>
                  <td className="p-3 font-bold text-slate-600 dark:text-slate-300">
                    Steuer (DE · ohne Freibetrag)
                    <InfoTooltip term="TEILFREISTELLUNG" />
                  </td>
                  {comparedEtfs.map((etf) => (
                    <td key={etf.ticker} className="p-3 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      {etf.taxNote}
                    </td>
                  ))}
                </tr>

                {/* Simulation Endwert Netto nach Steuer */}
                <tr className="bg-emerald-500/[0.05] dark:bg-emerald-500/[0.07]">
                  <td className="p-3 font-black text-emerald-900 dark:text-emerald-200">
                    Endwert ({years}J Netto n. Steuer)
                  </td>
                  {comparedEtfs.map((etf) => {
                    const sim = simulateEtfOutcome(etf, initialEur, monthlyEur, years);
                    return (
                      <td key={etf.ticker} className="p-3 font-mono">
                        <div className="text-sm font-black text-emerald-800 dark:text-emerald-300">
                          {fmtEur(sim.endNetAfterTax)}
                        </div>
                        <div className="text-[10px] text-slate-600 dark:text-slate-300">
                          Einzahlung {fmtEur(sim.invested)} · TER-Kosten -{fmtEur(sim.terDragEur)} · Steuer -{fmtEur(sim.taxEur)}
                        </div>
                      </td>
                    );
                  })}
                </tr>

                {/* Action Row */}
                <tr>
                  <td className="p-3 font-bold text-slate-500">Aktion</td>
                  {comparedEtfs.map((etf) => (
                    <td key={etf.ticker} className="p-3">
                      <button
                        type="button"
                        onClick={() => onAnalyze(etf.ticker)}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-[11px] font-bold text-white transition hover:bg-black dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
                      >
                        <span>Chart &amp; Order-Ticket</span>
                        <ArrowUpRight size={13} />
                      </button>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      {/* ETF-Portfolio-Baukasten (wie Finanzfluss 70/30 & Core-Satellite Mischer) */}
      <section className="surface-panel rounded-[1.8rem] border border-black/8 p-5 dark:border-white/10 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-indigo-700 dark:text-indigo-300">
              ETF-Portfolio-Baukasten (Finanzfluss-Mischer)
            </div>
            <h3 className="mt-1 text-base font-black text-slate-900 dark:text-white sm:text-lg">
              Dein Wunsch-Portfolio live mischen &amp; Scalable PRIME+ Sparplan berechnen
            </h3>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => applyMixPreset({ "EUNL.DE": 70, "IS3N.DE": 30 })}
              className="rounded-lg border border-black/10 bg-white/80 px-2.5 py-1 text-[10px] font-bold text-slate-700 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-200"
            >
              70/30 Welt + EM
            </button>
            <button
              type="button"
              onClick={() => applyMixPreset({ "VWCE.DE": 70, "SXRV.DE": 20, "EWG2.DE": 10 })}
              className="rounded-lg border border-black/10 bg-white/80 px-2.5 py-1 text-[10px] font-bold text-slate-700 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-200"
            >
              Core-Satellite 70/20/10
            </button>
            <button
              type="button"
              onClick={() => applyMixPreset({ "VWCE.DE": 60, "DBX0AN.DE": 25, "EWG2.DE": 15 })}
              className="rounded-lg border border-black/10 bg-white/80 px-2.5 py-1 text-[10px] font-bold text-slate-700 hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-200"
            >
              Defensiv 60/25/15
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
          <div className="space-y-2.5">
            {portfolioMixSummary.rows.map(({ etf, pct, monthlyShare }) => (
              <div
                key={`mix-${etf.ticker}`}
                className="rounded-xl border border-black/8 bg-white/75 px-3.5 py-2.5 dark:border-white/10 dark:bg-white/[0.04]"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 truncate font-bold text-slate-900 dark:text-white">
                    <span className="mr-1.5 font-mono text-indigo-700 dark:text-indigo-300">{etf.ticker}</span>
                    {etf.name}
                  </div>
                  <span className="shrink-0 font-mono text-xs font-black text-slate-900 dark:text-white">
                    {pct} % ({fmtEur(monthlyShare)}/Mt.)
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={90}
                  step={5}
                  value={portfolioWeights[etf.ticker] ?? pct}
                  onChange={(e) =>
                    setPortfolioWeights((prev) => ({
                      ...prev,
                      [etf.ticker]: Number(e.target.value),
                    }))
                  }
                  className="mt-1.5 w-full accent-emerald-600"
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-black/8 bg-white/80 p-3 dark:border-white/10 dark:bg-black/25">
              <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500">Gesamt-TER</div>
              <div className="mt-1 font-mono text-base font-black text-emerald-700 dark:text-emerald-400">
                {fmtDe(portfolioMixSummary.weightedTer)} % p.a.
              </div>
            </div>
            <div className="rounded-xl border border-black/8 bg-white/80 p-3 dark:border-white/10 dark:bg-black/25">
              <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500">USA-Anteil Mix</div>
              <div className="mt-1 font-mono text-base font-black text-slate-900 dark:text-white">
                {Math.round(portfolioMixSummary.weightedUsa)} %
              </div>
            </div>
            <div className="rounded-xl border border-black/8 bg-white/80 p-3 dark:border-white/10 dark:bg-black/25">
              <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500">Ø 5J Rendite</div>
              <div className="mt-1 font-mono text-base font-black text-slate-900 dark:text-white">
                +{fmtDe(portfolioMixSummary.weightedRet5y, 1)} % p.a.
              </div>
            </div>
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 dark:border-emerald-500/30">
              <div className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-emerald-800 dark:text-emerald-300">
                {years}J Netto (n. Steuer)
              </div>
              <div className="mt-1 font-mono text-base font-black text-emerald-800 dark:text-emerald-300">
                {fmtEur(portfolioMixSummary.weightedEndNet)}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Filterbarer ETF-Katalog (wie Finanzfluss ETF-Suche) */}
      <section className="surface-panel rounded-[1.8rem] border border-black/8 p-5 dark:border-white/10 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ETF suchen nach Name, Ticker, WKN (z. B. A2PKXG) oder ISIN..."
              className="w-full rounded-xl border border-black/10 bg-white/85 py-2 pl-9 pr-3 text-xs font-medium text-slate-900 outline-none focus:border-slate-900 dark:border-white/15 dark:bg-white/5 dark:text-white dark:focus:border-white/40"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={distFilter}
              onChange={(e) => setDistFilter(e.target.value as any)}
              className="rounded-xl border border-black/10 bg-white/85 px-3 py-2 text-xs font-bold text-slate-700 dark:border-white/15 dark:bg-white/10 dark:text-white"
            >
              <option value="Alle">Alle Ausschüttungen</option>
              <option value="Thesaurierend">Thesaurierend</option>
              <option value="Ausschüttend">Ausschüttend</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="rounded-xl border border-black/10 bg-white/85 px-3 py-2 text-xs font-bold text-slate-700 dark:border-white/15 dark:bg-white/10 dark:text-white"
            >
              <option value="ter">Sortierung: Günstigste TER</option>
              <option value="ret5y">Sortierung: Höchste 5J-Rendite</option>
              <option value="fundSize">Sortierung: Größtes Volumen</option>
              <option value="usaLow">Sortierung: Wenigster USA-Anteil</option>
            </select>
          </div>
        </div>

        {/* Kategorie-Pills */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`rounded-full px-3 py-1 text-[11px] font-bold transition ${
                category === cat
                  ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                  : "border border-black/10 bg-white/75 text-slate-600 hover:bg-white dark:border-white/12 dark:bg-white/5 dark:text-slate-300"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {/* Kompakte ETF-Karten */}
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((etf) => {
            const isCompared = compareTickers.includes(etf.ticker);
            return (
              <div
                key={etf.ticker}
                className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                  isCompared
                    ? "border-emerald-500/45 bg-emerald-500/[0.06] dark:bg-emerald-500/[0.08]"
                    : "border-black/8 bg-white/75 hover:border-black/20 dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-white/25"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] font-black text-white dark:bg-white dark:text-slate-950">
                          {etf.ticker}
                        </span>
                        <span className="rounded-md border border-black/10 bg-white/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600 dark:border-white/15 dark:bg-white/10 dark:text-slate-300">
                          {etf.wkn}
                        </span>
                        <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[9px] font-bold text-slate-600 dark:bg-white/10 dark:text-slate-300">
                          {etf.category}
                        </span>
                      </div>
                      <h3 className="mt-1.5 line-clamp-2 text-xs font-extrabold text-slate-900 dark:text-white">
                        {etf.name}
                      </h3>
                    </div>
                    {etf.scalablePrime ? (
                      <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[9px] font-extrabold text-emerald-700 dark:text-emerald-300">
                        PRIME+ 0€
                      </span>
                    ) : null}
                  </div>

                  <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-black/6 bg-black/[0.02] p-2.5 text-center font-mono dark:border-white/8 dark:bg-black/20">
                    <div>
                      <div className="font-sans text-[9px] font-bold uppercase text-slate-500">TER</div>
                      <div className="text-xs font-black text-emerald-700 dark:text-emerald-400">
                        {fmtDe(etf.ter)} %
                      </div>
                    </div>
                    <div>
                      <div className="font-sans text-[9px] font-bold uppercase text-slate-500">5J p.a.</div>
                      <div className="text-xs font-black text-slate-900 dark:text-white">
                        +{fmtDe(etf.ret5yPa, 1)} %
                      </div>
                    </div>
                    <div>
                      <div className="font-sans text-[9px] font-bold uppercase text-slate-500">Volumen</div>
                      <div className="text-xs font-black text-slate-900 dark:text-white">
                        {fmtDe(etf.fundSizeB, 1)} Mrd
                      </div>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                    <span>{etf.distribution} · USA {etf.usaWeightPct} %</span>
                    <span>{etf.holdingsCount.toLocaleString("de-DE")} Pos.</span>
                  </div>
                </div>

                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleCompare(etf.ticker)}
                    className={`flex-1 rounded-xl border px-2.5 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.1em] transition ${
                      isCompared
                        ? "border-emerald-500 bg-emerald-600 text-white"
                        : "border-black/10 bg-white text-slate-700 hover:bg-black/5 dark:border-white/15 dark:bg-white/10 dark:text-slate-200"
                    }`}
                  >
                    {isCompared ? "✓ Im Vergleich" : "+ Vergleichen"}
                  </button>
                  <button
                    type="button"
                    onClick={() => onAnalyze(etf.ticker)}
                    className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.1em] text-white hover:bg-black dark:bg-white dark:text-slate-950"
                  >
                    Analyse <ArrowUpRight size={11} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
