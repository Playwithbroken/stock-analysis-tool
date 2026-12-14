import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HelpCircle, X } from "lucide-react";

export interface GlossaryEntry {
  title: string;
  text: string;
  rule: string;
}

export const TRADING_GLOSSARY: Record<string, GlossaryEntry> = {
  SQN: {
    title: "System Quality Number (SQN)",
    text: "Misst, wie stabil und reproduzierbar deine Strategie wirklich ist (Verhältnis aus Durchschnittsgewinn, Schwankung und Trade-Anzahl).",
    rule: "Daumenregel: > 2,0 = stark & stabil · 1,6–2,0 = okay · < 1,0 = zu viel Zufall.",
  },
  MAE: {
    title: "Maximum Adverse Excursion (MAE)",
    text: "Zeigt, wie tief ein Trade im Minus war, bevor er gedreht hat. Hilft dir, Stop-Losses nicht unnötig zu eng oder zu weit zu setzen.",
    rule: "Daumenregel: Liegt dein Stop-Loss oft knapp über dem MAE, wirst du zu früh ausgestoppt.",
  },
  MFE: {
    title: "Maximum Favorable Excursion (MFE)",
    text: "Zeigt den höchsten Buchgewinn, den ein Trade zwischendurch erreicht hat. Zeigt, ob du Gewinne zu früh oder zu spät mitnimmst.",
    rule: "Daumenregel: Ist MFE deutlich größer als der realisierte Gewinn, lohnt sich ein Teilverkauf (Scale-Out).",
  },
  AVWAP: {
    title: "Anchored VWAP (AVWAP)",
    text: "Der volumengewichtete Durchschnittspreis ab einem wichtigen Startpunkt (z. B. Jahresanfang/YTD). Zeigt, ob Käufer seitdem im Plus oder Minus sind.",
    rule: "Daumenregel: Kurs über YTD-AVWAP = Käufer haben die Kontrolle (bullish).",
  },
  TD: {
    title: "Tracking Difference (TD)",
    text: "Die echte Abweichung eines ETFs von seinem Index pro Jahr — inklusive interner Kosten und Steuer-/Leihvorteilen. Wichtiger als die reine TER!",
    rule: "Daumenregel: Negative TD (z. B. -0,08 %) heißt: Der ETF schlägt seinen eigenen Index!",
  },
  TER: {
    title: "Total Expense Ratio (TER)",
    text: "Jährliche laufende Verwaltungsgebühr eines ETFs in Prozent. Wird automatisch täglich aus dem Fondsvermögen entnommen.",
    rule: "Daumenregel: Welt-ETFs sollten idealerweise ≤ 0,22 % p.a. kosten.",
  },
  TEILFREISTELLUNG: {
    title: "Teilfreistellung (§ 20 InvStG)",
    text: "Bei Aktien-ETFs (≥ 51 % Aktienquote) bleiben in Deutschland 30 % aller Gewinne und Dividenden steuerfrei.",
    rule: "Daumenregel: Effektive Abgeltungsteuer sinkt dadurch von 26,375 % auf 18,46 %.",
  },
  CRV: {
    title: "Chance-Risiko-Verhältnis (CRV / R:R)",
    text: "Vergleicht deinen möglichen Gewinn (bis zum Kursziel) mit deinem maximalen Risiko (bis zum Stop-Loss).",
    rule: "Daumenregel: Mindestens 2,0:1 anstreben — dann reicht schon eine 40-%-Trefferquote für Gewinn.",
  },
  RVOL: {
    title: "Relatives Volumen (RVOL)",
    text: "Vergleicht das heutige Handelsvolumen mit dem normalen Durchschnitt zur gleichen Uhrzeit. Zeigt, ob großes Geld aktiv ist.",
    rule: "Daumenregel: RVOL > 1,5 = echte institutionelle Bewegung statt dünnem Rauschen.",
  },
  GEX: {
    title: "Gamma Exposure (GEX)",
    text: "Zeigt, ob Options-Market-Maker den Kurs eher beruhigen (Positives Gamma = gedämpfte Schwankungen) oder verstärken (Negatives Gamma = scharfe Ausbrüche).",
    rule: "Daumenregel: Positives Gamma = ruhiger Trend · Negatives Gamma = hohe Volatilität.",
  },
  MANSFIELD_RS: {
    title: "Relative Stärke vs. Markt (RS)",
    text: "Vergleicht, ob die Aktie stärker oder schwächer läuft als der breite Markt (S&P 500 / SPY).",
    rule: "Daumenregel: Outperformer (> 0 %) schlagen den Markt und sind erste Wahl für Long-Setups.",
  },
  DRAWDOWN: {
    title: "Maximaler Drawdown",
    text: "Der größte prozentuale Rückgang vom höchsten Kontostand bis zum tiefsten Punkt danach. Misst deinen echten Schmerzpunkt.",
    rule: "Daumenregel: Unter 15 % bleibt psychologisch gut beherrschbar.",
  },
  EXPECTANCY: {
    title: "Erwartungswert (Expectancy)",
    text: "Was ein Trade im statistischen Durchschnitt einbringt — kombiniert Trefferquote, Durchschnittsgewinn und Durchschnittsverlust.",
    rule: "Daumenregel: Nur Strategien mit positivem Erwartungswert (> 0 R / > 0 €) sind langfristig profitabel.",
  },
  PROFIT_FACTOR: {
    title: "Profit-Faktor",
    text: "Summe aller Gewinne geteilt durch die Summe aller Verluste.",
    rule: "Daumenregel: > 1,5 = gut · > 2,0 = sehr stark · < 1,0 = Verlustsystem.",
  },
  SHARPE: {
    title: "Sharpe Ratio",
    text: "Setzt deine Rendite ins Verhältnis zur Schwankung (Risiko). Zeigt, wie effizient dein Kapital arbeitet.",
    rule: "Daumenregel: > 1,0 = solide · > 2,0 = exzellent.",
  },
  RSI: {
    title: "Relative Strength Index (RSI)",
    text: "Misst die kurzfristige Dynamik auf einer Skala von 0 bis 100.",
    rule: "Daumenregel: > 70 = kurzfristig überhitzt · < 30 = stark überverkauft.",
  },
};

