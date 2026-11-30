import os
import tempfile
import unittest
from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

import src.storage as storage_mod
from src.email_alert_service import EmailAlertConfig, EmailAlertService
from src.morning_brief_service import MorningBriefService


class _FakeBriefService:
    def __init__(self, brief_fn):
        self._brief_fn = brief_fn

    def get_brief_fast(self, snapshot, include_heavy=False):
        return self._brief_fn()


class _FakePublicSignalService:
    def build_watchlist_snapshot(self, items):
        return {}


class TestCriticalMarketAlertDedup(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.test_db = os.path.join(self.tmp_dir.name, "test_critical_dedup.db")
        self.db_patcher = patch.object(storage_mod, "DB_PATH", self.test_db)
        self.db_patcher.start()
        storage_mod.init_db()
        self.pm = storage_mod.PortfolioManager()

    def tearDown(self):
        self.db_patcher.stop()
        self.tmp_dir.cleanup()

    def _build_alert_service(self, brief_fn):
        svc = EmailAlertService(
            portfolio_manager=self.pm,
            public_signal_service=_FakePublicSignalService(),
            morning_brief_service=_FakeBriefService(brief_fn),
        )
        svc.get_config = lambda: EmailAlertConfig(
            enabled=True,
            smtp_host="",
            smtp_port=587,
            smtp_user="",
            smtp_password="",
            smtp_from="",
            smtp_to="",
            smtp_starttls=False,
            telegram_enabled=True,
            telegram_bot_token="fake-token",
            telegram_chat_id="123456",
            scheduled_briefs_enabled=True,
        )
        svc._validate_telegram_config = lambda cfg: None
        svc.deliveries = []
        svc._send_notifications = lambda cfg, events, subject, telegram=True: (
            svc.deliveries.append({"subject": subject, "events": list(events)}) or True
        )
        return svc

    def test_apple_beat_mutations_never_send_more_than_once(self):
        """Even if trade_direction, guidance_label, status, or extended_change_pct mutate across ticks,
        AAPL earnings result for the same quarter must be sent AT MOST ONCE."""
        mutations = [
            {
                "ticker": "AAPL",
                "period": "2026-11-30",
                "days_since": 0,
                "reported_eps": 1.64,
                "eps_surprise_pct": 4.5,
                "status": "beat",
                "freshness": "fresh",
                "trade_direction": "LONG",
                "guidance_label": "",
                "extended_change_pct": 2.4,
            },
            {
                "ticker": "AAPL",
                "period": "2026-11-30",
                "days_since": 0,
                "reported_eps": 1.64,
                "eps_surprise_pct": 4.5,
                "status": "beat",
                "freshness": "fresh",
                "trade_direction": "WATCH",
                "guidance_label": "Guidance erhoeht",
                "extended_change_pct": -0.6,
            },
            {
                "ticker": "AAPL",
                "period": "2026-12-01",
                "days_since": 1,
                "reported_eps": 1.64,
                "eps_surprise_pct": 4.5,
                "status": "beat",
                "freshness": "fresh",
                "trade_direction": "SHORT",
                "guidance_label": "Guidance gesenkt",
                "extended_change_pct": -2.1,
            },
        ]
        idx = {"i": 0}

        def next_brief():
            row = mutations[min(idx["i"], len(mutations) - 1)]
            idx["i"] += 1
            return {"earnings_results": [row]}

        svc = self._build_alert_service(next_brief)
        r1 = svc.check_and_send_critical_market_alerts()
        r2 = svc.check_and_send_critical_market_alerts()
        r3 = svc.check_and_send_critical_market_alerts()
        self.assertEqual(r1["sent"], 1)
        self.assertEqual(r2["sent"], 0)
        self.assertEqual(r3["sent"], 0)
        self.assertEqual(len(svc.deliveries), 1)

    def test_legacy_sent_key_blocks_post_upgrade_duplicate(self):
        """If Railway DB already has critical-earnings-result:2026-11-30:AAPL:beat:LONG:...,
        upgrading to the new canonical key must NOT send one more duplicate."""
        today_str = datetime.now().strftime("%Y-%m-%d")
        self.pm.mark_signal_events_sent([
            {
                "event_key": f"critical-earnings-result:{today_str}:AAPL:beat:LONG:guidance erhoeht",
                "category": "critical_earnings_result",
                "title": "AAPL LONG (BEAT)",
            }
        ])
        svc = self._build_alert_service(
            lambda: {
                "earnings_results": [
                    {
                        "ticker": "AAPL",
                        "period": today_str,
                        "days_since": 0,
                        "reported_eps": 1.64,
                        "eps_surprise_pct": 4.5,
                        "status": "beat",
                        "freshness": "fresh",
                        "trade_direction": "LONG",
                        "guidance_label": "Guidance stabil",
                        "extended_change_pct": 1.9,
                    }
                ]
            }
        )
        res = svc.check_and_send_critical_market_alerts()
        self.assertEqual(res["sent"], 0)
        self.assertEqual(len(svc.deliveries), 0)

    def test_generic_sales_headline_does_not_fabricate_fresh_apple_earnings(self):
        """Generic 'Apple Black Friday sales beat expectations' news outside earnings season
        must NEVER turn a 30-day-old earnings report into a fresh days_since=0 release."""
        mbs = MorningBriefService()
        fake_fetcher = MagicMock()
        fake_fetcher.get_earnings_history.return_value = [
            {"period": "2026-10-30", "reported_eps": 1.64, "eps_estimate": 1.60, "eps_surprise_pct": 2.5, "status": "beat"}
        ]
        fake_fetcher.get_extended_hours_reaction.return_value = {"available": False}
        fake_fetcher.get_fundamentals.return_value = {}
        fake_fetcher.get_guidance_signal.return_value = {}
        fake_fetcher.info = {"shortName": "Apple Inc."}

        with patch("src.morning_brief_service.DataFetcher", return_value=fake_fetcher):
            rows = mbs._collect_earnings_results(
                watchlist_snapshot={"items": [{"kind": "ticker", "value": "AAPL"}]},
                earnings_calendar=[],
                broad_earnings=[],
                top_news=[
                    {
                        "ticker": "AAPL",
                        "title": "Apple Black Friday iPhone sales beat analyst expectations",
                        "published_at": datetime.now(timezone.utc).isoformat(),
                    }
                ],
                fast=True,
            )
        fresh_aapl = [r for r in rows if r.get("ticker") == "AAPL" and r.get("freshness") == "fresh"]
        self.assertEqual(fresh_aapl, [])


if __name__ == "__main__":
    unittest.main()
