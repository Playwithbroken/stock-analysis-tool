import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

interface AbbrEntry {
  full: string;
  desc: string;
  rule?: string;
}

const ABBREVIATION_DICTIONARY: Record<string, AbbrEntry> = {
  KGV: {
    full: "Kurs-Gewinn-Verhältnis",
    desc: "Zeigt, wie viele Jahresgewinne du aktuell für eine Aktie bezahlst.",
    rule: "Unter 15 oft günstig · über 35 braucht starkes Wachstum.",
  },
  "P/E": {
    full: "Price-to-Earnings Ratio (KGV)",
    desc: "Englische Abkürzung für das Kurs-Gewinn-Verhältnis.",
    rule: "Immer mit dem Branchendurchschnitt und dem Wachstum vergleichen.",
  },
  "P/B": {
    full: "Price-to-Book Ratio (KBV)",
    desc: "Verhältnis von Börsenwert zum bilanziellen Eigenkapital (Buchwert).",
  },
  PEG: {
    full: "Price/Earnings-to-Growth Ratio",
    desc: "Setzt das KGV ins Verhältnis zum erwarteten Gewinnwachstum.",
    rule: "Unter 1,0 gilt oft als attraktiv im Vergleich zum Wachstum.",
  },
  TER: {
    full: "Total Expense Ratio (Laufende Kosten)",
    desc: "Jährliche Verwaltungsgebühr eines ETFs in Prozent.",
    rule: "Welt-ETFs sollten idealerweise ≤ 0,22 % p.a. kosten.",
  },
  TD: {
    full: "Tracking Difference (Indexabweichung)",
    desc: "Tatsächliche Renditeabweichung eines ETFs von seinem Index pro Jahr.",
    rule: "Negative TD (z. B. -0,08 %) heißt: Der ETF schlägt seinen eigenen Index.",
  },
  ETF: {
    full: "Exchange Traded Fund",
    desc: "Börsengehandelter Indexfonds, der breit in viele Aktien oder Anleihen streut.",
  },
  CRV: {
    full: "Chance-Risiko-Verhältnis",
    desc: "Vergleicht den möglichen Gewinn (bis Zielkurs) mit dem maximalen Risiko (bis Stop-Loss).",
    rule: "Mindestens 2,0:1 anstreben.",
  },
  "R:R": {
    full: "Risk-to-Reward Ratio (CRV)",
    desc: "Englisch für Chance-Risiko-Verhältnis eines Trades.",
    rule: "Ab 2:1 reicht schon eine 40-%-Trefferquote für Gewinn.",
  },
  SL: {
    full: "Stop-Loss (Verlustbegrenzung)",
    desc: "Automatische Verkaufsmarke, die deinen Verlust begrenzt, wenn der Trade gegen dich läuft.",
  },
  TP: {
    full: "Take-Profit (Gewinnmitnahme)",
    desc: "Vordefiniertes Kursziel, an dem Gewinne automatisch oder teilweise gesichert werden.",
  },
  RSI: {
    full: "Relative Strength Index",
    desc: "Momentum-Indikator von 0 bis 100 für kurzfristige Überhitzung oder Schwäche.",
    rule: "> 70 = kurzfristig heiß · < 30 = stark überverkauft.",
  },
  ATR: {
    full: "Average True Range",
    desc: "Misst die durchschnittliche tägliche Kursschwankung einer Aktie.",
    rule: "Ideal, um Stop-Losses außerhalb des normalen Tagesrauschens zu platzieren.",
  },
  AVWAP: {
    full: "Anchored Volume-Weighted Average Price",
    desc: "Volumengewichteter Durchschnittspreis ab einem wichtigen Startpunkt (z. B. Jahresanfang).",
    rule: "Kurs über YTD-AVWAP = Käufer im Plus (bullish).",
  },
  VWAP: {
    full: "Volume-Weighted Average Price",
    desc: "Volumengewichteter Durchschnittspreis des Handelstages — Lieblingsmarke institutioneller Händler.",
  },
  GEX: {
    full: "Gamma Exposure",
    desc: "Zeigt, ob Options-Market-Maker den Kurs beruhigen (Positives Gamma) oder Bewegungen verstärken (Negatives Gamma).",
  },
  SQN: {
    full: "System Quality Number",
    desc: "Bewertet die statistische Stabilität und Qualität einer Trading-Strategie.",
    rule: "> 2,0 = stark & reproduzierbar · < 1,0 = zu viel Zufall.",
  },
  MAE: {
    full: "Maximum Adverse Excursion",
    desc: "Größter zwischenzeitlicher Buchverlust während eines offenen Trades.",
  },
  MFE: {
    full: "Maximum Favorable Excursion",
    desc: "Größter zwischenzeitlicher Buchgewinn während eines offenen Trades.",
  },
  RVOL: {
    full: "Relative Volume (Relatives Volumen)",
    desc: "Heutiges Handelsvolumen im Vergleich zum normalen Durchschnitt zur selben Uhrzeit.",
    rule: "> 1,5 deutet auf echtes institutionelles Interesse hin.",
  },
  ORB: {
    full: "Opening Range Breakout",
    desc: "Ausbruch über das Hoch oder unter das Tief der ersten Handelsminuten nach Börsenstart.",
  },
  MTF: {
    full: "Multi-Timeframe (Mehrere Zeitebenen)",
    desc: "Abgleich von kurz-, mittel- und langfristigem Trend (z. B. 15m, 1h, Tag, Woche).",
  },
  EPS: {
    full: "Earnings Per Share (Gewinn je Aktie)",
    desc: "Nettogewinn des Unternehmens geteilt durch die Anzahl der Aktien.",
  },
  FCF: {
    full: "Free Cashflow (Freier Geldfluss)",
    desc: "Echtes Geld, das nach allen laufenden Kosten und Investitionen in der Kasse bleibt.",
  },
  DCF: {
    full: "Discounted Cashflow",
    desc: "Bewertungsmodell, das zukünftige freie Geldflüsse auf heute abzinst, um den fairen Wert zu schätzen.",
  },
  CAGR: {
    full: "Compound Annual Growth Rate",
    desc: "Durchschnittliche jährliche Wachstumsrate über mehrere Jahre (inkl. Zinseszins).",
  },
  YOY: {
    full: "Year-over-Year (Vorjahresvergleich)",
    desc: "Veränderung eines Werts im Vergleich zum selben Zeitraum im Vorjahr.",
  },
  QOQ: {
    full: "Quarter-over-Quarter (Quartalsvergleich)",
    desc: "Veränderung im Vergleich zum unmittelbar vorherigen Quartal.",
  },
  YTD: {
    full: "Year-to-Date (Seit Jahresbeginn)",
    desc: "Zeitraum vom 1. Januar des laufenden Jahres bis heute.",
  },
  SPY: {
    full: "SPDR S&P 500 ETF",
    desc: "Der meistgehandelte ETF auf den US-Leitindex S&P 500 (500 größte US-Unternehmen).",
  },
  QQQ: {
    full: "Invesco Nasdaq-100 ETF",
    desc: "ETF auf die 100 größten Nicht-Finanzunternehmen (v. a. Big Tech) der Nasdaq.",
  },
  DAX: {
    full: "Deutscher Aktienindex",
    desc: "Leitindex der 40 größten börsennotierten Unternehmen in Deutschland.",
  },
  VIX: {
    full: "CBOE Volatility Index (Angstbarometer)",
    desc: "Misst die erwartete Schwankungsbreite des S&P 500 für die nächsten 30 Tage.",
    rule: "< 15 = ruhig · 20–30 = nervös · > 30 = Stress/Panik.",
  },
  FED: {
    full: "Federal Reserve (US-Notenbank)",
    desc: "Steuert die US-Leitzinsen und beeinflusst damit weltweit Aktien, Anleihen und Dollar.",
  },
  FOMC: {
    full: "Federal Open Market Committee",
    desc: "Zins-Ausschuss der US-Notenbank (FED), der über Leitzinserhöhungen oder -senkungen entscheidet.",
  },
  EZB: {
    full: "Europäische Zentralbank",
    desc: "Notenbank der Eurozone — steuert die Leitzinsen für den Euro-Raum.",
  },
  CPI: {
    full: "Consumer Price Index (Verbraucherpreisindex)",
    desc: "Wichtigster Inflationsindikator — misst die Preisentwicklung für Konsumenten.",
  },
  PCE: {
    full: "Personal Consumption Expenditures",
    desc: "Bevorzugtes Inflationsmaß der US-Notenbank (FED).",
  },
  NFP: {
    full: "Non-Farm Payrolls (US-Arbeitsmarktbericht)",
    desc: "Monatlicher Bericht zu neu geschaffenen Stellen in den USA — sorgt oft für starke Marktbewegungen.",
  },
  WKN: {
    full: "Wertpapierkennnummer",
    desc: "6-stellige deutsche Kennung, mit der du Aktien oder ETFs sofort bei Scalable / Trade Republic findest.",
  },
  ISIN: {
    full: "International Securities Identification Number",
    desc: "12-stellige weltweit eindeutige Kennnummer für jedes Wertpapier.",
  },
  ABGST: {
    full: "Abgeltungsteuer (DE)",
    desc: "Deutsche Kapitalertragsteuer: 26,375 % inkl. Solidaritätszuschlag (ohne Kirchensteuer).",
  },
  EIX: {
    full: "European Investor Exchange",
    desc: "Handelsplatz bei Scalable Capital PRIME+ (ab 250 € Ordervolumen 0,00 € Gebühr).",
  },
  POC: {
    full: "Point of Control",
    desc: "Das Preisniveau mit dem höchsten gehandelten Volumen — wirkt oft wie ein Magnet.",
  },
  VAL: {
    full: "Value Area Low",
    desc: "Untere Grenze der fairen Handelszone (70 % des Volumens) — häufige Unterstützungszone.",
  },
  VAH: {
    full: "Value Area High",
    desc: "Obere Grenze der fairen Handelszone (70 % des Volumens) — häufige Widerstandszone.",
  },
  RS: {
    full: "Relative Stärke",
    desc: "Vergleicht die Kursentwicklung einer Aktie direkt mit dem Gesamtmarkt (z. B. S&P 500).",
  },
  OOS: {
    full: "Out-of-Sample (Blind-Test)",
    desc: "Test einer Strategie auf ungesehenen Daten, um Überanpassung (Overfitting) zu entlarven.",
  },
  PF: {
    full: "Profit-Faktor",
    desc: "Summe aller Gewinne geteilt durch die Summe aller Verluste.",
    rule: "> 1,5 = solide · > 2,0 = sehr stark.",
  },
  EV: {
    full: "Enterprise Value (Unternehmenswert)",
    desc: "Börsenwert plus Schulden minus Cash — zeigt den echten Übernahmepreis eines Unternehmens.",
  },
  EBIT: {
    full: "Earnings Before Interest and Taxes",
    desc: "Operativer Gewinn vor Zinsen und Steuern — zeigt die Ertragskraft des Kerngeschäfts.",
  },
  EBITDA: {
    full: "Earnings Before Interest, Taxes, Depreciation & Amortization",
    desc: "Operativer Gewinn vor Zinsen, Steuern und Abschreibungen.",
  },
  ROE: {
    full: "Return on Equity (Eigenkapitalrendite)",
    desc: "Zeigt, wie viel Prozent Gewinn das Unternehmen auf sein Eigenkapital erwirtschaftet.",
    rule: "> 15 % gilt oft als Qualitätsmerkmal.",
  },
  ROIC: {
    full: "Return on Invested Capital",
    desc: "Rendite auf das gesamte eingesetzte Kapital (Eigen- + Fremdkapital) — Profi-Qualitätskennzahl.",
  },
  IV: {
    full: "Implied Volatility (Implizite Volatilität)",
    desc: "Vom Optionsmarkt erwartete zukünftige Schwankungsbreite einer Aktie.",
  },
  DTE: {
    full: "Days to Expiration (Restlaufzeit)",
    desc: "Anzahl der verbleibenden Kalendertage bis zum Verfall einer Option.",
  },
  CSP: {
    full: "Cash-Secured Put",
    desc: "Optionsstrategie: Du verkaufst eine Verkaufsoption (mit Cash abgesichert), um Prämie zu kassieren oder günstiger einzusteigen.",
  },
  CC: {
    full: "Covered Call",
    desc: "Optionsstrategie: Du verkaufst eine Kaufoption auf Aktien, die du bereits besitzt, um Zusatzeinnahmen zu erzielen.",
  },
  ATH: {
    full: "All-Time High (Allzeithoch)",
    desc: "Der höchste Kurs, den eine Aktie oder ein Index jemals erreicht hat.",
  },
  ATL: {
    full: "All-Time Low (Allzeittief)",
    desc: "Der niedrigste Kurs, den ein Wertpapier jemals erreicht hat.",
  },
  SMA: {
    full: "Simple Moving Average (Gleitender Durchschnitt)",
    desc: "Durchschnittskurs der letzten X Tage (z. B. SMA 200 = langfristige Trendlinie).",
  },
  EMA: {
    full: "Exponential Moving Average",
    desc: "Gleitender Durchschnitt, der jüngste Kurse stärker gewichtet und schneller reagiert.",
  },
  MACD: {
    full: "Moving Average Convergence Divergence",
    desc: "Trendfolge- und Momentum-Indikator aus der Differenz zweier gleitender Durchschnitte.",
  },
  PTR: {
    full: "Periodic Transaction Report",
    desc: "Offizielle Meldepflicht für Aktientransaktionen von US-Kongressabgeordneten (bis zu 45 Tage verzögert).",
  },
  "13F": {
    full: "SEC Form 13F (Quartalsmeldung)",
    desc: "Pflichtbericht großer US-Investoren (z. B. Berkshire Hathaway) über ihre US-Aktienbestände (45 Tage nach Quartalsende).",
  },
  SEC: {
    full: "Securities and Exchange Commission",
    desc: "US-Börsenaufsichtsbehörde, bei der Geschäftsberichte, Insider-Trades und 13F-Meldungen veröffentlicht werden.",
  },
  WAR: {
    full: "Geopolitischer Konflikt / Krieg",
    desc: "Karten-Marker für militärische Eskalationen oder sicherheitspolitische Krisen.",
  },
  CB: {
    full: "Central Bank (Zentralbank)",
    desc: "Karten-Marker für Zinsentscheide oder wichtige Aussagen von Notenbanken.",
  },
  OIL: {
    full: "Energie & Ölmarkt",
    desc: "Karten-Marker für Ereignisse rund um Öl, Gas, OPEC oder Energie-Lieferketten.",
  },
  HUD: {
    full: "Heads-Up Display (Terminal-Design)",
    desc: "Kontrastreiches Profi-Terminal-Farbschema im Cockpit-Stil.",
  },
};

