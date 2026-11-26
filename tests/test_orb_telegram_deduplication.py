import asyncio
import os
import tempfile
import unittest
from unittest.mock import MagicMock, patch

import src.storage as storage_mod
from api import _run_deduped_session_daemon_job


class TestOrbTelegramDeduplication(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.test_db = os.path.join(self.tmp_dir.name, "test_orb_dedup.db")
        self.db_patcher = patch.object(storage_mod, "DB_PATH", self.test_db)
        self.db_patcher.start()
        storage_mod.init_db()
        self.pm = storage_mod.PortfolioManager()

    def tearDown(self):
        self.db_patcher.stop()
        self.tmp_dir.cleanup()

    def test_mark_signal_events_sent_accepts_key_only_dict(self):
        """Regression test: partial dicts like {'event_key': ...} must never raise KeyError."""
        key = "orb_us_auto_scan:2026-11-26"
        self.pm.mark_signal_events_sent([{"event_key": key}])
        sent_keys = self.pm.get_sent_signal_event_keys()
        self.assertIn(key, sent_keys)

    def test_5_minute_window_sends_orb_alert_exactly_once(self):
        """Simulates 6 consecutive 60-second ticks during 16:00-16:05 CET."""
        alert_svc = MagicMock()
        alert_svc._send_notifications.return_value = True
        cfg = MagicMock()
        in_memory_keys: set[str] = set()
        us_key = "orb_us_auto_scan:2026-11-26"

        async def _simulate_six_ticks():
            runs = []
            for _ in range(6):
                sent_keys = self.pm.get_sent_signal_event_keys()
                async def _build_card():
                    return "⚡ <b>ORB SCANNER REPORT (30M)</b>\n1. NVDA Breakout"

                ran = await _run_deduped_session_daemon_job(
                    pm=self.pm,
                    alert_svc=alert_svc,
                    cfg=cfg,
                    event_key=us_key,
                    category="orb_breakout",
                    title="ORB Breakout Scan (30m)",
                    subject="Broker Freund: 30m ORB Breakouts",
                    sent_keys=sent_keys,
                    in_memory_completed_keys=in_memory_keys,
                    build_message_coro=_build_card,
                    should_send_tg=True,
                )
                runs.append(ran)
            return runs

        runs = asyncio.run(_simulate_six_ticks())
        self.assertEqual(runs, [True, False, False, False, False, False])
        self.assertEqual(alert_svc._send_notifications.call_count, 1)
        self.assertIn(us_key, self.pm.get_sent_signal_event_keys())

        # Even after a simulated process restart (empty in-memory set), DB deduplication blocks re-sends:
        fresh_in_memory: set[str] = set()
        ran_after_restart = asyncio.run(
            _run_deduped_session_daemon_job(
                pm=self.pm,
                alert_svc=alert_svc,
                cfg=cfg,
                event_key=us_key,
                category="orb_breakout",
                title="ORB Breakout Scan (30m)",
                subject="Broker Freund: 30m ORB Breakouts",
                sent_keys=self.pm.get_sent_signal_event_keys(),
                in_memory_completed_keys=fresh_in_memory,
                build_message_coro=lambda: asyncio.sleep(0, result="duplicate"),
                should_send_tg=True,
            )
        )
        self.assertFalse(ran_after_restart)
        self.assertEqual(alert_svc._send_notifications.call_count, 1)

    def test_failed_telegram_delivery_releases_claim_for_retry(self):
        """If Telegram throws an error at 16:00, the claim is released so 16:01 succeeds once."""
        alert_svc = MagicMock()
        alert_svc._send_notifications.side_effect = [RuntimeError("Transient HTTP 502"), True]
        cfg = MagicMock()
        in_memory_keys: set[str] = set()
        us_key = "orb_us_auto_scan:2026-11-27"

        async def _build_card():
            return "⚡ <b>ORB SCANNER REPORT (30M)</b>\n1. MSFT Breakout"

        with self.assertRaises(RuntimeError):
            asyncio.run(
                _run_deduped_session_daemon_job(
                    pm=self.pm,
                    alert_svc=alert_svc,
                    cfg=cfg,
                    event_key=us_key,
                    category="orb_breakout",
                    title="ORB Breakout Scan (30m)",
                    subject="Broker Freund: 30m ORB Breakouts",
                    sent_keys=self.pm.get_sent_signal_event_keys(),
                    in_memory_completed_keys=in_memory_keys,
                    build_message_coro=_build_card,
                    should_send_tg=True,
                )
            )
        self.assertNotIn(us_key, self.pm.get_sent_signal_event_keys())

        # Second tick succeeds and permanently locks the key
        ran_retry = asyncio.run(
            _run_deduped_session_daemon_job(
                pm=self.pm,
                alert_svc=alert_svc,
                cfg=cfg,
                event_key=us_key,
                category="orb_breakout",
                title="ORB Breakout Scan (30m)",
                subject="Broker Freund: 30m ORB Breakouts",
                sent_keys=self.pm.get_sent_signal_event_keys(),
                in_memory_completed_keys=in_memory_keys,
                build_message_coro=_build_card,
                should_send_tg=True,
            )
        )
        self.assertTrue(ran_retry)
        self.assertIn(us_key, self.pm.get_sent_signal_event_keys())
        self.assertEqual(alert_svc._send_notifications.call_count, 2)


if __name__ == "__main__":
    unittest.main()