export type GlossaryTerm = keyof typeof TRADING_GLOSSARY;

export function InfoTooltip({
  term,
  title,
  text,
  rule,
  placement = "top",
  className = "",
}: {
  term?: GlossaryTerm;
  title?: string;
  text?: string;
  rule?: string;
  placement?: "top" | "bottom";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const entry = term ? TRADING_GLOSSARY[term] : undefined;
  const resolvedTitle = title || entry?.title || "";
  const resolvedText = text || entry?.text || "";
  const resolvedRule = rule || entry?.rule || "";

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  if (!resolvedText) return null;

  const isMobileViewport = typeof window !== "undefined" && window.innerWidth < 640;

  const tooltipBody = (
    <>
      <span className="flex items-start justify-between gap-2">
        {resolvedTitle ? (
          <span className="block text-[11px] font-bold text-white">{resolvedTitle}</span>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(false);
          }}
          aria-label="Erklärung schließen"
          className="rounded-md p-0.5 text-slate-400 hover:bg-white/10 hover:text-white sm:hidden"
        >
          <X size={13} />
        </button>
      </span>
      <span className="mt-1 block leading-relaxed text-slate-300">{resolvedText}</span>
      {resolvedRule ? (
        <span className="mt-1.5 block rounded-lg bg-blue-500/15 px-2 py-1 text-[10px] font-semibold text-blue-300">
          {resolvedRule}
        </span>
      ) : null}
    </>
  );

  return (
    <span
      ref={containerRef}
      className={`relative inline-flex items-center align-middle ${className}`}
      onPointerEnter={(e) => {
        if (!isMobileViewport && e.pointerType === "mouse") setOpen(true);
      }}
      onPointerLeave={(e) => {
        if (!isMobileViewport && e.pointerType === "mouse") setOpen(false);
      }}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        aria-label={`Erklärung zu ${resolvedTitle || "Kennzahl"}`}
        className="ml-1 inline-flex h-4 w-4 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-blue-500/15 hover:text-blue-500 focus:outline-none dark:text-neutral-500 dark:hover:text-blue-400"
      >
        <HelpCircle size={12} />
      </button>
      {open && isMobileViewport && typeof document !== "undefined"
        ? createPortal(
            <span
              role="tooltip"
              onClick={(e) => e.stopPropagation()}
              className="fixed inset-x-4 bottom-20 z-[260] block rounded-2xl border border-slate-700/80 bg-slate-950/95 p-3.5 text-left text-[11px] font-normal normal-case tracking-normal text-slate-100 shadow-2xl backdrop-blur-md"
            >
              {tooltipBody}
            </span>,
            document.body,
          )
        : open ? (
            <span
              role="tooltip"
              onClick={(e) => e.stopPropagation()}
              className={`absolute left-1/2 z-[120] w-64 -translate-x-1/2 rounded-xl border border-slate-700/80 bg-slate-950/95 p-3 text-left text-[11px] font-normal normal-case tracking-normal text-slate-100 shadow-2xl backdrop-blur-md ${
                placement === "bottom" ? "top-full mt-2" : "bottom-full mb-2"
              }`}
            >
              {tooltipBody}
            </span>
          ) : null}
    </span>
  );
}

export function MiniSparkline({
  values,
  width = 76,
  height = 24,
  positive,
  className = "",
}: {
  values: number[];
  width?: number;
  height?: number;
  positive?: boolean;
  className?: string;
}) {
  const clean = values.filter((v) => Number.isFinite(v));
  if (clean.length < 2) return null;
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const span = max - min || 1;
  const pad = 2;
  const isUp = positive ?? clean[clean.length - 1] >= clean[0];
  const stroke = isUp ? "#10b981" : "#ef4444";
  const points = clean.map((val, idx) => {
    const x = pad + (idx / (clean.length - 1)) * (width - pad * 2);
    const y = pad + (1 - (val - min) / span) * (height - pad * 2);
    return { x, y };
  });
  const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const last = points[points.length - 1];

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={`shrink-0 overflow-visible ${className}`}
      aria-hidden="true"
    >
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={polyline}
      />
      <circle cx={last.x} cy={last.y} r="2.2" fill={stroke} />
    </svg>
  );
}