function extractWordAtPoint(clientX: number, clientY: number): string | null {
  let node: Node | null = null;
  let offset = 0;

  const doc = document as any;
  if (typeof doc.caretRangeFromPoint === "function") {
    const range: Range | null = doc.caretRangeFromPoint(clientX, clientY);
    if (!range) return null;
    node = range.startContainer;
    offset = range.startOffset;
  } else if (typeof doc.caretPositionFromPoint === "function") {
    const pos = doc.caretPositionFromPoint(clientX, clientY);
    if (!pos) return null;
    node = pos.offsetNode;
    offset = pos.offset;
  } else {
    return null;
  }

  if (!node || node.nodeType !== Node.TEXT_NODE) return null;
  const text = node.textContent || "";
  if (!text.trim()) return null;

  const isTokenChar = (ch: string) => /[A-Za-z0-9/:ÄÖÜäöü]/.test(ch);
  let start = Math.min(offset, text.length);
  let end = start;
  if (start > 0 && !isTokenChar(text[start] || "") && isTokenChar(text[start - 1] || "")) {
    start -= 1;
    end = start;
  }
  while (start > 0 && isTokenChar(text[start - 1])) start -= 1;
  while (end < text.length && isTokenChar(text[end])) end += 1;

  const token = text.slice(start, end).replace(/^[:/]+|[:/]+$/g, "");
  if (!token || token.length < 2 || token.length > 8) return null;
  return token;
}

