import React, { useState, useEffect } from 'react';
import {
  TrendingUp,
  Coins,
  ShieldCheck,
  RotateCcw,
  AlertTriangle,
  Layers,
  ChevronRight,
} from 'lucide-react';
import { useCurrency } from '../context/CurrencyContext';

export interface CoveredCallScenario {
  scenario: string;
  badge: string;
  color: 'emerald' | 'cyan' | 'amber';
  ideal_for: string;
  strike: number;
  premium_per_share: number;
  total_premium_eur: number;
  annualized_yield_pct: number;
  downside_buffer_pct: number;
  max_total_return_pct: number;
  pop_pct: number;
  delta: number;
  daily_theta: number;
  break_even: number;
}

export interface CashSecuredPutScenario {
  scenario: string;
  badge: string;
  color: 'emerald' | 'cyan' | 'amber';
  ideal_for: string;
  strike: number;
  premium_per_share: number;
  total_premium_eur: number;
  capital_required_eur: number;
  return_on_capital_pct: number;
  net_entry_price: number;
  discount_to_market_pct: number;
  pop_pct: number;
  delta: number;
  daily_theta: number;
}

export interface StockOptionsData {
  ticker: string;
  currency?: string;
  current_price: number;
  shares_analyzed: number;
  contracts_count: number;
  dte: number;
  implied_volatility_pct: number;
  risk_free_rate_pct: number;
  covered_calls: CoveredCallScenario[];
  cash_secured_puts: CashSecuredPutScenario[];
}

export interface PortfolioPositionOption {
  ticker: string;
  name: string;
  shares: number;
  current_price: number;
  position_value: number;
  is_full_lot: boolean;
  contracts: number;
  strike: number;
  premium_per_share: number;
  estimated_monthly_income_eur: number;
  annualized_yield_pct: number;
  pop_pct: number;
  downside_buffer_pct: number;
  iv_pct: number;
}

export interface PortfolioOptionsData {
  dte: number;
  total_monthly_cashflow_eur: number;
  total_annual_cashflow_eur: number;
  total_covered_value_eur: number;
  full_lots_count: number;
  positions: PortfolioPositionOption[];
  summary_headline: string;
  portfolio_id?: string;
  portfolio_name?: string;
}

interface OptionsIncomeScannerProps {
  ticker?: string;
  currentPrice?: number;
  currency?: string;
  defaultIvPct?: number;
  portfolioId?: string;
  onAnalyzeStock?: (ticker: string) => void;
}

function getScenarioBadgeTone(color: 'emerald' | 'cyan' | 'amber'): string {
  if (color === 'emerald') {
    return 'border border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300';
  }
  if (color === 'cyan') {
    return 'border border-sky-500/25 bg-sky-500/10 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-300';
  }
  return 'border border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300';
}

