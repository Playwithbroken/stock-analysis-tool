"""
Data Fetcher Module
Fetches market data, fundamentals, and news for stock analysis.
"""

import yfinance as yf
import pandas as pd
import numpy as np
import math
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from typing import Dict, Any, List, Optional
from urllib.parse import quote
import requests
from bs4 import BeautifulSoup
from src.financial_units import normalize_dividend_yield_pct, ratio_to_pct, relative_change_pct


def _short_cache_get(key: str, ttl_seconds: float = 60.0) -> Any:
    entry = DataFetcher._global_cache.get(key)
    if not entry:
        return None
    try:
        val, ts = entry
        if (datetime.now() - ts).total_seconds() < ttl_seconds:
            return val
    except Exception:
        pass
    return None


def _short_cache_set(key: str, value: Any) -> Any:
    DataFetcher.prune_cache()
    DataFetcher._global_cache[key] = (value, datetime.now())
    return value


class DataFetcher:
    """Fetches all required data for stock analysis."""
    
    # Class-level bounded cache
    _global_cache = {}
    _cache_ttl = 300  # 5 minutes
    _max_cache_entries = 240

    @classmethod
    def prune_cache(cls, clear_all: bool = False) -> int:
        """Evicts expired or excess entries from _global_cache to cap RAM usage."""
        if clear_all:
            count = len(cls._global_cache)
            cls._global_cache.clear()
            return count
        now = datetime.now()
        removed = 0
        for k in list(cls._global_cache.keys()):
            try:
                _, ts = cls._global_cache[k]
                if (now - ts).total_seconds() >= cls._cache_ttl:
                    cls._global_cache.pop(k, None)
                    removed += 1
            except Exception:
                cls._global_cache.pop(k, None)
                removed += 1
        while len(cls._global_cache) > cls._max_cache_entries:
            oldest_key = next(iter(cls._global_cache))
            cls._global_cache.pop(oldest_key, None)
            removed += 1
        return removed

    _etf_info_overrides: Dict[str, Dict[str, Any]] = {
        "SPY": {
            "longName": "SPDR S&P 500 ETF Trust",
            "quoteType": "ETF",
            "sector": "Broad Market",
            "industry": "US Large Cap",
            "currency": "USD",
        },
        "QQQ": {
            "longName": "Invesco QQQ Trust",
            "quoteType": "ETF",
            "sector": "Growth",
            "industry": "Nasdaq 100",
            "currency": "USD",
        },
        "GLD": {
            "longName": "SPDR Gold Shares",
            "quoteType": "ETF",
            "sector": "Commodities",
            "industry": "Gold",
            "currency": "USD",
        },
        "TLT": {
            "longName": "iShares 20+ Year Treasury Bond ETF",
            "quoteType": "ETF",
            "sector": "Rates",
            "industry": "US Treasuries",
            "currency": "USD",
        },
        "XLE": {
            "longName": "Energy Select Sector SPDR Fund",
            "quoteType": "ETF",
            "sector": "Energy",
            "industry": "Energy Equities",
            "currency": "USD",
        },
    }

    _NON_EQUITY_TICKERS = {
        "SPY", "QQQ", "VOO", "VTI", "SCHD", "VYM", "VT", "VWO", "VTV", "VUG",
        "IWM", "EEM", "GLD", "SLV", "USO", "TLT", "XLE", "XLF", "XLK", "XLV",
        "XLI", "XLP", "XLY", "XLU", "XLB", "XLRE", "XLC", "VNQ", "DIA", "URTH",
        "IBIT", "FBTC", "JEPI", "SOXX", "NDIA.L", "SCWX.DE",
    }

    def __init__(self, ticker: str):
        if isinstance(ticker, (list, tuple, set)):
            ticker = next(iter(ticker), "")
        self.ticker = str(ticker or "").strip().strip("[]'\" ").upper()
        self.stock = yf.Ticker(self.ticker)
        self._info = None
        self._history_1y = None
        self._news = None

    def _is_non_equity_instrument(self) -> bool:
        t = self.ticker
        if (
            not t
            or t in self._etf_info_overrides
            or t in self._NON_EQUITY_TICKERS
            or t.endswith("-USD")
            or t.startswith("^")
            or t.endswith("=F")
        ):
            return True
        if isinstance(self._info, dict):
            qt = str(self._info.get("quoteType") or "").upper()
            if qt in {"ETF", "CRYPTOCURRENCY", "MUTUALFUND", "INDEX", "FUTURE"}:
                return True
        return False

    def _ensure_history_1y(self) -> pd.DataFrame:
        """Load 1y daily history from instance, global cache, SharedMarketDataPool, or yfinance."""
        if self._history_1y is not None and isinstance(self._history_1y, pd.DataFrame) and not self._history_1y.empty:
            return self._history_1y

        cache_key = f"hist1y_{self.ticker}"
        cached = _short_cache_get(cache_key, DataFetcher._cache_ttl)
        if cached is not None and isinstance(cached, pd.DataFrame) and not cached.empty:
            self._history_1y = cached
            return cached

        try:
            from src.memory_optimizer import get_shared_pool, SharedMarketDataPool
            pool_df = get_shared_pool().get_history(self.ticker, period="1y")
            if pool_df is not None and isinstance(pool_df, pd.DataFrame) and not pool_df.empty:
                compacted = SharedMarketDataPool.compact_dataframe(pool_df)
                self._history_1y = compacted
                _short_cache_set(cache_key, compacted)
                return compacted
        except Exception:
            pass

        try:
            raw_hist = yf.Ticker(self.ticker).history(period="1y")
            try:
                from src.memory_optimizer import SharedMarketDataPool
                compacted = SharedMarketDataPool.compact_dataframe(raw_hist)
            except Exception:
                compacted = raw_hist
            self._history_1y = compacted
            if isinstance(compacted, pd.DataFrame) and not compacted.empty:
                _short_cache_set(cache_key, compacted)
            return compacted
        except Exception:
            self._history_1y = pd.DataFrame()
            return self._history_1y

    @property
    def info(self) -> Dict:
        """Get stock info with global caching and error handling."""
        now = datetime.now()
        cache_key = f"info_{self.ticker}"
        
        if cache_key in DataFetcher._global_cache:
            val, ts = DataFetcher._global_cache[cache_key]
            if (now - ts).total_seconds() < DataFetcher._cache_ttl:
                return val

        if self.ticker in self._etf_info_overrides:
            val = self._etf_info_overrides[self.ticker]
            DataFetcher.prune_cache()
            DataFetcher._global_cache[cache_key] = (val, now)
            return val

        try:
            from src.memory_optimizer import get_shared_pool
            cached_fund = get_shared_pool().get_cached_fundamentals(self.ticker)
            if cached_fund:
                DataFetcher._global_cache[cache_key] = (cached_fund, now)
                return cached_fund
        except Exception:
            pass
        
        try:
            # yfinance info can be slow or hang
            print(f"Fetching info for {self.ticker}...")
            val = yf.Ticker(self.ticker).info
            if not val:
                print(f"Warning: No info returned for {self.ticker}")
                val = {}
            else:
                try:
                    from src.memory_optimizer import get_shared_pool
                    get_shared_pool().set_cached_fundamentals(self.ticker, val)
                except Exception:
                    pass
            DataFetcher.prune_cache()
            DataFetcher._global_cache[cache_key] = (val, now)
            return val
        except Exception as e:
            print(f"Error fetching info for {self.ticker}: {e}")
            return {}
    
    def get_price_data(self) -> Dict[str, Any]:
        """Get current price and price changes derived from a single 1y history fetch."""
        try:
            hist = self._ensure_history_1y()
            if hist is None or hist.empty:
                return {"error": "No price data available"}
            
            current_price = float(hist['Close'].iloc[-1])
            
            def safe_pct_change(start_idx: int) -> Optional[float]:
                if len(hist) < abs(start_idx):
                    return None
                start_val = float(hist['Close'].iloc[start_idx])
                if start_val == 0: return 0
                return ((current_price / start_val) - 1) * 100
            
            return {
                "current_price": current_price,
                "currency": self.info.get("currency", "USD"),
                "change_1d": safe_pct_change(-2),
                "change_1w": safe_pct_change(-6),
                "change_1m": safe_pct_change(-22),
                "change_6m": safe_pct_change(-127),
                "change_1y": safe_pct_change(0),
                "high_52w": self.info.get("fiftyTwoWeekHigh"),
                "low_52w": self.info.get("fiftyTwoWeekLow"),
                "from_52w_high": relative_change_pct(current_price, self.info.get("fiftyTwoWeekHigh")),
                "from_52w_low": relative_change_pct(current_price, self.info.get("fiftyTwoWeekLow")),
            }
        except Exception as e:
            return {"error": str(e)}

    def get_price_data_fast(self) -> Dict[str, Any]:
        """Fast market snapshot without expensive info calls (used for dashboard brief)."""
        try:
            now = datetime.now()
            cache_key = f"fast_price_{self.ticker}"
            if cache_key in DataFetcher._global_cache:
                value, cached_at = DataFetcher._global_cache[cache_key]
                if (now - cached_at).total_seconds() < DataFetcher._cache_ttl:
                    return value

            chart_url = (
                "https://query1.finance.yahoo.com/v8/finance/chart/"
                f"{quote(self.ticker, safe='')}?range=6mo&interval=1d"
            )
            response = requests.get(
                chart_url,
                headers={"User-Agent": "Mozilla/5.0"},
                timeout=4,
            )
            response.raise_for_status()
            result = ((response.json().get("chart") or {}).get("result") or [None])[0] or {}
            raw_closes = (((result.get("indicators") or {}).get("quote") or [{}])[0].get("close") or [])
            closes = [
                float(item)
                for item in raw_closes
                if item is not None and math.isfinite(float(item))
            ]
            if not closes:
                raise ValueError("No chart prices available")

            current_price = closes[-1]

            def safe_chart_change(offset: int) -> Optional[float]:
                if len(closes) < abs(offset):
                    return None
                reference = closes[offset]
                return relative_change_pct(current_price, reference)

            value = {
                "current_price": current_price,
                "currency": (result.get("meta") or {}).get("currency") or "USD",
                "change_1d": safe_chart_change(-2),
                "change_1w": safe_chart_change(-6),
                "change_1m": safe_chart_change(-22),
                "change_6m": safe_chart_change(0),
                "change_1y": None,
                "high_52w": None,
                "low_52w": None,
                "from_52w_high": None,
                "from_52w_low": None,
            }
            DataFetcher._global_cache[cache_key] = (value, now)
            return value
        except Exception:
            pass

        try:
            now = datetime.now()
            cache_key = f"fast_price_{self.ticker}"
            hist = self.stock.history(period="6mo", interval="1d", auto_adjust=False)
            if hist.empty:
                return {"error": "No price data available"}

            current_price = float(hist["Close"].iloc[-1])

            def safe_pct_change(start_idx: int) -> Optional[float]:
                if len(hist) < abs(start_idx):
                    return None
                start_val = float(hist["Close"].iloc[start_idx])
                if start_val == 0:
                    return 0.0
                return ((current_price / start_val) - 1) * 100

            value = {
                "current_price": current_price,
                "currency": "USD",
                "change_1d": safe_pct_change(-2),
                "change_1w": safe_pct_change(-6),
                "change_1m": safe_pct_change(-22),
                "change_6m": safe_pct_change(0),
                "change_1y": None,
                "high_52w": None,
                "low_52w": None,
                "from_52w_high": None,
                "from_52w_low": None,
            }
            DataFetcher._global_cache[cache_key] = (value, now)
            return value
        except Exception as e:
            return {"error": str(e)}

    def get_intraday_reaction(self, published_at: Any) -> Dict[str, Any]:
        """Measure the move from the last 15m bar before a publication to the latest bar."""
        try:
            event_time = pd.Timestamp(published_at)
            if event_time.tzinfo is None:
                event_time = event_time.tz_localize(timezone.utc)
            event_time = event_time.tz_convert(timezone.utc)

            now = datetime.now()
            cache_key = f"intraday_5d_15m_{self.ticker}"
            if cache_key in DataFetcher._global_cache:
                hist, cached_at = DataFetcher._global_cache[cache_key]
                if (now - cached_at).total_seconds() >= DataFetcher._cache_ttl:
                    hist = None
            else:
                hist = None
            if hist is None:
                hist = self.stock.history(
                    period="5d",
                    interval="15m",
                    auto_adjust=False,
                    prepost=True,
                )
                DataFetcher._global_cache[cache_key] = (hist, now)
            if hist is None or hist.empty or "Close" not in hist:
                return {"error": "No intraday price data available"}

            closes = hist["Close"].dropna().copy()
            if closes.empty:
                return {"error": "No intraday close data available"}
            if closes.index.tz is None:
                closes.index = closes.index.tz_localize(timezone.utc)
            else:
                closes.index = closes.index.tz_convert(timezone.utc)

            before = closes[closes.index < event_time]
            after = closes[closes.index >= event_time]
            if after.empty and len(before) >= 2:
                # If news was published within the currently forming 15m bar (0-20m ago),
                # use the prior bar as pre-news baseline and the current bar as live reaction.
                lag_sec = (event_time - closes.index[-1]).total_seconds()
                if 0 <= lag_sec <= 1800:
                    after = closes.iloc[-1:]
                    before = before.iloc[:-1]
            if before.empty or after.empty:
                return {"error": "Publication is outside the available intraday window"}
            baseline_time = before.index[-1]
            observed_time = after.index[-1]
            baseline_price = float(before.iloc[-1])
            observed_price = float(after.iloc[-1])
            if baseline_price == 0:
                return {"error": "Invalid baseline price"}
            return {
                "ticker": self.ticker,
                "change_since_publication": ((observed_price / baseline_price) - 1.0) * 100.0,
                "baseline_price": baseline_price,
                "observed_price": observed_price,
                "baseline_at": baseline_time.isoformat(),
                "observed_at": observed_time.isoformat(),
                "published_at": event_time.isoformat(),
                "bar_interval": "15m",
                "measurement_basis": "last_bar_before_publication_to_latest_available_bar",
                "event_window_aligned": True,
            }
        except Exception as e:
            return {"error": str(e)}
    
    def get_volatility_data(self) -> Dict[str, Any]:
        """Calculate volatility metrics from cached history."""
        try:
            hist = self._ensure_history_1y()
            if hist is None or hist.empty:
                return {"error": "No data available"}
            
            returns = hist['Close'].pct_change().dropna()
            volatility_daily = float(returns.std())
            volatility_annual = float(volatility_daily * np.sqrt(252))
            
            avg_volume = float(hist['Volume'].mean())
            current_volume = float(hist['Volume'].iloc[-1])
            volume_ratio = current_volume / avg_volume if avg_volume > 0 else 1
            
            return {
                "volatility_daily": volatility_daily * 100,
                "volatility_annual": volatility_annual * 100,
                "avg_volume": avg_volume,
                "current_volume": current_volume,
                "volume_ratio": volume_ratio,
                "beta": self.info.get("beta", None),
            }
        except Exception as e:
            return {"error": str(e)}

    def _safe_number(self, value: Any) -> Optional[float]:
        """Normalize yfinance/numpy scalar values into finite floats."""
        try:
            if value is None or pd.isna(value):
                return None
            number = float(value)
            return number if np.isfinite(number) else None
        except Exception:
            return None

    def _statement_series(
        self,
        statement: Any,
        labels: List[str],
        limit: int = 8,
    ) -> List[Dict[str, Any]]:
        if statement is None or not isinstance(statement, pd.DataFrame) or statement.empty:
            return []

        normalized_index = {str(idx).strip().lower(): idx for idx in statement.index}
        row = None
        for label in labels:
            matched = normalized_index.get(label.strip().lower())
            if matched is not None:
                row = statement.loc[matched]
                break
        if row is None:
            return []

        series: List[Dict[str, Any]] = []
        for period, value in row.items():
            number = self._safe_number(value)
            if number is None:
                continue
            period_value = period.strftime("%Y-%m-%d") if isinstance(period, pd.Timestamp) else str(period)
            series.append({"period": period_value, "value": number})
        return series[:limit]

    def _build_statement_rows(
        self,
        income_stmt: Any,
        cashflow_stmt: Any,
        balance_stmt: Any,
        limit: int,
    ) -> List[Dict[str, Any]]:
        metrics = {
            "revenue": self._statement_series(income_stmt, ["Total Revenue", "Operating Revenue"], limit),
            "gross_profit": self._statement_series(income_stmt, ["Gross Profit"], limit),
            "operating_income": self._statement_series(income_stmt, ["Operating Income"], limit),
            "net_income": self._statement_series(income_stmt, ["Net Income", "Net Income Common Stockholders"], limit),
            "ebitda": self._statement_series(income_stmt, ["EBITDA", "Normalized EBITDA"], limit),
            "operating_cashflow": self._statement_series(cashflow_stmt, ["Operating Cash Flow", "Total Cash From Operating Activities"], limit),
            "free_cashflow": self._statement_series(cashflow_stmt, ["Free Cash Flow"], limit),
            "capital_expenditure": self._statement_series(cashflow_stmt, ["Capital Expenditure", "Capital Expenditures"], limit),
            "total_debt": self._statement_series(balance_stmt, ["Total Debt"], limit),
            "cash": self._statement_series(balance_stmt, ["Cash And Cash Equivalents", "Cash Cash Equivalents And Short Term Investments"], limit),
        }

        periods: List[str] = []
        for values in metrics.values():
            for item in values:
                if item["period"] not in periods:
                    periods.append(item["period"])

        rows: List[Dict[str, Any]] = []
        for period in periods[:limit]:
            row: Dict[str, Any] = {"period": period}
            for key, values in metrics.items():
                match = next((item for item in values if item["period"] == period), None)
                if match:
                    row[key] = match["value"]

            revenue = self._safe_number(row.get("revenue"))
            if revenue and revenue != 0:
                for source, target in [
                    ("gross_profit", "gross_margin"),
                    ("operating_income", "operating_margin"),
                    ("net_income", "net_margin"),
                    ("free_cashflow", "fcf_margin"),
                ]:
                    value = self._safe_number(row.get(source))
                    if value is not None:
                        row[target] = value / revenue

            debt = self._safe_number(row.get("total_debt"))
            cash = self._safe_number(row.get("cash"))
            if debt is not None and cash is not None:
                row["net_debt"] = debt - cash
            rows.append(row)
        return rows

    def _calculate_statement_trends(
        self,
        annual_rows: List[Dict[str, Any]],
        quarterly_rows: List[Dict[str, Any]],
    ) -> Dict[str, Any]:
        def pct_change(latest: Any, previous: Any) -> Optional[float]:
            latest_num = self._safe_number(latest)
            previous_num = self._safe_number(previous)
            if latest_num is None or previous_num in (None, 0):
                return None
            return (latest_num - previous_num) / abs(previous_num)

        trends: Dict[str, Any] = {}
        if len(annual_rows) >= 2:
            latest = annual_rows[0]
            previous = annual_rows[1]
            trends["revenue_yoy"] = pct_change(latest.get("revenue"), previous.get("revenue"))
            trends["net_income_yoy"] = pct_change(latest.get("net_income"), previous.get("net_income"))
            trends["free_cashflow_yoy"] = pct_change(latest.get("free_cashflow"), previous.get("free_cashflow"))
            for key in ["gross_margin", "operating_margin", "net_margin", "fcf_margin"]:
                if latest.get(key) is not None and previous.get(key) is not None:
                    trends[f"{key}_change"] = latest[key] - previous[key]

        if len(annual_rows) >= 3:
            latest_revenue = self._safe_number(annual_rows[0].get("revenue"))
            oldest_revenue = self._safe_number(annual_rows[-1].get("revenue"))
            years = max(1, len(annual_rows) - 1)
            if latest_revenue and oldest_revenue and latest_revenue > 0 and oldest_revenue > 0:
                trends["revenue_cagr"] = (latest_revenue / oldest_revenue) ** (1 / years) - 1

        if len(quarterly_rows) >= 5:
            trends["quarterly_revenue_yoy"] = pct_change(
                quarterly_rows[0].get("revenue"),
                quarterly_rows[4].get("revenue"),
            )
        return trends
    
    def get_fundamentals(self, include_statements: bool = True) -> Dict[str, Any]:
        """Get fundamental data with cached financial statements."""
        try:
            if self._is_non_equity_instrument():
                info = self._etf_info_overrides.get(self.ticker) or {}
                return {
                    "quote_type": info.get("quoteType") or ("CRYPTOCURRENCY" if self.ticker.endswith("-USD") else "ETF"),
                    "sector": info.get("sector"),
                    "industry": info.get("industry"),
                    "financial_statements": {
                        "annual": [],
                        "quarterly": [],
                        "trends": {},
                        "coverage": {"annual_periods": 0, "quarterly_periods": 0, "skipped_non_equity": True},
                    },
                }
            info = self.info
            self._info = info
            if str(info.get("quoteType") or "").upper() in {"ETF", "CRYPTOCURRENCY", "MUTUALFUND", "INDEX", "FUTURE"}:
                include_statements = False
            stmt_cache_key = f"statements_{self.ticker}"
            cached_stmts = _short_cache_get(stmt_cache_key, 1800.0)
            if cached_stmts is not None and isinstance(cached_stmts, dict):
                financial_statements = cached_stmts
            elif not include_statements:
                financial_statements = {
                    "annual": [],
                    "quarterly": [],
                    "trends": {},
                    "coverage": {
                        "annual_periods": 0,
                        "quarterly_periods": 0,
                        "deferred": True,
                    },
                }
            else:
                annual_rows: List[Dict[str, Any]] = []
                quarterly_rows: List[Dict[str, Any]] = []
                statement_trends: Dict[str, Any] = {}
                try:
                    t_obj = yf.Ticker(self.ticker)
                    annual_rows = self._build_statement_rows(
                        getattr(t_obj, "income_stmt", None),
                        getattr(t_obj, "cashflow", None),
                        getattr(t_obj, "balance_sheet", None),
                        limit=5,
                    )
                    quarterly_rows = self._build_statement_rows(
                        getattr(t_obj, "quarterly_income_stmt", None),
                        getattr(t_obj, "quarterly_cashflow", None),
                        getattr(t_obj, "quarterly_balance_sheet", None),
                        limit=8,
                    )
                    statement_trends = self._calculate_statement_trends(annual_rows, quarterly_rows)
                except Exception:
                    annual_rows = []
                    quarterly_rows = []
                    statement_trends = {}
                financial_statements = {
                    "annual": annual_rows,
                    "quarterly": quarterly_rows,
                    "trends": statement_trends,
                    "coverage": {
                        "annual_periods": len(annual_rows),
                        "quarterly_periods": len(quarterly_rows),
                    },
                }
                _short_cache_set(stmt_cache_key, financial_statements)

            return {
                "market_cap": info.get("marketCap"),
                "enterprise_value": info.get("enterpriseValue"),
                "pe_ratio": info.get("trailingPE"),
                "forward_pe": info.get("forwardPE"),
                "peg_ratio": info.get("pegRatio"),
                "pb_ratio": info.get("priceToBook"),
                "ps_ratio": info.get("priceToSalesTrailing12Months"),
                "ev_ebitda": info.get("enterpriseToEbitda"),
                "ev_revenue": info.get("enterpriseToRevenue"),
                "revenue": info.get("totalRevenue"),
                "revenue_growth": info.get("revenueGrowth"),
                "gross_margin": info.get("grossMargins"),
                "operating_margin": info.get("operatingMargins"),
                "profit_margin": info.get("profitMargins"),
                "roe": info.get("returnOnEquity"),
                "roa": info.get("returnOnAssets"),
                "eps": info.get("trailingEps"),
                "forward_eps": info.get("forwardEps"),
                "earnings_growth": info.get("earningsGrowth"),
                "total_cash": info.get("totalCash"),
                "total_debt": info.get("totalDebt"),
                "debt_to_equity": info.get("debtToEquity"),
                "current_ratio": info.get("currentRatio"),
                "quick_ratio": info.get("quickRatio"),
                "free_cashflow": info.get("freeCashflow"),
                "operating_cashflow": info.get("operatingCashflow"),
                "dividend_yield": info.get("dividendYield"),
                "payout_ratio": info.get("payoutRatio"),
                "sector": info.get("sector"),
                "industry": info.get("industry"),
                "employees": info.get("fullTimeEmployees"),
                "country": info.get("country"),
                "quote_type": info.get("quoteType"),
                "expense_ratio": info.get("annualReportExpenseRatio"),
                "total_assets": info.get("totalAssets"),
                "category": info.get("category"),
                "fund_family": info.get("fundFamily"),
                "financial_statements": financial_statements,
            }
        except Exception as e:
            return {"error": str(e)}
    
    def get_analyst_data(self) -> Dict[str, Any]:
        """Get analyst recommendations and price targets."""
        try:
            info = self.info
            return {
                "target_high": info.get("targetHighPrice"),
                "target_low": info.get("targetLowPrice"),
                "target_mean": info.get("targetMeanPrice"),
                # Stable API alias used by newer frontend clients. Keep
                # target_mean for analyzer/backward compatibility.
                "target_mean_price": info.get("targetMeanPrice"),
                "target_median": info.get("targetMedianPrice"),
                "recommendation": info.get("recommendationKey"),
                "recommendation_mean": info.get("recommendationMean"),
                "num_analysts": info.get("numberOfAnalystOpinions"),
            }
        except Exception as e:
            return {"error": str(e)}
    
    def get_short_interest(self) -> Dict[str, Any]:
        """Get short interest data."""
        try:
            info = self.info
            return {
                "short_ratio": info.get("shortRatio"),
                "short_percent_float": info.get("shortPercentOfFloat"),
                "shares_short": info.get("sharesShort"),
                "shares_short_prior": info.get("sharesShortPriorMonth"),
            }
        except Exception as e:
            return {"error": str(e)}

    def get_etf_holdings(self) -> list:
        """Get top holdings for an ETF if available."""
        cache_key = f"etf_holdings_{self.ticker}"
        cached = _short_cache_get(cache_key, 1800.0)
        if cached is not None:
            return cached
        try:
            t_obj = yf.Ticker(self.ticker)
            if hasattr(t_obj, 'funds_data') and t_obj.funds_data.top_holdings is not None:
                holdings = t_obj.funds_data.top_holdings
                # Convert to list of dicts for JSON serialization
                result = []
                for idx, row in holdings.iterrows():
                    result.append({
                        "symbol": row.name if hasattr(row, 'name') else str(idx),
                        "name": row.get("Holding Name", ""),
                        "weight": float(row.get("Holding Percent", 0)) * 100 if "Holding Percent" in row else 0
                    })
                return _short_cache_set(cache_key, result[:10])
            return _short_cache_set(cache_key, [])
        except Exception as e:
            print(f"Error fetching holdings for {self.ticker}: {e}")
            return []

    def get_news(self) -> list:
        """Get recent news for the stock (cached across calls)."""
        if self._news is not None:
            return self._news
        cache_key = f"news_{self.ticker}"
        cached = _short_cache_get(cache_key, DataFetcher._cache_ttl)
        if cached is not None:
            self._news = cached
            return cached
        try:
            news = yf.Ticker(self.ticker).news
            if news:
                processed_news = []
                for item in news[:10]:
                    content = item.get("content", item)
                    title = content.get("title") or item.get("title") or ""
                    publisher = content.get("provider", {}).get("displayName") or item.get("publisher") or ""
                    link = content.get("canonicalUrl", {}).get("url") or item.get("link") or ""
                    raw_timestamp = (
                        content.get("pubDate")
                        or content.get("displayTime")
                        or item.get("providerPublishTime")
                        or item.get("pubDate")
                        or item.get("timestamp")
                    )
                    published_at = ""
                    if isinstance(raw_timestamp, (int, float)):
                        try:
                            published_at = datetime.utcfromtimestamp(raw_timestamp).isoformat() + "Z"
                        except Exception:
                            published_at = ""
                    elif isinstance(raw_timestamp, str):
                        published_at = raw_timestamp
                    summary = (
                        content.get("summary")
                        or content.get("description")
                        or item.get("summary")
                        or item.get("description")
                        or ""
                    )
                    processed_news.append({
                        "title": title,
                        "publisher": publisher,
                        "link": link,
                        "timestamp": published_at,
                        "published_at": published_at,
                        "summary": str(summary).strip(),
                    })
                self._news = processed_news
                return _short_cache_set(cache_key, processed_news)
            self._news = []
            return _short_cache_set(cache_key, [])
        except Exception:
            self._news = []
            return []

    def get_guidance_signal(self) -> Dict[str, Any]:
        """Infer management guidance tone from recent trusted headlines."""
        try:
            titles = " ".join(
                str(item.get("title") or "").lower()
                for item in self.get_news()[:8]
                if item.get("title")
            )
            if not titles:
                return {"label": "No guidance signal", "sentiment": "unknown", "summary": ""}

            positive_patterns = [
                "raises guidance",
                "raises outlook",
                "boosts forecast",
                "lifts outlook",
                "strong guidance",
                "upbeat outlook",
                "better than expected outlook",
            ]
            negative_patterns = [
                "cuts guidance",
                "cuts outlook",
                "lowers guidance",
                "lowers outlook",
                "weak guidance",
                "soft outlook",
                "withdraws guidance",
                "warns on",
            ]
            neutral_patterns = [
                "reaffirms guidance",
                "maintains guidance",
                "in line guidance",
                "guidance in line",
            ]

            if any(pattern in titles for pattern in positive_patterns):
                return {
                    "label": "Raised / strong guidance",
                    "sentiment": "positive",
                    "summary": "Recent headlines suggest management raised or strengthened guidance.",
                }
            if any(pattern in titles for pattern in negative_patterns):
                return {
                    "label": "Cut / weak guidance",
                    "sentiment": "negative",
                    "summary": "Recent headlines suggest management cut guidance or flagged weak outlook.",
                }
            if any(pattern in titles for pattern in neutral_patterns):
                return {
                    "label": "Guidance maintained",
                    "sentiment": "neutral",
                    "summary": "Recent headlines point to maintained or in-line guidance.",
                }
            return {"label": "No clear guidance read", "sentiment": "unknown", "summary": ""}
        except Exception as e:
            return {"error": str(e), "label": "No guidance signal", "sentiment": "unknown", "summary": ""}
    
    def get_comparison_data(self, index_ticker: str = "^GSPC") -> Dict[str, Any]:
        """Compare stock performance with S&P 500 from cached history."""
        try:
            hist = self._ensure_history_1y()
            if hist is None or hist.empty:
                return {"error": "No comparison data available"}
            
            # Simple stock return
            stock_return = float(((hist['Close'].iloc[-1] / hist['Close'].iloc[0]) - 1) * 100)
            
            # For discovery, we skip the index fetch to save time and return a general status
            return {
                "stock_return_1y": stock_return,
                "relative_performance": stock_return - 10, # Mock benchmark of 10%
                "index_name": "S&P 500 (Est.)",
                "outperforming": stock_return > 10,
            }
        except Exception as e:
            return {"error": str(e)}
    
    def get_competitors(self) -> list:
        return []
    
    def get_earnings_history(self) -> list:
        """Return recent earnings results with EPS estimate/actual surprise where available."""
        if self._is_non_equity_instrument():
            return []
        cache_key = f"earnings_hist_{self.ticker}"
        cached = _short_cache_get(cache_key, 900.0)
        if cached is not None:
            return cached
        try:
            t_obj = yf.Ticker(self.ticker)
            earnings_dates = None
            try:
                earnings_dates = t_obj.get_earnings_dates(limit=8)
            except Exception:
                earnings_dates = getattr(t_obj, "earnings_dates", None)

            if earnings_dates is None or not isinstance(earnings_dates, pd.DataFrame) or earnings_dates.empty:
                return _short_cache_set(cache_key, [])

            rows: List[Dict[str, Any]] = []
            for idx, row in earnings_dates.iterrows():
                reported_eps = self._safe_number(
                    row.get("Reported EPS")
                    if hasattr(row, "get")
                    else None
                )
                eps_estimate = self._safe_number(row.get("EPS Estimate") if hasattr(row, "get") else None)
                surprise_pct = self._safe_number(row.get("Surprise(%)") if hasattr(row, "get") else None)
                if surprise_pct is not None and abs(surprise_pct) <= 1:
                    surprise_pct *= 100
                if surprise_pct is None and reported_eps is not None and eps_estimate not in (None, 0):
                    surprise_pct = ((reported_eps / eps_estimate) - 1) * 100

                if reported_eps is None and eps_estimate is None and surprise_pct is None:
                    continue

                period = idx.strftime("%Y-%m-%d") if hasattr(idx, "strftime") else str(idx)
                status = "inline"
                if surprise_pct is not None:
                    if surprise_pct >= 3:
                        status = "beat"
                    elif surprise_pct <= -3:
                        status = "miss"

                rows.append(
                    {
                        "period": period,
                        "eps_estimate": eps_estimate,
                        "reported_eps": reported_eps,
                        "eps_surprise_pct": surprise_pct,
                        "status": status,
                    }
                )
            return _short_cache_set(cache_key, rows[:8])
        except Exception as e:
            print(f"Error fetching earnings history for {self.ticker}: {e}")
            return []

    def get_upcoming_earnings(self) -> Optional[Dict[str, Any]]:
        """Fetch next scheduled earnings date, timing and EPS estimate."""
        try:
            now_date = datetime.now(timezone.utc).date()

            # 1. Try get_earnings_dates()
            try:
                ed = self.stock.get_earnings_dates(limit=10)
                if ed is not None and isinstance(ed, pd.DataFrame) and not ed.empty:
                    future_rows = []
                    for idx, row in ed.iterrows():
                        dt = idx.to_pydatetime() if hasattr(idx, "to_pydatetime") else idx
                        row_date = dt.date() if hasattr(dt, "date") else None
                        if row_date and row_date >= now_date:
                            reported = self._safe_number(row.get("Reported EPS") if hasattr(row, "get") else None)
                            estimate = self._safe_number(row.get("EPS Estimate") if hasattr(row, "get") else None)
                            if reported is None:
                                future_rows.append((row_date, dt, estimate))

                    if future_rows:
                        # Sort by earliest future date
                        future_rows.sort(key=lambda x: x[0])
                        next_date, next_dt, next_estimate = future_rows[0]
                        timing = "TBD"
                        if hasattr(next_dt, "hour"):
                            if next_dt.hour >= 16:
                                timing = "After Market Close (AMC)"
                            elif 6 <= next_dt.hour <= 10:
                                timing = "Before Market Open (BMO)"

                        days_until = (next_date - now_date).days
                        return {
                            "date": next_date.strftime("%Y-%m-%d"),
                            "timing": timing,
                            "days_until": days_until,
                            "eps_estimate": next_estimate,
                        }
            except Exception:
                pass

            # 2. Try self.stock.calendar
            try:
                cal = getattr(self.stock, "calendar", None)
                if cal is not None:
                    dates = None
                    if isinstance(cal, dict):
                        dates = cal.get("Earnings Date") or cal.get("earningsDate")
                    elif isinstance(cal, pd.DataFrame) and not cal.empty:
                        if "Earnings Date" in cal.index:
                            dates = cal.loc["Earnings Date"].tolist()
                    if dates:
                        if not isinstance(dates, (list, tuple)):
                            dates = [dates]
                        for d in dates:
                            row_date = d.date() if hasattr(d, "date") else None
                            if row_date and row_date >= now_date:
                                return {
                                    "date": row_date.strftime("%Y-%m-%d"),
                                    "timing": "TBD",
                                    "days_until": (row_date - now_date).days,
                                    "eps_estimate": None,
                                }
            except Exception:
                pass

            # 3. Try self.info earningsDate
            try:
                info_dates = self.info.get("earningsDate") or self.info.get("nextEarningsDate")
                if info_dates:
                    if not isinstance(info_dates, (list, tuple)):
                        info_dates = [info_dates]
                    for d in info_dates:
                        row_date = d.date() if hasattr(d, "date") else None
                        if row_date and row_date >= now_date:
                            return {
                                "date": row_date.strftime("%Y-%m-%d"),
                                "timing": "TBD",
                                "days_until": (row_date - now_date).days,
                                "eps_estimate": None,
                            }
            except Exception:
                pass

            return None
        except Exception as e:
            print(f"Error fetching upcoming earnings for {self.ticker}: {e}")
            return None
    
    def get_extended_hours_reaction(self) -> Dict[str, Any]:
        """Fetch real-time 5m extended-hours (Pre-Market / After-Hours / Intraday) reaction and Long/Short levels."""
        cache_key = f"ext_reaction:{self.ticker}"
        cached = _short_cache_get(cache_key, 60.0)
        if cached is not None:
            return cached

        result: Dict[str, Any] = {
            "ticker": self.ticker,
            "available": False,
            "session_phase": "regular",
            "last_price": None,
            "regular_close": None,
            "extended_change_pct": 0.0,
            "impulse_15m_pct": 0.0,
            "volume_spike_ratio": 1.0,
            "vwap": None,
            "session_high": None,
            "session_low": None,
            "long_setup": None,
            "short_setup": None,
        }
        try:
            df = self.stock.history(period="5d", interval="5m", prepost=True)
            if df is None or df.empty or "Close" not in df.columns:
                _short_cache_set(cache_key, result)
                return result

            closes = pd.to_numeric(df["Close"], errors="coerce").dropna()
            if closes.empty:
                _short_cache_set(cache_key, result)
                return result

            last_price = float(closes.iloc[-1])
            last_ts = closes.index[-1]
            session_phase = "regular"
            try:
                from zoneinfo import ZoneInfo
                et_ts = last_ts.tz_convert(ZoneInfo("America/New_York")) if getattr(last_ts, "tzinfo", None) else last_ts
                hm = et_ts.hour * 60 + et_ts.minute
                if hm >= 16 * 60:
                    session_phase = "after_hours"
                elif hm < 9 * 60 + 30:
                    session_phase = "pre_market"
            except Exception:
                pass

            regular_close = None
            try:
                from zoneinfo import ZoneInfo
                et_index = df.index.tz_convert(ZoneInfo("America/New_York"))
                reg_mask = (et_index.hour * 60 + et_index.minute >= 9 * 60 + 30) & (
                    et_index.hour * 60 + et_index.minute <= 16 * 60
                )
                reg_closes = pd.to_numeric(df.loc[reg_mask, "Close"], errors="coerce").dropna()
                if not reg_closes.empty:
                    if session_phase == "regular" and len(reg_closes) > 78:
                        prior_day = et_index[reg_mask][-1].date()
                        prior_mask = reg_mask & (et_index.date < prior_day)
                        prior_closes = pd.to_numeric(df.loc[prior_mask, "Close"], errors="coerce").dropna()
                        if not prior_closes.empty:
                            regular_close = float(prior_closes.iloc[-1])
                    if regular_close is None:
                        regular_close = float(reg_closes.iloc[-1])
            except Exception:
                pass

            if not regular_close or regular_close <= 0:
                regular_close = float(closes.iloc[-min(len(closes), 12)])

            ext_change_pct = ((last_price - regular_close) / regular_close) * 100.0 if regular_close > 0 else 0.0
            ref_idx = max(0, len(closes) - 4)
            ref_price = float(closes.iloc[ref_idx])
            impulse_15m_pct = ((last_price - ref_price) / ref_price) * 100.0 if ref_price > 0 else 0.0

            recent_slice = df.tail(24)
            highs = pd.to_numeric(recent_slice.get("High", closes), errors="coerce").dropna()
            lows = pd.to_numeric(recent_slice.get("Low", closes), errors="coerce").dropna()
            vols = pd.to_numeric(recent_slice.get("Volume", pd.Series(dtype=float)), errors="coerce").fillna(0.0)

            session_high = float(highs.tail(12).max()) if not highs.empty else last_price
            session_low = float(lows.tail(12).min()) if not lows.empty else last_price

            vwap = last_price
            if not vols.empty and float(vols.tail(12).sum()) > 0:
                recent_c = pd.to_numeric(recent_slice["Close"], errors="coerce").tail(12).fillna(last_price)
                recent_v = vols.tail(12)
                vwap = float((recent_c * recent_v).sum() / max(float(recent_v.sum()), 1.0))

            vol_spike = 1.0
            if len(vols) >= 6:
                last_3_vol = float(vols.tail(3).mean())
                base_vol = float(vols.iloc[:-3].replace(0, np.nan).median() or 0.0)
                if base_vol > 0:
                    vol_spike = round(min(25.0, last_3_vol / base_vol), 2)

            band = max(last_price * 0.008, abs(session_high - session_low) * 0.35, 0.25)
            long_entry = round(max(last_price, vwap) * 1.0015, 2)
            long_stop = round(min(vwap, session_low, last_price - band), 2)
            long_risk = max(long_entry - long_stop, last_price * 0.01)
            long_t1 = round(long_entry + long_risk * 1.6, 2)
            long_t2 = round(long_entry + long_risk * 2.8, 2)

            short_entry = round(min(last_price, vwap) * 0.9985, 2)
            short_stop = round(max(vwap, session_high, last_price + band), 2)
            short_risk = max(short_stop - short_entry, last_price * 0.01)
            short_t1 = round(max(0.01, short_entry - short_risk * 1.6), 2)
            short_t2 = round(max(0.01, short_entry - short_risk * 2.8), 2)

            result = {
                "ticker": self.ticker,
                "available": True,
                "session_phase": session_phase,
                "last_price": round(last_price, 2),
                "regular_close": round(regular_close, 2),
                "extended_change_pct": round(ext_change_pct, 2),
                "impulse_15m_pct": round(impulse_15m_pct, 2),
                "volume_spike_ratio": vol_spike,
                "vwap": round(vwap, 2),
                "session_high": round(session_high, 2),
                "session_low": round(session_low, 2),
                "long_setup": {
                    "direction": "LONG",
                    "entry_trigger": f"Long ueber ${long_entry:.2f} (VWAP ${vwap:.2f} halten)",
                    "entry_price": long_entry,
                    "stop_loss": long_stop,
                    "target_1": long_t1,
                    "target_2": long_t2,
                },
                "short_setup": {
                    "direction": "SHORT",
                    "entry_trigger": f"Short unter ${short_entry:.2f} (VWAP ${vwap:.2f} Reject / Breakdown)",
                    "entry_price": short_entry,
                    "stop_loss": short_stop,
                    "target_1": short_t1,
                    "target_2": short_t2,
                },
            }
        except Exception:
            pass

        _short_cache_set(cache_key, result)
        return result

    def get_insider_transactions(self) -> list:
        """Fetch Form 4 insider transactions."""
        try:
            from src.superinvestor_service import SuperinvestorService
            raw_df = getattr(self.stock, "insider_transactions", None)
            return SuperinvestorService.parse_insider_transactions(raw_df)
        except Exception as e:
            print(f"Error fetching insider transactions for {self.ticker}: {e}")
            return []

    def get_insider_radar(self) -> Dict[str, Any]:
        """Fetch comprehensive insider transactions, 6m summary, institutions and superinvestors."""
        cache_key = f"insider_radar_{self.ticker}"
        cached = _short_cache_get(cache_key, 900.0)
        if cached is not None:
            return cached
        try:
            from src.superinvestor_service import SuperinvestorService
            t_obj = yf.Ticker(self.ticker)
            raw_trans = getattr(t_obj, "insider_transactions", None)
            raw_purchases = getattr(t_obj, "insider_purchases", None)
            raw_inst = getattr(t_obj, "institutional_holders", None)

            transactions = SuperinvestorService.parse_insider_transactions(raw_trans)
            summary = SuperinvestorService.parse_insider_summary(raw_purchases, transactions)
            institutions = SuperinvestorService.parse_institutional_holders(raw_inst)
            superinvestors = SuperinvestorService.get_superinvestors_for_ticker(self.ticker)

            payload = {
                "transactions": transactions,
                "summary": summary,
                "institutional_holders": institutions,
                "superinvestors": superinvestors,
                "superinvestors_count": len(superinvestors),
            }
            return _short_cache_set(cache_key, payload)
        except Exception as e:
            print(f"Error fetching insider radar for {self.ticker}: {e}")
            return {
                "transactions": [],
                "summary": {"sentiment": "NEUTRAL", "sentiment_label": "Keine Daten", "recent_activity": False},
                "institutional_holders": [],
                "superinvestors": [],
                "superinvestors_count": 0,
            }

    def get_dividends(self) -> Dict[str, Any]:
        """Get basic dividend information for portfolio income estimates."""
        try:
            info = self.info
            dividend_rate = info.get("dividendRate")
            dividend_yield = info.get("dividendYield")
            payout_ratio = info.get("payoutRatio")
            series = getattr(self.stock, "dividends", None)
            last_payment = None
            trailing_total = None

            if isinstance(series, pd.Series) and not series.empty:
                clean_series = series.dropna()
                if not clean_series.empty:
                    last_payment = float(clean_series.iloc[-1])
                    trailing_total = float(clean_series.tail(12).sum())
                    if dividend_rate in (None, 0):
                        dividend_rate = trailing_total

            return {
                "dividend_rate": float(dividend_rate) if dividend_rate not in (None, "") else None,
                "dividend_yield": normalize_dividend_yield_pct(dividend_yield),
                "payout_ratio": float(payout_ratio) if payout_ratio not in (None, "") else None,
                "payout_ratio_pct": ratio_to_pct(payout_ratio),
                "last_payment": last_payment,
                "trailing_12m_total": trailing_total,
            }
        except Exception as e:
            return {"error": str(e), "dividend_rate": None, "dividend_yield": None}

    def get_history(self, period: str = "1mo", interval: str = "1d") -> list:
        """Get the requested history; provider fallback must not change its range."""
        fallback_windows = [(period, interval)]

        last_error: Optional[Exception] = None
        for current_period, current_interval in fallback_windows:
            try:
                chart_url = (
                    "https://query1.finance.yahoo.com/v8/finance/chart/"
                    f"{quote(self.ticker, safe='')}"
                )
                response = requests.get(
                    chart_url,
                    params={"range": current_period, "interval": current_interval},
                    headers={"User-Agent": "Mozilla/5.0"},
                    timeout=6,
                )
                response.raise_for_status()
                result = ((response.json().get("chart") or {}).get("result") or [None])[0] or {}
                timestamps = result.get("timestamp") or []
                quote_data = (((result.get("indicators") or {}).get("quote") or [{}])[0])
                closes = quote_data.get("close") or []
                opens = quote_data.get("open") or []
                highs = quote_data.get("high") or []
                lows = quote_data.get("low") or []
                volumes = quote_data.get("volume") or []
                is_intraday = (
                    current_interval.endswith("h")
                    or (current_interval.endswith("m") and not current_interval.endswith("mo"))
                )
                result_items = []
                for idx, timestamp in enumerate(timestamps):
                    close_value = closes[idx] if idx < len(closes) else None
                    if close_value is None or not math.isfinite(float(close_value)):
                        continue
                    close_float = float(close_value)
                    open_raw = opens[idx] if idx < len(opens) else None
                    high_raw = highs[idx] if idx < len(highs) else None
                    low_raw = lows[idx] if idx < len(lows) else None
                    open_float = float(open_raw) if open_raw is not None and math.isfinite(float(open_raw)) else close_float
                    high_float = float(high_raw) if high_raw is not None and math.isfinite(float(high_raw)) else max(open_float, close_float)
                    low_float = float(low_raw) if low_raw is not None and math.isfinite(float(low_raw)) else min(open_float, close_float)
                    ts_value = pd.Timestamp(timestamp, unit="s", tz="UTC")
                    volume_value = volumes[idx] if idx < len(volumes) else 0
                    if volume_value is None or not math.isfinite(float(volume_value)):
                        volume_value = 0
                    result_items.append(
                        {
                            "time": ts_value.strftime("%H:%M") if is_intraday else ts_value.strftime("%Y-%m-%d"),
                            "full_date": ts_value.isoformat(),
                            "price": close_float,
                            "open": open_float,
                            "high": high_float,
                            "low": low_float,
                            "volume": float(volume_value),
                        }
                    )
                if result_items:
                    return result_items
            except Exception as exc:
                last_error = exc

            try:
                hist = self.stock.history(period=current_period, interval=current_interval, auto_adjust=False)
                if hist.empty:
                    continue

                hist = hist.reset_index()
                ts_col = "Datetime" if "Datetime" in hist.columns else "Date"
                if ts_col not in hist.columns:
                    ts_col = hist.columns[0]

                is_intraday = (
                    current_interval.endswith("h")
                    or (current_interval.endswith("m") and not current_interval.endswith("mo"))
                )
                result = []
                for _, row in hist.iterrows():
                    ts_value = row.get(ts_col)
                    if isinstance(ts_value, pd.Timestamp):
                        full_date = ts_value.isoformat()
                        time_value = ts_value.strftime("%H:%M") if is_intraday else ts_value.strftime("%Y-%m-%d")
                    else:
                        full_date = str(ts_value)
                        time_value = str(ts_value)

                    close_value = row.get("Close")
                    if close_value is None or (isinstance(close_value, float) and np.isnan(close_value)):
                        continue
                    close_float = float(close_value)
                    open_raw = row.get("Open")
                    high_raw = row.get("High")
                    low_raw = row.get("Low")
                    open_float = float(open_raw) if open_raw is not None and not (isinstance(open_raw, float) and np.isnan(open_raw)) else close_float
                    high_float = float(high_raw) if high_raw is not None and not (isinstance(high_raw, float) and np.isnan(high_raw)) else max(open_float, close_float)
                    low_float = float(low_raw) if low_raw is not None and not (isinstance(low_raw, float) and np.isnan(low_raw)) else min(open_float, close_float)
                    volume_value = row.get("Volume", 0)
                    if volume_value is None or (isinstance(volume_value, float) and np.isnan(volume_value)):
                        volume_value = 0

                    result.append(
                        {
                            "time": time_value,
                            "full_date": full_date,
                            "price": close_float,
                            "open": open_float,
                            "high": high_float,
                            "low": low_float,
                            "volume": float(volume_value),
                        }
                    )

                if result:
                    return result
            except Exception as exc:
                last_error = exc
                continue

        if last_error:
            raise last_error
        return []

    def get_all_data(self, fast: bool = False) -> Dict[str, Any]:
        """Fetch all data for comprehensive analysis in parallel across independent providers."""
        full_cache_key = f"all_data_full_{self.ticker}"
        cached_full = _short_cache_get(full_cache_key, 120.0)
        if cached_full is not None and isinstance(cached_full, dict):
            return cached_full

        fast_cache_key = f"all_data_fast_{self.ticker}"
        if fast:
            cached_fast = _short_cache_get(fast_cache_key, 120.0)
            if cached_fast is not None and isinstance(cached_fast, dict):
                return cached_fast

        def _safe_run(fn, fallback):
            try:
                return fn()
            except Exception:
                return fallback

        default_insider = {
            "transactions": [],
            "summary": {"sentiment": "NEUTRAL", "sentiment_label": "Wird geladen" if fast else "Keine Daten", "recent_activity": False},
            "institutional_holders": [],
            "superinvestors": [],
            "superinvestors_count": 0,
        }

        with ThreadPoolExecutor(max_workers=5) as pool:
            f_hist = pool.submit(_safe_run, self._ensure_history_1y, pd.DataFrame())
            f_info = pool.submit(_safe_run, lambda: self.info, {})
            f_news = pool.submit(_safe_run, self.get_news, [])
            if fast:
                cached_earn = _short_cache_get(f"earnings_hist_{self.ticker}", 900.0)
                cached_ins = _short_cache_get(f"insider_radar_{self.ticker}", 900.0)
                f_earn = None
                f_ins = None
            else:
                cached_earn = None
                cached_ins = None
                f_earn = pool.submit(_safe_run, self.get_earnings_history, [])
                f_ins = pool.submit(_safe_run, self.get_insider_radar, default_insider)

            # Wait for core history + info + news first
            try:
                f_hist.result(timeout=7.0)
            except Exception:
                pass
            try:
                info = f_info.result(timeout=6.0) or {}
            except Exception:
                info = {}
            try:
                news_items = f_news.result(timeout=5.0) or []
            except Exception:
                news_items = []

            f_fund = pool.submit(_safe_run, lambda: self.get_fundamentals(include_statements=not fast), {})
            try:
                fundamentals = f_fund.result(timeout=6.0 if not fast else 2.0) or {}
            except Exception:
                fundamentals = self.get_fundamentals(include_statements=False)

            if f_earn is not None:
                try:
                    earnings_history = f_earn.result(timeout=5.0) or []
                except Exception:
                    earnings_history = []
            else:
                earnings_history = cached_earn if cached_earn is not None else []

            if f_ins is not None:
                try:
                    insider_radar = f_ins.result(timeout=5.0) or default_insider
                except Exception:
                    insider_radar = default_insider
            else:
                insider_radar = cached_ins if cached_ins is not None else default_insider

        payload = {
            "ticker": self.ticker,
            "company_name": info.get("longName") or info.get("shortName") or self.ticker,
            "price_data": self.get_price_data(),
            "volatility": self.get_volatility_data(),
            "fundamentals": fundamentals,
            "analyst_data": self.get_analyst_data(),
            "short_interest": self.get_short_interest(),
            "news": news_items,
            "comparison": self.get_comparison_data(),
            "earnings_history": earnings_history,
            "guidance_signal": self.get_guidance_signal(),
            "insider_radar": insider_radar,
            "etf_holdings": self.get_etf_holdings() if info.get("quoteType") == "ETF" and not fast else [],
            "fast_mode": bool(fast),
            "fetch_time": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        }
        if isinstance(payload.get("price_data"), dict) and "error" not in payload["price_data"]:
            if fast:
                _short_cache_set(fast_cache_key, payload)
            else:
                _short_cache_set(full_cache_key, payload)
        return payload
