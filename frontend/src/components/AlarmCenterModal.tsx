import React, { useCallback, useEffect, useState } from "react";
import { Bell, Pause, Play, RefreshCw, Trash2, X } from "lucide-react";
import { useCurrency } from "../context/CurrencyContext";

interface AlertItem {
  id: string;
  symbol: string;
  direction: "above" | "below";
  target_price: number;
  enabled: boolean;
  last_triggered_at?: string | null;
}

interface AlarmCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectTicker: (ticker: string) => void;
  quotes?: Record<string, any>;
}

export default function AlarmCenterModal({
  isOpen,
  onClose,
  onSelectTicker,
  quotes = {},
}: AlarmCenterModalProps) {
  const { formatPrice } = useCurrency();
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [loading, setLoading] = useState(false);

  const loadAlerts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/alerts");
      if (res.ok) {
        const json = await res.json();
        setAlerts(Array.isArray(json) ? json : []);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) void loadAlerts();
  }, [isOpen, loadAlerts]);

  if (!isOpen) return null;

  const toggleAlert = async (item: AlertItem) => {
    try {
      const res = await fetch(`/api/alerts/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !item.enabled }),
      });
      if (res.ok) {
        setAlerts((prev) =>
          prev.map((a) => (a.id === item.id ? { ...a, enabled: !item.enabled } : a)),
        );
      }
    } catch {
      // ignore
    }
  };

  const deleteAlert = async (id: string) => {
    try {
      const res = await fetch(`/api/alerts/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (res.ok) {
        setAlerts((prev) => prev.filter((a) => a.id !== id));
      }
    } catch {
      // ignore
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 px-4 backdrop-blur-md dark:bg-black/75"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="alarm-center-title"
        onClick={(e) => e.stopPropagation()}
        className="surface-panel flex max-h-[82vh] w-full max-w-2xl flex-col rounded-[1.8rem] border border-black/10 p-6 shadow-2xl dark:border-white/15 dark:bg-[#16171b]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-black/8 pb-4 dark:border-white/10">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.2em] text-emerald-700 dark:text-emerald-400">
              <Bell size={12} />
              Global Alarm-Center
            </div>
            <h3 id="alarm-center-title" className="mt-1 text-xl font-black text-slate-900 dark:text-white">
              Aktive Kurs-, TP- &amp; SL-Alarme ({alerts.filter((a) => a.enabled).length})
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAlerts()}
              className="rounded-xl border border-black/10 p-2 text-slate-600 hover:bg-black/5 dark:border-white/15 dark:text-slate-300 dark:hover:bg-white/10"
              aria-label="Alarme aktualisieren"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl p-2 text-slate-500 hover:bg-black/5 dark:text-slate-400 dark:hover:bg-white/10"
              aria-label="Schließen"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="mt-4 flex-1 space-y-2.5 overflow-y-auto pr-1">
          {loading && alerts.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Lade Alarme...
            </div>
          ) : alerts.length === 0 ? (
            <div className="rounded-2xl border border-black/8 bg-black/[0.02] p-6 text-center text-xs text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400">
              Noch keine aktiven Alarme. Du kannst im TradingView-Chart oder im Top LONG/SHORT Radar mit 1 Klick TP &amp; SL Alarme setzen.
            </div>
          ) : (
            alerts.map((item) => {
              const spot = Number(quotes[item.symbol]?.price || 0);
              const distPct = spot > 0 ? ((item.target_price - spot) / spot) * 100 : null;
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/8 bg-white/80 px-4 py-3 dark:border-white/10 dark:bg-white/5"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectTicker(item.symbol);
                          onClose();
                        }}
                        className="font-mono text-sm font-black text-slate-900 hover:underline dark:text-white"
                      >
                        {item.symbol}
                      </button>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.12em] ${
                          item.direction === "above"
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                        }`}
                      >
                        {item.direction === "above" ? "Über (TP / Breakout)" : "Unter (SL / Support)"}
                      </span>
                      <span className="font-mono text-xs font-bold text-slate-800 dark:text-slate-200">
                        {formatPrice(item.target_price, undefined, "USD")}
                      </span>
                      {distPct != null ? (
                        <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          ({distPct >= 0 ? "+" : ""}
                          {distPct.toFixed(1)} % vom Kurs)
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void toggleAlert(item)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-black/10 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:bg-black/5 dark:border-white/15 dark:bg-white/10 dark:text-slate-200"
                    >
                      {item.enabled ? <Pause size={11} /> : <Play size={11} />}
                      {item.enabled ? "Pausieren" : "Aktivieren"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteAlert(item.id)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 text-[11px] font-bold text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                    >
                      <Trash2 size={11} />
                      Löschen
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