export default function AbbreviationHoverHelper({ enabled }: { enabled: boolean }) {
  const [active, setActive] = useState<{
    abbr: string;
    entry: AbbrEntry;
    x: number;
    y: number;
    fromTouch?: boolean;
  } | null>(null);
  const timerRef = useRef<number | null>(null);
  const lastCoordsRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  useEffect(() => {
    if (!enabled) {
      setActive(null);
      return;
    }

    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        !target ||
        target.closest("input, textarea, select, canvas, svg, [role='tooltip']")
      ) {
        clearTimer();
        setActive(null);
        return;
      }

      const dx = Math.abs(e.clientX - lastCoordsRef.current.x);
      const dy = Math.abs(e.clientY - lastCoordsRef.current.y);
      if (dx < 3 && dy < 3) return;
      lastCoordsRef.current = { x: e.clientX, y: e.clientY };

      clearTimer();
      const x = e.clientX;
      const y = e.clientY;

      timerRef.current = window.setTimeout(() => {
        const word = extractWordAtPoint(x, y);
        if (!word) {
          setActive(null);
          return;
        }
        const upper = word.toUpperCase();
        // Require uppercase or exact dictionary match to avoid triggering on normal lowercase words like "sl" inside prose
        const isLikelyAbbr = word === upper || upper === "ABGST" || upper === "YOY" || upper === "QOQ" || upper === "P/E" || upper === "P/B" || upper === "R:R";
        const entry = isLikelyAbbr ? ABBREVIATION_DICTIONARY[upper] : undefined;
        if (entry) {
          setActive({ abbr: upper, entry, x, y });
        } else {
          setActive(null);
        }
      }, 170);
    };

    const handleTouchTap = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest("[data-abbr-card='true']")) return;
      // Don't hijack interactive controls on tap
      if (target.closest("button, a, input, textarea, select, canvas, svg, [role='button'], [role='tooltip']")) {
        setActive(null);
        return;
      }
      const isCompactViewport = window.innerWidth < 768;
      if (!isCompactViewport) return;
      const word = extractWordAtPoint(e.clientX, e.clientY);
      if (!word) {
        setActive(null);
        return;
      }
      const upper = word.toUpperCase();
      const isLikelyAbbr =
        word === upper || upper === "ABGST" || upper === "YOY" || upper === "QOQ" || upper === "P/E" || upper === "P/B" || upper === "R:R";
      const entry = isLikelyAbbr ? ABBREVIATION_DICTIONARY[upper] : undefined;
      if (entry) {
        setActive({ abbr: upper, entry, x: e.clientX, y: e.clientY, fromTouch: true });
      } else {
        setActive(null);
      }
    };

    const handleDismiss = (e?: Event) => {
      const target = e?.target as HTMLElement | null;
      if (target?.closest?.("[data-abbr-card='true']")) return;
      clearTimer();
      setActive(null);
    };

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    window.addEventListener("click", handleTouchTap, { passive: true });
    window.addEventListener("scroll", handleDismiss, { passive: true, capture: true });
    window.addEventListener("mousedown", handleDismiss, { passive: true });

    return () => {
      clearTimer();
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("click", handleTouchTap);
      window.removeEventListener("scroll", handleDismiss, true);
      window.removeEventListener("mousedown", handleDismiss);
    };
  }, [enabled]);

  if (!enabled || !active) return null;

  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const isMobile = vw < 640 || Boolean(active.fromTouch);
  const clampedX = Math.max(150, Math.min(vw - 150, active.x));
  const showBelow = active.y < 140;

  return (
    <div
      role="tooltip"
      data-abbr-card="true"
      className={
        isMobile
          ? "fixed inset-x-4 bottom-20 z-[240] rounded-2xl border border-blue-500/40 bg-slate-950/95 p-3.5 text-left text-white shadow-2xl backdrop-blur-md"
          : `pointer-events-none fixed z-[220] w-72 -translate-x-1/2 rounded-xl border border-blue-500/35 bg-slate-950/95 p-3 text-left text-white shadow-2xl backdrop-blur-md transition-opacity duration-150 ${
              showBelow ? "mt-3" : "-translate-y-full -mt-3"
            }`
      }
      style={
        isMobile
          ? undefined
          : {
              left: clampedX,
              top: showBelow ? active.y + 10 : Math.max(12, active.y - 10),
            }
      }
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 rounded-md bg-blue-500/20 px-1.5 py-0.5 font-mono text-[11px] font-black text-blue-300">
            {active.abbr}
          </span>
          <span className="truncate text-[11px] font-bold text-white">
            {active.entry.full}
          </span>
        </div>
        {isMobile ? (
          <button
            type="button"
            onClick={() => setActive(null)}
            aria-label="Erklärung schließen"
            className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X size={14} />
          </button>
        ) : null}
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">
        {active.entry.desc}
      </p>
      {active.entry.rule ? (
        <div className="mt-1.5 rounded-lg bg-blue-500/15 px-2 py-1 text-[10px] font-semibold text-blue-300">
          {active.entry.rule}
        </div>
      ) : null}
    </div>
  );
}
