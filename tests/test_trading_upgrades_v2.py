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

    def test_backtester_honesty_diagnostics_oos_and_gap_sl(self):
        import api
        dates = pd.date_range("2024-01-01", periods=260, freq="B")
        t = np.arange(260)
        closes = 100.0 + t * 0.22 + np.sin(t / 5.0) * 3.5
        opens = closes * 0.999
        highs = closes * 1.015
        lows = closes * 0.985
        # Inject a brutal overnight gap-down (-12%) in the middle to trigger GAP-SL
        for idx in (110, 165, 220):
            opens[idx] = closes[idx - 1] * 0.88
            lows[idx] = opens[idx] * 0.99
            closes[idx] = opens[idx] * 1.005
        df = pd.DataFrame(
            {"Open": opens, "High": highs, "Low": lows, "Close": closes, "Volume": np.full(260, 1_800_000.0)},
            index=dates,
        )
        mock_ticker = MagicMock()
        mock_ticker.history.return_value = df
        req = api.StrategyBacktestRequest(
            ticker="AAPL",
            strategy="momentum_breakout",
            period="1y",
            use_atr_stop=True,
            use_regime_filter=True,
            use_smart_cushion=True,
        )
        with patch("yfinance.Ticker", return_value=mock_ticker):
            res = api._run_walk_forward_backtest_sync(req)
        hd = res["honesty_diagnostics"]
        self.assertIn("T+1 Open", hd["execution_model"])
        self.assertIn("in_sample_70", hd)
        self.assertIn("out_of_sample_30", hd)
        self.assertIn("oos_verdict", hd)
        self.assertIn("sqn", hd)

    def test_honest_diagnostics_sample_gate_slippage_leak_and_discipline(self):
        from src.performance_metrics import (
            apply_discipline_tag,
            build_honest_trade_diagnostics,
            extract_discipline_tag,
        )
        tagged_text = apply_discipline_tag("Guter Einstieg am VAL", "PLAN_OK")
        self.assertEqual(extract_discipline_tag({"lessons_learned": tagged_text}), "PLAN_OK")
        retagged = apply_discipline_tag(tagged_text, "FOMO")
        self.assertEqual(extract_discipline_tag({"lessons_learned": retagged}), "FOMO")

        trades = [
            {
                "status": "closed",
                "entry_price": 100.0,
                "stop_loss": 97.0,
                "closed_price": 106.0,
                "quantity": 10,
                "realized_pnl_value": 60.0,
                "mfe_r": 2.5,
                "mae_r": 0.4,
                "lessons_learned": apply_discipline_tag("Sauber gehalten", "PLAN_OK"),
            },
            {
                "status": "closed",
                "entry_price": 100.0,
                "stop_loss": 97.0,
                "closed_price": 95.5,
                "quantity": 10,
                "realized_pnl_value": -45.0,
                "mfe_r": 0.2,
                "mae_r": 1.5,
                "lessons_learned": apply_discipline_tag("Hinterhergelaufen", "FOMO"),
            },
        ]
        diag = build_honest_trade_diagnostics(trades)
        self.assertFalse(diag["sample_sufficient"])
        self.assertTrue(diag["slippage_leak_detected"])
        self.assertAlmostEqual(diag["avg_loss_r"], -1.5, places=1)
        self.assertEqual(diag["tagged_count"], 2)
        tags = {row["tag"]: row for row in diag["discipline_breakdown"]}
        self.assertEqual(tags["PLAN_OK"]["net_pnl_value"], 60.0)
        self.assertEqual(tags["FOMO"]["net_pnl_value"], -45.0)

    def test_tradingview_webhook_secret_sizing_and_dedup(self):
        import asyncio
        import os
        import api
        from fastapi import HTTPException

        api._TV_WEBHOOK_RECENT.clear()
        with patch.dict(os.environ, {"TRADINGVIEW_WEBHOOK_SECRET": "tv-secret-xyz"}):
            # Wrong secret must fail with 401
            bad_req = api.TradingViewWebhookRequest(
                ticker="MSFT", action="BUY", price=420.0, stop_loss=410.0, secret="wrong", send_telegram=False
            )
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(api.receive_tradingview_webhook(bad_req))
            self.assertEqual(ctx.exception.status_code, 401)

            # Valid request computes PRIME+ sizing and ignores duplicate within 10s
            ok_req = api.TradingViewWebhookRequest(
                ticker="MSFT", action="BUY", price=420.0, stop_loss=410.0, capital_eur=10000.0, risk_pct=1.0,
                secret="tv-secret-xyz", send_telegram=False,
            )
            first = asyncio.run(api.receive_tradingview_webhook(ok_req))
            self.assertEqual(first["status"], "ok")
            self.assertEqual(first["shares"], 10)  # 100 EUR risk / 10 stop dist
            self.assertEqual(first["eix_roundtrip_fee"], 0.0)  # 4200 EUR >= 250 EUR

            second = asyncio.run(api.receive_tradingview_webhook(ok_req))
            self.assertEqual(second["status"], "duplicate_ignored")

    def test_sunday_weekly_review_and_no_duplicate_routes(self):
        import re
        from collections import Counter
        import api

        # 1. Zero duplicate FastAPI routes in api.py
        with open("api.py", encoding="utf-8") as f:
            routes = re.findall(r'@app\.(get|post|put|patch|delete)\(\s*"([^"]+)"', f.read())
        dups = [k for k, v in Counter(routes).items() if v > 1]
        self.assertEqual(dups, [])

        # 2. Sunday weekly review message builds cleanly
        mock_pm = MagicMock()
        mock_pm.list_paper_trades.return_value = [
            {
                "status": "closed",
                "closed_at": "2026-12-13T15:00:00+00:00",
                "entry_price": 100.0,
                "stop_loss": 97.0,
                "closed_price": 106.0,
                "quantity": 10,
                "realized_pnl_value": 60.0,
                "lessons_learned": "[TAG:PLAN_OK] Sauber ausgeführt",
            }
        ]
        with patch.object(api, "get_portfolio_manager", return_value=mock_pm):
            msg = api._build_sunday_weekly_review_message()
        self.assertIn("SONNTAGS-WOCHENREVIEW", msg)
        self.assertIn("SQN", msg)
        self.assertIn("Plan eingehalten", msg)

    def test_berkshire_radar_fallback_and_congress_watch_actionable_trades(self):
        from src.public_signal_service import PublicSignalService

        svc = PublicSignalService()
        # Simulate SEC EDGAR outage -> must return clean 13F snapshot without red error field
        with patch.object(svc, "_get_recent_filings_for_cik", side_effect=RuntimeError("SEC 429")):
            brk = svc._build_berkshire_tracker()
        self.assertNotIn("error", brk)
        self.assertGreaterEqual(len(brk["highlights"]), 5)
        self.assertTrue(all(h.get("ticker") for h in brk["highlights"]))

        # Simulate House portal timeout -> must return actionable Congress trades with politician & ticker
        with patch.object(svc, "_search_house_ptr_reports", side_effect=RuntimeError("timeout")):
            cong = svc._build_congress_tracker()
        self.assertGreaterEqual(len(cong["highlights"]), 5)
        self.assertTrue(all(h.get("ticker") and h.get("politician") and h.get("action") in {"buy", "sell"} for h in cong["highlights"]))


if __name__ == "__main__":
    unittest.main()