export default function OptionsIncomeScanner({
  ticker,
  currentPrice,
  currency = 'USD',
  defaultIvPct,
  portfolioId,
  onAnalyzeStock,
}: OptionsIncomeScannerProps) {
  const { formatPrice } = useCurrency();
  const isSingleStock = Boolean(ticker);

  const normalizedDefaultIv =
    typeof defaultIvPct === 'number' && Number.isFinite(defaultIvPct) && defaultIvPct >= 10 && defaultIvPct <= 150
      ? Math.round(defaultIvPct)
      : null;

  // Single Stock State
  const [stockData, setStockData] = useState<StockOptionsData | null>(null);
  const [activeStrategy, setActiveStrategy] = useState<'cc' | 'csp'>('cc');
  const [dte, setDte] = useState<number>(30);
  const [shares, setShares] = useState<number>(100);
  const [ivPct, setIvPct] = useState<number | null>(normalizedDefaultIv);

  // Portfolio State
  const [portfolioData, setPortfolioData] = useState<PortfolioOptionsData | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Fetch Single Stock Options Suite
  const fetchSingleStock = async (
    curDte: number = dte,
    curShares: number = shares,
    curIvPct: number | null = ivPct,
  ) => {
    if (!ticker) return;
    try {
      setLoading(true);
      setError(null);
      const priceParam =
        typeof currentPrice === 'number' && Number.isFinite(currentPrice) && currentPrice > 0
          ? `&current_price=${encodeURIComponent(currentPrice.toFixed(4))}`
          : '';
      const ivParam =
        typeof curIvPct === 'number' && Number.isFinite(curIvPct) && curIvPct >= 5
          ? `&custom_iv=${encodeURIComponent((curIvPct / 100).toFixed(3))}`
          : '';
      const res = await fetch(`/api/options/${ticker}?dte=${curDte}&shares=${curShares}${priceParam}${ivParam}`);
      if (!res.ok) throw new Error('Fehler beim Abruf der Optionsdaten');
      const json = await res.json();
      setStockData(json);
      if (curIvPct === null && typeof json?.implied_volatility_pct === 'number') {
        setIvPct(Math.round(json.implied_volatility_pct));
      }
    } catch (err: any) {
      setError(err.message || 'Verbindung fehlgeschlagen');
    } finally {
      setLoading(false);
    }
  };

  // Fetch Portfolio Options Income
  const fetchPortfolioOptions = async (curDte: number = dte) => {
    if (!portfolioId) return;
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(`/api/portfolio/${portfolioId}/options-income?dte=${curDte}`);
      if (!res.ok) throw new Error('Fehler beim Abruf der Portfolio-Optionsdaten');
      const json = await res.json();
      setPortfolioData(json);
    } catch (err: any) {
      setError(err.message || 'Verbindung fehlgeschlagen');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isSingleStock) {
      setIvPct(normalizedDefaultIv);
      fetchSingleStock(dte, shares, normalizedDefaultIv);
    } else if (portfolioId) {
      fetchPortfolioOptions(dte);
    }
  }, [ticker, portfolioId, currentPrice, normalizedDefaultIv]);

  if (loading && !stockData && !portfolioData) {
    return (
      <section className="surface-panel rounded-[2rem] p-8 sm:p-10">
        <div className="flex flex-col items-center justify-center text-center">
          <div className="mb-4 h-10 w-10 animate-spin rounded-full border-4 border-amber-500 border-t-transparent" />
          <p className="animate-pulse text-sm font-medium text-slate-600 dark:text-neutral-300">
            Berechne Black-Scholes Optionsprämien, Greeks &amp; Cashflow-Potenzial...
          </p>
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="surface-panel rounded-[2rem] border border-rose-500/25 p-8 text-center">
        <AlertTriangle className="mx-auto mb-3 h-10 w-10 text-rose-500" />
        <h3 className="mb-1 text-lg font-bold text-slate-900 dark:text-white">Optionsanalyse fehlgeschlagen</h3>
        <p className="mb-4 text-sm text-slate-600 dark:text-neutral-400">{error}</p>
        <button
          onClick={() => (isSingleStock ? fetchSingleStock() : fetchPortfolioOptions())}
          className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-500"
        >
          Erneut versuchen
        </button>
      </section>
    );
  }

  // --- RENDERING 1: SINGLE STOCK MODE ---
  if (isSingleStock && stockData) {
    const sourceCurrency = stockData.currency || currency || 'USD';

    return (
      <section className="surface-panel rounded-[2rem] p-5 sm:p-7">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <Coins className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500 dark:text-neutral-400">
                  Stillhalter-Cashflow
                </span>
                <span className="rounded-full border border-sky-500/20 bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                  Black-Scholes-Merton Modell
                </span>
              </div>
              <h3 className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
                Options- &amp; Stillhalter-Rechner ({stockData.ticker})
              </h3>
              <p className="mt-1 text-sm text-slate-600 dark:text-neutral-400">
                Aktueller Kurs:{' '}
                <strong className="font-mono font-bold text-slate-900 dark:text-white">
                  {formatPrice(stockData.current_price, undefined, sourceCurrency)}
                </strong>{' '}
                &bull; Implizite Volatilität:{' '}
                <strong className="font-mono font-bold text-amber-600 dark:text-amber-400">
                  {stockData.implied_volatility_pct}%
                </strong>
              </p>
            </div>
          </div>

          <button
            onClick={() => fetchSingleStock(dte, shares)}
            disabled={loading}
            className="rounded-xl border border-slate-200 p-2.5 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white"
            title="Aktualisieren"
          >
            <RotateCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Strategy Tabs */}
        <div className="mt-6 grid grid-cols-1 gap-2 rounded-2xl bg-slate-100 p-1.5 sm:grid-cols-2 dark:bg-neutral-800/80">
          <button
            onClick={() => setActiveStrategy('cc')}
            className={`flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition-all sm:text-sm ${
              activeStrategy === 'cc'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-neutral-700 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-neutral-400 dark:hover:text-white'
            }`}
          >
            <TrendingUp className="h-4 w-4 text-amber-500" />
            <span>Covered Call (&bdquo;Aktien vermieten&ldquo; &bull; Zusatzrendite)</span>
          </button>
          <button
            onClick={() => setActiveStrategy('csp')}
            className={`flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition-all sm:text-sm ${
              activeStrategy === 'csp'
                ? 'bg-white text-slate-900 shadow-sm dark:bg-neutral-700 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-neutral-400 dark:hover:text-white'
            }`}
          >
            <ShieldCheck className="h-4 w-4 text-sky-500" />
            <span>Cash-Secured Put (&bdquo;Rabatt-Kauf mit Prämie&ldquo;)</span>
          </button>
        </div>

        {/* Interactive Parameter Sliders */}
        <div className="mt-5 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-5 dark:border-neutral-800 dark:bg-neutral-900/40">
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
            <div>
              <div className="mb-1 flex justify-between text-xs font-semibold">
                <span className="text-slate-700 dark:text-neutral-300">Restlaufzeit (DTE):</span>
                <span className="font-mono font-bold text-amber-600 dark:text-amber-400">{dte} Tage</span>
              </div>
              <input
                type="range"
                min="7"
                max="90"
                step="7"
                value={dte}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setDte(val);
                  fetchSingleStock(val, shares, ivPct);
                }}
                className="w-full accent-amber-500"
              />
              <div className="mt-1 flex justify-between text-[10px] text-slate-500 dark:text-neutral-400">
                <span>1 Woche</span>
                <span>30 Tage</span>
                <span>60 Tage</span>
                <span>90 Tage</span>
              </div>
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs font-semibold">
                <span className="text-slate-700 dark:text-neutral-300">Anzahl gehaltener Aktien:</span>
                <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                  {shares} Stk. ({stockData.contracts_count}{' '}
                  {stockData.contracts_count === 1 ? 'Kontrakt' : 'Kontrakte'})
                </span>
              </div>
              <input
                type="range"
                min="100"
                max="1000"
                step="100"
                value={shares}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setShares(val);
                  fetchSingleStock(dte, val, ivPct);
                }}
                className="w-full accent-sky-500"
              />
              <div className="mt-1 flex justify-between text-[10px] text-slate-500 dark:text-neutral-400">
                <span>100 (1 Kontr.)</span>
                <span>300</span>
                <span>500</span>
                <span>1.000</span>
              </div>
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs font-semibold">
                <span className="text-slate-700 dark:text-neutral-300">Implizite Volatilität (IV):</span>
                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                  {ivPct ?? Math.round(stockData.implied_volatility_pct)}%
                </span>
              </div>
              <input
                type="range"
                min="10"
                max="100"
                step="2"
                value={Math.min(100, Math.max(10, ivPct ?? Math.round(stockData.implied_volatility_pct)))}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setIvPct(val);
                  fetchSingleStock(dte, shares, val);
                }}
                className="w-full accent-emerald-500"
              />
              <div className="mt-1 flex justify-between text-[10px] text-slate-500 dark:text-neutral-400">
                <span>10% (Ruhig)</span>
                <span>35%</span>
                <span>65%</span>
                <span>100% (Earnings)</span>
              </div>
            </div>
          </div>
        </div>

        {/* 3 Strategy Scenario Cards */}
        {activeStrategy === 'cc' ? (
          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
            {stockData.covered_calls.map((cc) => (
              <div
                key={cc.scenario}
                className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-slate-50/70 p-5 transition-colors hover:border-slate-300 dark:border-neutral-800 dark:bg-neutral-800/40 dark:hover:border-neutral-700"
              >
                <div>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <span className="text-base font-extrabold text-slate-900 dark:text-white">{cc.scenario}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${getScenarioBadgeTone(cc.color)}`}>
                      {cc.badge}
                    </span>
                  </div>

                  <p className="mb-4 text-xs leading-relaxed text-slate-600 dark:text-neutral-400">{cc.ideal_for}</p>

                  <div className="space-y-2 border-y border-slate-200/80 py-3 text-xs dark:border-neutral-700/80">
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-600 dark:text-neutral-400">Ausübungskurs (Strike):</span>
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                        {formatPrice(cc.strike, undefined, sourceCurrency)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-600 dark:text-neutral-400">Prämie pro Aktie:</span>
                      <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                        +{formatPrice(cc.premium_per_share, undefined, sourceCurrency)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-600 dark:text-neutral-400">Sofort-Cashflow ({shares} Stk.):</span>
                      <span className="font-mono text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
                        +{formatPrice(cc.total_premium_eur, undefined, sourceCurrency)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-600 dark:text-neutral-400">Annualisierte Zusatzrendite:</span>
                      <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                        +{cc.annualized_yield_pct.toFixed(1)} % p.a.
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-600 dark:text-neutral-400">Downside-Puffer:</span>
                      <span className="font-mono font-semibold text-slate-700 dark:text-neutral-200">
                        -{cc.downside_buffer_pct.toFixed(1)} %
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5 text-slate-600 dark:text-neutral-400">
                    <ShieldCheck className="h-4 w-4 text-emerald-500" />
                    <span>Chance, Aktie zu behalten:</span>
                  </div>
                  <span className="font-mono font-extrabold text-emerald-600 dark:text-emerald-400">{cc.pop_pct}%</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
            {stockData.cash_secured_puts.map((csp) => (
              <div
                key={csp.scenario}
                className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-slate-50/70 p-5 transition-colors hover:border-slate-300 dark:border-neutral-800 dark:bg-neutral-800/40 dark:hover:border-neutral-700"
              >
                <div>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <span className="text-base font-extrabold text-slate-900 dark:text-white">{csp.scenario}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${getScenarioBadgeTone(csp.color)}`}>
                      {csp.badge}
                    </span>
                  </div>

                  <p className="mb-4 text-xs leading-relaxed text-slate-600 dark:text-neutral-400">{csp.ideal_for}</p>

                  <div className="space-y-2 border-y border-slate-200/80 py-3 text-xs dark:border-neutral-700/80">
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-600 dark:text-neutral-400">Kauflimit (Put-Strike):</span>
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                        {formatPrice(csp.strike, undefined, sourceCurrency)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-600 dark:text-neutral-400">Effektiver Kaufpreis:</span>
                      <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        {formatPrice(csp.net_entry_price, undefined, sourceCurrency)} (-{csp.discount_to_market_pct}%)
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-600 dark:text-neutral-400">Vereinnahmte Prämie:</span>
                      <span className="font-mono text-sm font-extrabold text-amber-600 dark:text-amber-400">
                        +{formatPrice(csp.total_premium_eur, undefined, sourceCurrency)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-600 dark:text-neutral-400">Rendite auf Cash-Puffer:</span>
                      <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                        +{csp.return_on_capital_pct.toFixed(1)} % p.a.
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-600 dark:text-neutral-400">Hinterlegtes Barkapital:</span>
                      <span className="font-mono font-semibold text-slate-700 dark:text-neutral-200">
                        {formatPrice(csp.capital_required_eur, undefined, sourceCurrency)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5 text-slate-600 dark:text-neutral-400">
                    <Coins className="h-4 w-4 text-sky-500" />
                    <span>Chance, Prämie ohne Kauf zu behalten:</span>
                  </div>
                  <span className="font-mono font-extrabold text-sky-600 dark:text-sky-400">{csp.pop_pct}%</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  }

  // --- RENDERING 2: PORTFOLIO MODE ---
  if (!isSingleStock && portfolioData) {
    const portfolioSourceCurrency = currency || 'USD';

    return (
      <section className="surface-panel space-y-6 rounded-[2rem] p-5 sm:p-7">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <Coins className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500 dark:text-neutral-400">
                  Portfolio Stillhalter-Scanner
                </span>
                <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  Monatlicher Cashflow
                </span>
              </div>
              <h2 className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
                Covered-Call Cashflow-Radar
              </h2>
              <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-neutral-400">
                {portfolioData.full_lots_count > 0
                  ? `Aktives Prämien-Potenzial: ${formatPrice(portfolioData.total_monthly_cashflow_eur, undefined, portfolioSourceCurrency)}/Monat (${formatPrice(portfolioData.total_annual_cashflow_eur, undefined, portfolioSourceCurrency)}/Jahr) mit ${portfolioData.full_lots_count} handelbaren 100er-Positionen.`
                  : portfolioData.summary_headline}
              </p>
            </div>
          </div>

          <button
            onClick={() => fetchPortfolioOptions(dte)}
            disabled={loading}
            className="rounded-xl border border-slate-200 p-2.5 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white"
            title="Aktualisieren"
          >
            <RotateCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Top KPIs Row */}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-neutral-800 dark:bg-neutral-800/40">
            <p className="text-xs font-semibold text-slate-500 dark:text-neutral-400">Monatlicher Cashflow</p>
            <p className="mt-1 text-xl font-extrabold text-emerald-600 dark:text-emerald-400">
              +{formatPrice(portfolioData.total_monthly_cashflow_eur, undefined, portfolioSourceCurrency)}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-neutral-400">aus vollen 100er-Positionen</p>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-neutral-800 dark:bg-neutral-800/40">
            <p className="text-xs font-semibold text-slate-500 dark:text-neutral-400">Jährlicher Cashflow</p>
            <p className="mt-1 text-xl font-extrabold text-amber-600 dark:text-amber-400">
              +{formatPrice(portfolioData.total_annual_cashflow_eur, undefined, portfolioSourceCurrency)}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-neutral-400">p.a. Zusatzertrag</p>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-neutral-800 dark:bg-neutral-800/40">
            <p className="text-xs font-semibold text-slate-500 dark:text-neutral-400">100er-Positionen</p>
            <p className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">
              {portfolioData.full_lots_count} / {portfolioData.positions.length}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-neutral-400">sofort kontraktfähig</p>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-neutral-800 dark:bg-neutral-800/40">
            <p className="text-xs font-semibold text-slate-500 dark:text-neutral-400">Standard-Laufzeit</p>
            <p className="mt-1 text-xl font-extrabold text-sky-600 dark:text-sky-400">{portfolioData.dte} Tage</p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-neutral-400">monatlicher Rollzyklus</p>
          </div>
        </div>

        {/* Positions Table */}
        <div className="rounded-2xl border border-slate-200/80 bg-slate-50/50 p-5 dark:border-neutral-800 dark:bg-neutral-900/40">
          <h3 className="mb-1 flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
            <Layers className="h-5 w-5 text-amber-500" />
            Covered-Call Potenzial nach Positionen (Ausgewogenes Szenario)
          </h3>
          <p className="mb-4 text-xs text-slate-500 dark:text-neutral-400">
            Berechnet auf Basis des aktuellen Marktkurses und der historischen impliziten Volatilität.
          </p>

          <div className="space-y-3">
            {portfolioData.positions.map((pos) => (
              <div
                key={pos.ticker}
                className={`flex flex-col justify-between gap-4 rounded-xl border p-4 transition lg:flex-row lg:items-center ${
                  pos.is_full_lot
                    ? 'border-slate-200 bg-white/80 hover:border-slate-300 dark:border-neutral-800 dark:bg-neutral-800/50 dark:hover:border-neutral-700'
                    : 'border-slate-200/60 bg-white/40 opacity-80 dark:border-neutral-800/60 dark:bg-neutral-800/25'
                }`}
              >
                <div className="min-w-[180px] space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-slate-900 dark:text-white">{pos.ticker}</span>
                    <span className="max-w-[140px] truncate text-xs text-slate-500 dark:text-neutral-400">
                      ({pos.name})
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        pos.is_full_lot
                          ? 'border border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/30 dark:text-emerald-300'
                          : 'bg-slate-200/80 text-slate-600 dark:bg-neutral-700 dark:text-neutral-300'
                      }`}
                    >
                      {pos.is_full_lot ? `${pos.contracts} Kontrakt(e)` : `${pos.shares} Stk.`}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-neutral-400">
                    Kurs: {formatPrice(pos.current_price, undefined, portfolioSourceCurrency)} &bull; Depotwert:{' '}
                    {formatPrice(pos.position_value, undefined, portfolioSourceCurrency)}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-4 text-xs sm:grid-cols-4">
                  <div>
                    <span className="block text-[10px] text-slate-500 dark:text-neutral-400">Empfohlener Strike</span>
                    <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                      {formatPrice(pos.strike, undefined, portfolioSourceCurrency)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500 dark:text-neutral-400">Prämie / Aktie</span>
                    <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                      +{formatPrice(pos.premium_per_share, undefined, portfolioSourceCurrency)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500 dark:text-neutral-400">Monats-Ertrag</span>
                    <span
                      className={`font-mono text-sm font-extrabold ${
                        pos.is_full_lot
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-neutral-400'
                      }`}
                    >
                      +{formatPrice(pos.estimated_monthly_income_eur, undefined, portfolioSourceCurrency)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500 dark:text-neutral-400">Zusatzrendite p.a.</span>
                    <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                      +{pos.annualized_yield_pct.toFixed(1)}%
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {onAnalyzeStock && (
                    <button
                      onClick={() => onAnalyzeStock(pos.ticker)}
                      className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700 dark:hover:text-white"
                    >
                      Rechner öffnen
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  }

  return null;
}
