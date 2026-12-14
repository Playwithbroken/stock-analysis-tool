import React, { useState } from "react";
import { ArrowUpRight, Building2, ExternalLink, Landmark } from "lucide-react";

interface SignalHighlight {
  ticker?: string | null;
  issuer_name?: string;
  politician?: string;
  party?: string;
  action?: string;
  status?: string;
  shares_now?: number;
  delta_shares?: number;
  value_label?: string;
  delta_value_label?: string;
  amount_range?: string;
  trade_date?: string;
  delay_days?: number | null;
  note?: string;
  title?: string;
  detail?: string;
}

interface SignalTracker {
  id: string;
  title: string;
  subtitle: string;
  source_label: string;
  source_url: string;
  lag_note: string;
  signal_quality: string;
  report_period?: string;
  filing_date?: string;
  filed_days_ago?: number | null;
  filing_page?: string;
  highlights: SignalHighlight[];
  error?: string;
}

interface PublicSignalsPanelProps {
  data: { trackers: SignalTracker[] } | null;
  onAnalyze: (ticker: string) => void;
}

const ACTION_BADGE: Record<string, { label: string; cls: string }> = {
  new: {
    label: "NEU",
    cls: "border-emerald-500/35 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  },
  increased: {
    label: "AUFGESTOCKT",
    cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  buy: {
    label: "KAUF",
    cls: "border-emerald-500/35 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  },
  held: {
    label: "GEHALTEN",
    cls: "border-slate-500/25 bg-slate-500/10 text-slate-700 dark:text-slate-300",
  },
  reduced: {
    label: "REDUZIERT",
    cls: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  },
  sell: {
    label: "VERKAUF",
    cls: "border-rose-500/35 bg-rose-500/15 text-rose-800 dark:text-rose-300",
  },
};

const PublicSignalsPanel: React.FC<PublicSignalsPanelProps> = ({
  data,
  onAnalyze,
}) => {
  const [congressFilter, setCongressFilter] = useState<"all" | "buy" | "sell">("all");

  if (!data?.trackers?.length) {
    return (
      <div className="surface-panel rounded-2xl p-6 text-sm text-slate-500 dark:text-slate-400">
        Smart-Money-Signale (Berkshire &amp; Congress) werden geladen...
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      {data.trackers.map((tracker) => {
        const isCongress = tracker.id === "congress";
        const visibleHighlights = (tracker.highlights || []).filter((item) => {
          if (!isCongress || congressFilter === "all") return true;
          const act = String(item.action || item.status || "").toLowerCase();
          return act === congressFilter;
        });

        return (
          <section
            key={tracker.id}
            className="surface-panel flex min-w-0 flex-col rounded-[1.6rem] border border-black/8 p-4 dark:border-white/10 sm:p-5"
          >
            {/* Kompakte Kopfzeile */}
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-black/8 pb-3 dark:border-white/10">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-white/15">
                    {isCongress ? <Landmark size={13} /> : <Building2 size={13} />}
                  </span>
                  <h2 className="text-base font-black tracking-tight text-slate-900 dark:text-white sm:text-lg">
                    {tracker.title}
                  </h2>
                  <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] text-emerald-700 dark:text-emerald-300">
                    {tracker.signal_quality}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {tracker.subtitle}
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                {isCongress ? (
                  <div className="inline-flex rounded-lg border border-black/10 bg-black/[0.03] p-0.5 text-[10px] font-bold dark:border-white/12 dark:bg-white/5">
                    {(
                      [
                        { id: "all", label: "Alle" },
                        { id: "buy", label: "Käufe" },
                        { id: "sell", label: "Verkäufe" },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setCongressFilter(f.id)}
                        className={`rounded-md px-2 py-0.5 transition ${
                          congressFilter === f.id
                            ? "bg-slate-900 text-white dark:bg-white dark:text-black"
                            : "text-slate-500 hover:text-slate-800 dark:text-slate-300"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                ) : null}
                <a
                  href={tracker.filing_page || tracker.source_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-black/10 bg-white/80 px-2.5 text-[10px] font-bold text-slate-700 transition hover:bg-white dark:border-white/15 dark:bg-white/10 dark:text-slate-200"
                  title={`Quelle öffnen: ${tracker.source_label}`}
                >
                  <span>{tracker.source_label}</span>
                  <ExternalLink size={11} />
                </a>
              </div>
            </div>

            {/* Kompakte, sofort verständliche Positions-/Trade-Zeilen */}
            <div className="mt-3 flex-1 space-y-2">
              {visibleHighlights.length > 0 ? (
                visibleHighlights.map((item, idx) => {
                  const ticker = item.ticker ? String(item.ticker).toUpperCase() : null;
                  const rawKey = String(item.status || item.action || "held").toLowerCase();
                  const badge = ACTION_BADGE[rawKey] || {
                    label: rawKey.toUpperCase(),
                    cls: "border-black/10 bg-black/5 text-slate-700 dark:border-white/15 dark:text-slate-300",
                  };
                  const headline = item.politician
                    ? `${item.politician}${item.party ? ` (${item.party})` : ""}`
                    : item.issuer_name || item.title || ticker || "Position";
                  const subline = item.politician
                    ? `${item.amount_range || "Spanne offen"}${typeof item.delay_days === "number" ? ` · ${item.delay_days}T Delay` : ""}${item.detail ? ` · ${item.detail}` : ""}`
                    : `${item.delta_value_label || item.value_label || ""}${item.value_label && item.delta_value_label ? ` (Gesamt ${item.value_label})` : ""}${item.note ? ` · ${item.note}` : ""}`;

                  return (
                    <div
                      key={`${tracker.id}-${ticker || idx}-${idx}`}
                      className="flex items-center justify-between gap-3 rounded-xl border border-black/8 bg-white/75 px-3 py-2.5 transition hover:border-black/20 dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-white/25"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {ticker ? (
                            <span className="rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] font-black text-white dark:bg-white dark:text-slate-950">
                              {ticker}
                            </span>
                          ) : null}
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.1em] ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          <span className="truncate text-xs font-bold text-slate-900 dark:text-white">
                            {headline}
                          </span>
                        </div>
                        {subline ? (
                          <div className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {subline}
                          </div>
                        ) : null}
                      </div>

                      {ticker ? (
                        <button
                          type="button"
                          onClick={() => onAnalyze(ticker)}
                          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-[var(--accent)] px-2.5 text-[11px] font-bold text-white transition hover:opacity-90"
                        >
                          <span>Analyse</span>
                          <ArrowUpRight size={12} />
                        </button>
                      ) : null}
                    </div>
                  );
                })
              ) : (
                <div className="rounded-xl border border-dashed border-black/10 p-4 text-center text-xs text-slate-500 dark:border-white/15 dark:text-slate-400">
                  Keine Einträge für diesen Filter vorhanden.
                </div>
              )}
            </div>

            {/* Dezente 1-Zeilen-Transparenznotiz */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-black/6 pt-2.5 text-[10px] text-slate-500 dark:border-white/10 dark:text-slate-400">
              <span>{tracker.lag_note}</span>
              {tracker.filing_date ? (
                <span className="font-mono font-semibold">
                  Stand: {tracker.filing_date}
                  {typeof tracker.filed_days_ago === "number" ? ` (vor ${tracker.filed_days_ago}T)` : ""}
                </span>
              ) : null}
            </div>
          </section>
        );
      })}
    </div>
  );
};

export default PublicSignalsPanel;
