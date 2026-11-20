import unittest
from src.performance_metrics import (
    calculate_paper_trade_german_tax_step,
    calculate_trading_journal_metrics,
    get_current_tax_loss_pool,
)


class TestGermanTaxSales(unittest.TestCase):
    def test_long_sale_with_freibetrag_and_abgeltungsteuer(self):
        # 2.000 EUR Gewinn vor Steuer, 0 EUR Verlusttopf, 1.000 EUR Freibetrag
        step = calculate_paper_trade_german_tax_step(
            gross_pnl=2002.0,
            friction=2.0,
            current_loss_pool=0.0,
            current_freibetrag=1000.0,
        )
        self.assertEqual(step["pnl_before_tax"], 2000.0)
        self.assertEqual(step["freibetrag_used"], 1000.0)
        self.assertEqual(step["freibetrag_after"], 0.0)
        self.assertEqual(step["taxable_gain_after_freibetrag"], 1000.0)
        # 25% AbgSt (250.00) + 5.5% Soli auf AbgSt (13.75) = 263.75 EUR
        self.assertEqual(step["tax_after_freibetrag_eur"], 263.75)
        self.assertEqual(step["net_after_freibetrag"], 1736.25)
        self.assertEqual(step["tax_rate_pct"], 26.375)

    def test_short_trade_journal_profit_and_tax(self):
        # SHORT: Einstieg 100 EUR, Ausstieg 80 EUR, 100 Stück -> +2.000 EUR Brutto-Gewinn!
        trades = [
            {
                "id": "short-1",
                "ticker": "SAP.DE",
                "direction": "short",
                "status": "closed",
                "entry_price": 100.0,
                "closed_price": 80.0,
                "quantity": 100,
                "closed_at": "2026-11-20T10:00:00",
            }
        ]
        metrics = calculate_trading_journal_metrics(trades, starting_capital=10000.0)
        self.assertEqual(metrics["wins"], 1)
        self.assertEqual(metrics["losses"], 0)
        self.assertGreater(metrics["net_pnl_before_tax"], 1900.0)
        self.assertEqual(metrics["freibetrag_used_eur"], 1000.0)
        self.assertEqual(metrics["freibetrag_remaining_eur"], 0.0)
        self.assertGreater(metrics["effective_tax_after_freibetrag"], 250.0)
        self.assertEqual(metrics["tax_loss_pool"], 0.0)

    def test_partial_sale_exclude_trade_id_no_double_count(self):
        # Trade 1: -500 EUR Verlust -> >500 EUR im Verlusttopf (inkl. Gebühren)
        # Trade 2 (Teilverkauf-Slice): +600 EUR Gewinn -> nutzt Verlusttopf + Rest über Freibetrag -> 0 EUR Steuer
        trades = [
            {
                "id": "loss-1",
                "ticker": "ALV.DE",
                "direction": "long",
                "status": "closed",
                "entry_price": 100.0,
                "closed_price": 95.0,
                "quantity": 100,
                "closed_at": "2026-11-19T10:00:00",
            },
            {
                "id": "slice-uuid-123",
                "ticker": "SAP.DE",
                "direction": "long",
                "status": "closed",
                "entry_price": 100.0,
                "closed_price": 106.0,
                "quantity": 100,
                "closed_at": "2026-11-20T12:00:00",
            },
        ]
        pool_before_slice = get_current_tax_loss_pool(trades, exclude_trade_id="slice-uuid-123")
        self.assertGreater(pool_before_slice["loss_pool_balance"], 500.0)
        self.assertEqual(pool_before_slice["freibetrag_remaining_eur"], 1000.0)

        pool_after_slice = get_current_tax_loss_pool(trades)
        self.assertEqual(pool_after_slice["loss_pool_balance"], 0.0)
        self.assertGreater(pool_after_slice["freibetrag_used_eur"], 0.0)
        self.assertEqual(pool_after_slice["effective_tax_after_freibetrag"], 0.0)

    def test_church_tax_8_and_9_percent_exact_formula(self):
        # 8% Kirchensteuer (BY/BW): 0.25 / (1 + 0.25*0.08) -> gesamt 27.819%
        step_8 = calculate_paper_trade_german_tax_step(
            gross_pnl=1000.0,
            friction=0.0,
            current_loss_pool=0.0,
            current_freibetrag=0.0,
            church_tax_rate=0.08,
        )
        self.assertEqual(step_8["tax_rate_pct"], 27.819)
        self.assertAlmostEqual(step_8["tax_paid_eur"], 278.19, delta=0.02)

        # 9% Kirchensteuer (übrige Bundesländer): 0.25 / (1 + 0.25*0.09) -> gesamt 27.995%
        step_9 = calculate_paper_trade_german_tax_step(
            gross_pnl=1000.0,
            friction=0.0,
            current_loss_pool=0.0,
            current_freibetrag=0.0,
            church_tax_rate=0.09,
        )
        self.assertEqual(step_9["tax_rate_pct"], 27.995)
        self.assertAlmostEqual(step_9["tax_paid_eur"], 279.95, delta=0.02)

    def test_etf_teilfreistellung_30_percent(self):
        # Aktien-ETF: 1.000 EUR Gewinn -> 30% steuerfrei -> nur 700 EUR steuerpflichtig -> 700 * 26.375% = 184.63 EUR
        step_etf = calculate_paper_trade_german_tax_step(
            gross_pnl=1000.0,
            friction=0.0,
            current_loss_pool=0.0,
            current_freibetrag=0.0,
            teilfreistellung_pct=30.0,
        )
        self.assertEqual(step_etf["taxable_gain"], 700.0)
        self.assertAlmostEqual(step_etf["tax_paid_eur"], 184.63, delta=0.01)
        self.assertAlmostEqual(step_etf["net_after_tax"], 815.37, delta=0.01)

    def test_us_stock_usd_to_eur_conversion_before_tax(self):
        # US stock NVDA: +1.085 USD Gewinn -> ~1.000 EUR Gewinn vor FX-Gebühr -> bleibt komplett unter 1.000 EUR Freibetrag -> 0 EUR Steuer!
        trades = [
            {
                "id": "us-1",
                "ticker": "NVDA",
                "direction": "long",
                "status": "closed",
                "entry_price": 100.0,
                "closed_price": 110.85,
                "quantity": 100,
                "closed_at": "2026-11-20T14:00:00",
            }
        ]
        metrics = calculate_trading_journal_metrics(trades, starting_capital=10000.0)
        self.assertLess(metrics["net_pnl_before_tax"], 1000.0)
        self.assertEqual(metrics["effective_tax_after_freibetrag"], 0.0)
        self.assertGreater(metrics["freibetrag_remaining_eur"], 0.0)


if __name__ == "__main__":
    unittest.main()