export function SetupTargetBar({
  direction,
  stopLoss,
  entry,
  spot,
  target,
}: {
  direction: "LONG" | "SHORT";
  stopLoss?: number | null;
  entry?: number | null;
  spot?: number | null;
  target?: number | null;
}) {
  const sl = Number(stopLoss);
  const en = Number(entry ?? spot);
  const tp = Number(target);
  const cur = Number(spot ?? entry);
  if (!Number.isFinite(sl) || !Number.isFinite(en) || !Number.isFinite(tp)) return null;

  const low = Math.min(sl, tp);
  const high = Math.max(sl, tp);
  const span = high - low;
  if (span <= 0) return null;

  const toPct = (v: number) => Math.max(0, Math.min(100, ((v - low) / span) * 100));
  const entryPct = toPct(en);
  const spotPct = Number.isFinite(cur) ? toPct(cur) : entryPct;
  const isLong = direction === "LONG";

  return (
    <div className="mt-2">
      <div className="mb-1 flex items-center justify-between text-[9px] font-bold uppercase tracking-wider text-slate-400">
        <span className={isLong ? "text-red-400" : "text-emerald-400"}>
          {isLong ? "Stop" : "Ziel"}
        </span>
        <span className="text-slate-300">Zielfernrohr (Einstieg vs. Risiko)</span>
        <span className={isLong ? "text-emerald-400" : "text-red-400"}>
          {isLong ? "Ziel" : "Stop"}
        </span>
      </div>
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-slate-800">
        {isLong ? (
          <>
            <div
              className="absolute inset-y-0 left-0 bg-red-500/45"
              style={{ width: `${entryPct}%` }}
            />
            <div
              className="absolute inset-y-0 right-0 bg-emerald-500/45"
              style={{ width: `${100 - entryPct}%` }}
            />
          </>
        ) : (
          <>
            <div
              className="absolute inset-y-0 left-0 bg-emerald-500/45"
              style={{ width: `${entryPct}%` }}
            />
            <div
              className="absolute inset-y-0 right-0 bg-red-500/45"
              style={{ width: `${100 - entryPct}%` }}
            />
          </>
        )}
        {/* Entry marker */}
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-white/90"
          style={{ left: `${entryPct}%` }}
          title="Einstieg"
        />
        {/* Current Spot dot */}
        <div
          className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white bg-blue-500 shadow"
          style={{ left: `${spotPct}%` }}
          title="Aktueller Kurs"
        />
      </div>
    </div>
  );
}

export function MetricBar({
  value,
  max = 100,
  colorClass = "bg-blue-500",
  trackClass = "bg-slate-200 dark:bg-white/10",
}: {
  value: number;
  max?: number;
  colorClass?: string;
  trackClass?: string;
}) {
  const safe = Number.isFinite(value) ? Math.max(0, Math.min(100, (value / (max || 1)) * 100)) : 0;
  return (
    <div className={`mt-1 h-1.5 w-full overflow-hidden rounded-full ${trackClass}`}>
      <div
        className={`h-full rounded-full transition-all duration-300 ${colorClass}`}
        style={{ width: `${safe}%` }}
      />
    </div>
  );
}
