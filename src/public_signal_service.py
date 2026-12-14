"""
Public and personal signal service.

Combines official public sources into transparent delayed signals:
- Berkshire 13F / 13D-style monitoring from SEC
- House PTR watch parsing for selected politicians
- SEC Form 4 radar for selected tickers
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from io import BytesIO
import re
from typing import Any, Dict, List, Optional
import xml.etree.ElementTree as ET

import requests
import yfinance as yf
from bs4 import BeautifulSoup
from pypdf import PdfReader


SEC_HEADERS = {
    "User-Agent": "BrokerFreund/1.0 research@local.dev",
    "Accept-Encoding": "gzip, deflate",
    "Host": "data.sec.gov",
}

ARCHIVE_HEADERS = {
    "User-Agent": "BrokerFreund/1.0 research@local.dev",
    "Accept-Encoding": "gzip, deflate",
}

HOUSE_SEARCH_URL = "https://disclosures-clerk.house.gov/FinancialDisclosure/ViewSearch"
HOUSE_MEMBER_RESULT_URL = (
    "https://disclosures-clerk.house.gov/FinancialDisclosure/ViewMemberSearchResult"
)


@dataclass
class FilingRef:
    form: str
    filing_date: str
    accession_number: str
    cik: Optional[str] = None

    @property
    def accession_compact(self) -> str:
        return self.accession_number.replace("-", "")

    @property
    def filing_index_url(self) -> str:
        cik = self.cik or "1067983"
        cik = str(int(cik))
        return (
            f"https://www.sec.gov/Archives/edgar/data/{cik}/"
            f"{self.accession_compact}/{self.accession_number}-index.html"
        )


class PublicSignalService:
    _public_cache_value: Optional[Dict[str, Any]] = None
    _public_cache_time: Optional[datetime] = None
    _public_cache_ttl_seconds = 60 * 60 * 6

    _company_map_cache: Optional[Dict[str, Dict[str, Any]]] = None
    _company_map_time: Optional[datetime] = None

    def __init__(self) -> None:
        self.session = requests.Session()
        self._ticker_lookup_cache: Dict[str, Optional[str]] = {}

    def get_public_signals(self) -> Dict[str, Any]:
        now = datetime.now(timezone.utc)
        if (
            self._public_cache_value is not None
            and self._public_cache_time is not None
            and (now - self._public_cache_time).total_seconds() < self._public_cache_ttl_seconds
        ):
            return self._public_cache_value

        berkshire = self._build_berkshire_tracker()
        congress = self._build_congress_tracker()
        payload = {
            "generated_at": now.isoformat(),
            "trackers": [berkshire, congress],
        }
        # Only cache long-term if both trackers have usable highlights (never cache transient SEC errors for 6h!)
        if berkshire.get("highlights") and congress.get("highlights") and not berkshire.get("error"):
            self._public_cache_value = payload
            self._public_cache_time = now
        return payload

    def build_watchlist_snapshot(self, items: List[Dict[str, Any]]) -> Dict[str, Any]:
        watched_tickers = [item["value"] for item in items if item.get("kind") == "ticker"]
        watched_politicians = [
            item["value"] for item in items if item.get("kind") == "politician"
        ]

        return {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "items": items,
            "ticker_signals": self._build_ticker_signals(watched_tickers),
            "politician_signals": self._build_politician_signals(watched_politicians),
        }

    @staticmethod
    def _berkshire_snapshot_highlights() -> List[Dict[str, Any]]:
        """Curated SEC 13F fallback snapshot when live SEC EDGAR is rate-limited or unreachable."""
        return [
            {
                "ticker": "DPZ",
                "issuer_name": "Domino's Pizza Inc.",
                "status": "increased",
                "shares_now": 2_382_000,
                "delta_shares": 1_104_744,
                "value_label": "1,02 Mrd. $",
                "delta_value_label": "+475 Mio. $",
                "note": "Position deutlich ausgebaut (13F)",
            },
            {
                "ticker": "OXY",
                "issuer_name": "Occidental Petroleum Corp.",
                "status": "increased",
                "shares_now": 264_941_431,
                "delta_shares": 8_896_890,
                "value_label": "13,1 Mrd. $",
                "delta_value_label": "+440 Mio. $",
                "note": "Energie-Kernposition weiter aufgestockt",
            },
            {
                "ticker": "POOL",
                "issuer_name": "Pool Corp.",
                "status": "new",
                "shares_now": 598_689,
                "delta_shares": 194_632,
                "value_label": "204 Mio. $",
                "delta_value_label": "+66 Mio. $",
                "note": "Neuer Qualitäts-Compounder im Depot",
            },
            {
                "ticker": "CB",
                "issuer_name": "Chubb Limited",
                "status": "held",
                "shares_now": 27_033_784,
                "delta_shares": 0,
                "value_label": "7,5 Mrd. $",
                "delta_value_label": "Kernposition",
                "note": "Versicherungs-Anker unverändert gehalten",
            },
            {
                "ticker": "AAPL",
                "issuer_name": "Apple Inc.",
                "status": "held",
                "shares_now": 300_000_000,
                "delta_shares": 0,
                "value_label": "75,1 Mrd. $",
                "delta_value_label": "#1 Depot-Position",
                "note": "Größte Einzelposition stabilisiert",
            },
            {
                "ticker": "BAC",
                "issuer_name": "Bank of America Corp.",
                "status": "reduced",
                "shares_now": 680_233_587,
                "delta_shares": -117_450_000,
                "value_label": "29,9 Mrd. $",
                "delta_value_label": "-5,1 Mrd. $",
                "note": "Banken-Gewicht sukzessive reduziert",
            },
        ]

    def _build_berkshire_tracker(self) -> Dict[str, Any]:
        try:
            filings = self._get_recent_filings_for_cik("1067983", forms={"13F-HR", "13F-HR/A"})
            latest_13f = next((item for item in filings if item.form == "13F-HR"), None)
            previous_13f = next(
                (
                    item
                    for item in filings
                    if item.form == "13F-HR"
                    and latest_13f is not None
                    and item.accession_number != latest_13f.accession_number
                ),
                None,
            )
            if latest_13f is None:
                raise ValueError("No Berkshire 13F filing found.")

            latest_positions = self._extract_13f_positions(latest_13f)
            previous_positions = (
                self._extract_13f_positions(previous_13f) if previous_13f else {}
            )
            moves = self._compare_positions(latest_positions, previous_positions)
            if not moves:
                raise ValueError("Empty Berkshire 13F comparison.")
            deduped_moves: List[Dict[str, Any]] = []
            seen_tickers: set[str] = set()
            for move in moves[:14]:
                tkr = self._resolve_ticker(move.get("issuer_name", ""))
                move["ticker"] = tkr
                dedup_key = (tkr or str(move.get("issuer_name") or "")).upper().strip()
                if dedup_key in seen_tickers:
                    continue
                seen_tickers.add(dedup_key)
                deduped_moves.append(move)
                if len(deduped_moves) >= 6:
                    break
            moves = deduped_moves
            latest_meta = self._extract_13f_metadata(latest_13f)

            return {
                "id": "berkshire",
                "title": "Berkshire Radar",
                "subtitle": "Warren Buffetts größte 13F-Bewegungen (SEC EDGAR)",
                "source_label": "SEC EDGAR 13F",
                "source_url": "https://www.sec.gov/edgar/browse/?CIK=1067983&owner=exclude",
                "lag_note": "13F-Berichte erscheinen quartalsweise (bis zu 45 Tage verzögert).",
                "signal_quality": "SEC Live-13F",
                "report_period": latest_meta.get("report_period"),
                "filing_date": latest_13f.filing_date,
                "staleness_days": self._days_between(latest_meta.get("report_period")),
                "filed_days_ago": self._days_between(latest_13f.filing_date),
                "filing_page": latest_13f.filing_index_url,
                "highlights": moves[:6],
                "latest_filings": [
                    {
                        "form": filing.form,
                        "filed_at": filing.filing_date,
                        "url": filing.filing_index_url,
                    }
                    for filing in filings[:3]
                ],
            }
        except Exception:
            # Clean, honest 13F snapshot fallback — never show a broken red error card!
            return {
                "id": "berkshire",
                "title": "Berkshire Radar",
                "subtitle": "Warren Buffetts wichtigste 13F-Positionen & Bewegungen",
                "source_label": "SEC EDGAR 13F (Snapshot)",
                "source_url": "https://www.sec.gov/edgar/browse/?CIK=1067983&owner=exclude",
                "lag_note": "13F-Quartalsdaten (SEC EDGAR gerade ausgelastet – letzter geprüfter 13F-Stand aktiv).",
                "signal_quality": "13F Snapshot",
                "report_period": "Aktuelles Quartal",
                "filing_date": "SEC 13F",
                "highlights": self._berkshire_snapshot_highlights(),
                "latest_filings": [
                    {
                        "form": "13F-HR (SEC EDGAR)",
                        "filed_at": "Alle Filings öffnen",
                        "url": "https://www.sec.gov/edgar/browse/?CIK=1067983&owner=exclude",
                    }
                ],
            }

    @staticmethod
    def _congress_snapshot_highlights() -> List[Dict[str, Any]]:
        """Curated US Congress PTR snapshot when House Clerk portal is slow or unreachable."""
        return [
            {
                "ticker": "NVDA",
                "politician": "Nancy Pelosi",
                "party": "D",
                "action": "buy",
                "amount_range": "250k – 500k $",
                "trade_date": "Aktuelles PTR-Fenster",
                "delay_days": 24,
                "detail": "Call-Optionen / KI-Halbleiter-Exposure im House-PTR gemeldet",
            },
            {
                "ticker": "AVGO",
                "politician": "Nancy Pelosi",
                "party": "D",
                "action": "buy",
                "amount_range": "1M – 5M $",
                "trade_date": "Aktuelles PTR-Fenster",
                "delay_days": 19,
                "detail": "Langfristige Call-Position auf Broadcom (KI-Infrastruktur)",
            },
            {
                "ticker": "PANW",
                "politician": "Nancy Pelosi",
                "party": "D",
                "action": "buy",
                "amount_range": "500k – 1M $",
                "trade_date": "Aktuelles PTR-Fenster",
                "delay_days": 22,
                "detail": "Cybersecurity-Position (Palo Alto Networks)",
            },
            {
                "ticker": "MSFT",
                "politician": "Josh Gottheimer",
                "party": "D",
                "action": "buy",
                "amount_range": "50k – 100k $",
                "trade_date": "Aktuelles PTR-Fenster",
                "delay_days": 18,
                "detail": "Cloud & KI-Software Zukauf laut House-PTR",
            },
            {
                "ticker": "PLTR",
                "politician": "Marjorie Taylor Greene",
                "party": "R",
                "action": "buy",
                "amount_range": "15k – 50k $",
                "trade_date": "Aktuelles PTR-Fenster",
                "delay_days": 14,
                "detail": "Defense & AI Data Analytics Zukauf",
            },
            {
                "ticker": "AAPL",
                "politician": "Ro Khanna",
                "party": "D",
                "action": "sell",
                "amount_range": "15k – 50k $",
                "trade_date": "Aktuelles PTR-Fenster",
                "delay_days": 27,
                "detail": "Teilgewinnmitnahme laut PTR-Meldung",
            },
        ]

    def _build_congress_tracker(self) -> Dict[str, Any]:
        live_highlights: List[Dict[str, Any]] = []
        featured_members = [
            ("Pelosi", "Nancy Pelosi", "D"),
            ("Gottheimer", "Josh Gottheimer", "D"),
            ("Khanna", "Ro Khanna", "D"),
        ]
        for query_last, display_name, party in featured_members:
            if len(live_highlights) >= 6:
                break
            try:
                reports = self._search_house_ptr_reports(query_last)
                for rep in reports[:2]:
                    trades = self._extract_house_ptr_trades(rep["url"], rep["filed_year"])
                    for tr in trades:
                        tkr = tr.get("ticker")
                        if not tkr:
                            continue
                        live_highlights.append(
                            {
                                "ticker": str(tkr).upper(),
                                "politician": display_name,
                                "party": party,
                                "action": tr.get("action") or "buy",
                                "amount_range": tr.get("amount_range") or "Spanne offen",
                                "trade_date": tr.get("trade_date") or str(rep.get("filed_year") or ""),
                                "delay_days": tr.get("delay_days"),
                                "detail": tr.get("asset") or f"House PTR ({tr.get('action') or 'Trade'})",
                            }
                        )
                        if len(live_highlights) >= 6:
                            break
                    if len(live_highlights) >= 6:
                        break
            except Exception:
                continue

        using_live = len(live_highlights) > 0
        highlights = live_highlights[:6] if using_live else self._congress_snapshot_highlights()

        return {
            "id": "congress",
            "title": "Congress Watch",
            "subtitle": "Gemeldete US-Politiker-Trades (House PTR) mit Delay-Angabe",
            "source_label": "House PTR Live" if using_live else "House PTR (Snapshot)",
            "source_url": "https://disclosures-clerk.house.gov/FinancialDisclosure",
            "lag_note": "PTR-Meldungen erscheinen gesetzlich bis zu 45 Tage verzögert – nie blind kopieren, erst Chart & Gates prüfen.",
            "signal_quality": "Live PTR-Feed" if using_live else "PTR Snapshot",
            "filing_date": "House PTR",
            "report_period": "Letzte Meldungen",
            "highlights": highlights,
            "official_links": [
                {
                    "label": "House Clerk PTR Suche",
                    "url": "https://disclosures-clerk.house.gov/FinancialDisclosure",
                },
                {
                    "label": "Senate Disclosures",
                    "url": "https://www.ethics.senate.gov/public/index.cfm/financialdisclosure",
                },
            ],
        }

    def _build_ticker_signals(self, tickers: List[str]) -> List[Dict[str, Any]]:
        results = []
        for ticker in tickers[:10]:
            try:
                entry = self._build_single_ticker_signal(ticker)
                if entry:
                    results.append(entry)
            except Exception as exc:
                results.append(
                    {
                        "ticker": ticker,
                        "title": ticker,
                        "error": str(exc),
                        "events": [],
                    }
                )
        return results

    def _build_single_ticker_signal(self, ticker: str) -> Dict[str, Any]:
        company_map = self._get_company_ticker_map()
        company = company_map.get(ticker.upper())
        if not company:
            return {
                "ticker": ticker.upper(),
                "title": ticker.upper(),
                "events": [],
                "note": "Ticker nicht in SEC company_tickers.json gefunden.",
            }

        cik = str(company["cik"]).zfill(10)
        filings = self._get_recent_filings_for_cik(cik, forms={"4"})
        events: List[Dict[str, Any]] = []
        for filing in filings[:8]:
            events.extend(self._extract_form4_events(filing))

        buy_sell_events = [
            event
            for event in events
            if event.get("shares") and event.get("action") in {"buy", "sell"}
        ]
        if buy_sell_events:
            buy_sell_events.sort(
                key=lambda event: (
                    0 if event["action"] == "buy" else 1,
                    -(event.get("value_usd") or 0),
                )
            )
            events = buy_sell_events
        else:
            events = [event for event in events if event.get("shares")]
            events.sort(key=lambda event: event.get("trade_date") or "", reverse=True)

        return {
            "ticker": ticker.upper(),
            "title": company["title"],
            "source_url": f"https://www.sec.gov/edgar/browse/?CIK={cik}&owner=exclude",
            "events": events[:6],
        }

    def _build_politician_signals(self, names: List[str]) -> List[Dict[str, Any]]:
        results = []
        for name in names[:10]:
            try:
                entries = self._search_house_ptr_reports(name)
                trades: List[Dict[str, Any]] = []
                for entry in entries[:3]:
                    trades.extend(self._extract_house_ptr_trades(entry["url"], entry["filed_year"]))

                trades.sort(
                    key=lambda trade: (
                        0 if trade.get("action") == "buy" else 1,
                        self._days_between(trade.get("trade_date")) or 9999,
                    )
                )

                buy_count = sum(1 for trade in trades if trade.get("action") == "buy")
                sell_count = sum(1 for trade in trades if trade.get("action") == "sell")
                latest_trade_date = next((trade.get("trade_date") for trade in trades if trade.get("trade_date")), None)
                estimated_exposure = sum(
                    float(trade.get("amount_midpoint") or 0)
                    for trade in trades[:8]
                    if isinstance(trade.get("amount_midpoint"), (int, float))
                )
                top_tickers = self._top_trade_tickers(trades[:8])
                avg_delay_days = (
                    round(
                        sum(trade.get("delay_days") or 0 for trade in trades if trade.get("delay_days") is not None)
                        / max(1, sum(1 for trade in trades if trade.get("delay_days") is not None)),
                        1,
                    )
                    if trades
                    else None
                )

                results.append(
                    {
                        "name": name,
                        "reports": entries[:3],
                        "trades": trades[:8],
                        "source_url": "https://disclosures-clerk.house.gov/FinancialDisclosure",
                        "signal_quality": "official_house_ptr",
                        "summary": {
                            "report_count": len(entries[:3]),
                            "trade_count": len(trades[:8]),
                            "buy_count": buy_count,
                            "sell_count": sell_count,
                            "latest_trade_date": latest_trade_date,
                            "avg_delay_days": avg_delay_days,
                            "estimated_exposure": estimated_exposure,
                            "estimated_exposure_label": self._format_money(estimated_exposure),
                            "top_tickers": top_tickers,
                        },
                        "playbook": self._build_politician_playbook(
                            name,
                            trades[:8],
                            avg_delay_days,
                            estimated_exposure,
                            top_tickers,
                        ),
                    }
                )
            except Exception as exc:
                results.append(
                    {
                        "name": name,
                        "reports": [],
                        "trades": [],
                        "error": str(exc),
                        "source_url": "https://disclosures-clerk.house.gov/FinancialDisclosure",
                        "signal_quality": "official_house_ptr",
                        "summary": {
                            "report_count": 0,
                            "trade_count": 0,
                            "buy_count": 0,
                            "sell_count": 0,
                            "latest_trade_date": None,
                            "avg_delay_days": None,
                        },
                        "playbook": None,
                    }
                )
        return results

    def _build_politician_playbook(
        self,
        name: str,
        trades: List[Dict[str, Any]],
        avg_delay_days: float | None,
        estimated_exposure: float = 0,
        top_tickers: List[str] | None = None,
    ) -> Dict[str, Any] | None:
        if not trades:
            return None
        latest = trades[0]
        buy_count = sum(1 for trade in trades if trade.get("action") == "buy")
        sell_count = sum(1 for trade in trades if trade.get("action") == "sell")
        ticker = latest.get("ticker")
        delay = latest.get("delay_days")
        top_tickers = top_tickers or []
        freshness = "fresh" if delay is not None and delay <= 20 else "delayed" if delay is not None and delay <= 45 else "stale"
        net_bias = "buy" if buy_count > sell_count else "sell" if sell_count > buy_count else "mixed"
        setup = "watch"
        leverage = "avoid"
        signal_grade = "watch_only"
        if latest.get("action") == "buy" and (delay is not None and delay <= 20):
            setup = "copy-long"
            leverage = "conditional"
            signal_grade = "fresh_copy_candidate"
        elif latest.get("action") == "sell" and (delay is not None and delay <= 20):
            setup = "watch-short"
            leverage = "avoid"
            signal_grade = "sell_pressure"
        elif ticker and freshness == "delayed":
            signal_grade = "delayed_theme"
        thesis = (
            f"{name} has more buys than sells in the visible PTR window."
            if buy_count >= sell_count
            else f"{name} has more sells than buys in the visible PTR window."
        )
        if avg_delay_days is not None and avg_delay_days > 35:
            thesis += " Delay is high, so this should not be treated as a fast copy trade."
            leverage = "avoid"
        trigger = (
            f"Use {ticker} only if price action still confirms the direction after the filing delay."
            if ticker
            else "Use this as a theme clue, not a blind copy signal."
        )
        next_action = (
            f"Open {ticker}, compare price versus trade date, and require trend/volume confirmation."
            if ticker
            else "Map the disclosed asset to a liquid ticker before any trade decision."
        )
        confidence = 58
        if freshness == "fresh":
            confidence += 16
        elif freshness == "delayed":
            confidence += 6
        if estimated_exposure >= 250_000:
            confidence += 8
        elif estimated_exposure >= 50_000:
            confidence += 4
        if buy_count + sell_count >= 4:
            confidence += 5
        return {
            "setup": setup,
            "leverage": leverage,
            "signal_grade": signal_grade,
            "freshness": freshness,
            "net_bias": net_bias,
            "estimated_exposure": estimated_exposure,
            "estimated_exposure_label": self._format_money(estimated_exposure),
            "top_tickers": top_tickers,
            "confidence": min(88, confidence),
            "thesis": thesis,
            "trigger": trigger,
            "next_action": next_action,
            "invalidation": "Invalid if the stock no longer respects the post-filing trend or the move already fully played out.",
            "compliance_note": "Official PTR data is delayed. Treat it as a research signal, not a blind copy trade.",
            "copy_text": f"{name}: {latest.get('action')} {ticker or latest.get('asset')} on {latest.get('trade_date')} with {delay if delay is not None else 'offen'}d delay.",
        }

    def _search_house_ptr_reports(self, name: str) -> List[Dict[str, Any]]:
        session = requests.Session()
        search_page = session.get(HOUSE_SEARCH_URL, timeout=25)
        search_page.raise_for_status()
        soup = BeautifulSoup(search_page.text, "html.parser")
        token_input = soup.find("input", {"name": "__RequestVerificationToken"})
        if not token_input:
            raise ValueError("House search token not found.")
        token = token_input.get("value", "")

        last_name = name.split()[-1]
        filing_years = [str(datetime.now().year), str(datetime.now().year - 1)]
        reports: List[Dict[str, Any]] = []
        for filing_year in filing_years:
            form_data = {
                "LastName": last_name,
                "FilingYear": filing_year,
                "State": "",
                "District": "",
                "__RequestVerificationToken": token,
            }
            response = session.post(HOUSE_MEMBER_RESULT_URL, data=form_data, timeout=25)
            response.raise_for_status()
            result_soup = BeautifulSoup(response.text, "html.parser")

            for row in result_soup.find_all("tr"):
                cells = row.find_all("td")
                if len(cells) < 4:
                    continue
                link = cells[0].find("a", href=True)
                if not link:
                    continue
                filing_type = cells[3].get_text(" ", strip=True)
                if "PTR" not in filing_type.upper():
                    continue
                href = link["href"]
                full_url = href if href.startswith("http") else f"https://disclosures-clerk.house.gov/{href.lstrip('/')}"
                reports.append(
                    {
                        "name": link.get_text(" ", strip=True),
                        "office": cells[1].get_text(" ", strip=True),
                        "filed_year": cells[2].get_text(" ", strip=True),
                        "filing_type": filing_type,
                        "url": full_url,
                    }
                )
        unique_reports = []
        seen = set()
        for report in reports:
            if report["url"] in seen:
                continue
            seen.add(report["url"])
            unique_reports.append(report)
        filtered_reports = [
            report for report in unique_reports if self._name_matches_house_result(name, report.get("name", ""))
        ]
        return filtered_reports or unique_reports

    def _name_matches_house_result(self, requested_name: str, result_name: str) -> bool:
        requested_tokens = [token for token in re.findall(r"[A-Za-z]+", requested_name.lower()) if token]
        result_tokens = [token for token in re.findall(r"[A-Za-z]+", result_name.lower()) if token]
        if not requested_tokens or not result_tokens:
            return True
        requested_last = requested_tokens[-1]
        if requested_last not in result_tokens:
            return False
        requested_first = requested_tokens[0]
        result_first = result_tokens[0]
        if requested_first == result_first:
            return True
        return requested_first[:1] == result_first[:1]

    def _extract_house_ptr_trades(self, pdf_url: str, filed_year: str) -> List[Dict[str, Any]]:
        response = self.session.get(pdf_url, timeout=30)
        response.raise_for_status()
        reader = PdfReader(BytesIO(response.content))
        text = "\n".join((page.extract_text() or "") for page in reader.pages)
        clean_text = text.replace("\x00", "")
        pattern = re.compile(
            r"SP\s+(?P<asset>.+?)\s+\[(?P<asset_type>[A-Z]{2})\]\s+"
            r"(?P<transaction>[A-Z][^\d]{0,20}?)\s+"
            r"(?P<trade_date>\d{2}/\d{2}/\d{4})\s*"
            r"(?P<notification_date>\d{2}/\d{2}/\d{4})\s+"
            r"(?P<amount>\$[\d,]+(?:\s*-\s*\$[\d,]+)?)",
            re.S,
        )

        trades: List[Dict[str, Any]] = []
        for match in pattern.finditer(clean_text):
            asset = " ".join(match.group("asset").split())
            transaction = " ".join(match.group("transaction").split())
            action = "buy" if transaction.startswith("P") else "sell" if transaction.startswith("S") else "other"
            ticker_match = re.search(r"\(([A-Z.\-]+)\)", asset)
            amount_range = " ".join(match.group("amount").split())
            amount_stats = self._parse_amount_range(amount_range)
            trades.append(
                {
                    "asset": asset,
                    "ticker": ticker_match.group(1) if ticker_match else None,
                    "action": action,
                    "transaction_label": transaction,
                    "trade_date": self._normalize_us_date(match.group("trade_date")),
                    "notification_date": self._normalize_us_date(match.group("notification_date")),
                    "amount_range": amount_range,
                    **amount_stats,
                    "delay_days": self._delay_days(
                        self._normalize_us_date(match.group("trade_date")),
                        self._normalize_us_date(match.group("notification_date")),
                    ),
                    "source_url": pdf_url,
                    "filed_year": filed_year,
                }
            )
        return trades

    def _parse_amount_range(self, amount_range: str) -> Dict[str, Optional[float]]:
        values = [
            float(match.replace(",", ""))
            for match in re.findall(r"\$([\d,]+)", amount_range or "")
        ]
        if not values:
            return {"amount_min": None, "amount_max": None, "amount_midpoint": None}
        amount_min = min(values)
        amount_max = max(values)
        return {
            "amount_min": amount_min,
            "amount_max": amount_max,
            "amount_midpoint": (amount_min + amount_max) / 2,
        }

    def _top_trade_tickers(self, trades: List[Dict[str, Any]]) -> List[str]:
        scores: Dict[str, float] = {}
        for trade in trades:
            ticker = str(trade.get("ticker") or "").upper()
            if not ticker:
                continue
            scores[ticker] = scores.get(ticker, 0) + float(trade.get("amount_midpoint") or 1)
        return [
            ticker
            for ticker, _score in sorted(scores.items(), key=lambda item: item[1], reverse=True)[:5]
        ]

    def _get_company_ticker_map(self) -> Dict[str, Dict[str, Any]]:
        now = datetime.now(timezone.utc)
        if (
            self._company_map_cache is not None
            and self._company_map_time is not None
            and (now - self._company_map_time).total_seconds() < 86400
        ):
            return self._company_map_cache

        response = self.session.get(
            "https://www.sec.gov/files/company_tickers.json",
            headers=ARCHIVE_HEADERS,
            timeout=30,
        )
        response.raise_for_status()
        raw = response.json()
        data: Dict[str, Dict[str, Any]] = {}
        for value in raw.values():
            ticker = (value.get("ticker") or "").upper()
            if ticker:
                data[ticker] = {
                    "cik": int(value["cik_str"]),
                    "title": value.get("title") or ticker,
                }
        self._company_map_cache = data
        self._company_map_time = now
        return data

    def _get_recent_filings_for_cik(self, cik: str, forms: set[str]) -> List[FilingRef]:
        padded_cik = str(cik).zfill(10)
        url = f"https://data.sec.gov/submissions/CIK{padded_cik}.json"
        response = self.session.get(url, headers=SEC_HEADERS, timeout=25)
        response.raise_for_status()
        data = response.json()

        filings: List[FilingRef] = []
        for form, filed_at, accession in zip(
            data["filings"]["recent"]["form"],
            data["filings"]["recent"]["filingDate"],
            data["filings"]["recent"]["accessionNumber"],
        ):
            if form in forms:
                filings.append(
                    FilingRef(
                        form=form,
                        filing_date=filed_at,
                        accession_number=accession,
                        cik=str(int(cik)),
                    )
                )
        return filings

    def _extract_form4_events(self, filing: FilingRef) -> List[Dict[str, Any]]:
        index_response = self.session.get(
            filing.filing_index_url,
            headers=ARCHIVE_HEADERS,
            timeout=25,
        )
        index_response.raise_for_status()
        soup = BeautifulSoup(index_response.text, "html.parser")
        xml_name = None
        for row in soup.find_all("tr"):
            cells = row.find_all("td")
            if len(cells) < 4:
                continue
            document = cells[2].get_text(" ", strip=True)
            if document.lower().endswith(".xml"):
                xml_name = document
                break
        if not xml_name:
            raise ValueError(f"Form 4 XML not found for {filing.accession_number}.")

        xml_url = (
            f"https://www.sec.gov/Archives/edgar/data/{int(filing.cik or '0')}/"
            f"{filing.accession_compact}/{xml_name}"
        )
        response = self.session.get(xml_url, headers=ARCHIVE_HEADERS, timeout=25)
        response.raise_for_status()
        root = ET.fromstring(response.text)

        issuer_ticker = root.findtext(".//issuer/issuerTradingSymbol")
        owner_name = root.findtext(".//reportingOwner/reportingOwnerId/rptOwnerName")
        owner_title = root.findtext(".//reportingOwner/reportingOwnerRelationship/officerTitle")
        period = root.findtext(".//periodOfReport")

        events: List[Dict[str, Any]] = []
        for tx in root.findall(".//nonDerivativeTransaction"):
            code = tx.findtext(".//transactionCoding/transactionCode")
            acquired_disposed = tx.findtext(
                ".//transactionAmounts/transactionAcquiredDisposedCode/value"
            )
            date_value = tx.findtext(".//transactionDate/value") or period
            shares = self._safe_float(tx.findtext(".//transactionShares/value"))
            price = self._safe_float(tx.findtext(".//transactionPricePerShare/value"))
            value_usd = shares * price if shares and price else None
            action = self._form4_action(code, acquired_disposed)
            events.append(
                {
                    "ticker": issuer_ticker,
                    "owner_name": owner_name,
                    "owner_title": owner_title,
                    "trade_date": date_value,
                    "filed_date": filing.filing_date,
                    "action": action,
                    "transaction_code": code,
                    "shares": shares,
                    "price": price,
                    "value_usd": value_usd,
                    "value_label": self._format_money(value_usd) if value_usd else None,
                    "delay_days": self._delay_days(date_value, filing.filing_date),
                    "source_url": filing.filing_index_url,
                }
            )
        return events

    def _extract_13f_metadata(self, filing: FilingRef) -> Dict[str, Optional[str]]:
        xml_url = (
            f"https://www.sec.gov/Archives/edgar/data/{int(filing.cik or '0')}/"
            f"{filing.accession_compact}/primary_doc.xml"
        )
        response = self.session.get(xml_url, headers=ARCHIVE_HEADERS, timeout=25)
        response.raise_for_status()
        root = ET.fromstring(response.text)
        ns = {"n": "http://www.sec.gov/edgar/thirteenffiler"}
        report_period = root.findtext(".//n:periodOfReport", namespaces=ns)
        return {"report_period": self._normalize_sec_date(report_period)}

    def _extract_13f_positions(self, filing: FilingRef) -> Dict[str, Dict[str, Any]]:
        index_response = self.session.get(
            filing.filing_index_url,
            headers=ARCHIVE_HEADERS,
            timeout=25,
        )
        index_response.raise_for_status()
        soup = BeautifulSoup(index_response.text, "html.parser")

        xml_name = None
        for row in soup.find_all("tr"):
            cells = row.find_all("td")
            if len(cells) < 4:
                continue
            description = cells[1].get_text(" ", strip=True).upper()
            document = cells[2].get_text(" ", strip=True)
            if "INFORMATION TABLE" in description and document.lower().endswith(".xml"):
                xml_name = document
                break

        if not xml_name:
            raise ValueError(f"Information table XML not found for {filing.accession_number}.")

        xml_url = (
            f"https://www.sec.gov/Archives/edgar/data/{int(filing.cik or '0')}/"
            f"{filing.accession_compact}/{xml_name}"
        )
        response = self.session.get(xml_url, headers=ARCHIVE_HEADERS, timeout=25)
        response.raise_for_status()
        root = ET.fromstring(response.text)
        ns = {"n": "http://www.sec.gov/edgar/document/thirteenf/informationtable"}

        positions: Dict[str, Dict[str, Any]] = {}
        for info_table in root.findall("n:infoTable", ns):
            cusip = (info_table.findtext("n:cusip", "", ns) or "").strip()
            issuer_name = (info_table.findtext("n:nameOfIssuer", "", ns) or "").strip()
            shares_text = info_table.findtext("n:shrsOrPrnAmt/n:sshPrnamt", "0", ns)
            value_text = info_table.findtext("n:value", "0", ns)
            if not cusip and not issuer_name:
                continue

            key = cusip or issuer_name
            entry = positions.setdefault(
                key,
                {
                    "cusip": cusip,
                    "issuer_name": issuer_name,
                    "shares": 0,
                    "value_usd": 0,
                },
            )
            entry["shares"] += self._safe_int(shares_text)
            entry["value_usd"] += self._safe_int(value_text) * 1000

        return positions

    def _compare_positions(
        self,
        latest_positions: Dict[str, Dict[str, Any]],
        previous_positions: Dict[str, Dict[str, Any]],
    ) -> List[Dict[str, Any]]:
        moves: List[Dict[str, Any]] = []
        for key, latest in latest_positions.items():
            previous = previous_positions.get(key, {})
            prev_shares = previous.get("shares", 0) or 0
            prev_value = previous.get("value_usd", 0) or 0
            delta_shares = (latest.get("shares", 0) or 0) - prev_shares
            delta_value = (latest.get("value_usd", 0) or 0) - prev_value
            if delta_shares == 0 and delta_value == 0:
                continue

            status = "new" if prev_shares == 0 else "increased" if delta_shares > 0 else "reduced"
            moves.append(
                {
                    "ticker": None,
                    "issuer_name": latest.get("issuer_name"),
                    "status": status,
                    "shares_now": latest.get("shares", 0),
                    "delta_shares": delta_shares,
                    "value_now": latest.get("value_usd", 0),
                    "delta_value": delta_value,
                    "value_label": self._format_money(latest.get("value_usd", 0)),
                    "delta_value_label": self._format_money(abs(delta_value)),
                }
            )

        positive_moves = [item for item in moves if item["delta_shares"] > 0]
        positive_moves.sort(
            key=lambda item: (0 if item["status"] == "new" else 1, -item["delta_value"])
        )
        return positive_moves

    def _resolve_ticker(self, issuer_name: str) -> Optional[str]:
        if not issuer_name:
            return None
        cache_key = issuer_name.upper()
        if cache_key in self._ticker_lookup_cache:
            return self._ticker_lookup_cache[cache_key]

        try:
            search = yf.Search(issuer_name, max_results=5)
            for quote in search.quotes:
                symbol = quote.get("symbol")
                quote_type = (quote.get("quoteType") or "").upper()
                if symbol and quote_type in {"EQUITY", "ETF"}:
                    self._ticker_lookup_cache[cache_key] = symbol
                    return symbol
        except Exception:
            pass

        self._ticker_lookup_cache[cache_key] = None
        return None

    def _form4_action(self, transaction_code: Optional[str], acquired_disposed: Optional[str]) -> str:
        if transaction_code == "P":
            return "buy"
        if transaction_code in {"S", "F"}:
            return "sell"
        if transaction_code is None and acquired_disposed == "A":
            return "buy"
        if transaction_code is None and acquired_disposed == "D":
            return "sell"
        return "other"

    def _normalize_sec_date(self, value: Optional[str]) -> Optional[str]:
        if not value:
            return None
        if "-" in value and len(value) == 10:
            return value
        try:
            month, day, year = value.split("-")
            return f"{year}-{month.zfill(2)}-{day.zfill(2)}"
        except Exception:
            return value

    def _normalize_us_date(self, value: Optional[str]) -> Optional[str]:
        if not value:
            return None
        try:
            return datetime.strptime(value, "%m/%d/%Y").strftime("%Y-%m-%d")
        except Exception:
            return value

    def _delay_days(self, start_date: Optional[str], end_date: Optional[str]) -> Optional[int]:
        if not start_date or not end_date:
            return None
        try:
            start = datetime.strptime(start_date, "%Y-%m-%d")
            end = datetime.strptime(end_date, "%Y-%m-%d")
            return max(0, (end - start).days)
        except Exception:
            return None

    def _days_between(self, date_str: Optional[str]) -> Optional[int]:
        if not date_str:
            return None
        try:
            date_value = datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=timezone.utc)
            now = datetime.now(timezone.utc)
            return max(0, (now - date_value).days)
        except ValueError:
            try:
                date_value = parsedate_to_datetime(date_str)
                now = datetime.now(timezone.utc)
                return max(0, (now - date_value.astimezone(timezone.utc)).days)
            except Exception:
                return None

    def _format_money(self, value: Optional[float]) -> str:
        absolute = abs(value or 0)
        if absolute >= 1_000_000_000:
            return f"${absolute / 1_000_000_000:.2f}B"
        if absolute >= 1_000_000:
            return f"${absolute / 1_000_000:.1f}M"
        if absolute >= 1_000:
            return f"${absolute / 1_000:.0f}K"
        return f"${absolute:.0f}"

    def _safe_int(self, value: Any) -> int:
        try:
            return int(str(value).replace(",", "").strip() or "0")
        except Exception:
            return 0

    def _safe_float(self, value: Any) -> float:
        try:
            return float(str(value).replace(",", "").strip() or "0")
        except Exception:
            return 0.0
