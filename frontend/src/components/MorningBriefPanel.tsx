import React, { useMemo, useState } from "react";
import WorldMarketMap from "./WorldMarketMap";
import { normalizeGeoRegions } from "../lib/geoRegions";
import { isBriefDecisionCurrent } from "../lib/briefSafety";

interface MorningBriefPanelProps {
  brief: any;
  onAnalyze: (ticker: string) => void;
  realtimeQuotes?: Record<string, any>;
  realtimeConnected?: boolean;
  hideMap?: boolean;
}

function toFiniteNumber(value: unknown): number | null {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function fmt(value?: number | string | null) {
  const number = toFiniteNumber(value);
  if (number == null) return "N/A";
  return `${number >= 0 ? "+" : ""}${number.toFixed(2)}%`;
}

function fixed(value: unknown, digits = 2, fallback = "offen") {
  const number = toFiniteNumber(value);
  return number == null ? fallback : number.toFixed(digits);
}

function signedPercent(value: unknown, digits = 1, fallback = "offen") {
  const number = toFiniteNumber(value);
  if (number == null) return fallback;
  return `${number >= 0 ? "+" : ""}${number.toFixed(digits)}%`;
}

function regimeStyle(regime?: string) {
  const r = (regime || "").toLowerCase();
  if (r.includes("risk-on") || r.includes("on"))
    return { icon: "↗", bg: "bg-emerald-500/10", text: "text-emerald-700", border: "border-emerald-500/20" };
  if (r.includes("risk-off") || r.includes("off"))
    return { icon: "↘", bg: "bg-red-500/[0.065]", text: "text-red-700", border: "border-red-500/16" };
  return { icon: "", bg: "bg-amber-500/10", text: "text-amber-700", border: "border-amber-500/20" };
}

function formatRegimeLabel(regime?: string) {
  return String(regime || "mixed").replace("-", " ");
}

function toneBadge(tone?: string) {
  const t = (tone || "").toLowerCase();
  if (t.includes("bullish") || t.includes("risk-on") || t.includes("on"))
    return { icon: "▲", color: "text-emerald-700 bg-emerald-500/10" };
  if (t.includes("bearish") || t.includes("risk-off") || t.includes("off"))
    return { icon: "▼", color: "text-red-700 bg-red-500/10" };
  return { icon: "◆", color: "text-amber-700 bg-amber-500/10" };
}

function newsForecastMeta(item: any) {
  const text = `${item?.title || ""} ${item?.headline || ""} ${item?.event_type || ""} ${item?.direction_hint || ""}`.toLowerCase();
  const impact = String(item?.impact || "").toLowerCase();
  const severity = String(item?.severity || "").toLowerCase();
  const eventType = String(item?.event_type || "").toLowerCase();
  const productDirection = String(item?.product_catalyst?.direction_hint || item?.direction_hint || "").toLowerCase();

  const negative =
    productDirection === "negative" ||
    severity === "critical" ||
    /risk-off|missile|attack|war|sanction|tariff|downgrade|delay|delayed|postpone|cuts guidance|recession|default/.test(text);
  const positive =
    productDirection === "positive_watch" ||
    /risk-on|upgrade|beat|beats|raises guidance|launch|unveil|approval|record high|deal|partnership|stimulus|rate cut/.test(text);

  if (negative && !positive) {
    return {
      direction: "down",
      arrow: "↓",
      label: "Runter",
      short: "Defensiv",
      signal: "Belastend",
      copy: eventType === "product_catalyst"
        ? "Erste Reaktion eher negativ, bis Produkt-/Preisfolge bestaetigt ist."
        : "Erste Reaktion eher defensiv. Bestaetigung ueber Futures, Renditen und Volumen abwarten.",
      className: "border-red-500/18 bg-red-500/[0.07] text-red-800",
      arrowClass: "bg-red-500 text-white shadow-red-500/20",
    };
  }

  if (positive && !negative) {
    return {
      direction: "up",
      arrow: "↑",
      label: "Hoch",
      short: "Konstruktiv",
      signal: "Unterstuetzend",
      copy: impact === "high"
        ? "Erste Reaktion konstruktiv, aber nur mit Preis- und Volumenbestaetigung handeln."
        : "Leicht positiver Impuls. Fuer Setup erst Marktbreite und Folge-News pruefen.",
      className: "border-emerald-500/18 bg-emerald-500/[0.075] text-emerald-800",
      arrowClass: "bg-emerald-500 text-white shadow-emerald-500/20",
    };
  }

  return {
    direction: "neutral",
    arrow: "→",
    label: "Neutral",
    short: "Abwarten",
    signal: "Noch offen",
    copy: "Noch kein sauberer Richtungsvorteil. Erst bestaetigen, dann in Analyzer oder Markets vertiefen.",
    className: "border-slate-300 bg-white/68 text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-300",
    arrowClass: "bg-slate-900 text-white shadow-slate-900/15 dark:bg-white dark:text-slate-950",
  };
}

function marketConfirmationMeta(status?: string) {
  const value = String(status || "unavailable").toLowerCase();
  if (value === "confirmed") {
    return { label: "Preisreaktion bestätigt", className: "border-emerald-500/20 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300" };
  }
  if (value === "contradicted") {
    return { label: "Preisreaktion widerspricht", className: "border-red-500/20 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300" };
  }
  if (value === "inconclusive") {
    return { label: "Preisreaktion noch uneindeutig", className: "border-amber-500/20 bg-amber-50 text-slate-600 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300" };
  }
  if (value === "observed_only") {
    return { label: "Preisreaktion beobachtet", className: "border-sky-500/20 bg-sky-50 text-slate-600 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300" };
  }
  return { label: "Preisfenster nicht verfügbar", className: "border-slate-300 bg-white/70 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-400" };
}

function newsDecisionMeta(status?: string) {
  const value = String(status || "reject").toLowerCase();
  if (value === "ready_for_paper_review") {
    return { label: "Paper-Review bereit", icon: "✓", className: "border-emerald-500/25 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300" };
  }
  if (value === "monitor") {
    return { label: "Beobachten", icon: "◷", className: "border-amber-500/25 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300" };
  }
  return { label: "Trade ablehnen", icon: "×", className: "border-red-500/25 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300" };
}

function newsFactBasisLabel(value?: string) {
  if (value === "official_release_summary") return "offizielle Behörden-Zusammenfassung";
  if (value === "official_release_headline") return "offizielle Behörden-Überschrift";
  if (value === "publisher_summary") return "Publisher-Zusammenfassung";
  return "nur Überschrift";
}

function formatNewsPublishedAt(value?: string) {
  if (!value) return "Veröffentlichungszeit fehlt";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Veröffentlichungszeit ungültig";
  return `Veröffentlicht ${date.toLocaleString([], {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  })}`;
}

function NewsEvidenceLayers({
  item,
  intelligence,
  evidence,
  decisionReadiness,
}: {
  item: any;
  intelligence: any;
  evidence: any;
  decisionReadiness: any;
}) {
  const layers = intelligence.evidence_layers || {};
  const facts = layers.facts || {};
  const interpretation = layers.interpretation || {};
  const uncertainty = layers.uncertainty || {};
  const factSummary = facts.summary || intelligence.fact_summary || item.title;
  const factBasis = facts.basis || intelligence.fact_basis;
  const marketChannels = interpretation.market_channels || intelligence.market_channels || [];
  const confirmationNeeded = uncertainty.confirmation_needed || intelligence.confirmation || [];
  const openChecks = Array.from(new Set([
    ...(Array.isArray(decisionReadiness.hard_blockers) ? decisionReadiness.hard_blockers : []),
    ...(Array.isArray(decisionReadiness.verification_gaps) ? decisionReadiness.verification_gaps : []),
  ])).slice(0, 4);
  const sourceName = evidence.publisher || item.publisher || evidence.domain || item.source_domain || "Quelle nicht benannt";
  const sourceDomain = evidence.domain || item.source_domain;

  return (
    <section
      data-testid="news-evidence-layers"
      aria-label="Nachrichtenprüfung: Fakten, Interpretation und Unsicherheit"
      className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-3 [overflow-wrap:anywhere] sm:col-start-2"
    >
      <div className="rounded-[1rem] border border-black/6 bg-white/70 dark:border-white/10 dark:bg-white/5 px-3 py-3 text-xs leading-5 text-slate-800 dark:text-slate-200">
        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-600 dark:text-slate-300">
          1 · Bestätigte Fakten
        </div>
        <div className="mt-2 font-semibold text-slate-900 dark:text-white">{factSummary}</div>
        <div className="mt-3 space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
          <div><span className="font-extrabold text-slate-800 dark:text-slate-200">Basis:</span> {newsFactBasisLabel(factBasis)}</div>
          <div><span className="font-extrabold text-slate-800 dark:text-slate-200">Quelle:</span> {sourceName}{sourceDomain ? ` · ${sourceDomain}` : ""}</div>
          <div className={item.published_at ? "" : "font-bold text-amber-600 dark:text-amber-400"}>{formatNewsPublishedAt(item.published_at)}</div>
          <div>
            Link {evidence.link_verified ? "technisch geprüft" : "nicht technisch bestätigt"}
            {evidence.original_document_verified ? " · Primärdokument verifiziert" : " · Primärdokument nicht verifiziert"}
          </div>
        </div>
      </div>

      <div className="rounded-[1rem] border border-black/6 bg-white/70 dark:border-white/10 dark:bg-white/5 px-3 py-3 text-xs leading-5 text-slate-800 dark:text-slate-200">
        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-600 dark:text-slate-300">
          2 · Interpretation (Analyse)
        </div>
        <div className="mt-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
          Analyse, nicht Quellenfakt
        </div>
        <div className="mt-2 font-semibold text-slate-900 dark:text-white">{interpretation.meaning || intelligence.meaning || "Einordnung noch offen."}</div>
        {marketChannels.length ? (
          <div className="mt-2 text-slate-600 dark:text-slate-300"><span className="font-extrabold text-slate-800 dark:text-slate-200">Wirkt über:</span> {marketChannels.join(" · ")}</div>
        ) : null}
        <div className="mt-2 text-slate-600 dark:text-slate-300">
          <span className="font-extrabold text-slate-800 dark:text-slate-200">Einschätzung:</span> {interpretation.assessment || intelligence.assessment || "offen"}
        </div>
        <div className="mt-1 text-slate-600 dark:text-slate-300">
          <span className="font-extrabold text-slate-800 dark:text-slate-200">Bias:</span> {interpretation.directional_bias || intelligence.directional_bias || "offen"} ·{" "}
          <span className="font-extrabold text-slate-800 dark:text-slate-200">Horizont:</span> {interpretation.execution_horizon || intelligence.execution_horizon || "offen"}
        </div>
      </div>

      <div className="rounded-[1rem] border border-black/6 bg-white/70 dark:border-white/10 dark:bg-white/5 px-3 py-3 text-xs leading-5 text-slate-800 dark:text-slate-200">
        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-600 dark:text-slate-300">
          3 · Offene Unsicherheit
        </div>
        <div className="mt-2 font-semibold">
          {uncertainty.counterargument || intelligence.bear_case || "Auch bei guter Quellenlage bleibt die Marktreaktion offen."}
        </div>
        {openChecks.length ? (
          <div className="mt-2"><span className="font-extrabold">Offene Prüfung:</span> {openChecks.join(" · ")}</div>
        ) : null}
        {confirmationNeeded.length ? (
          <div className="mt-2"><span className="font-extrabold">Noch bestätigen:</span> {confirmationNeeded.join(" · ")}</div>
        ) : (
          <div className="mt-2"><span className="font-extrabold">Noch bestätigen:</span> Preisreaktion und Folgemeldungen.</div>
        )}
        <div className="mt-2"><span className="font-extrabold">Invalidierung:</span> {uncertainty.invalidation || intelligence.invalidation || "noch nicht definiert"}</div>
        <div className="mt-2 text-[11px] text-slate-500">
          Vertrauen {uncertainty.confidence || intelligence.confidence || "offen"} · {uncertainty.precision_note || intelligence.precision_note || "Restunsicherheit bleibt bestehen."}
        </div>
      </div>
    </section>
  );
}

function formatBriefGenerated(value?: string) {
  if (!value) return "gerade aktualisiert";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "gerade aktualisiert";
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function actionTone(action?: string) {
  if (action === "hedge") return "bg-sky-500/10 text-sky-700";
  if (action === "reduce") return "bg-red-500/10 text-red-700";
  if (action === "add") return "bg-emerald-500/10 text-emerald-700";
  return "bg-amber-500/10 text-amber-700";
}

function exposureTone(value?: string) {
  if (value === "high") return "bg-red-500/10 text-red-700";
  if (value === "medium") return "bg-amber-500/10 text-amber-700";
  return "bg-emerald-500/10 text-emerald-700";
}

function decisionTone(value?: string) {
  if (value === "high conviction") return "bg-emerald-500/10 text-emerald-700";
  if (value === "selective") return "bg-sky-500/10 text-sky-700";
  if (value === "tactical only") return "bg-amber-500/10 text-amber-700";
  return "bg-slate-500/10 text-slate-600";
}

function setupQualityLabel(value?: string) {
  const quality = String(value || "").toLowerCase();
  if (quality === "high conviction") return "Qualitätsgate hoch";
  if (quality === "selective") return "Selektiv";
  if (quality === "tactical only") return "Nur taktisch";
  if (quality === "watch only") return "Nur beobachten";
  return "Einordnung offen";
}

function setupSizeLabel(value?: string) {
  const size = String(value || "").toLowerCase();
  if (size === "reduced risk") return "Reduzierte Positionsgröße";
  if (size === "small risk") return "Kleine Positionsgröße";
  if (size === "no position until confirmation") return "Keine Position vor Bestätigung";
  return value || "Positionsgröße offen";
}

function setupReadinessMeta(setup: any) {
  const quality = String(setup?.decision_quality || "").toLowerCase();
  const direction = String(setup?.direction || "").toLowerCase();
  const confidence = Number(setup?.confidence || 0);
  const hasFramework = Boolean(setup?.trigger && setup?.invalidation && setup?.window);
  if (["short", "watch-short", "hedge", "rebound_or_avoid"].includes(direction)) {
    return {
      label: "Risiko / Gegenposition prüfen",
      detail: "Kein automatischer Trade. Erst Marktreaktion und Risikorahmen bestätigen.",
      tone: "border-red-500/18 bg-red-500/8 text-red-700",
    };
  }
  if (hasFramework && quality === "high conviction" && confidence >= 80) {
    return {
      label: "Prüfbares Setup",
      detail: "Trigger, Invalidierung und Zeitfenster vorhanden. Manuelle Bestätigung bleibt Pflicht.",
      tone: "border-emerald-500/18 bg-emerald-500/8 text-emerald-700",
    };
  }
  if (hasFramework && confidence >= 65) {
    return {
      label: "Bestätigung fehlt",
      detail: "Entscheidungsrahmen vorhanden, aber Qualität oder Signalstärke reicht noch nicht.",
      tone: "border-amber-500/18 bg-amber-500/8 text-amber-700",
    };
  }
  return {
    label: "Nur Beobachtung",
    detail: "Noch kein belastbares Ausführungssignal.",
    tone: "border-slate-300 bg-slate-100 text-slate-600",
  };
}

function setupBucketTone(bucket: "now" | "next" | "avoid" | "data_missing") {
  if (bucket === "now") return "border-emerald-500/16 bg-emerald-500/5 text-emerald-700";
  if (bucket === "avoid") return "brief-avoid-soft border-red-500/14 text-red-700";
  if (bucket === "data_missing") return "border-sky-500/15 bg-sky-500/[0.06] text-slate-600 dark:text-slate-300";
  return "border-amber-500/16 bg-amber-500/5 text-amber-700";
}

function sectorHeatProfile(sector: string, action?: string) {
  const sectorKey = sector.toLowerCase();
  const longish = action === "long";
  const hedgeish = action === "hedge";
  const shortish = action === "short";

  let level = 52;
  if (/(energy|defense|gold)/.test(sectorKey)) level = hedgeish || longish ? 88 : 68;
  else if (/(airlines|transport|consumer|growth|reits)/.test(sectorKey)) level = shortish ? 82 : 58;
  else if (/(financial|banks|utilities|industrials|semis|autos)/.test(sectorKey)) level = 72;

  const toneClass =
    hedgeish || longish
      ? "bg-emerald-500"
      : shortish
        ? "bg-red-500"
        : "bg-sky-500";

  return { level, toneClass };
}

type PingFilter = "all" | "conflict" | "central_bank" | "energy" | "election" | "policy" | "disaster" | "macro";

function pingSeverityTone(severity?: string) {
  const s = (severity || "").toLowerCase();
  if (s === "critical") return "bg-red-500/10 text-red-700";
  if (s === "elevated") return "bg-amber-500/10 text-amber-700";
  return "bg-slate-500/10 text-slate-600";
}

function pingSeverityLabel(severity?: string) {
  const value = String(severity || "normal").toLowerCase();
  if (value === "critical") return "Kritisch";
  if (value === "elevated" || value === "high") return "Erhöht";
  return "Beobachten";
}

function pingConfidenceLabel(confidence?: number) {
  const value = Number(confidence || 0);
  if (value >= 82) return "Hoch · trotzdem bestätigen";
  if (value >= 62) return "Mittel · zweite Bestätigung";
  return "Niedrig · nur beobachten";
}

function pingActionLabel(action?: string) {
  const value = String(action || "watch").toLowerCase();
  if (value === "hedge") return "Absicherung prüfen";
  if (value === "reduce") return "Risiko reduzieren";
  if (value === "add" || value === "long") return "Aufbau nach Bestätigung";
  if (value === "short" || value === "watch-short") return "Short-Risiko prüfen";
  return "Beobachten und bestätigen";
}

function pingWindowLabel(window?: string) {
  const value = String(window || "").trim();
  if (!value) return "Heute bis 1 Handelstag";
  if (/open\s*\+?\s*60m/i.test(value)) return "Eröffnung bis +60 Minuten";
  if (/intraday/i.test(value)) return "Im Tagesverlauf";
  return value;
}

function pingTypeLabel(type?: string) {
  const t = String(type || "macro").toLowerCase();
  const labels: Record<string, string> = {
    conflict: "Krieg / Konflikt",
    central_bank: "Zentralbank",
    energy: "Energie / Öl",
    election: "Wahl",
    policy: "Politik / Regulierung",
    disaster: "Naturereignis",
    macro: "Makro",
  };
  return labels[t] || t.replace("_", " ");
}

function catalystTypeLabel(type?: string) {
  const t = String(type || "product_news").toLowerCase();
  if (t === "watch_fallback") return "Watch Radar";
  if (t === "launch") return "Launch Watch";
  if (t === "delay") return "Delay Risk";
  return t.replace("_", " ");
}

function catalystStatusCopy(status?: string) {
  const s = String(status || "").toLowerCase();
  if (s === "no_fresh_headline") return "Kein frischer Headline-Trigger. Nur beobachten.";
  if (s === "watch_fallback") return "Makro-/Produkt-Watch, noch kein Trade-Signal.";
  return "";
}

function pingStatusCopy(status?: string) {
  const s = String(status || "").toLowerCase();
  if (s === "watch_fallback") return "Watch-Fallback: kein harter Event-Ping, aber relevanter Markt-Proxy.";
  return "";
}

function sourceLabel(source: string) {
  const labels: Record<string, string> = {
    reddit: "Reddit",
    stocktwits: "Stocktwits",
    polymarket: "Polymarket",
    google_news: "Google News",
    google_news_extra: "Google News",
    earnings_calendar: "Earnings Kalender",
    broad_earnings: "Earnings Kalender",
    earnings_results: "Earnings Results",
    market_movers: "Market Movers",
    deep_social: "Social Deep Scan",
  };
  return labels[source] || source.replace(/_/g, " ");
}

function sourceStateMeta(state: unknown) {
  const text = String(state || "unknown").toLowerCase();
  if (text === "loaded") {
    return {
      label: "geladen",
      detail: "Datenquelle ist aktiv im aktuellen Briefing.",
      className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-950 dark:text-emerald-300 font-bold",
    };
  }
  if (text.includes("deferred")) {
    return {
      label: "laedt nach",
      detail: "Fast Mode: Quelle wird nach dem ersten Briefing nachgeladen.",
      className: "border-sky-500/40 bg-sky-500/15 text-sky-950 dark:text-sky-300 font-bold",
    };
  }
  if (text.includes("no_recent")) {
    return {
      label: "keine frischen Treffer",
      detail: "Quelle funktioniert, aber im aktuellen Fenster gab es keinen relevanten Treffer.",
      className: "border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/10 text-slate-800 dark:text-slate-200 font-bold",
    };
  }
  if (text.includes("empty") || text.includes("unavailable")) {
    return {
      label: "leer / nicht verfuegbar",
      detail: "Quelle lieferte gerade keine verwertbaren Daten oder ist temporaer nicht erreichbar.",
      className: "border-amber-500/40 bg-amber-500/15 text-amber-950 dark:text-amber-300 font-bold",
    };
  }
  return {
    label: text.replace(/_/g, " "),
    detail: `Status: ${text.replace(/_/g, " ")}`,
    className: "border-slate-300 dark:border-white/15 bg-slate-100 dark:bg-white/10 text-slate-800 dark:text-slate-200 font-bold",
  };
}

function extractTickerCandidates(text?: string) {
  if (!text) return [];
  const matches = text.match(/\b[A-Z]{1,5}(?:-[A-Z]{1,5})?\b/g) || [];
  return [...new Set(matches)];
}

function moveLabel(value?: number | string | null) {
  return signedPercent(value, 2);
}

function openValue(value: unknown, fallback = "offen"): string | number {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value !== "string" && typeof value !== "number") return fallback;
  const text = String(value);
  if (text.toLowerCase() === "n/a" || text.toLowerCase() === "unknown") return fallback;
  return value;
}

export default function MorningBriefPanel({
  brief,
  onAnalyze,
  realtimeQuotes = {},
  realtimeConnected = false,
  hideMap = false,
}: MorningBriefPanelProps) {
  if (!brief) return null;
  const quality = brief.quality || null;
  const qualityReady = quality?.status === "ready";
  const freshness = String(quality?.freshness || "unknown");
  const deliveryMode = String(quality?.delivery_mode || "generated");
  const decisionAllowed = brief.decision_gate?.allowed !== false;
  const freshnessLabel =
    freshness === "fresh"
      ? deliveryMode === "cached" ? "Frischer gespeicherter Stand" : "Frisch aufgebaut"
      : freshness === "recent"
        ? "Gespeicherter Stand"
        : freshness === "stale"
          ? "Veralteter Stand - vor Nutzung aktualisieren"
          : "Aktualität wird geprüft";
  const freshnessTone =
    freshness === "fresh"
      ? "bg-emerald-500/10 text-emerald-700"
      : freshness === "recent"
        ? "bg-amber-500/10 text-slate-600 dark:text-slate-300"
        : "bg-red-500/10 text-red-700";
  const deferredLayers = Array.isArray(quality?.deferred) ? quality.deferred : [];
  const sourceStates = quality?.sources && typeof quality.sources === "object" ? quality.sources : {};

  const regions = normalizeGeoRegions(brief.regions);
  const hasCurrentRegionData =
    isBriefDecisionCurrent(brief) &&
    Object.values(brief.regions || {}).some(
      (region: any) => Array.isArray(region?.assets) && region.assets.length > 0,
    );

  const [selectedRegion, setSelectedRegion] = useState<string>(
    brief.regions?.europe?.label || regions[0]?.label || "USA",
  );
  const [pingFilter, setPingFilter] = useState<PingFilter>("all");

  const regionNews = useMemo(() => {
    const keywords: Record<string, string[]> = {
      USA: ["usa", "u.s.", "us ", "federal reserve", "fed", "wall street"],
      Europe: ["europe", "eu", "ecb", "germany", "france", "uk", "britain"],
      Asia: ["asia", "china", "japan", "hong kong", "taiwan", "india", "korea"],
    };
    const terms = keywords[selectedRegion] || [];
    return (brief.top_news || []).filter((item: any) => {
      const haystack = `${item.region || ""} ${item.title || ""}`.toLowerCase();
      return terms.some((term) => haystack.includes(term));
    });
  }, [brief.top_news, selectedRegion]);

  const eventPingQueue = useMemo(() => {
    const source = Array.isArray(brief.event_pings) ? brief.event_pings : [];
    const severityWeight: Record<string, number> = { critical: 100, elevated: 70, normal: 45 };
    const typeWeight: Record<string, number> = {
      conflict: 28,
      central_bank: 24,
      energy: 22,
      election: 18,
      policy: 16,
      disaster: 14,
      macro: 10,
    };

    const rows = source.map((ping: any, idx: number) => {
      const type = String(ping?.type || "macro").toLowerCase();
      const severity = String(ping?.severity || "normal").toLowerCase();
      const confidence = Number.isFinite(Number(ping?.confidence)) ? Number(ping.confidence) : 50;
      const startedAt = ping?.started_at ? Date.parse(ping.started_at) : NaN;
      const ageMinutes = Number.isFinite(startedAt) ? Math.max(0, Math.round((Date.now() - startedAt) / 60000)) : 120;
      const recencyScore = ageMinutes <= 30 ? 25 : ageMinutes <= 120 ? 14 : 6;
      const symbols = (Array.isArray(ping?.trade_impact?.symbols) && ping.trade_impact.symbols.length
        ? ping.trade_impact.symbols
        : ping?.symbols || []).filter(Boolean);
      const hedgeCandidates = extractTickerCandidates(ping?.trade_impact?.hedge_idea);
      const score =
        (severityWeight[severity] || severityWeight.normal) +
        (typeWeight[type] || typeWeight.macro) +
        confidence * 0.45 +
        recencyScore;
      return {
        ...ping,
        type,
        severity,
        confidence,
        symbols,
        hedgeCandidates,
        ageMinutes,
        priorityScore: Math.round(score),
        rankKey: `${type}-${severity}-${idx}`,
      };
    });

    const filtered: any[] = pingFilter === "all" ? rows : rows.filter((row: any) => row.type === pingFilter);
    return filtered
      .sort((a: any, b: any) => b.priorityScore - a.priorityScore || a.ageMinutes - b.ageMinutes)
      .slice(0, 8);
  }, [brief.event_pings, pingFilter]);

  const marketMovers = brief.market_movers || {};
  const topGainers = Array.isArray(marketMovers.gainers) ? marketMovers.gainers.slice(0, 4) : [];
  const topLosers = Array.isArray(marketMovers.losers) ? marketMovers.losers.slice(0, 4) : [];
  const productCatalysts = Array.isArray(brief.product_catalysts) ? brief.product_catalysts.slice(0, 4) : [];
  const futureStars = Array.isArray(brief.future_stars) ? brief.future_stars.slice(0, 5) : [];
  const setupBoard = brief.setup_board || { now: [], next: [], avoid: [] };
  const playbookSummary = brief.playbook_summary || {};
  const dataHealth = brief.data_health || {};
  const missingSignalReasons = Array.isArray(brief.missing_signal_reasons) ? brief.missing_signal_reasons : [];
  const earningsRows = (
    Array.isArray(brief.earnings_calendar) && brief.earnings_calendar.length
      ? brief.earnings_calendar
      : Array.isArray(brief.broad_earnings)
        ? brief.broad_earnings
        : []
  ).slice(0, 6);
  const earningsResultCount = Array.isArray(brief.earnings_results) ? brief.earnings_results.length : 0;
  const upcomingEarningsCount = Array.isArray(brief.broad_earnings) ? brief.broad_earnings.length : 0;
  const watchlistImpactCount = Array.isArray(brief.watchlist_impact) ? brief.watchlist_impact.length : 0;
  const watchedPredictionThemes = Array.isArray(brief.prediction_markets?.watched_themes)
    ? brief.prediction_markets.watched_themes.slice(0, 4)
    : [];
  const hasPredictionSignals = Array.isArray(brief.prediction_signals) && brief.prediction_signals.length > 0;
  const hasPolymarketMarkets = Array.isArray(brief.polymarket) && brief.polymarket.length > 0;
  const predictionStatus = brief.prediction_markets?.status || (hasPolymarketMarkets ? "market-feed" : "fast-mode");
  const predictionMessage =
    brief.prediction_markets?.message ||
    (hasPolymarketMarkets
      ? "Polymarket-Maerkte sind geladen; noch kein Signal hat die Relevanz- und Confidence-Schwelle fuer das Briefing erreicht."
      : "Polymarket-Livefeed wird nachgeladen; relevante Makro-Themen bleiben im Watch-Modus.");
  const watchlistImpactFallback = watchedPredictionThemes.map((theme: any) => ({
    type: "macro watch",
    summary: `${theme.theme}: ${theme.why}`,
  }));

  return (
    <div className="space-y-6">
      <div data-testid="decision-scope-news" className="rounded-[1.35rem] border border-black/6 bg-white/80 px-4 py-3 text-sm text-slate-800 shadow-xs dark:border-white/10 dark:bg-white/5 dark:text-slate-200">
        <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">Research-News · getrennt von Paper-Trades</div>
        <div className="mt-1 leading-6">
          {brief.decision_scope?.description || "News, Einordnung und mögliche Marktfolgen sind Research und keine Orderfreigabe."}
          {" "}Ein mögliches Setup muss zuerst alle Paper-Gates bestehen.
        </div>
      </div>
      <section className="surface-panel relative overflow-hidden rounded-2xl p-4 sm:p-5">
        {/* Top Metadata Bar: Regime + Focus + Freshness */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/6 pb-3 dark:border-white/8">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
              Morning Brief
            </span>
            <span className="text-slate-300 dark:text-slate-600">&middot;</span>
            {(() => {
              const rs = regimeStyle(brief.macro_regime);
              return (
                <span className={`inline-flex items-center gap-1.5 rounded-md border ${rs.border} ${rs.bg} px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] ${rs.text}`}>
                  <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  {formatRegimeLabel(brief.macro_regime)}
                </span>
              );
            })()}
            <span className="rounded-md border border-black/8 bg-black/[0.03] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
              {selectedRegion}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
            <span className={realtimeConnected ? "text-emerald-600 dark:text-emerald-400" : ""}>
              {realtimeConnected ? "Live" : "Snapshot"}
            </span>
            {quality?.age_minutes != null ? (
              <span>&middot; vor {quality.age_minutes} Min.</span>
            ) : null}
          </div>
        </div>

        {/* Clean Single Headline + Bias Callout (No Duplicate Wall of Text) */}
        {(() => {
          const localizeNarrative = (raw?: string) => {
            if (!raw) return "";
            return raw
              .replace(/^RISK-OFF setup:/i, "Risikoscheues Umfeld:")
              .replace(/^RISK-ON setup:/i, "Risikofreudiges Umfeld:")
              .replace(/^MIXED setup:/i, "Gemischtes Marktumfeld:")
              .replace(/\bAsia\b/g, "Asien")
              .replace(/\bEurope\b/g, "Europa")
              .replace(/\bUS futures\b/gi, "US-Futures")
              .replace(/\brisk-off\b/gi, "risikoscheu")
              .replace(/\brisk-on\b/gi, "risikofreudig")
              .replace(/\bmixed\b/gi, "gemischt")
              .replace(/Defensive open, energy, gold and duration likely in focus\./i, "Defensiver Start – Energie, Gold und Staatsanleihen im Fokus.")
              .replace(/Constructive open, growth and cyclicals favored\./i, "Konstruktiver Start – Wachstumswerte und Zykliker bevorzugt.")
              .replace(/Selective open, cross-asset confirmation needed\./i, "Selektiver Start – Bestätigung über mehrere Anlageklassen abwarten.");
          };
          const cleanHeadline = localizeNarrative(brief.headline);
          const cleanBias = localizeNarrative(brief.opening_bias);
          return (
            <div className="mt-3.5">
              <h2 className="text-lg font-semibold leading-snug tracking-tight text-slate-900 dark:text-white sm:text-xl">
                {cleanHeadline}
              </h2>
              {cleanBias ? (
                <p className="mt-2.5 border-l-2 border-slate-300 pl-3 text-xs leading-relaxed text-slate-600 dark:border-cyan-400/60 dark:text-slate-300 sm:text-sm">
                  {cleanBias}
                </p>
              ) : null}
            </div>
          );
        })()}

        {/* Visual Centered Macro-Regime Meter (-10 Defensiv <-> 0 Neutral <-> +10 Offensiv) */}
        {(() => {
          const rawScore = Number(brief.macro_score);
          const hasScore = Number.isFinite(rawScore);
          const clamped = hasScore ? Math.max(-10, Math.min(10, rawScore)) : 0;
          const halfWidthPct = (Math.abs(clamped) / 10) * 50;
          const isPositive = clamped > 0;
          const isNegative = clamped < 0;
          return (
            <div className="mt-4 rounded-xl border border-black/6 bg-slate-50/70 p-3 dark:border-white/8 dark:bg-white/[0.03]">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                <span>Defensiv (-10)</span>
                <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                  Macro-Score {hasScore ? `${rawScore > 0 ? "+" : ""}${rawScore}` : "—"}
                </span>
                <span>Offensiv (+10)</span>
              </div>
              <div className="relative mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                {/* Center neutral marker (0) */}
                <div className="absolute left-1/2 top-0 z-10 h-full w-0.5 -translate-x-1/2 bg-slate-400/70 dark:bg-white/35" />
                {isNegative ? (
                  <div
                    className="absolute top-0 h-full rounded-l-full bg-rose-500 transition-all duration-500"
                    style={{ right: "50%", width: `${Math.max(4, halfWidthPct)}%` }}
                  />
                ) : isPositive ? (
                  <div
                    className="absolute top-0 h-full rounded-r-full bg-emerald-500 transition-all duration-500"
                    style={{ left: "50%", width: `${Math.max(4, halfWidthPct)}%` }}
                  />
                ) : null}
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 border-t border-black/6 pt-2.5 text-xs dark:border-white/8">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                    Briefing-Qualität
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-white">
                    {quality ? `${quality.score}/100` : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                    Datenstand
                  </div>
                  <div className="mt-0.5 truncate text-xs font-bold text-slate-900 dark:text-white">
                    {freshnessLabel || formatBriefGenerated(brief.generated_at)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">
                    Erstellt
                  </div>
                  <div className="mt-0.5 font-mono text-xs font-bold text-slate-900 dark:text-white">
                    {formatBriefGenerated(brief.generated_at)}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {quality?.missing?.length || deferredLayers.length ? (
          <div className="mt-2.5 flex flex-wrap gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            {quality?.missing?.length ? (
              <span>Offen: {quality.missing.slice(0, 3).join(", ")}</span>
            ) : null}
            {deferredLayers.length ? (
              <span>Nachladen: {deferredLayers.slice(0, 3).join(", ")}</span>
            ) : null}
          </div>
        ) : null}
      </section>

      {!decisionAllowed ? (
        <section className="rounded-[1.4rem] border border-red-500/20 bg-red-500/8 p-4 text-red-900">
          <div className="text-[11px] text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">Keine Umsetzung mit diesem Datenstand</div>
          <p className="mt-2 text-sm leading-6">
            Setups, Ereignisse und Katalysatoren sind gesperrt, bis ein frisches Briefing vorliegt. Der sichtbare Text dient nur als gespeicherter Kontext.
          </p>
        </section>
      ) : null}

      <section className="surface-panel rounded-[1.6rem] p-4">
        <div className="flex flex-wrap items-center gap-2">
          {[
            {
              label: "Earnings Results",
              value: earningsResultCount,
              status: earningsResultCount ? "loaded" : "no fresh results",
              tone: earningsResultCount ? "text-emerald-950 dark:text-emerald-300 bg-emerald-500/15 border border-emerald-500/30" : "text-slate-700 dark:text-slate-200 bg-black/5 dark:bg-white/10 border border-slate-300 dark:border-white/15",
            },
            {
              label: "Upcoming Earnings",
              value: upcomingEarningsCount,
              status: upcomingEarningsCount ? "loaded" : "none in focus window",
              tone: upcomingEarningsCount ? "text-emerald-950 dark:text-emerald-300 bg-emerald-500/15 border border-emerald-500/30" : "text-slate-700 dark:text-slate-200 bg-black/5 dark:bg-white/10 border border-slate-300 dark:border-white/15",
            },
            {
              label: "Watchlist Impact",
              value: watchlistImpactCount,
              status: watchlistImpactCount ? "direct hits" : "no direct hits",
              tone: watchlistImpactCount ? "text-sky-950 dark:text-sky-300 bg-sky-500/15 border border-sky-500/30" : "text-slate-700 dark:text-slate-200 bg-black/5 dark:bg-white/10 border border-slate-300 dark:border-white/15",
            },
            {
              label: "Polymarket",
              value: hasPredictionSignals ? brief.prediction_signals.length : hasPolymarketMarkets ? brief.polymarket.length : 0,
              status: hasPredictionSignals ? "signals passed" : hasPolymarketMarkets ? "confidence gate" : predictionStatus,
              tone: hasPredictionSignals ? "text-emerald-950 dark:text-emerald-300 bg-emerald-500/15 border border-emerald-500/30" : hasPolymarketMarkets ? "text-sky-950 dark:text-sky-300 bg-sky-500/15 border border-sky-500/30" : "text-amber-950 dark:text-amber-300 bg-amber-500/15 border border-amber-500/30",
            },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-[1rem] border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-[#181a20] px-3.5 py-2.5 shadow-sm"
            >
              <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-600 dark:text-slate-300">
                {item.label}
              </div>
              <div className="mt-1 flex items-center gap-2">
                <span className="text-sm font-black text-slate-900 dark:text-white">{item.value}</span>
                <span className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.12em] ${item.tone}`}>
                  {item.status}
                </span>
              </div>
            </div>
          ))}
        </div>
        {Object.keys(sourceStates).length ? (
          <div className="mt-3.5 rounded-[1.2rem] border border-black/10 dark:border-white/15 bg-black/[0.03] dark:bg-[#181a20] p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-black uppercase tracking-[0.18em] text-slate-900 dark:text-white">
                Datenquellen Status
              </div>
              <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                zeigt, warum einzelne Sektionen leer oder verzögert sind
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
            {Object.entries(sourceStates).slice(0, 8).map(([source, state]) => {
              const meta = sourceStateMeta(state);
              return (
                <span
                  key={source}
                  className={`rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] ${meta.className}`}
                  title={`${sourceLabel(source)}: ${meta.detail}`}
                >
                  {sourceLabel(source)} / {meta.label}
                </span>
              );
            })}
            </div>
            <div className="mt-2.5 text-xs font-medium leading-relaxed text-slate-700 dark:text-slate-300">
              Grün bedeutet: im Brief aktiv. Blau bedeutet: Fast-Mode lädt nach. Gelb/Grau bedeutet: Quelle war erreichbar,
              aber ohne verwertbaren Treffer oder temporär leer.
            </div>
          </div>
        ) : null}
      </section>

      {futureStars.length > 0 && (
        <section className="surface-panel rounded-[2rem] p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-emerald-700">
                Future Stars Briefing
              </div>
              <h3 className="mt-2 text-2xl font-black text-slate-900 dark:text-white">
                Kleine Werte erst nach News-, Umsatz- und Risiko-Check
              </h3>
            </div>
            <div className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-3 py-1 text-xs font-black text-emerald-800 dark:text-emerald-300">
              {futureStars.filter((item: any) => item.quality_gate === "passed").length} passed
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            {futureStars.map((item: any) => (
              <button
                key={item.ticker}
                onClick={() => item.ticker && onAnalyze(item.ticker)}
                className="rounded-[1.15rem] border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-[#181a20] p-4 text-left transition-all hover:-translate-y-0.5 shadow-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-lg font-black text-slate-900 dark:text-white">{item.ticker}</span>
                  <span className="text-xs font-black text-emerald-800 dark:text-emerald-300">{item.score}/100</span>
                </div>
                <div className="mt-1 truncate text-xs font-semibold text-slate-600 dark:text-slate-300">{item.name}</div>
                <div className="mt-3 text-xs font-bold text-slate-800 dark:text-slate-200">
                  {toFiniteNumber(item.revenue_growth) != null ? `${fixed(item.revenue_growth, 1)}% Umsatz` : "Umsatz n/a"}
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] text-emerald-950 dark:text-emerald-300">
                    Gate {item.gate_passed ?? 0}/{item.gate_total ?? 6}
                  </span>
                  <span className="rounded-full border border-slate-300 dark:border-white/15 bg-black/5 dark:bg-white/10 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] text-slate-700 dark:text-slate-200">
                    {item.quality_gate || "watch"}
                  </span>
                </div>
                <p className="mt-2 line-clamp-3 text-xs leading-5 text-slate-700 dark:text-slate-300">{item.catalyst}</p>
                {item.gate_reason ? (
                  <p className="mt-2 line-clamp-2 text-[11px] leading-4 text-amber-800 dark:text-amber-300 font-semibold">{item.gate_reason}</p>
                ) : null}
              </button>
            ))}
          </div>
        </section>
      )}

      {!hideMap && (
        <WorldMarketMap
          regions={regions}
          selectedRegion={selectedRegion}
          onSelectRegion={setSelectedRegion}
          dataCurrent={hasCurrentRegionData}
          news={brief.top_news || []}
          eventLayer={brief.event_layer || []}
          eventPings={brief.event_pings || []}
          watchlistImpact={brief.watchlist_impact || []}
          contrarianSignals={brief.contrarian_signals || []}
          openingTimeline={brief.opening_timeline || []}
          onAnalyze={onAnalyze}
          focusTicker={brief.watchlist_impact?.[0]?.ticker}
        />
      )}

      {(topGainers.length || topLosers.length || productCatalysts.length) ? (
        <section className="grid gap-4 xl:grid-cols-[1fr_0.9fr]">
          <div className="surface-panel rounded-[2rem] p-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
                  Biggest Winners / Losers
                </div>
                <div className="mt-1 text-sm text-slate-500">
                  Broad universe, not only mega caps.
                </div>
              </div>
              <span className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[10px] text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400 text-[var(--accent)]">
                movers
              </span>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-700">
                  Winners
                </div>
                {topGainers.map((item: any) => {
                  const chg = typeof item.change_1d === "number" ? item.change_1d : item.change_1w;
                  return (
                    <button
                      key={`gainer-${item.ticker}`}
                      type="button"
                      onClick={() => item.ticker && onAnalyze(item.ticker)}
                      className="w-full rounded-[1.1rem] border border-emerald-500/10 bg-emerald-500/[0.06] p-3 text-left transition-colors hover:bg-emerald-500/10"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-slate-900">{item.ticker}</span>
                        <span className="text-sm font-bold text-emerald-700">{moveLabel(chg)}</span>
                      </div>
                      <div className="mt-1 truncate text-xs text-slate-500">{item.name || item.sector || "Market mover"}</div>
                    </button>
                  );
                })}
              </div>
              <div className="space-y-2">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-red-700">
                  Losers
                </div>
                {topLosers.map((item: any) => {
                  const chg = typeof item.change_1d === "number" ? item.change_1d : item.change_1w;
                  return (
                    <button
                      key={`loser-${item.ticker}`}
                      type="button"
                      onClick={() => item.ticker && onAnalyze(item.ticker)}
                      className="w-full rounded-[1.1rem] border border-red-500/10 bg-red-500/[0.06] p-3 text-left transition-colors hover:bg-red-500/10"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-slate-900">{item.ticker}</span>
                        <span className="text-sm font-bold text-red-700">{moveLabel(chg)}</span>
                      </div>
                      <div className="mt-1 truncate text-xs text-slate-500">{item.name || item.sector || "Market mover"}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="surface-panel rounded-[2rem] p-5">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              Product Catalyst Radar
            </div>
            <div className="mt-1 text-sm text-slate-500">
              Launches, delays, GPUs, iPhone, autos, games.
            </div>
            <div className="mt-4 space-y-3">
              {productCatalysts.length ? productCatalysts.map((item: any) => {
                const statusCopy = catalystStatusCopy(item.source_status);
                return (
                <div key={`${item.ticker}-${item.title}`} className="rounded-[1.1rem] border border-black/8 bg-white/70 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => item.ticker && onAnalyze(item.ticker)}
                      className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-white"
                    >
                      {item.ticker}
                    </button>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] ${
                      item.direction_hint === "negative"
                        ? "bg-red-500/10 text-red-700"
                        : item.direction_hint === "positive_watch"
                          ? "bg-emerald-500/10 text-emerald-700"
                          : "bg-amber-500/10 text-amber-700"
                    }`}>
                      {catalystTypeLabel(item.catalyst_type)}
                    </span>
                  </div>
                  <div className="mt-2 text-sm font-bold text-slate-900">{item.theme}</div>
                  <div className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">{item.title}</div>
                  {statusCopy ? (
                    <div className="mt-2 rounded-[0.8rem] border border-amber-500/20 bg-amber-500/8 px-3 py-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      {statusCopy}
                    </div>
                  ) : null}
                  {item.trigger || item.invalidation ? (
                    <div className="mt-2 grid gap-2 text-[11px] leading-5 text-slate-500">
                      {item.trigger ? (
                        <div className="rounded-[0.8rem] border border-black/8 bg-white px-3 py-2">
                          Trigger: {item.trigger}
                        </div>
                      ) : null}
                      {item.invalidation ? (
                        <div className="rounded-[0.8rem] border border-black/8 bg-white px-3 py-2">
                          Invalidierung: {item.invalidation}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                );
              }) : (
                <div className="rounded-[1.1rem] border border-black/8 bg-white/70 p-3 text-sm text-slate-500">
                  No strong product catalyst in the current trusted feed.
                </div>
              )}
            </div>
          </div>
        </section>
      ) : null}

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {regions.map((region: any) => (
          <div
            key={region.label}
            className={`surface-panel min-w-0 overflow-hidden rounded-[2rem] p-5 transition-all ${
              selectedRegion === region.label ? "ring-1 ring-black/10 dark:ring-white/20" : ""
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500 dark:text-slate-400">
                {region.label}
              </div>
              {(() => {
                const tb = toneBadge(region.tone);
                return (
                  <button
                    onClick={() => setSelectedRegion(region.label)}
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] ${tb.color}`}
                  >
                    {tb.icon} {formatRegimeLabel(region.tone)}
                  </button>
                );
              })()}
            </div>
            <div className="mt-2 text-2xl font-black text-slate-900 dark:text-white">
              {fmt(region.avg_change_1d)}
            </div>
            <div className="mt-4 space-y-2.5">
              {region.assets?.map((asset: any) => {
                const live = realtimeQuotes[asset.ticker];
                const moveVal = (live?.change_1w ?? asset.change_1d) || 0;
                return (
                <div
                  key={asset.ticker}
                  className="flex min-w-0 items-center justify-between gap-2 overflow-hidden rounded-[1.2rem] border border-black/8 bg-white/70 p-3 dark:border-white/10 dark:bg-white/5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold text-slate-900 dark:text-white">{asset.label}</div>
                    <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {asset.ticker}{live?.price != null ? ` · ${live.price}` : ""}
                    </div>
                  </div>
                  <div
                    className={`shrink-0 font-mono text-sm font-bold ${
                      moveVal >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"
                    }`}
                  >
                    {fmt(live?.change_1w ?? asset.change_1d)}
                  </div>
                </div>
              )})}
            </div>
          </div>
        ))}
      </section>

      <section className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
        <div className="surface-panel rounded-[2rem] p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              Trading Playbook
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
              {dataHealth.status || "ready"}
            </div>
          </div>
          <div className="mt-2 text-xs leading-5 text-slate-500">
            {playbookSummary.message || "Now, Next, Avoid und Datenluecken zeigen, wo heute echte Edge oder Zurueckhaltung noetig ist."}
          </div>
          <div className="mt-4 grid gap-3">
            {(["now", "next", "avoid", "data_missing"] as const).map((bucket) => {
              const rows = bucket === "data_missing" ? [] : setupBoard[bucket] || [];
              const title = bucket === "now" ? "Now" : bucket === "next" ? "Next" : bucket === "avoid" ? "Avoid" : "Data Missing";
              const tone = bucket === "data_missing" ? "border-sky-500/15 bg-sky-500/[0.06] text-slate-600 dark:text-slate-300" : setupBucketTone(bucket);
              return (
                <div key={bucket} className={`rounded-[1.2rem] border p-4 ${tone}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-extrabold uppercase tracking-[0.18em]">
                      {title}
                    </div>
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] opacity-70">
                      {bucket === "data_missing" ? `${missingSignalReasons.length} Hinweise` : `${rows.length} Setups`}
                    </div>
                  </div>
                  <div className="mt-3 space-y-2">
                    {bucket === "data_missing" ? (
                      missingSignalReasons.length ? missingSignalReasons.slice(0, 3).map((reason: string, idx: number) => (
                        <div key={`missing-${idx}`} className="rounded-[1rem] border border-black/8 bg-white/80 p-3 text-sm text-slate-600">
                          {reason}
                        </div>
                      )) : (
                        <div className="rounded-[1rem] border border-black/8 bg-white/80 p-3 text-sm text-slate-500">
                          Keine kritischen Datenluecken im aktuellen Brief.
                        </div>
                      )
                    ) : rows.length ? rows.slice(0, 3).map((item: any, idx: number) => (
                      <div key={`${bucket}-${item.symbol}-${idx}`} className="rounded-[1rem] border border-black/8 bg-white/80 p-3 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            onClick={() => item.symbol && onAnalyze(item.symbol)}
                            className="font-black text-slate-900"
                          >
                            {item.symbol}
                          </button>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] ${decisionTone(item.decision_quality)}`}>
                            {item.decision_quality || "setup"}
                          </span>
                        </div>
                        <div className="mt-1 text-xs leading-6 text-slate-600">{item.thesis}</div>
                        <div className="mt-2 flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                          {item.confidence != null ? (
                            <span className="rounded-full border border-black/8 bg-white px-2 py-0.5">
                              {item.confidence}% conf
                            </span>
                          ) : null}
                          {item.size_guidance ? (
                            <span className="rounded-full border border-black/8 bg-white px-2 py-0.5">
                              {item.size_guidance}
                            </span>
                          ) : null}
                          {item.expected_move ? (
                            <span className="rounded-full border border-black/8 bg-white px-2 py-0.5">
                              move {item.expected_move}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    )) : (
                      <div className="rounded-[1rem] border border-black/8 bg-white/80 p-3 text-sm text-slate-500">
                        Keine klaren {title.toLowerCase()}-Setups.
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="surface-panel rounded-[2rem] p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              Top Setups
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
              Trigger zuerst
            </div>
          </div>
          <div className="mt-2 text-xs leading-5 text-slate-500">
            Erst Einstieg, Ungueltig-wenn und Zeitfenster pruefen. Analyse nur starten, wenn die Kursreaktion dazu passt.
          </div>
          <div className="mt-4 space-y-3">
            {(brief.trade_setups || []).slice(0, 5).map((setup: any, idx: number) => (
              <div
                key={`${setup.symbol}-${idx}`}
                className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500">
                      #{setup.rank ?? idx + 1}
                    </span>
                    <button
                      onClick={() => setup.symbol && onAnalyze(setup.symbol)}
                      className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                    >
                      {setup.symbol}
                    </button>
                    {(() => {
                      const rawDir = String(setup.trade_direction || setup.order_ticket?.direction || setup.direction || "").toUpperCase();
                      const isShort = rawDir.includes("SHORT") || rawDir.includes("HEDGE");
                      const isLong = rawDir.includes("LONG") || rawDir === "BUY";
                      if (!isShort && !isLong) return null;
                      return (
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.14em] text-white ${
                            isShort ? "bg-rose-600" : "bg-emerald-600"
                          }`}
                        >
                          {isShort ? "SHORT" : "LONG"}
                        </span>
                      );
                    })()}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                      Score {openValue(setup.rank_score)}
                    </span>
                    <span className="rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                      Belastbarkeit {pingConfidenceLabel(setup.confidence)}
                    </span>
                  </div>
                </div>
                {(() => {
                  const readiness = setupReadinessMeta(setup);
                  return (
                    <div className={`mt-3 rounded-[0.9rem] border px-3 py-2 ${readiness.tone}`}>
                      <div className="text-[10px] font-extrabold uppercase tracking-[0.14em]">{readiness.label}</div>
                      <div className="mt-1 text-xs leading-5 text-slate-600">{readiness.detail}</div>
                    </div>
                  );
                })()}
                <div className="mt-2 text-sm font-bold text-slate-900">{setup.thesis}</div>
                {Number(setup.learning_adjustment?.score_delta || 0) !== 0 ? (
                  <div className={`mt-2 rounded-[0.9rem] border px-3 py-2 text-[11px] font-bold ${
                    Number(setup.learning_adjustment.score_delta) > 0
                      ? "border-emerald-500/20 bg-emerald-500/8 text-emerald-800"
                      : "border-red-500/20 bg-red-500/8 text-red-800"
                  }`}>
                    Learning-Bias {Number(setup.learning_adjustment.score_delta) > 0 ? "+" : ""}
                    {setup.learning_adjustment.score_delta}: {setup.learning_adjustment.reason}
                  </div>
                ) : null}
                {(setup.order_ticket?.entry_price || setup.entry_price) ? (
                  <div className="mt-3 rounded-[0.95rem] border border-slate-900/10 bg-slate-900/[0.03] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-700">
                        Order-Ticket ({setup.order_ticket?.order_type || "LIMIT"} · CRV {setup.order_ticket?.risk_reward_ratio ?? "2.0"}R · {setup.order_ticket?.suggested_risk_pct ?? 1.0}% Risiko)
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const ot = setup.order_ticket || setup;
                          const dir = String(ot.direction || setup.trade_direction || "LONG").toUpperCase();
                          const text = `${setup.symbol} ${dir} (${ot.order_type || "LIMIT"}) | Entry: $${Number(ot.entry_price || setup.entry_price).toFixed(2)} | Stop-Loss: $${Number(ot.stop_loss || setup.stop_loss).toFixed(2)} | Ziel 1: $${Number(ot.target_1 || setup.target_1).toFixed(2)} | Ziel 2: $${Number(ot.target_2 || setup.target_2).toFixed(2)} | CRV: ${ot.risk_reward_ratio ?? 2.0}R | Trigger: ${setup.trigger || ""}`;
                          if (navigator?.clipboard?.writeText) {
                            navigator.clipboard.writeText(text).catch(() => {});
                          }
                        }}
                        className="rounded-lg border border-black/10 bg-white px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-slate-800 hover:bg-slate-900 hover:text-white"
                      >
                        Ticket kopieren
                      </button>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] font-bold sm:grid-cols-4">
                      <div className="rounded-lg border border-black/8 bg-white px-2.5 py-1.5 text-slate-800">
                        Entry: ${Number(setup.order_ticket?.entry_price ?? setup.entry_price).toFixed(2)}
                      </div>
                      <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 px-2.5 py-1.5 text-rose-700">
                        Stop: ${Number(setup.order_ticket?.stop_loss ?? setup.stop_loss).toFixed(2)}
                      </div>
                      <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-2.5 py-1.5 text-emerald-700">
                        Ziel 1: ${Number(setup.order_ticket?.target_1 ?? setup.target_1).toFixed(2)}
                      </div>
                      <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-2.5 py-1.5 text-emerald-700">
                        Ziel 2: ${Number(setup.order_ticket?.target_2 ?? setup.target_2).toFixed(2)}
                      </div>
                    </div>
                  </div>
                ) : null}
                <div className="mt-2 grid gap-2 text-xs text-slate-500 sm:grid-cols-2">
                  <div>Einstieg: {setup.trigger}</div>
                  <div>Zeitfenster: {setup.window}</div>
                  <div>These ungültig wenn: {setup.invalidation}</div>
                  <div>Bewegungsrahmen: {setup.expected_move}</div>
                </div>
                <div className="mt-2 flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                  <span className={`rounded-full px-2 py-1 ${decisionTone(setup.decision_quality)}`}>
                    {setupQualityLabel(setup.decision_quality)}
                  </span>
                  <span className="rounded-full border border-black/8 bg-white px-2 py-1">
                    {setupSizeLabel(setup.size_guidance)}
                  </span>
                </div>
                {setup.catalysts?.length ? (
                  <div className="mt-2 flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                    {setup.catalysts.slice(0, 3).map((c: string) => (
                      <span key={c} className="rounded-full border border-black/8 bg-white px-2 py-0.5">
                        {c}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
            {!(brief.trade_setups || []).length ? (
              <div className="rounded-[1rem] border border-black/8 bg-white/75 p-3 text-sm text-slate-500">
                {brief.trade_setups_status === "stale_data"
                  ? "Keine Setups: Der Briefing-Stand muss zuerst aktualisiert werden."
                  : brief.trade_setups_status === "insufficient_signal"
                  ? "Keine belastbaren Setups: aktuell fehlt ein klarer Trigger mit genuegend Datenvertrauen."
                  : "Keine belastbaren Setups im aktuellen Feed."}
              </div>
            ) : null}
          </div>
          {(brief.learning_adjustments || []).length ? (
            <div className="mt-4 rounded-[1.2rem] border border-[var(--accent)]/14 bg-[var(--accent-soft)]/60 p-4">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-[var(--accent)]">
                Learning im Ranking
              </div>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {(brief.learning_adjustments || []).slice(0, 4).map((item: any, index: number) => (
                  <div key={`${item.axis}-${item.label}-${index}`} className="rounded-[1rem] border border-black/8 bg-white/78 px-3 py-2 text-xs text-slate-700">
                    <div className="font-extrabold uppercase tracking-[0.14em] text-slate-500">
                      {item.axis}: {item.label}
                    </div>
                    <div className="mt-1">
                      Trefferquote {item.hit_rate}% / Ranking {Number(item.score_delta) > 0 ? "+" : ""}
                      {item.score_delta}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="surface-panel rounded-[2rem] p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              Aktionsboard
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
              Weltlage
            </div>
          </div>
          <div className="mt-2 text-xs leading-5 text-slate-500">
            Makro- und Event-Ideen bleiben Watchlist-Material, bis Preis, Volumen und Datenquelle bestaetigen.
          </div>
          <div className="mt-4 space-y-3">
            {(brief.action_board || []).slice(0, 6).map((item: any, index: number) => (
              <div
                key={`${item.title}-${index}`}
                className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-extrabold uppercase tracking-[0.18em] text-slate-500">
                    {item.region} / {item.event_type} / {item.impact}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] ${
                      item.setup === "long"
                        ? "bg-emerald-500/10 text-emerald-700"
                        : item.setup === "short" || item.setup === "watch-short"
                          ? "bg-red-500/10 text-red-700"
                          : item.setup === "hedge"
                            ? "bg-sky-500/10 text-sky-700"
                            : "bg-amber-500/10 text-amber-700"
                    }`}>
                      {item.setup}
                    </span>
                    <span className="rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                      Hebel {item.leverage}
                    </span>
                    {item.ticker && (
                      <button
                        onClick={() => onAnalyze(item.ticker)}
                        className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-white"
                      >
                        {item.ticker}
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-2 text-sm font-bold text-slate-900">{item.title}</div>
                <div className="mt-2 text-sm text-slate-600">{item.thesis}</div>
                {item.event_intelligence ? (
                  <div className="mt-3 grid gap-2 text-xs text-slate-500 sm:grid-cols-2">
                    <div>Impact {item.event_intelligence.impact_score}</div>
                    <div>Konfidenz {item.event_intelligence.confidence_score}</div>
                    <div>Verfall {item.event_intelligence.decay}</div>
                    <div>Aktion {item.event_intelligence.action}</div>
                  </div>
                ) : null}
                {item.event_intelligence?.decision_quality ? (
                  <div className="mt-2 flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-[0.14em]">
                    <span className={`rounded-full px-2 py-1 ${decisionTone(item.event_intelligence.decision_quality)}`}>
                      {item.event_intelligence.decision_quality}
                    </span>
                    {item.event_intelligence.size_guidance ? (
                      <span className="rounded-full border border-black/8 bg-white px-2 py-1 text-slate-500">
                        {item.event_intelligence.size_guidance}
                      </span>
                    ) : null}
                    {item.event_intelligence.execution_bias ? (
                      <span className="rounded-full border border-black/8 bg-white px-2 py-1 text-slate-500">
                        {item.event_intelligence.execution_bias}
                      </span>
                    ) : null}
                  </div>
                ) : null}
                {item.event_intelligence?.affected_sectors?.length ? (
                  <div className="mt-3 grid gap-2">
                    {item.event_intelligence.affected_sectors.slice(0, 3).map((sector: string) => {
                      const heat = sectorHeatProfile(sector, item.event_intelligence?.action);
                      return (
                        <div
                          key={sector}
                          className="rounded-[0.95rem] border border-black/8 bg-white px-3 py-2"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-700">
                              {sector}
                            </span>
                            <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500">
                              {heat.level}
                            </span>
                          </div>
                          <div className="mt-2 h-2 overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
                            <div
                              className={`h-full rounded-full ${heat.toneClass}`}
                              style={{ width: `${heat.level}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                {item.portfolio_exposure?.note ? (
                  <div className="mt-2 rounded-[0.9rem] border border-black/8 bg-[var(--accent-soft)] px-3 py-2 text-xs text-slate-700">
                    {item.portfolio_exposure.note}
                  </div>
                ) : null}
                <div className="mt-2 grid gap-2 text-xs text-slate-500 sm:grid-cols-2">
                  <div>Trigger: {item.trigger}</div>
                  <div>Risiko: {item.risk}</div>
                </div>
                {item.event_intelligence?.invalidation ? (
                  <div className="mt-2 text-xs text-slate-500">
                    Ungueltig wenn: {item.event_intelligence.invalidation}
                  </div>
                ) : null}
                {item.event_intelligence?.execution_window ? (
                  <div className="mt-1 text-xs font-bold uppercase tracking-[0.14em] text-slate-500">
                    Zeitfenster: {item.event_intelligence.execution_window}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>

        <div className="surface-panel rounded-[2rem] p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              Congress Watch
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
              PTR / verzoegerte offizielle Meldungen
            </div>
          </div>
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {(brief.congress_watch || []).length ? (
              (brief.congress_watch || []).slice(0, 5).map((item: any, index: number) => {
                const quality = String(item.setup_quality || "watch_only").toLowerCase();
                const qualityClass =
                  quality === "strong"
                    ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700"
                    : quality === "selective"
                      ? "border-amber-500/20 bg-amber-500/10 text-amber-700"
                      : "border-slate-500/15 bg-slate-500/10 text-slate-600";
                return (
                <div
                  key={`${item.name}-${item.ticker}-${index}`}
                  className="rounded-[1.25rem] border border-[var(--accent)]/16 bg-white/80 dark:bg-white/5 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500">
                        {item.impact} impact / {item.freshness}
                      </div>
                      <div className="mt-1 text-sm font-black text-slate-900">{item.name}</div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {item.ticker ? (
                        <button
                          onClick={() => onAnalyze(item.ticker)}
                          className="rounded-full bg-[var(--accent)] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-white"
                        >
                          {item.ticker}
                        </button>
                      ) : null}
                      <span className="rounded-full border border-black/8 bg-white px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-600">
                        {openValue(item.confidence)} conf
                      </span>
                      <span className={`rounded-full border px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] ${qualityClass}`}>
                        {quality.replace("_", " ")}
                      </span>
                    </div>
                  </div>
                  <div className="mt-3 grid gap-2 text-xs text-slate-600 sm:grid-cols-2">
                    <div>Action: {item.action || item.setup}</div>
                    <div>Amount: {openValue(item.amount_range)}</div>
                    <div>Trade date: {openValue(item.trade_date)}</div>
                    <div>Delay: {item.delay_days != null ? `${item.delay_days}d` : "offen"} / {openValue(item.delay_bucket)}</div>
                  </div>
                  {item.score_explainer && (
                    <div className="mt-3 rounded-[0.9rem] border border-black/6 bg-white/65 p-2 text-xs leading-5 text-slate-600">
                      {item.score_explainer} {item.amount_note ? `Betrag: ${item.amount_note}.` : ""}
                    </div>
                  )}
                  <div className="mt-3 text-sm font-semibold text-slate-800">{item.thesis}</div>
                  <div className="mt-3 grid gap-2 text-xs text-slate-500">
                    <div>Trigger: {item.trigger}</div>
                    <div>Invalidierung: {item.invalidation}</div>
                  </div>
                  {item.cluster?.length ? (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {item.cluster.slice(0, 5).map((ticker: string) => (
                        <span
                          key={ticker}
                          className="rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500"
                        >
                          {ticker}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <div className="mt-3 rounded-[0.9rem] border border-black/8 bg-white/70 p-3 text-[11px] leading-5 text-slate-500">
                    {item.compliance_note}
                  </div>
                </div>
                );
              })
            ) : (
              <div className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4 text-sm text-slate-500">
                Keine priorisierten Congress-PTR-Signale im aktuellen Brief.
              </div>
            )}
          </div>
        </div>

        <div className="surface-panel rounded-[2rem] p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              News Intelligence
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
              Quellengeprüft
            </div>
          </div>
          <div className="mt-4 space-y-3">
            {(regionNews.length ? regionNews : brief.top_news || []).slice(0, 6).map((item: any, index: number) => {
              const forecast = newsForecastMeta(item);
              const intelligence = item.news_intelligence || {};
              const evidence = item.source_evidence || {};
              const corroboratingSources = Array.isArray(item.corroborating_sources)
                ? item.corroborating_sources
                : [];
              const primarySources = Array.isArray(item.primary_sources)
                ? item.primary_sources
                : [];
              const publisherCount = Number(evidence.publisher_count || corroboratingSources.length || 1);
              const mixedSourceSignal = evidence.source_agreement === "mixed_headline_signal";
              const marketConfirmation = item.market_confirmation || {};
              const confirmationMeta = marketConfirmationMeta(marketConfirmation.status);
              const decisionReadiness = item.decision_readiness || {};
              const decisionMeta = newsDecisionMeta(decisionReadiness.status);
              const relatedTickers = Array.isArray(item.related_tickers)
                ? item.related_tickers.filter(Boolean).slice(0, 4)
                : item.ticker
                  ? [item.ticker]
                  : [];
              return (
                <article
                  key={`${item.title}-${index}`}
                  className={`group grid gap-3 overflow-hidden rounded-[1.35rem] border bg-white/72 p-4 shadow-[0_14px_34px_rgba(15,23,42,0.055)] transition-all hover:bg-white hover:shadow-[0_22px_48px_rgba(15,23,42,0.09)] sm:grid-cols-[3.25rem_minmax(0,1fr)] ${
                    item.is_important ? "border-red-500/30 ring-1 ring-red-500/10" : "border-black/8"
                  }`}
                >
                  <div className="flex items-start gap-3 sm:contents">
                    <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-[1.1rem] text-2xl font-black shadow-[0_12px_26px_rgba(15,23,42,0.12)] ${forecast.arrowClass}`}>
                      {forecast.arrow}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-extrabold uppercase tracking-[0.18em] text-slate-500">
                          {item.region} / {item.impact}
                        </span>
                        <span className={`rounded-full border px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] ${forecast.className}`}>
                          Modell-Szenario {forecast.arrow} {forecast.label}
                        </span>
                        {item.is_important ? (
                          <span className="rounded-full border border-red-500/25 bg-red-50 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-red-700">
                            Wichtig {item.importance_score}/25
                          </span>
                        ) : null}
                        <span className={`rounded-full border px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] ${
                          publisherCount >= 2
                            ? "border-emerald-500/25 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400"
                            : "border-amber-500/25 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400"
                        }`}>
                          {publisherCount >= 2 ? `${publisherCount} Publisher` : "Einzelquelle"}
                        </span>
                        {mixedSourceSignal ? (
                          <span className="rounded-full border border-red-500/25 bg-red-50 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
                            Quellen-Signal widersprüchlich
                          </span>
                        ) : null}
                        {evidence.original_document_verified ? (
                          <span className="rounded-full border border-blue-500/25 bg-blue-50 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-300">
                            Primärquelle verifiziert
                          </span>
                        ) : null}
                      </div>
                      <a
                        href={item.source_url || item.link}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 block text-sm font-black leading-5 text-slate-950 dark:text-white underline-offset-4 hover:underline"
                      >
                        {item.title}
                      </a>
                      {relatedTickers.length ? (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {relatedTickers.map((ticker: string) => (
                            <button
                              key={ticker}
                              onClick={() => onAnalyze(ticker)}
                              className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.18em] text-white"
                            >
                              {ticker} analysieren
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <NewsEvidenceLayers
                    item={item}
                    intelligence={intelligence}
                    evidence={evidence}
                    decisionReadiness={decisionReadiness}
                  />

                  {decisionReadiness.status ? (
                    <div className={`rounded-[1rem] border px-3 py-3 text-xs leading-5 sm:col-start-2 ${decisionMeta.className}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[10px] text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
                          Decision Gate · {decisionMeta.icon} {decisionMeta.label}
                        </div>
                        <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] opacity-75">
                          Richtung {decisionReadiness.direction || "watch"} · Echtgeld gesperrt
                        </div>
                      </div>
                      <div className="mt-2 font-semibold">{decisionReadiness.summary}</div>
                      <div className="mt-1 opacity-80">{decisionReadiness.action}</div>
                      {Array.isArray(decisionReadiness.hard_blockers) && decisionReadiness.hard_blockers.length ? (
                        <div className="mt-2"><span className="font-extrabold">Harte Blocker:</span> {decisionReadiness.hard_blockers.join(" · ")}</div>
                      ) : null}
                      {Array.isArray(decisionReadiness.verification_gaps) && decisionReadiness.verification_gaps.length ? (
                        <div className="mt-2"><span className="font-extrabold">Noch zu verifizieren:</span> {decisionReadiness.verification_gaps.join(" · ")}</div>
                      ) : null}
                      <div className="mt-2 text-[11px] opacity-65">{decisionReadiness.precision_note}</div>
                    </div>
                  ) : null}

                  <div className={`rounded-[1rem] border px-3 py-2 sm:col-start-2 ${forecast.className}`}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-[10px] text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400 opacity-75">
                        {forecast.signal}
                      </div>
                      <div className="text-[10px] text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400 opacity-65">
                        {forecast.short}
                      </div>
                    </div>
                    <div className="mt-1 text-xs font-semibold leading-5">
                      {forecast.copy}
                    </div>
                  </div>

                  {marketConfirmation.status ? (
                    <div className={`rounded-[1rem] border px-3 py-3 text-xs leading-5 sm:col-start-2 ${confirmationMeta.className}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[10px] text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
                          {confirmationMeta.label}
                        </div>
                        {marketConfirmation.event_window_aligned ? (
                          <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] opacity-70">
                            Ereignisfenster · {marketConfirmation.bar_interval || "15m"}
                          </div>
                        ) : null}
                      </div>
                      {marketConfirmation.status !== "unavailable" ? (
                        <>
                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-semibold">
                            <span>
                              {marketConfirmation.ticker}: {signedPercent(marketConfirmation.asset_move_since_publication)}
                            </span>
                            <span>
                              {marketConfirmation.benchmark}: {signedPercent(marketConfirmation.benchmark_move_since_publication)}
                            </span>
                            <span>
                              Relative Stärke: {signedPercent(marketConfirmation.relative_move_since_publication)}
                            </span>
                          </div>
                          <div className="mt-2 text-[11px] opacity-75">{marketConfirmation.precision_note}</div>
                        </>
                      ) : (
                        <div className="mt-2 text-[11px] opacity-75">{marketConfirmation.reason}</div>
                      )}
                    </div>
                  ) : null}

                  {intelligence.bull_case ? (
                    <details className="rounded-[1rem] border border-black/8 bg-white px-3 py-2 text-xs leading-5 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 sm:col-start-2">
                      <summary className="cursor-pointer font-extrabold text-slate-800 dark:text-white">Trading-Einordnung und Bestätigung</summary>
                      <div className="mt-3 grid gap-3 md:grid-cols-2">
                        <div className="rounded-lg bg-emerald-50 p-3 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-300">
                          <div className="font-extrabold">Bull Case</div>
                          <div className="mt-1">{intelligence.bull_case}</div>
                        </div>
                        <div className="rounded-lg bg-red-50 p-3 text-red-900 dark:bg-red-500/10 dark:text-red-300">
                          <div className="font-extrabold">Bear Case</div>
                          <div className="mt-1">{intelligence.bear_case}</div>
                        </div>
                      </div>
                      <div className="mt-3">
                        <span className="font-extrabold text-slate-800 dark:text-white">Bestätigung:</span>{" "}
                        {(intelligence.confirmation || []).join(" · ")}
                      </div>
                      <div className="mt-2">
                        <span className="font-extrabold text-slate-800 dark:text-white">Invalidierung:</span> {intelligence.invalidation}
                      </div>
                      <div className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">{intelligence.precision_note}</div>
                    </details>
                  ) : null}

                  {corroboratingSources.length ? (
                    <details className="rounded-[1rem] border border-emerald-500/15 bg-emerald-50/45 px-3 py-2 text-xs leading-5 text-slate-600 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-slate-300 sm:col-start-2">
                      <summary className="cursor-pointer font-extrabold text-slate-800 dark:text-white">
                        Quellenabgleich · {publisherCount} Publisher
                      </summary>
                      <div className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                        Verschiedene Publisher werden gezählt; redaktionelle Unabhängigkeit und Syndizierung sind technisch nicht verifiziert.
                      </div>
                      <div className="mt-3 space-y-2">
                        {corroboratingSources.map((source: any, sourceIndex: number) => (
                          <a
                            key={`${source.publisher}-${source.domain}-${sourceIndex}`}
                            href={source.url}
                            target="_blank"
                            rel="noreferrer"
                            className="block rounded-lg border border-black/8 bg-white/80 px-3 py-2 underline-offset-4 hover:underline dark:border-white/10 dark:bg-white/5"
                          >
                            <span className="font-extrabold text-slate-800 dark:text-slate-200">{source.publisher || source.domain}</span>
                            {source.title ? <span className="ml-2 text-slate-600 dark:text-slate-400">{source.title}</span> : null}
                          </a>
                        ))}
                      </div>
                    </details>
                  ) : null}

                  {primarySources.length ? (
                    <div className="rounded-[1rem] border border-blue-500/20 bg-blue-50/55 px-3 py-3 text-xs leading-5 text-slate-700 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-slate-300 sm:col-start-2">
                      <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-blue-700 dark:text-blue-300">
                        Verifizierte Primärquelle
                      </div>
                      {primarySources.map((source: any, sourceIndex: number) => (
                        <a
                          key={`${source.accession}-${sourceIndex}`}
                          href={source.url}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-2 block rounded-lg border border-blue-500/15 bg-white/85 px-3 py-2 underline-offset-4 hover:underline dark:border-white/10 dark:bg-white/5"
                        >
                          <span className="font-extrabold text-slate-900 dark:text-white">
                            {source.authority || "SEC"} · {source.form || "Primärdokument"}
                            {source.filed_at ? ` · eingereicht ${source.filed_at}` : ""}
                            {source.published_at ? ` · veröffentlicht ${new Date(source.published_at).toLocaleString()}` : ""}
                          </span>
                          {source.accession ? (
                            <span className="ml-2 text-slate-500 dark:text-slate-400">Accession {source.accession}</span>
                          ) : null}
                        </a>
                      ))}
                      <div className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                        Primärquellen-Link und offizielle Herkunft sind geprüft. Die Trading-Einordnung bleibt Analyse.
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 sm:col-start-2">
                    <a
                      href={item.source_url || item.link}
                      target="_blank"
                      rel="noreferrer"
                      className="font-extrabold text-[var(--accent)] underline-offset-4 hover:underline"
                    >
                      Quellenbericht öffnen
                    </a>
                    <span>{evidence.publisher || item.publisher}</span>
                    {evidence.domain ? <span>{evidence.domain}</span> : null}
                    {item.age_hours != null ? (
                      <span>{item.age_hours < 1 ? "vor < 1 Std." : `vor ${Math.round(item.age_hours)} Std.`}</span>
                    ) : null}
                    <span className="rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                      {item.source_quality || "trusted"}
                    </span>
                    <span className="rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                      Vertrauen {intelligence.confidence || "offen"}
                    </span>
                    {item.event_type ? (
                      <span className="rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                        {String(item.event_type).replace(/_/g, " ")}
                      </span>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        <div className="space-y-4">
          <div className="surface-panel rounded-[2rem] p-5">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              Source Policy
            </div>
            <div className="mt-4 rounded-[1.2rem] border border-black/8 bg-white/70 p-4 text-sm leading-7 text-slate-600">
              {brief.source_policy?.note ||
                "Top News zeigt nur serioese Quellen. Social wird ausgeschlossen."}
            </div>
          </div>

          <div className="surface-panel rounded-[2rem] p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
                Social Radar
              </div>
              <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
                X / Reddit / Crowd
              </div>
            </div>
            <div className="mt-4 space-y-3">
              {(brief.social_signals || []).length ? (
                (brief.social_signals || []).slice(0, 4).map((item: any, index: number) => (
                  <div
                    key={`${item.ticker || item.publisher || item.event_type}-${index}`}
                    className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-xs font-extrabold uppercase tracking-[0.18em] text-slate-500">
                        {item.region} / {item.event_type}
                      </div>
                      <div className="rounded-full border border-sky-500/20 bg-sky-500/8 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-sky-700">
                        {item.publisher || "Social"}
                      </div>
                    </div>
                    <div className="mt-2 text-sm font-bold text-slate-900">
                      {(item.ticker || "Macro")} with {item.mentions} social mentions
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                      <span className="rounded-full border border-black/8 bg-white px-2 py-1">
                        score {openValue(item.social_score)}
                      </span>
                      <span className="rounded-full border border-black/8 bg-white px-2 py-1">
                        {item.social_style || "social pulse"}
                      </span>
                      <span className="rounded-full border border-black/8 bg-white px-2 py-1">
                        {item.social_bias || "watch"}
                      </span>
                      <span className="rounded-full border border-black/8 bg-white px-2 py-1">
                        {item.social_intensity || "low"}
                      </span>
                    </div>
                    <div className="mt-2 text-xs text-slate-600">
                      Action: {item.social_action || "monitor"} | Risk: {item.social_risk || "needs confirmation"}
                    </div>
                    <div className="mt-2 text-xs text-slate-500">
                      {(item.titles || []).slice(0, 2).join(" | ") || "Live social pulse"}
                    </div>
                  </div>
                ))
              ) : (
                <div className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4 text-sm text-slate-500">
                  Kein relevantes X-/Social-Signal im aktuellen Brief. Das spricht eher fuer wenig akuten Retail- oder Narrative-Druck.
                </div>
              )}
              {(brief.crowd_signals || []).length ? (
                (brief.crowd_signals || []).slice(0, 3).map((item: any, index: number) => (
                  <div
                    key={`${item.ticker || item.event_type}-crowd-${index}`}
                    className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-xs font-extrabold uppercase tracking-[0.18em] text-slate-500">
                        {item.region} / {item.event_type}
                      </div>
                      <div className="rounded-full border border-amber-500/20 bg-amber-500/8 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-amber-700">
                        Reddit / Crowd
                      </div>
                    </div>
                    <div className="mt-2 text-sm font-bold text-slate-900">
                      {(item.ticker || "Macro")} with {item.mentions} matching mentions
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                      <span className="rounded-full border border-black/8 bg-white px-2 py-1">
                        score {openValue(item.crowd_score)}
                      </span>
                      <span className="rounded-full border border-black/8 bg-white px-2 py-1">
                        {item.crowd_style || "crowd pressure"}
                      </span>
                      <span className="rounded-full border border-black/8 bg-white px-2 py-1">
                        {item.crowd_bias || "watch"}
                      </span>
                      <span className="rounded-full border border-black/8 bg-white px-2 py-1">
                        {item.crowd_intensity || "low"}
                      </span>
                    </div>
                    <div className="mt-2 text-xs text-slate-600">
                      Action: {item.crowd_action || "track only"} | Risk: {item.crowd_risk || "needs tape confirmation"}
                    </div>
                    <div className="mt-2 text-xs text-slate-500">
                      {(item.titles || []).slice(0, 2).join(" | ") || "Crowd cluster"}
                    </div>
                  </div>
                ))
              ) : (
                <div className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4 text-sm text-slate-500">
                  Kein relevantes Reddit-/Crowd-Cluster im aktuellen Brief. Im Moment ist also kein sichtbarer Meme- oder Crowd-Schub dominant.
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="surface-panel rounded-[2rem] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
            Wichtige Marktereignisse
          </div>
          <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
            Nach Relevanz sortiert
          </div>
        </div>
        <div className="mt-2 max-w-3xl text-xs leading-5 text-slate-500">
          Priorität ordnet den Prüfbedarf. Sie bestätigt weder die Nachricht noch eine bestimmte Kursrichtung.
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {(
            [
              { key: "all", label: "Alle" },
              { key: "conflict", label: "Konflikt" },
              { key: "central_bank", label: "Zentralbank" },
              { key: "energy", label: "Energie" },
              { key: "election", label: "Wahl" },
              { key: "policy", label: "Politik" },
            ] as Array<{ key: PingFilter; label: string }>
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setPingFilter(item.key)}
              className={`rounded-full px-3 py-1.5 text-[10px] text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400 ${
                pingFilter === item.key
                  ? "bg-[#101114] text-white"
                  : "border border-black/8 bg-white text-slate-600"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="mt-4 grid gap-3 xl:grid-cols-2">
          {eventPingQueue.length ? (
            eventPingQueue.map((ping: any, idx: number) => (
              <div
                key={ping.id || ping.rankKey}
                className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500">
                      #{idx + 1}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] ${pingSeverityTone(ping.severity)}`}>
                      {pingSeverityLabel(ping.severity)}
                    </span>
                    <span className="rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                      {pingTypeLabel(ping.type)}
                    </span>
                  </div>
                  <span className="rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                    Priorität {ping.priorityScore}
                  </span>
                </div>
                <div className="mt-2 text-sm font-bold text-slate-900">
                  {ping.title || "Marktereignis"}
                </div>
                {pingStatusCopy(ping.source_status) ? (
                  <div className="mt-2 rounded-[0.9rem] border border-amber-500/20 bg-amber-500/8 px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {pingStatusCopy(ping.source_status)}
                  </div>
                ) : null}
                <div className="mt-2 grid gap-2 text-xs text-slate-500 sm:grid-cols-2">
                  <div>Region: {ping.region || "Global"}</div>
                  <div>Belastbarkeit: {pingConfidenceLabel(ping.confidence)}</div>
                  <div>Alter: {ping.ageMinutes} Min.</div>
                  <div>Zeithorizont: {pingWindowLabel(ping?.trade_impact?.window)}</div>
                </div>
                {ping?.trade_impact?.baseline_scenario ? (
                  <div className="mt-3 rounded-[0.9rem] border border-black/8 bg-white px-3 py-2 text-xs leading-6 text-slate-700">
                    {ping.trade_impact.baseline_scenario}
                  </div>
                ) : null}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {ping?.trade_impact?.action ? (
                    <span className={`rounded-full px-2 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] ${actionTone(ping.trade_impact.action)}`}>
                      {pingActionLabel(ping.trade_impact.action)}
                    </span>
                  ) : null}
                  {ping.symbols?.slice(0, 3).map((symbol: string) => (
                    <button
                      key={symbol}
                      onClick={() => onAnalyze(symbol)}
                      className="rounded-full border border-[var(--accent)]/20 bg-[var(--accent-soft)] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent)]"
                    >
                      {symbol} analysieren
                    </button>
                  ))}
                  {ping.hedgeCandidates?.[0] ? (
                    <button
                      onClick={() => onAnalyze(ping.hedgeCandidates[0])}
                      className="rounded-full border border-black/8 bg-white px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-700"
                    >
                      Absicherung {ping.hedgeCandidates[0]}
                    </button>
                  ) : null}
                </div>
                {ping?.trade_impact?.trigger || ping?.trade_impact?.invalidation ? (
                  <div className="mt-3 space-y-2 text-xs text-slate-500">
                    {ping.trade_impact?.trigger ? (
                      <div className="rounded-[0.9rem] border border-black/8 bg-white px-3 py-2">
                        Trigger: {ping.trade_impact.trigger}
                      </div>
                    ) : null}
                    {ping.trade_impact?.invalidation ? (
                      <div className="rounded-[0.9rem] border border-black/8 bg-white px-3 py-2">
                        These ungültig wenn: {ping.trade_impact.invalidation}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))
          ) : (
            <div className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4 text-sm text-slate-500 xl:col-span-2">
              Keine Event-Pings im aktuellen Filter.
            </div>
          )}
        </div>
      </section>

      <section className="surface-panel rounded-[2rem] p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
            Portfolio Brain
          </div>
          <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
            personal exposure
          </div>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <div className="rounded-[1.2rem] border border-red-500/10 bg-red-500/5 p-4">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-500">
              At Risk
            </div>
            <div className="mt-2 text-2xl font-black text-slate-900">
              {brief.portfolio_brain?.summary?.at_risk || 0}
            </div>
          </div>
          <div className="rounded-[1.2rem] border border-emerald-500/10 bg-emerald-500/5 p-4">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-500">
              Beneficiaries
            </div>
            <div className="mt-2 text-2xl font-black text-slate-900">
              {brief.portfolio_brain?.summary?.beneficiaries || 0}
            </div>
          </div>
          <div className="rounded-[1.2rem] border border-sky-500/10 bg-sky-500/5 p-4">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-500">
              Hedge Ideas
            </div>
            <div className="mt-2 text-2xl font-black text-slate-900">
              {brief.portfolio_brain?.summary?.hedges || 0}
            </div>
          </div>
        </div>
        <div className="mt-4 grid gap-3 xl:grid-cols-2">
          {(brief.portfolio_brain?.actions || []).length ? (
            (brief.portfolio_brain.actions || []).map((item: any, index: number) => (
              <div
                key={`${item.ticker}-${item.title}-${index}`}
                className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    onClick={() => onAnalyze(item.ticker)}
                    className="text-sm font-black text-slate-900"
                  >
                    {item.ticker}
                  </button>
                  <div className="flex flex-wrap gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] ${actionTone(item.portfolio_action)}`}>
                      {item.portfolio_action}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] ${exposureTone(item.exposure_strength)}`}>
                      {item.exposure_strength || "watch"}
                    </span>
                  </div>
                </div>
                <div className="mt-2 text-sm font-bold text-slate-900">{item.title}</div>
                <div className="mt-2 text-sm text-slate-600">{item.reason}</div>
                {item.trigger ? (
                  <div className="mt-2 text-xs text-slate-500">
                    Trigger: {item.trigger}
                  </div>
                ) : null}
                {(item.hedge_candidates || []).length ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(item.hedge_candidates || []).slice(0, 3).map((hedge: any, hedgeIndex: number) => (
                      <button
                        key={`${item.ticker}-hedge-${hedge.ticker || hedgeIndex}`}
                        onClick={() => hedge.ticker && onAnalyze(hedge.ticker)}
                        className="rounded-full border border-black/8 bg-white px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-600"
                      >
                        {hedge.ticker} - {hedge.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ))
          ) : (
            <div className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4 text-sm text-slate-500 xl:col-span-2">
              Noch kein direkter Portfolio-Bezug aus dem aktuellen Brief. Sobald ein Event echte Holdings oder Held-Sektoren trifft, erscheinen hier konkrete `add`, `reduce` oder `hedge`-Hinweise.
            </div>
          )}
        </div>
      </section>

      <section className="grid gap-4 xl:grid-cols-[1fr_1fr]">
        <div className="surface-panel rounded-[2rem] p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              Contrarian Signals
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
              media fade
            </div>
          </div>
          <div className="mt-4 space-y-3">
            {(brief.contrarian_signals || []).length ? (
              (brief.contrarian_signals || []).slice(0, 6).map((item: any, index: number) => (
                <div
                  key={`${item.ticker}-${index}`}
                  className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4"
                >
                  <div className="flex items-center justify-between gap-3">
                    <button
                      onClick={() => item.ticker && onAnalyze(item.ticker)}
                      className="text-sm font-black text-slate-900"
                    >
                      {item.ticker}
                    </button>
                    <div
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] ${
                        item.contrarian_bias === "long"
                          ? "bg-emerald-500/10 text-emerald-700"
                          : "bg-red-500/10 text-red-700"
                      }`}
                    >
                      inverse {item.contrarian_bias}
                    </div>
                  </div>
                  <div className="mt-2 text-xs text-slate-500">
                    {item.publisher} / {item.region} / score {item.score}
                  </div>
                  <div className="mt-2 text-sm font-bold text-slate-900">{item.title}</div>
                  <div className="mt-2 text-sm text-slate-600">{item.reason}</div>
                </div>
              ))
            ) : (
              <div className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4 text-sm text-slate-500">
                Keine kontraeren Medien-Signale mit technischer Bestaetigung. Aktuell gibt es also keinen sauberen Fade- oder Inverse-Media-Trigger.
              </div>
            )}
          </div>
        </div>

        <div className="surface-panel rounded-[2rem] p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              Economic Calendar
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
              Today
            </div>
          </div>
          <div className="mt-4 space-y-3">
            {(brief.economic_calendar || []).slice(0, 6).map((item: any, index: number) => (
              <div
                key={`${item.title}-${index}`}
                className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="text-xs font-extrabold uppercase tracking-[0.18em] text-slate-500">
                    {item.region} / {item.category}
                  </div>
                  <div className="text-[11px] font-bold text-slate-500">
                    {new Date(item.scheduled_for).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </div>
                </div>
                <div className="mt-2 text-sm font-bold text-slate-900">{item.title}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="surface-panel rounded-[2rem] p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              Earnings Calendar
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
              21 days
            </div>
          </div>
          <div className="mt-4 space-y-3">
            {earningsRows.length ? (
              earningsRows.map((item: any, index: number) => (
                <div
                  key={`${item.ticker}-${index}`}
                  className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4"
                >
                  <div className="flex items-center justify-between gap-3">
                    <button
                      onClick={() => onAnalyze(item.ticker)}
                      className="text-sm font-black text-slate-900"
                    >
                      {item.ticker}
                    </button>
                    <div className="text-[11px] font-bold uppercase text-slate-500">
                      {item.session || item.time || "watch"}
                    </div>
                  </div>
                  <div className="mt-2 text-xs text-slate-500">{item.company || item.name || item.ticker}</div>
                  <div className="mt-2 text-xs font-bold uppercase tracking-[0.16em] text-slate-500">
                    {(item.scheduled_for || item.date) ? new Date(item.scheduled_for || item.date).toLocaleDateString() : "Datum offen"} / {item.region || item.importance || "market"}
                  </div>
                  {item.summary ? (
                    <div className="mt-2 text-xs leading-5 text-slate-500">{item.summary}</div>
                  ) : null}
                </div>
              ))
            ) : (
              <div className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4 text-sm text-slate-500">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-700">Keine priorisierten Earnings im 21-Tage-Filter.</div>
                  <span className="rounded-full border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-amber-700">
                    no direct watch hit
                  </span>
                </div>
                <div className="mt-2 text-xs leading-5">
                  Ursache: Watchlist/Leitwerte haben aktuell keinen belastbaren Termin oder der Feed liefert nur
                  breite Kalenderdaten. Broad Earnings erscheinen weiter unten, sobald sie verfuegbar sind.
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  {["Watchlist wird weiter gescannt", "Heute gemeldete Beats/Misses erscheinen separat", "Buddy kann Earnings-Luecken erklaeren"].map((copy) => (
                    <div key={copy} className="rounded-[0.8rem] border border-black/8 bg-white/70 px-3 py-2 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">
                      {copy}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="surface-panel rounded-[2rem] p-5">
        <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
          Watchlist Impact
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {(brief.watchlist_impact?.length ? brief.watchlist_impact : watchlistImpactFallback).length ? (
            (brief.watchlist_impact?.length ? brief.watchlist_impact : watchlistImpactFallback).map((item: any, index: number) => (
              <div
                key={`${item.ticker || item.type}-${index}`}
                className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4"
              >
                <div className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-500">
                  {item.type}
                </div>
                <div className="mt-2 text-sm font-bold text-slate-900">{item.summary}</div>
              </div>
            ))
          ) : (
            <div className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4 text-sm text-slate-500">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-slate-700">Kein direkter Watchlist-Treffer.</div>
                <span className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500">
                  monitoring
                </span>
              </div>
              <div className="mt-2 text-xs leading-5">
                Das bedeutet nicht “keine Risiken”: Makro, Event-Pings und Top-Mover werden weiter beobachtet.
                Sobald ein Event deine Holdings, Watchlist oder Sektoren trifft, erscheint hier ein konkreter Impact.
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                {[
                  "Portfolio-Bezug wird gegen Holdings gematcht",
                  "Event-Pings bleiben priorisiert",
                  "Top-Mover koennen trotzdem Analyse-Trigger liefern",
                ].map((copy) => (
                  <div key={copy} className="rounded-[0.8rem] border border-black/8 bg-white/70 px-3 py-2 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">
                    {copy}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
      {/* ── Reddit Hot Posts ─────────────────────────────────────────── */}
      {(brief.reddit_posts || []).length > 0 && (
        <section className="surface-panel rounded-[2rem] p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              Reddit Pulse
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
              WSB / r/stocks / r/investing
            </div>
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {(brief.reddit_posts || []).slice(0, 8).map((post: any, i: number) => {
              const sentimentColor =
                post.sentiment === "bullish"
                  ? "bg-emerald-500/10 text-emerald-700"
                  : post.sentiment === "bearish"
                    ? "bg-red-500/10 text-red-700"
                    : "bg-slate-500/10 text-slate-600";
              return (
                <a
                  key={`reddit-${i}`}
                  href={post.url}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4 transition-colors hover:bg-white"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-500">
                      {post.subreddit}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] ${sentimentColor}`}>
                      {post.sentiment || "neutral"}
                    </span>
                  </div>
                  <div className="mt-2 text-sm font-bold text-slate-900 line-clamp-2">
                    {post.title}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-500">
                    <span>⬆ {post.score}</span>
                    <span>{post.num_comments}</span>
                    {(post.ticker_matches || []).length > 0 && (
                      <span className="font-bold text-slate-700">
                        ${(post.ticker_matches || []).slice(0, 3).join(" $")}
                      </span>
                    )}
                  </div>
                </a>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Stocktwits Sentiment ──────────────────────────────────────── */}
      {(brief.stocktwits || []).length > 0 && (
        <section className="surface-panel rounded-[2rem] p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              Stocktwits Sentiment
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
              Retail flow
            </div>
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {(brief.stocktwits || []).map((st: any, i: number) => {
              const bull = st.bull_ratio || 50;
              const barColor =
                bull >= 60
                  ? "bg-emerald-500"
                  : bull <= 40
                    ? "bg-red-500"
                    : "bg-amber-400";
              return (
                <div
                  key={`st-${st.ticker || i}`}
                  className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      onClick={() => st.ticker && onAnalyze(st.ticker)}
                      className="text-sm font-black text-slate-900"
                    >
                      {st.ticker}
                    </button>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] ${
                      st.sentiment_label === "bullish"
                        ? "bg-emerald-500/10 text-emerald-700"
                        : st.sentiment_label === "bearish"
                          ? "bg-red-500/10 text-red-700"
                          : "bg-slate-500/10 text-slate-600"
                    }`}>
                      {st.sentiment_label || "neutral"}
                    </span>
                  </div>
                  <div className="mt-3">
                    <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                      <span>{st.bearish_count || 0}</span>
                      <span>{bull}% bull</span>
                      <span>{st.bullish_count || 0}</span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100">
                      <div className={`h-full rounded-full ${barColor}`} style={{ width: `${bull}%` }} />
                    </div>
                  </div>
                  <div className="mt-2 text-[10px] text-slate-500">
                    {st.message_count || 0} messages
                  </div>
                  {(st.top_messages || []).slice(0, 1).map((msg: any, mi: number) => (
                    <div key={mi} className="mt-2 rounded-lg border border-black/8 bg-black/[0.02] dark:border-white/10 dark:bg-white/5 px-3 py-2 text-xs italic text-slate-600 dark:text-slate-300 line-clamp-2">
                      {msg.text}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Polymarket Prediction Markets ─────────────────────────────── */}
      <section className="surface-panel rounded-[2rem] p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
            Prediction Markets
          </div>
          <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
            Polymarket
          </div>
        </div>
        {hasPredictionSignals ? (
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {(brief.prediction_signals || []).slice(0, 8).map((pm: any, i: number) => {
              const probabilityRaw = Number(pm.probability);
              const probability = Number.isFinite(probabilityRaw)
                ? (probabilityRaw > 1 ? probabilityRaw / 100 : probabilityRaw)
                : null;
              const prob = probability != null ? Math.round(probability * 100) : null;
              const signalStatus = String(pm.signal_status || "active").toLowerCase();
              const isWatchOnly = signalStatus === "watch";
              const volume = toFiniteNumber(pm.volume_usd);
              const volumeLabel = volume != null && volume > 0 ? `$${fixed(volume / 1e6, 1)}M vol` : null;
              return (
                <div
                  key={`pm-signal-${i}`}
                  className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4"
                >
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] ${
                        isWatchOnly
                          ? "border-amber-500/20 bg-amber-500/10 text-amber-700"
                          : "border-emerald-500/20 bg-emerald-500/10 text-emerald-700"
                      }`}
                    >
                      {isWatchOnly ? "Watch" : "Signal"}
                    </span>
                    {volumeLabel && (
                      <span className="rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                        {volumeLabel}
                      </span>
                    )}
                  </div>
                  <div className="text-sm font-bold text-slate-900 line-clamp-2">
                    {pm.market}
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    {prob != null && (
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-16 overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
                          <div
                            className={`h-full rounded-full ${prob >= 70 ? "bg-emerald-500" : prob <= 30 ? "bg-red-500" : "bg-amber-400"}`}
                            style={{ width: `${prob}%` }}
                          />
                        </div>
                        <span className="text-sm font-black text-slate-900 dark:text-white">{prob}%</span>
                      </div>
                    )}
                    <span className="rounded-full border border-black/8 bg-white dark:border-white/10 dark:bg-white/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                      relevance {openValue(pm.relevance)}
                    </span>
                  </div>
                  {pm.why && (
                    <div className="mt-3 rounded-[0.9rem] border border-black/6 bg-white/55 p-2 text-xs leading-5 text-slate-600">
                      {pm.why}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : !hasPolymarketMarkets ? (
          <div className="mt-4 rounded-[1rem] border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-700">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{predictionMessage}</span>
              <span className="rounded-full border border-amber-500/20 bg-white/65 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-amber-700">
                {predictionStatus}
              </span>
            </div>
            {watchedPredictionThemes.length ? (
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {watchedPredictionThemes.map((theme: any, index: number) => (
                  <div key={`${theme.theme}-${index}`} className="rounded-[0.9rem] border border-amber-500/20 bg-white/55 p-3">
                    <div className="text-[10px] text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400 text-amber-700">
                      {theme.theme}
                    </div>
                    <div className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">{theme.why}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-3 rounded-[0.9rem] border border-amber-500/20 bg-white/55 p-3 text-xs leading-5 text-slate-600 dark:text-slate-300">
                Fast Mode: Live-Maerkte werden nachgeladen. Bis dahin bewertet das Briefing Makro-Themen,
                News-Cluster und Event-Pings ohne Polymarket-Gewichtung.
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 rounded-[1rem] border border-sky-500/20 bg-sky-500/10 p-3 text-sm text-sky-700">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{predictionMessage}</span>
              <span className="rounded-full border border-sky-500/20 bg-white/65 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-sky-700">
                confidence gate
              </span>
            </div>
            <div className="mt-2 text-xs leading-5 text-slate-600 dark:text-slate-300">
              Die Live-Maerkte werden unten angezeigt. Ins Briefing wandern sie erst, wenn Wahrscheinlichkeit,
              Volumen, Themen-Relevanz und Marktbezug zusammen stark genug sind.
            </div>
          </div>
        )}
      </section>

      {hasPolymarketMarkets && !hasPredictionSignals && (
        <section className="surface-panel rounded-[2rem] p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              Polymarket Live Watchlist
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
              below signal gate
            </div>
          </div>
          <div className="mt-3 rounded-[1rem] border border-sky-500/20 bg-sky-500/10 p-3 text-xs leading-5 text-slate-600 dark:text-slate-300">
            Diese Maerkte sind live geladen, aber noch nicht stark genug fuer ein Trade-Signal. Sie bleiben sichtbar,
            damit du erkennst, was beobachtet wird und warum im Briefing noch kein Polymarket-Setup daraus entsteht.
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {(brief.polymarket || []).slice(0, 8).map((pm: any, i: number) => {
              const probabilityRaw = Number(pm.probability_yes);
              const probability = Number.isFinite(probabilityRaw)
                ? (probabilityRaw > 1 ? probabilityRaw / 100 : probabilityRaw)
                : null;
              const prob = probability != null ? Math.round(probability * 100) : null;
              const volume = toFiniteNumber(pm.volume_usd);
              const vol = volume != null && volume > 0 ? `$${fixed(volume / 1e6, 1)}M` : null;
              return (
                <a
                  key={`pm-${i}`}
                  href={pm.url}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-[1.2rem] border border-black/8 dark:border-white/10 bg-white/70 dark:bg-white/5 p-4 transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <div className="text-sm font-bold text-slate-900 dark:text-white line-clamp-2">
                    {pm.question}
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    {prob != null && (
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-16 overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
                          <div
                            className={`h-full rounded-full ${prob >= 70 ? "bg-emerald-500" : prob <= 30 ? "bg-red-500" : "bg-amber-400"}`}
                            style={{ width: `${prob}%` }}
                          />
                        </div>
                        <span className="text-sm font-black text-slate-900 dark:text-white">{prob}%</span>
                      </div>
                    )}
                    {vol && (
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                        Vol {vol}
                      </span>
                    )}
                  </div>
                  {pm.end_date && (
                    <div className="mt-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                      Ends {pm.end_date}
                    </div>
                  )}
                </a>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Google News Extra ─────────────────────────────────────────── */}
      {(brief.google_news_extra || []).length > 0 && (
        <section className="surface-panel rounded-[2rem] p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
              Google News
            </div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
              Watchlist + Macro
            </div>
          </div>
          <div className="mt-4 space-y-3">
            {(brief.google_news_extra || []).slice(0, 8).map((item: any, i: number) => (
              <a
                key={`gn-${i}`}
                href={item.link}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-[1.2rem] border border-black/8 bg-white/70 p-4 transition-colors hover:bg-white"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-slate-900 line-clamp-1">
                    {item.title}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                    {item.publisher && <span>{item.publisher}</span>}
                    {item.query && (
                      <span className="rounded-full border border-black/8 bg-white px-2 py-0.5">
                        {item.query}
                      </span>
                    )}
                  </div>
                </div>
                {item.age_hours != null && (
                  <div className="ml-3 shrink-0 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
                    {item.age_hours < 1 ? "< 1h" : `${Math.round(item.age_hours)}h ago`}
                  </div>
                )}
              </a>
            ))}
          </div>
        </section>
      )}

      {/* ── Broad Earnings Calendar ───────────────────────────────────── */}
      <section className="surface-panel rounded-[2rem] p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
            Earnings Results
          </div>
          <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
            beat / miss / guidance
          </div>
        </div>
        {(brief.earnings_results || []).length > 0 ? (
          <>
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {(brief.earnings_results || []).slice(0, 6).map((item: any, i: number) => (
                <div
                  key={`er-${item.ticker}-${i}`}
                  className={`rounded-[1.2rem] border p-4 ${
                    item.freshness === "stale_reference"
                      ? "border-slate-300 bg-white/55"
                      : "border-black/8 bg-white/70"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => onAnalyze(item.ticker)}
                        className="text-sm font-black text-slate-900"
                      >
                        {item.ticker}
                      </button>
                      {(item.trade_direction === "LONG" || item.trade_direction === "SHORT") && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.14em] text-white ${
                            item.trade_direction === "SHORT" ? "bg-rose-600" : "bg-emerald-600"
                          }`}
                        >
                          {item.trade_direction === "SHORT" ? "SHORT" : "LONG"}
                        </span>
                      )}
                      {typeof item.extended_change_pct === "number" && Math.abs(item.extended_change_pct) >= 0.2 ? (
                        <span
                          className={`text-[10px] font-black ${
                            item.extended_change_pct >= 0 ? "text-emerald-700" : "text-rose-700"
                          }`}
                        >
                          {item.extended_change_pct >= 0 ? "+" : ""}
                          {item.extended_change_pct.toFixed(2)}% Live
                        </span>
                      ) : null}
                    </div>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] ${
                      item.status === "beat"
                        ? "bg-emerald-500/10 text-emerald-700"
                        : item.status === "miss"
                          ? "bg-red-500/10 text-red-700"
                          : "bg-amber-500/10 text-amber-700"
                    }`}>
                      {item.status}
                    </span>
                  </div>
                  {item.freshness === "stale_reference" ? (
                    <div className="mt-2 inline-flex rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.14em] text-slate-500">
                      reference only / {item.days_since}d old
                    </div>
                  ) : item.days_since != null ? (
                    <div className="mt-2 inline-flex rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.14em] text-emerald-700">
                      fresh / {item.days_since}d old
                    </div>
                  ) : null}
                  <div className="mt-1 line-clamp-1 text-xs text-slate-500">{item.company}</div>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                    <div className="rounded-xl border border-black/8 bg-white px-3 py-2">
                      EPS {fixed(item.reported_eps)}
                    </div>
                    <div className="rounded-xl border border-black/8 bg-white px-3 py-2">
                      Est {fixed(item.eps_estimate)}
                    </div>
                    <div className="rounded-xl border border-black/8 bg-white px-3 py-2">
                      Surprise {signedPercent(item.eps_surprise_pct)}
                    </div>
                    <div className="rounded-xl border border-black/8 bg-white px-3 py-2">
                      Revenue {toFiniteNumber(item.revenue_yoy) != null ? signedPercent(toFiniteNumber(item.revenue_yoy)! * 100) : "offen"}
                    </div>
                  </div>
                  {item.guidance_label && (
                    <div className={`mt-3 rounded-[0.95rem] border px-3 py-2 text-[11px] font-bold ${
                      item.guidance_sentiment === "positive"
                        ? "border-emerald-500/20 bg-emerald-500/8 text-emerald-700"
                        : item.guidance_sentiment === "negative"
                          ? "border-red-500/20 bg-red-500/8 text-red-700"
                          : "border-black/8 bg-white text-slate-600"
                    }`}>
                      {item.guidance_label}
                    </div>
                  )}
                  <div className="mt-3 text-xs leading-6 text-slate-600">{item.summary}</div>
                  {item.freshness === "fresh" && (item.trade_direction === "LONG" || item.trade_direction === "SHORT") && typeof item.entry_price === "number" ? (
                    <div className="mt-3 rounded-[0.95rem] border border-black/8 bg-white/85 p-2.5 text-[10px] font-bold text-slate-700">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>Entry: ${Number(item.entry_price).toFixed(2)}</span>
                        {typeof item.stop_loss === "number" ? <span className="text-rose-700">Stop: ${Number(item.stop_loss).toFixed(2)}</span> : null}
                        {typeof item.target_1 === "number" ? <span className="text-emerald-700">Ziel 1: ${Number(item.target_1).toFixed(2)}</span> : null}
                        {typeof item.target_2 === "number" ? <span className="text-emerald-700">Ziel 2: ${Number(item.target_2).toFixed(2)}</span> : null}
                      </div>
                      {item.entry_trigger ? (
                        <div className="mt-1 text-[10px] font-normal text-slate-500">{item.entry_trigger}</div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="mt-4 rounded-[1.1rem] border border-black/8 bg-white/70 p-4 text-sm leading-6 text-slate-500">
            Keine frischen Beat-/Miss-Daten im aktuellen Briefing-Fenster. Das bedeutet nicht, dass Earnings ignoriert werden: bevorstehende Termine erscheinen unten, sobald Watchlist oder Leitwerte betroffen sind.
          </div>
        )}
      </section>

      <section className="surface-panel rounded-[2rem] p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-slate-500">
            Upcoming Earnings
          </div>
          <div className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">
            S&P 500 + Watchlist
          </div>
        </div>
        {(brief.broad_earnings || []).length > 0 ? (
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {(brief.broad_earnings || []).slice(0, 12).map((item: any, i: number) => (
              <div
                key={`be-${item.ticker}-${i}`}
                className="rounded-[1.2rem] border border-black/8 bg-white/70 p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    onClick={() => onAnalyze(item.ticker)}
                    className="text-sm font-black text-slate-900"
                  >
                    {item.ticker}
                  </button>
                  <div className="flex gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] ${
                      item.importance === "watchlist"
                        ? "bg-sky-500/10 text-sky-700"
                        : "bg-slate-500/10 text-slate-600"
                    }`}>
                      {item.importance}
                    </span>
                    <span className="rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                      {item.session}
                    </span>
                  </div>
                </div>
                <div className="mt-2 text-xs text-slate-500 line-clamp-1">{item.company}</div>
                <div className="mt-2 flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
                  <span>{item.date ? new Date(item.date).toLocaleDateString() : ""}</span>
                  {item.days_until != null && (
                    <span className={item.days_until <= 2 ? "text-amber-700" : ""}>
                      {item.days_until === 0 ? "Today" : item.days_until === 1 ? "Tomorrow" : `in ${item.days_until}d`}
                    </span>
                  )}
                </div>
                {item.eps_estimate != null && (
                  <div className="mt-1 text-[10px] text-slate-500">
                    EPS est. {fixed(item.eps_estimate)}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-4 rounded-[1.1rem] border border-black/8 bg-white/70 p-4 text-sm text-slate-500">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-slate-700">Keine nahen Earnings mit hoher Relevanz gefunden.</div>
              <span className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500">
                no calendar hit
              </span>
            </div>
            <div className="mt-2 text-xs leading-5">
              Ursache: Im aktuellen 21-Tage-Fenster gibt es keinen priorisierten Termin aus Watchlist, Portfolio
              oder Leitwerten. Wenn ein relevanter Termin auftaucht, wird er hier mit Erwartung, Session und
              Analyse-Button angezeigt.
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {["Watchlist + Portfolio werden weiter gescannt", "Beat/Miss-Daten laufen separat ein", "Termine werden im Briefing gewichtet"].map((copy) => (
                <div
                  key={copy}
                  className="rounded-[0.8rem] border border-black/8 bg-white/70 px-3 py-2 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500"
                >
                  {copy}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
