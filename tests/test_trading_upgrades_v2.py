import unittest
from unittest.mock import patch, MagicMock
import pandas as pd
import numpy as np

from src.opening_range_breakout_service import OpeningRangeBreakoutService
from src.multi_timeframe_service import MultiTimeframeService


def _make_intraday_df(day1_bars: int = 12, day2_bars: int = 8, day2_last_close: float = 105.0, day2_last_vol: float = 2000.0):
    idx1 = pd.date_range("2026-12-01 09:30", periods=day1_bars, freq="5min")
    idx2 = pd.date_range("2026-12-02 09:30", periods=day2_bars, freq="5min")
    idx = idx1.append(idx2)
    n = len(idx)
    df = pd.DataFrame(
        {
            "Open": np.full(n, 100.0),
            "High": np.full(n, 101.0),
            "Low": np.full(n, 99.0),
            "Close": np.full(n, 100.0),
            "Volume": np.full(n, 1000.0),
        },
        index=idx,
    )
    if day2_bars > 0:
        df.iloc[-1, df.columns.get_loc("Close")] = day2_last_close
        df.iloc[-1, df.columns.get_loc("High")] = max(101.0, day2_last_close)
        df.iloc[-1, df.columns.get_loc("Volume")] = day2_last_vol
    return df


class TestTradingUpgradesV2(unittest.TestCase):
    def test_orb_no_yesterday_fallback_when_today_incomplete(self):
        svc = OpeningRangeBreakoutService(cache_ttl_seconds=0)
        df = _make_intraday_df(day1_bars=12, day2_bars=2)  # Only 2 bars today (< 6 for 30m)
        mock_ticker = MagicMock()
        mock_ticker.history.return_value = df
        with patch("src.opening_range_breakout_service.yf.Ticker", return_value=mock_ticker):
            res = svc.analyze_orb("AAPL", or_minutes=30)
        self.assertIsNone(res)

    def test_orb_low_volume_breakout_not_counted_as_live_breakout(self):
        svc = OpeningRangeBreakoutService(cache_ttl_seconds=0)
        df = _make_intraday_df(day1_bars=12, day2_bars=8, day2_last_close=105.0, day2_last_vol=600.0)
        mock_ticker = MagicMock()
        mock_ticker.history.return_value = df
        with patch("src.opening_range_breakout_service.yf.Ticker", return_value=mock_ticker):
            scan = svc.scan_watchlist_orb(["AAPL"], or_minutes=30)
        self.assertEqual(scan["breakouts_count"], 0)
        self.assertEqual(scan["low_volume_count"], 1)
        self.assertEqual(scan["low_volume_breakouts"][0]["state"], "LOW_VOL_BREAKOUT")

    def test_orb_high_volume_breakout_confirmed(self):
        svc = OpeningRangeBreakoutService(cache_ttl_seconds=0)
        df = _make_intraday_df(day1_bars=12, day2_bars=8, day2_last_close=105.0, day2_last_vol=2200.0)
        mock_ticker = MagicMock()
        mock_ticker.history.return_value = df
        with patch("src.opening_range_breakout_service.yf.Ticker", return_value=mock_ticker):
            scan = svc.scan_watchlist_orb(["AAPL"], or_minutes=30)
        self.assertEqual(scan["breakouts_count"], 1)
        self.assertTrue(scan["breakouts"][0]["volume_confirmed"])

    def test_mtf_includes_4_timeframes(self):
        svc = MultiTimeframeService(cache_ttl_seconds=0)
        dates = pd.date_range("2025-01-01", periods=60, freq="D")
        rising = np.linspace(100.0, 140.0, 60)
        df = pd.DataFrame({"Close": rising}, index=dates)
        mock_ticker = MagicMock()
        mock_ticker.history.return_value = df
        with patch("src.multi_timeframe_service.yf.Ticker", return_value=mock_ticker):
            res = svc.analyze_mtf_alignment("MSFT")
        self.assertIsNotNone(res)
        self.assertEqual(res["total_timeframes"], 4)
        self.assertIn("1W", res["timeframes"])
        self.assertEqual(res["alignment"], "FULL_BULLISH_SYNC")

    def test_backtester_atr_smart_cushion_and_rules_summary(self):
        import api
        dates = pd.date_range("2024-01-01", periods=260, freq="B")
        # Construct an uptrend with pullbacks and breakouts
        t = np.arange(260)
        closes = 100.0 + t * 0.25 + np.sin(t / 6.0) * 3.0
        df = pd.DataFrame(
            {
                "Open": closes * 0.995,
                "High": closes * 1.015,
                "Low": closes * 0.985,
                "Close": closes,
                "Volume": np.full(260, 1_500_000.0),
            },
            index=dates,
        )
        mock_ticker = MagicMock()
        mock_ticker.history.return_value = df
        req = api.StrategyBacktestRequest(
            ticker="NVDA",
            strategy="momentum_breakout",
            period="1y",
            use_atr_stop=True,
            use_regime_filter=True,
            use_smart_cushion=True,
        )
        with patch("yfinance.Ticker", return_value=mock_ticker):
            res = api._run_walk_forward_backtest_sync(req)
        self.assertIn("rules_summary", res)
        self.assertIn("suggested_stop_pct", res)
        self.assertIn("Smart-Cushion", res["rules_summary"]["exit_rule"])
        self.assertIn("SMA200", res["rules_summary"]["entry_rule"])

    def test_paper_regime_exposure_cap_and_smart_rotation(self):
        from src.paper_trading_service import PaperTradingService
        demo_account = {
            "capital_deployment": {"current_gross_exposure_pct": 92.0},
        }
        open_trades = [
            {"ticker": "NVDA", "direction": "LONG", "unrealized_pnl_pct": -4.2, "position_value": 50000},
            {"ticker": "MSFT", "direction": "LONG", "unrealized_pnl_pct": 6.5, "position_value": 60000},
            {"ticker": "AMD", "direction": "LONG", "unrealized_pnl_pct": -1.8, "position_value": 40000},
        ]
        info, rot = PaperTradingService._compute_regime_exposure_and_rotation(
            demo_account,
            open_trades,
            {"risk_appetite": {"label": "Risk-Off"}},
        )
        self.assertEqual(info["cap_pct"], 45.0)
        self.assertTrue(info["over_cap"])
        self.assertEqual(rot[0]["ticker"], "NVDA")
        self.assertEqual(rot[1]["ticker"], "AMD")


if __name__ == "__main__":
    unittest.main()
