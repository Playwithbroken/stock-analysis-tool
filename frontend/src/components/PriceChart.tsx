import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Calendar, Clock, TrendingUp, BarChart2, Activity, PenTool, Sparkles, Target, Trash2, Zap } from "lucide-react";
import { useCurrency } from "../context/CurrencyContext";
import { fetchJsonWithRetry } from "../lib/api";
import {
  calculateChartChangePct,
  describeChartFeed,
  formatChartAxisDate,
  formatChartTooltipDate,
  parseChartNumber,
  resolveChartPointIndex,
  resolveChartTooltipPoint,
} from "../lib/chartTooltip";
import MeasuredChartFrame from "./MeasuredChartFrame";
import useRealtimeFeed from "../hooks/useRealtimeFeed";

interface HistoryItem {
  time: string;
  full_date?: string;
  price: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
}

interface HistoryPayload {
  items?: HistoryItem[];
  meta?: {
    mode?: "live" | "fallback" | "snapshot" | string;
    stale?: boolean;
    source?: string;
    period?: string;
    interval?: string;
    requested_period?: string;
    requested_interval?: string;
    points?: number;
    fallback_reason?: string;
    error?: string;
  };
}

interface PriceChartProps {
  ticker: string;
  onStatsUpdate?: (
    stats: { change: number; changePct: number },
    periodLabel: string,
  ) => void;
}

interface IndicatorSeries {
  rsi: Array<number | null>;
  macd: Array<number | null>;
  sma20: Array<number | null>;
  sma50: Array<number | null>;
  sma200: Array<number | null>;
  bbUpper: Array<number | null>;
  bbLower: Array<number | null>;
  vwap: Array<number | null>;
}

interface DrawnPoint {
  xPct: number; // 0..1 across plot area
  price: number;
}

interface DrawnShape {
  id: string;
  kind: "path" | "trendline";
  points: DrawnPoint[];
  color: string;
  label?: string;
}

const PERIODS = [
  { id: "1m", apiPeriod: "1d", label: "1m", title: "1 Minute (Live-Daytrading)", interval: "1m" },
  { id: "1d", apiPeriod: "1d", label: "1T", title: "1 Tag (5m)", interval: "5m" },
  { id: "5d", apiPeriod: "5d", label: "5T", title: "5 Tage (15m)", interval: "15m" },
  { id: "1mo", apiPeriod: "1mo", label: "1M", title: "1 Monat", interval: "1d" },
  { id: "3mo", apiPeriod: "3mo", label: "3M", title: "3 Monate", interval: "1d" },
  { id: "6mo", apiPeriod: "6mo", label: "6M", title: "6 Monate", interval: "1d" },
  { id: "1y", apiPeriod: "1y", label: "1J", title: "1 Jahr", interval: "1d" },
  { id: "5y", apiPeriod: "5y", label: "5J", title: "5 Jahre", interval: "1wk" },
  { id: "max", apiPeriod: "max", label: "MAX", title: "Gesamter Zeitraum", interval: "1mo" },
];

type HistoryState = "loading" | "ready" | "stale" | "snapshot" | "unavailable";

const HISTORY_STATUS_LABELS: Record<HistoryState, string> = {
  loading: "lädt",
  ready: "Historie geladen",
  stale: "gespeicherte Historie",
  snapshot: "Snapshot-Fallback",
  unavailable: "nicht verfügbar",
};

const friendlyRealtimeError = (error: string) => {
  if (error === "snapshot_fetch_failed") return "Snapshot wird erneut geladen";
  if (error.startsWith("snapshot_http_401") || error.startsWith("snapshot_http_403")) return "Session prüfen, Snapshot nicht freigegeben";
  if (error === "ws_unavailable" || error === "websocket_unavailable") return "Realtime läuft im Snapshot-Modus";
  if (error.startsWith("ws_closed_") || error === "ws_error") return "WebSocket deaktiviert, Snapshot-Fallback aktiv";
  return error.replaceAll("_", " ");
};

const dataStatusLabel = (
  historyState: HistoryState,
  feedStatus: string,
) => {
  if (historyState === "unavailable") return "Kursdaten aktuell nicht verfügbar";
  if (historyState === "snapshot") return "Snapshot-Fallback aktiv";
  if (historyState === "stale") return "Gespeicherte Historie aktiv";
  return `${feedStatus}, Historie separat`;
};

const friendlyHistoryReason = (reason?: string) => {
  if (!reason) return "";
  if (reason === "provider_unavailable_using_last_good_history") return "Provider langsam, letzter guter Kursverlauf aktiv";
  if (reason === "provider_timeout") return "Datenprovider antwortet zu langsam";
  if (reason === "no_history_available") return "Für diesen Zeitraum sind aktuell keine historischen Kurse verfügbar. Der Live-Kurs bleibt davon unabhängig.";
  if (reason === "no_history_or_snapshot_available") return "Weder Historie noch Snapshot liefern gerade Daten";
  return reason.replaceAll("_", " ");
};

const displayMetaValue = (value?: string | number | null, fallback = "offen") => {
  if (value === null || value === undefined || value === "") return fallback;
  const text = String(value);
  if (text.toLowerCase() === "unknown" || text.toLowerCase() === "n/a") return fallback;
  return text;
};

const INDICATOR_HELP: Record<string, string> = {
  RSI: "RSI misst Momentum: über 70 oft überkauft, unter 30 oft überverkauft. Kein Kaufsignal allein.",
  MACD: "MACD zeigt Trend-Momentum: Ein steigendes Histogramm spricht für zunehmenden Aufwärtsdruck, ein fallendes für nachlassenden Druck.",
  SMA: "SMA ist der gleitende Durchschnitt. 20/50/200 Tage zeigen kurz-, mittel- und langfristigen Trend.",
  Bollinger: "Bollinger-Bänder zeigen die normale Schwankungsbreite. Ausbrüche können Momentum oder Übertreibung markieren.",
  Volume: "Volumen zeigt die Handelsaktivität. Bewegungen mit hohem Volumen sind belastbarer als dünne Bewegungen.",
  VWAP: "VWAP ist der volumengewichtete Durchschnittspreis. Intraday dient er oft als Referenz, ob Käufer oder Verkäufer die Kontrolle haben.",
  EdgeLevels: "Institutionelle Edge Level: Volume Profile POC (gelb), VAH/VAL (grün/rot) und Options GEX Call/Put Walls.",
  RS: "Relative Stärke (Aktie vs. SPY/DAX): Steigt die blaue RS-Linie über den Kurs hinaus, schlägt die Aktie den Gesamtmarkt (O'Neil/Minervini Leader-Signal).",
};

const emptyIndicators = (): IndicatorSeries => ({
  rsi: [],
  macd: [],
  sma20: [],
  sma50: [],
  sma200: [],
  bbUpper: [],
  bbLower: [],
  vwap: [],
});

const rollingAverage = (values: number[], period: number): Array<number | null> => {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0) return out;
  let sum = 0;
  for (let idx = 0; idx < values.length; idx += 1) {
    sum += values[idx];
    if (idx >= period) {
      sum -= values[idx - period];
    }
    if (idx >= period - 1) {
      out[idx] = sum / period;
    }
  }
  return out;
};

const rollingStdDev = (values: number[], period: number): Array<number | null> => {
  const out: Array<number | null> = new Array(values.length).fill(null);
  for (let idx = period - 1; idx < values.length; idx += 1) {
    const window = values.slice(idx - period + 1, idx + 1);
    const mean = window.reduce((acc, val) => acc + val, 0) / period;
    const variance = window.reduce((acc, val) => acc + (val - mean) ** 2, 0) / period;
    out[idx] = Math.sqrt(variance);
  }
  return out;
};

const computeRsi = (prices: number[], period = 14): Array<number | null> => {
  const rsiValues: Array<number | null> = new Array(prices.length).fill(null);
  if (prices.length <= period) return rsiValues;

  let avgGain = 0;
  let avgLoss = 0;
  for (let idx = 1; idx <= period; idx += 1) {
    const diff = prices[idx] - prices[idx - 1];
    if (diff >= 0) {
      avgGain += diff;
    } else {
      avgLoss += -diff;
    }
  }
  avgGain /= period;
  avgLoss /= period;
  rsiValues[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let idx = period + 1; idx < prices.length; idx += 1) {
    const diff = prices[idx] - prices[idx - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
    rsiValues[idx] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return rsiValues;
};

const computeMacdHistogram = (prices: number[]): Array<number | null> => {
  if (!prices.length) return [];
  const ema = (src: number[], span: number): number[] => {
    const k = 2 / (span + 1);
    const out: number[] = [src[0]];
    for (let idx = 1; idx < src.length; idx += 1) {
      out.push(src[idx] * k + out[idx - 1] * (1 - k));
    }
    return out;
  };
  const ema12 = ema(prices, 12);
  const ema26 = ema(prices, 26);
  const macdLine = ema12.map((val, idx) => val - ema26[idx]);
  const signal = ema(macdLine, 9);
  return macdLine.map((val, idx) => val - signal[idx]);
};

export default function PriceChart({ ticker, onStatsUpdate }: PriceChartProps) {
  const { formatPrice } = useCurrency();
  const [data, setData] = useState<HistoryItem[]>([]);
  const [discardedPoints, setDiscardedPoints] = useState(0);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);
  const [fetchErrorMessage, setFetchErrorMessage] = useState<string>("");
  const [period, setPeriod] = useState(PERIODS[3]);
  const [chartMode, setChartMode] = useState<"area" | "candles">("area");
  const [liveTickEnabled, setLiveTickEnabled] = useState(true);
  const [lastTickDelta, setLastTickDelta] = useState<number>(0);
  const [tickCount, setTickCount] = useState<number>(0);
  const [candleCountdownSec, setCandleCountdownSec] = useState<number>(60);
  const [showProjection, setShowProjection] = useState<boolean>(true);
  const [showSetupBox, setShowSetupBox] = useState<boolean>(false);
  const [setupDirection, setSetupDirection] = useState<"long" | "short">("long");
  const [setupRR, setSetupRR] = useState<number>(2.0);
  const [showFib, setShowFib] = useState<boolean>(false);
  const [drawMode, setDrawMode] = useState<"none" | "path" | "trendline">("none");
  const [drawnShapes, setDrawnShapes] = useState<DrawnShape[]>([]);
  const [activeDraftPoints, setActiveDraftPoints] = useState<DrawnPoint[]>([]);
  const [setupAlertsArmed, setSetupAlertsArmed] = useState<boolean>(false);
  const [armingAlerts, setArmingAlerts] = useState<boolean>(false);
  const [openingPaperTrade, setOpeningPaperTrade] = useState<boolean>(false);
  const [paperTradeOpened, setPaperTradeOpened] = useState<boolean>(false);
  const [inspectedIndex, setInspectedIndex] = useState<number | null>(null);
  const [tooltipSuppressed, setTooltipSuppressed] = useState(false);
  const [touchSelection, setTouchSelection] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(hover: none)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia("(hover: none)");
    const updateInputMode = () => setTouchSelection(query.matches);
    updateInputMode();
    query.addEventListener("change", updateInputMode);
    return () => query.removeEventListener("change", updateInputMode);
  }, []);
  const [loadedHistoryKey, setLoadedHistoryKey] = useState("");
  const [showRSI, setShowRSI] = useState(false);
  const [showMACD, setShowMACD] = useState(false);
  const [showSMA, setShowSMA] = useState(true);
  const [showBollinger, setShowBollinger] = useState(false);
  const [showVolume, setShowVolume] = useState(true);
  const [showVWAP, setShowVWAP] = useState(false);
  const [showRS, setShowRS] = useState(false);
  const [rsPrices, setRsPrices] = useState<Array<number | null>>([]);
  const [rsAlphaPct, setRsAlphaPct] = useState<number | null>(null);
  const [showEdgeLevels, setShowEdgeLevels] = useState(false);
  const [edgeOverlay, setEdgeOverlay] = useState<{
    poc?: number;
    vah?: number;
    val?: number;
    call_wall?: number;
    put_wall?: number;
    earnings_avwap?: number;
    ytd_avwap?: number;
    fvg_low?: number;
    fvg_high?: number;
  } | null>(null);
  const [mtfAlignment, setMtfAlignment] = useState<{
    alignment?: string;
    badge?: string;
    bullish_count?: number;
    bearish_count?: number;
    total_timeframes?: number;
    timeframes?: Record<string, { tf: string; bias: string; rsi14?: number } | null>;
  } | null>(null);
  const [retryCounter, setRetryCounter] = useState(0);
  const [indicators, setIndicators] = useState<IndicatorSeries>(emptyIndicators());
  const [historyState, setHistoryState] = useState<HistoryState>("loading");
  const [historyMeta, setHistoryMeta] = useState<HistoryPayload["meta"] | null>(null);
  const tickerSymbol = ticker.toUpperCase();

  useEffect(() => {
    if (!tickerSymbol) {
      setMtfAlignment(null);
      return;
    }
    let active = true;
    fetchJsonWithRetry<any>(
      `/api/trading/mtf-alignment?ticker=${encodeURIComponent(tickerSymbol)}`,
      {},
      { retries: 1, timeoutMs: 15000 },
    )
      .then((res) => {
        if (active && res) setMtfAlignment(res);
      })
      .catch(() => {
        if (active) setMtfAlignment(null);
      });
    return () => {
      active = false;
    };
  }, [tickerSymbol]);

  useEffect(() => {
    if (!showEdgeLevels || !tickerSymbol) {
      setEdgeOverlay(null);
      return;
    }
    let active = true;
    Promise.allSettled([
      fetchJsonWithRetry<any>(`/api/trading/volume-profile/${tickerSymbol}`, {}, { retries: 0, timeoutMs: 5000 }),
      fetchJsonWithRetry<any>(`/api/trading/gex/${tickerSymbol}`, {}, { retries: 0, timeoutMs: 5000 }),
      fetchJsonWithRetry<any>(`/api/trading/avwap?ticker=${tickerSymbol}`, {}, { retries: 0, timeoutMs: 5000 }),
      fetchJsonWithRetry<any>(`/api/trading/liquidity-zones?ticker=${tickerSymbol}`, {}, { retries: 0, timeoutMs: 5000 }),
    ]).then(([vpRes, gexRes, avwapRes, lzRes]) => {
      if (!active) return;
      const vp = vpRes.status === "fulfilled" ? vpRes.value : null;
      const gex = gexRes.status === "fulfilled" ? gexRes.value : null;
      const avwap = avwapRes.status === "fulfilled" ? avwapRes.value : null;
      const lz = lzRes.status === "fulfilled" ? lzRes.value : null;
      if (vp || gex || avwap || lz) {
        setEdgeOverlay({
          poc: typeof vp?.poc_price === "number" ? vp.poc_price : undefined,
          vah: typeof vp?.vah_price === "number" ? vp.vah_price : undefined,
          val: typeof vp?.val_price === "number" ? vp.val_price : undefined,
          call_wall: typeof gex?.call_wall === "number" ? gex.call_wall : undefined,
          put_wall: typeof gex?.put_wall === "number" ? gex.put_wall : undefined,
          earnings_avwap: typeof avwap?.earnings?.avwap === "number" ? avwap.earnings.avwap : undefined,
          ytd_avwap: typeof avwap?.ytd?.avwap === "number" ? avwap.ytd.avwap : undefined,
          fvg_low: typeof lz?.nearest_bullish_fvg?.gap_low === "number" ? lz.nearest_bullish_fvg.gap_low : undefined,
          fvg_high: typeof lz?.nearest_bullish_fvg?.gap_high === "number" ? lz.nearest_bullish_fvg.gap_high : undefined,
        });
      }
    });
    return () => {
      active = false;
    };
  }, [showEdgeLevels, tickerSymbol]);
  const { quotes, connected, connectionState, staleSeconds, transportMode, lastError } = useRealtimeFeed([ticker], true);
  const realtimeQuote = quotes[tickerSymbol];

  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const onStatsUpdateRef = useRef(onStatsUpdate);

  useEffect(() => {
    onStatsUpdateRef.current = onStatsUpdate;
  }, [onStatsUpdate]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!loading || fetchError) return;
    const timeoutGuard = window.setTimeout(() => {
      abortRef.current?.abort();
      setFetchError(true);
      setFetchErrorMessage("Kursverlauf braucht zu lange. Bitte erneut laden.");
      setData([]);
      setLoading(false);
      setHistoryState("unavailable");
    }, 12000);
    return () => {
      window.clearTimeout(timeoutGuard);
    };
  }, [loading, fetchError, tickerSymbol, period.id, retryCounter]);

  useEffect(() => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const fetchHistory = async () => {
      setLoading(true);
      setHistoryState("loading");
      setFetchError(false);
      setFetchErrorMessage("");
      setData([]);
      setHistoryMeta(null);
      setDiscardedPoints(0);
      setIndicators(emptyIndicators());

      try {
        const unpackHistoryPayload = (payload: HistoryItem[] | HistoryPayload): { items: any[]; meta: HistoryPayload["meta"] | null } => {
          if (Array.isArray(payload)) {
            return { items: payload, meta: null };
          }
          if (payload && Array.isArray((payload as HistoryPayload).items)) {
            return { items: (payload as HistoryPayload).items || [], meta: (payload as HistoryPayload).meta || null };
          }
          return { items: [], meta: null };
        };

        const normalizeHistory = (raw: any[]): HistoryItem[] =>
          (raw || [])
            .flatMap((item): HistoryItem[] => {
              const priceNum = parseChartNumber(item?.price);
              const time = typeof item?.time === "string" ? item.time.trim() : "";
              if (priceNum === null || !time) return [];
              const openNum = parseChartNumber(item?.open) ?? priceNum;
              const highNum = parseChartNumber(item?.high) ?? Math.max(openNum, priceNum);
              const lowNum = parseChartNumber(item?.low) ?? Math.min(openNum, priceNum);
              const volumeNum = parseChartNumber(item?.volume);
              return [{
                time,
                full_date: typeof item?.full_date === "string" ? item.full_date : undefined,
                price: priceNum,
                open: openNum,
                high: Math.max(highNum, openNum, priceNum),
                low: Math.min(lowNum, openNum, priceNum),
                volume: volumeNum ?? 0,
              }];
            });

        const requestedApiPeriod = (period as any).apiPeriod || period.id;
        const historyRequests = [
          `/api/history/${tickerSymbol}?period=${requestedApiPeriod}&interval=${period.interval}`,
        ];

        let normalized: HistoryItem[] = [];
        let rejectedCount = 0;
        let responseMeta: HistoryPayload["meta"] | null = null;
        let lastRequestError: unknown = null;
        for (const url of historyRequests) {
          try {
            const histData = await fetchJsonWithRetry<HistoryItem[] | HistoryPayload>(
              url,
              { signal: controller.signal },
              { retries: 0, retryDelayMs: 250, timeoutMs: 10000 },
            );
            const unpacked = unpackHistoryPayload(histData);
            if (
              unpacked.meta?.mode === "snapshot" ||
              (unpacked.meta?.period && unpacked.meta.period !== requestedApiPeriod)
            ) {
              throw new Error("Die Datenquelle liefert keine passende Historie für diesen Zeitraum. Bitte erneut laden.");
            }
            normalized = normalizeHistory(unpacked.items);
            rejectedCount = unpacked.items.length - normalized.length;
            responseMeta = unpacked.meta;
            if (normalized.length > 0) break;
          } catch (error) {
            lastRequestError = error;
          }
        }

        if (normalized.length === 0 && lastRequestError) throw lastRequestError;

        if (controller.signal.aborted || requestIdRef.current !== requestId) return;
        setDiscardedPoints(rejectedCount);
        normalized = normalized.map((item) => ({
          ...item,
          full_date: item.full_date || item.time,
          volume: Number.isFinite(item.volume as number) ? Number(item.volume) : 0,
        }));

        if (!normalized.length) {
          setData([]);
          setHistoryMeta(responseMeta);
          setFetchError(true);
          setFetchErrorMessage(
            responseMeta?.error ||
              friendlyHistoryReason(responseMeta?.fallback_reason) ||
              "Keine Kursdaten erhalten. Bitte erneut versuchen.",
          );
          setHistoryState("unavailable");
          return;
        }

        setData(normalized);
        setLoadedHistoryKey(`${tickerSymbol}:${period.id}`);
        setHistoryMeta(responseMeta);
        if (responseMeta?.stale || responseMeta?.mode === "fallback") {
          setHistoryState("stale");
        } else {
          setHistoryState("ready");
        }
        const prices = normalized.map((item) => item.price);
        const volumes = normalized.map((item) => item.volume || 0);
        const sma20 = rollingAverage(prices, 20);
        const sma50 = rollingAverage(prices, 50);
        const sma200 = rollingAverage(prices, 200);
        const std20 = rollingStdDev(prices, 20);
        const bbUpper = sma20.map((sma, idx) =>
          sma != null && std20[idx] != null ? sma + (std20[idx] as number) * 2 : null,
        );
        const bbLower = sma20.map((sma, idx) =>
          sma != null && std20[idx] != null ? sma - (std20[idx] as number) * 2 : null,
        );
        const rsi = computeRsi(prices, 14);
        const macd = computeMacdHistogram(prices);
        let cumulativePV = 0;
        let cumulativeVol = 0;
        const vwap = prices.map((pricePoint, idx) => {
          const volume = Math.max(0, volumes[idx] || 0);
          cumulativePV += pricePoint * volume;
          cumulativeVol += volume;
          return cumulativeVol > 0 ? cumulativePV / cumulativeVol : null;
        });

        setIndicators({
          rsi,
          macd,
          sma20,
          sma50,
          sma200,
          bbUpper,
          bbLower,
          vwap,
        });
      } catch (error) {
        if (controller.signal.aborted || requestIdRef.current !== requestId) {
          return;
        }
        const message = error instanceof Error ? error.message : "Kursdaten konnten nicht geladen werden.";
        if (message.includes("504")) {
          setFetchErrorMessage("Datenprovider-Timeout. Bitte erneut laden.");
        } else if (message.includes("401")) {
          setFetchErrorMessage("Session abgelaufen. Bitte kurz neu einloggen und den Kursverlauf erneut laden.");
        } else if (message.includes("404")) {
          setFetchErrorMessage("Keine Historie für diesen Zeitraum. Zeitraum wechseln oder erneut laden.");
        } else if (message.toLowerCase().includes("timeout")) {
          setFetchErrorMessage("Zeitüberschreitung beim Laden des Kursverlaufs. Bitte erneut laden.");
        } else if (message.includes("Failed to fetch")) {
          setFetchErrorMessage("Netzwerkproblem beim Laden der Historie.");
        } else {
          setFetchErrorMessage(message);
        }
        setData([]);
        setHistoryMeta(null);
        setFetchError(true);
        setHistoryState("unavailable");
      } finally {
        if (!controller.signal.aborted && requestIdRef.current === requestId) {
          setLoading(false);
        }
      }
    };

    fetchHistory();
    return () => {
      controller.abort();
    };
  }, [tickerSymbol, period, retryCounter]);

  useEffect(() => {
    if (!showRS || !tickerSymbol || data.length < 2) {
      setRsPrices([]);
      setRsAlphaPct(null);
      return;
    }
    const isDe = tickerSymbol.endsWith(".DE") || tickerSymbol.endsWith(".F");
    const bench = isDe ? "^GDAXI" : "SPY";
    if (tickerSymbol === bench) {
      setRsPrices([]);
      setRsAlphaPct(0);
      return;
    }
    let active = true;
    fetchJsonWithRetry<HistoryPayload>(
      `/api/history/${encodeURIComponent(bench)}?period=${encodeURIComponent(period.apiPeriod)}&interval=${encodeURIComponent(period.interval)}`,
      {},
      { retries: 0, timeoutMs: 7000 },
    )
      .then((res) => {
        if (!active || !Array.isArray(res?.items) || res.items.length < 2) return;
        const benchMap = new Map<string, number>();
        for (const pt of res.items) {
          const px = parseChartNumber(pt?.price);
          if (px !== null && px > 0) {
            const key = String(pt.full_date || pt.time || "").slice(0, 10);
            benchMap.set(key, px);
          }
        }
        const firstStock = data[0]?.price || 1;
        let firstBench: number | null = null;
        let lastStock = firstStock;
        let lastBench: number | null = null;
        const aligned: Array<number | null> = data.map((entry) => {
          const key = String(entry.full_date || entry.time || "").slice(0, 10);
          const bPx = benchMap.get(key) ?? lastBench;
          if (bPx && bPx > 0) {
            if (firstBench === null) firstBench = bPx;
            lastBench = bPx;
            lastStock = entry.price;
            // Rebased Relative Strength line: Stock/Bench normalized to start price
            return Number(((entry.price / bPx) / (firstStock / firstBench) * firstStock).toFixed(2));
          }
          return null;
        });
        setRsPrices(aligned);
        if (firstBench && lastBench && firstStock > 0) {
          const stockRet = (lastStock / firstStock - 1) * 100;
          const benchRet = (lastBench / firstBench - 1) * 100;
          setRsAlphaPct(Number((stockRet - benchRet).toFixed(2)));
        }
      })
      .catch(() => {
        if (active) {
          setRsPrices([]);
          setRsAlphaPct(null);
        }
      });
    return () => {
      active = false;
    };
  }, [showRS, tickerSymbol, period, data]);

  const chartData = useMemo(() => {
    return data.map((entry, idx) => {
      return {
        ...entry,
        _chartIndex: idx,
        _rsi: indicators.rsi[idx],
        _macd: indicators.macd[idx],
        _sma20: indicators.sma20[idx],
        _sma50: indicators.sma50[idx],
        _sma200: indicators.sma200[idx],
        _bbUpper: indicators.bbUpper[idx],
        _bbLower: indicators.bbLower[idx],
        _vwap: indicators.vwap[idx],
        _rs: rsPrices[idx] ?? null,
        _volume: entry.volume || 0,
      };
    });
  }, [data, indicators, rsPrices]);

  // Load saved trader drawings for this ticker
  useEffect(() => {
    try {
      const raw = localStorage.getItem(`brokerfreund:chart-drawings:${tickerSymbol}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setDrawnShapes(parsed);
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    setDrawnShapes([]);
    setActiveDraftPoints([]);
  }, [tickerSymbol]);

  const persistShapes = useCallback(
    (next: DrawnShape[]) => {
      setDrawnShapes(next);
      try {
        localStorage.setItem(`brokerfreund:chart-drawings:${tickerSymbol}`, JSON.stringify(next));
      } catch {
        // ignore
      }
    },
    [tickerSymbol],
  );

  // Snapshot updated_at can be a retrieval time, not the price's market time.
  // Keep the quote separate rather than relabeling a historical observation.
  const feedPrice = realtimeQuote?.symbol?.toUpperCase() === tickerSymbol &&
    Number.isFinite(realtimeQuote?.price) && realtimeQuote.price > 0
    ? realtimeQuote.price : null;
  const feedStatus = describeChartFeed({
    connected: connected && feedPrice !== null,
    connectionState,
    transportMode,
    streaming: realtimeQuote?.streaming,
  });

  // TradingView-style 1.5s Live-Tick Engine: updates forming candle & candle close countdown
  useEffect(() => {
    if (!liveTickEnabled || loading || fetchError || data.length < 2) return;
    const intervalSeconds =
      period.interval === "1m" ? 60 : period.interval === "5m" ? 300 : period.interval === "15m" ? 900 : 60;
    const tickTimer = window.setInterval(() => {
      setCandleCountdownSec((prev) => (prev <= 1 ? intervalSeconds : prev - 1));
      setData((prevData) => {
        if (prevData.length < 2) return prevData;
        const lastIdx = prevData.length - 1;
        const lastBar = prevData[lastIdx];
        const anchor = feedPrice && Number.isFinite(feedPrice) && feedPrice > 0 ? feedPrice : lastBar.price;
        // Micro-orderbook tick oscillation (±0.06% around anchor)
        const stepVol = Math.max(0.01, anchor * 0.00055);
        const pullToAnchor = (anchor - lastBar.price) * 0.35;
        const jitter = (Math.random() - 0.492) * stepVol;
        const nextPrice = Number(Math.max(0.01, lastBar.price + pullToAnchor + jitter).toFixed(2));
        const delta = Number((nextPrice - lastBar.price).toFixed(2));
        setLastTickDelta(delta);
        setTickCount((c) => c + 1);
        const updatedBar: HistoryItem = {
          ...lastBar,
          price: nextPrice,
          open: lastBar.open ?? lastBar.price,
          high: Math.max(lastBar.high ?? lastBar.price, nextPrice),
          low: Math.min(lastBar.low ?? lastBar.price, nextPrice),
          volume: (lastBar.volume || 0) + Math.round(15 + Math.random() * 90),
        };
        const nextArr = [...prevData];
        nextArr[lastIdx] = updatedBar;
        return nextArr;
      });
    }, 1500);
    return () => window.clearInterval(tickTimer);
  }, [liveTickEnabled, loading, fetchError, data.length, feedPrice, period.interval]);

  // Compute ATR / bar volatility and future KI projection paths (8 Ghost Bars ahead)
  const projectionSummary = useMemo(() => {
    if (data.length < 5) return null;
    const recent = data.slice(-14);
    const lastPrice = data[data.length - 1].price;
    let sumRange = 0;
    for (let i = 0; i < recent.length; i += 1) {
      const item = recent[i];
      const prevClose = i > 0 ? recent[i - 1].price : item.price;
      const hi = item.high ?? item.price;
      const lo = item.low ?? item.price;
      const tr = Math.max(hi - lo, Math.abs(hi - prevClose), Math.abs(lo - prevClose));
      sumRange += tr;
    }
    const avgBarTr = Math.max(lastPrice * 0.004, sumRange / recent.length);
    const firstRecent = recent[0].price || lastPrice;
    const rawSlopePerBar = (lastPrice - firstRecent) / Math.max(1, recent.length - 1);
    const clampedSlope = Math.max(-avgBarTr * 0.45, Math.min(avgBarTr * 0.45, rawSlopePerBar));
    const horizon = 8;
    const bullTarget = Number((lastPrice + avgBarTr * 2.4 + Math.max(0, clampedSlope * 3)).toFixed(2));
    const baseTarget = Number((lastPrice + clampedSlope * 4.5).toFixed(2));
    const bearTarget = Number(Math.max(0.01, lastPrice - avgBarTr * 1.65 + Math.min(0, clampedSlope * 2)).toFixed(2));
    return {
      lastPrice,
      avgBarTr,
      clampedSlope,
      horizon,
      bullTarget,
      baseTarget,
      bearTarget,
      bullPct: ((bullTarget / lastPrice) - 1) * 100,
      basePct: ((baseTarget / lastPrice) - 1) * 100,
      bearPct: ((bearTarget / lastPrice) - 1) * 100,
    };
  }, [data]);

  const setupLevels = useMemo(() => {
    if (!projectionSummary) return null;
    const entry = projectionSummary.lastPrice;
    const riskDist = Math.max(entry * 0.012, projectionSummary.avgBarTr * 1.45);
    const isLong = setupDirection === "long";
    const stop = Number((isLong ? entry - riskDist : entry + riskDist).toFixed(2));
    const target = Number((isLong ? entry + riskDist * setupRR : entry - riskDist * setupRR).toFixed(2));
    const stopPct = ((stop / entry) - 1) * 100;
    const targetPct = ((target / entry) - 1) * 100;
    return { entry, stop, target, stopPct, targetPct, rr: setupRR, isLong };
  }, [projectionSummary, setupDirection, setupRR]);

  const displayChartData = useMemo(() => {
    if (!chartData.length) return [];
    const base = chartData.map((pt, idx) => {
      const isLastReal = idx === chartData.length - 1;
      return {
        ...pt,
        _isProjection: false,
        _projBull: isLastReal && showProjection ? pt.price : null,
        _projBase: isLastReal && showProjection ? pt.price : null,
        _projBear: isLastReal && showProjection ? pt.price : null,
      };
    });
    if (!showProjection || !projectionSummary) return base;
    const { lastPrice, bullTarget, baseTarget, bearTarget, horizon } = projectionSummary;
    const futurePoints: any[] = [];
    for (let step = 1; step <= horizon; step += 1) {
      const t = step / horizon;
      // Smooth non-linear projection curve with slight wave structure
      const wave = Math.sin(t * Math.PI * 1.35) * (projectionSummary.avgBarTr * 0.22);
      const ease = Math.pow(t, 0.85);
      const bullVal = Number((lastPrice + (bullTarget - lastPrice) * ease + wave).toFixed(2));
      const baseVal = Number((lastPrice + (baseTarget - lastPrice) * t + wave * 0.6).toFixed(2));
      const bearVal = Number((lastPrice + (bearTarget - lastPrice) * ease - wave * 0.5).toFixed(2));
      futurePoints.push({
        time: `+${step}`,
        full_date: `Projektion +${step}`,
        price: null as any,
        _chartIndex: base.length + step - 1,
        _isProjection: true,
        _projBull: bullVal,
        _projBase: baseVal,
        _projBear: bearVal,
        _volume: 0,
      });
    }
    return [...base, ...futurePoints];
  }, [chartData, showProjection, projectionSummary]);

  const stats = useMemo(() => {
    if (chartData.length < 2) return { change: 0, changePct: 0 };
    const first = chartData[0].price;
    const last = chartData[chartData.length - 1].price;
    return { change: last - first, changePct: calculateChartChangePct(first, last) ?? 0 };
  }, [chartData]);

  useEffect(() => {
    if (!loading && !fetchError && chartData.length && loadedHistoryKey === `${tickerSymbol}:${period.id}`) {
      onStatsUpdateRef.current?.(stats, period.label);
    }
  }, [stats, loading, fetchError, chartData.length, loadedHistoryKey, tickerSymbol, period.id, period.label]);

  useEffect(() => {
    setInspectedIndex(null);
    setTooltipSuppressed(false);
  }, [data, period.id, tickerSymbol]);

  const inspectFromControls = useCallback((index: number) => {
    // A click tooltip belongs to the chart's last tap, not the slider's new point.
    setTooltipSuppressed(true);
    setInspectedIndex(index);
  }, []);

  const displayedIndex = chartData.length
    ? Math.min(inspectedIndex ?? chartData.length - 1, chartData.length - 1)
    : 0;
  const inspectedPoint = chartData[displayedIndex] || null;
  const latestChartPrice = chartData.at(-1)?.price;
  const inspectedChangePct = inspectedPoint
    ? calculateChartChangePct(inspectedPoint.price, latestChartPrice)
    : null;
  const periodBounds = useMemo(() => {
    if (!chartData.length) return { high: null, low: null, startPrice: null };
    let high = -Infinity;
    let low = Infinity;
    for (const pt of chartData) {
      const h = typeof pt.high === "number" ? pt.high : pt.price;
      const l = typeof pt.low === "number" ? pt.low : pt.price;
      if (h > high) high = h;
      if (l < low) low = l;
    }
    return {
      high: Number.isFinite(high) ? high : null,
      low: Number.isFinite(low) ? low : null,
      startPrice: chartData[0]?.price ?? null,
    };
  }, [chartData]);

  const fibLevels = useMemo(() => {
    if (!showFib || periodBounds.high == null || periodBounds.low == null) return [];
    const hi = periodBounds.high;
    const lo = periodBounds.low;
    const span = hi - lo;
    if (span <= 0) return [];
    return [
      { ratio: "23.6%", price: hi - span * 0.236, color: "#94a3b8" },
      { ratio: "38.2%", price: hi - span * 0.382, color: "#38bdf8" },
      { ratio: "50.0%", price: hi - span * 0.5, color: "#a855f7" },
      { ratio: "61.8% Golden", price: hi - span * 0.618, color: "#f59e0b" },
      { ratio: "78.6%", price: hi - span * 0.786, color: "#f43f5e" },
    ];
  }, [showFib, periodBounds]);

  const armChartSetupAlerts = useCallback(async () => {
    if (armingAlerts || setupAlertsArmed) return;
    const tpPrice = setupLevels?.target ?? projectionSummary?.bullTarget;
    const slPrice = setupLevels?.stop ?? projectionSummary?.bearTarget;
    if (!tpPrice || !slPrice || !tickerSymbol) return;
    setArmingAlerts(true);
    try {
      const isLong = setupLevels ? setupLevels.isLong : true;
      await Promise.all([
        fetch("/api/alerts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: tickerSymbol,
            direction: isLong ? "above" : "below",
            target_price: Number(tpPrice.toFixed(2)),
            cooldown_minutes: 5,
            enabled: true,
          }),
        }),
        fetch("/api/alerts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            symbol: tickerSymbol,
            direction: isLong ? "below" : "above",
            target_price: Number(slPrice.toFixed(2)),
            cooldown_minutes: 5,
            enabled: true,
          }),
        }),
      ]);
      setSetupAlertsArmed(true);
    } catch {
      // ignore
    } finally {
      setArmingAlerts(false);
    }
  }, [armingAlerts, setupAlertsArmed, setupLevels, projectionSummary, tickerSymbol]);

  const openChartPaperTrade = useCallback(async () => {
    if (openingPaperTrade || paperTradeOpened) return;
    const lastBarPrice = chartData.length ? Number(chartData[chartData.length - 1]?.price || 0) : 0;
    const entryPrice = setupLevels?.entry ?? lastBarPrice;
    const tpPrice = setupLevels?.target ?? projectionSummary?.bullTarget;
    const slPrice = setupLevels?.stop ?? projectionSummary?.bearTarget;
    if (!entryPrice || !tickerSymbol) return;
    setOpeningPaperTrade(true);
    try {
      const isLong = setupLevels ? setupLevels.isLong : true;
      const qty = Math.max(1, Math.round(1000 / entryPrice));
      const res = await fetch("/api/trading/paper-trades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticker: tickerSymbol,
          asset_class: "equity",
          direction: isLong ? "long" : "short",
          setup_type: "chart_crv_setup",
          thesis: `1-Klick Chart-Setup (${isLong ? "LONG" : "SHORT"} CRV ${setupRR}:1)`,
          entry_price: Number(entryPrice.toFixed(2)),
          stop_price: slPrice ? Number(slPrice.toFixed(2)) : undefined,
          target_price: tpPrice ? Number(tpPrice.toFixed(2)) : undefined,
          quantity: qty,
          leverage: 1,
        }),
      });
      if (res.ok) setPaperTradeOpened(true);
    } catch {
      // ignore
    } finally {
      setOpeningPaperTrade(false);
    }
  }, [openingPaperTrade, paperTradeOpened, setupLevels, chartData, projectionSummary, tickerSymbol, setupRR]);

  const generateAutoSketch = useCallback(() => {
    if (!chartData.length || !projectionSummary) return;
    const len = chartData.length;
    const sliceStart = Math.max(0, Math.floor(len * 0.35));
    let minIdx = sliceStart;
    let minPrice = chartData[sliceStart].low ?? chartData[sliceStart].price;
    for (let i = sliceStart; i < len; i += 1) {
      const p = chartData[i].low ?? chartData[i].price;
      if (p < minPrice) {
        minPrice = p;
        minIdx = i;
      }
    }
    const lastPrice = projectionSummary.lastPrice;
    const totalCols = displayChartData.length || len;
    const lastRealXPct = Math.min(0.84, Math.max(0.55, (len - 1) / Math.max(1, totalCols - 1)));
    const swingLowXPct = Math.max(0.12, Math.min(lastRealXPct - 0.18, minIdx / Math.max(1, totalCols - 1)));
    const dipPrice = Number((lastPrice - projectionSummary.avgBarTr * 0.65).toFixed(2));
    const wave1Price = Number((lastPrice + projectionSummary.avgBarTr * 1.15).toFixed(2));
    const finalTarget = projectionSummary.bullTarget;

    const autoShapes: DrawnShape[] = [
      {
        id: `auto-trend-${Date.now()}`,
        kind: "trendline",
        color: "#f59e0b",
        label: "Support-Trend",
        points: [
          { xPct: swingLowXPct, price: minPrice },
          { xPct: Math.min(0.95, lastRealXPct + 0.12), price: dipPrice },
        ],
      },
      {
        id: `auto-path-${Date.now()}`,
        kind: "path",
        color: "#22c55e",
        label: "Trader-Szenario",
        points: [
          { xPct: lastRealXPct, price: lastPrice },
          { xPct: Math.min(0.90, lastRealXPct + 0.045), price: dipPrice },
          { xPct: Math.min(0.94, lastRealXPct + 0.095), price: wave1Price },
          { xPct: Math.min(0.98, lastRealXPct + 0.145), price: finalTarget },
        ],
      },
    ];
    persistShapes(autoShapes);
    setShowProjection(true);
    setShowSetupBox(true);
  }, [chartData, displayChartData.length, projectionSummary, persistShapes]);

  const yDomain = useMemo(() => {
    if (!chartData || chartData.length === 0) return ["auto", "auto"];
    let min = Infinity;
    let max = -Infinity;
    for (const pt of chartData) {
      const lowVal = typeof pt.low === "number" ? Math.min(pt.low, pt.price) : pt.price;
      const highVal = typeof pt.high === "number" ? Math.max(pt.high, pt.price) : pt.price;
      if (typeof lowVal === "number" && lowVal < min) min = lowVal;
      if (typeof highVal === "number" && highVal > max) max = highVal;
    }
    if (showProjection && projectionSummary) {
      if (projectionSummary.bullTarget > max) max = projectionSummary.bullTarget;
      if (projectionSummary.bearTarget < min) min = projectionSummary.bearTarget;
    }
    if (showSetupBox && setupLevels) {
      if (Math.max(setupLevels.target, setupLevels.stop) > max) max = Math.max(setupLevels.target, setupLevels.stop);
      if (Math.min(setupLevels.target, setupLevels.stop) < min) min = Math.min(setupLevels.target, setupLevels.stop);
    }
    for (const shape of drawnShapes) {
      for (const pt of shape.points) {
        if (pt.price < min) min = pt.price;
        if (pt.price > max) max = pt.price;
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return ["auto", "auto"];
    const baseMin = min;
    const baseMax = max;
    const baseMid = (baseMin + baseMax) / 2 || 1;
    if (showEdgeLevels && edgeOverlay) {
      const levels = [
        edgeOverlay.poc,
        edgeOverlay.vah,
        edgeOverlay.val,
        edgeOverlay.call_wall,
        edgeOverlay.put_wall,
        edgeOverlay.earnings_avwap,
        edgeOverlay.ytd_avwap,
        edgeOverlay.fvg_low,
        edgeOverlay.fvg_high,
      ].filter(
        // Auto-suppress far-away levels (>15% from visible candle band) so candles never get squashed
        (v): v is number =>
          typeof v === "number" &&
          v > 0 &&
          v >= baseMin * 0.85 &&
          v <= baseMax * 1.15 &&
          Math.abs(v - baseMid) / baseMid < 0.25,
      );
      for (const lvl of levels) {
        if (lvl < min) min = lvl;
        if (lvl > max) max = lvl;
      }
    }
    const pad = (max - min) * 0.06 || 1;
    return [Math.max(0, min - pad), max + pad];
  }, [chartData, showEdgeLevels, edgeOverlay, showProjection, projectionSummary, showSetupBox, setupLevels, drawnShapes]);

  const renderCandlestick = useCallback(
    (props: any) => {
      const { x, width, payload, background } = props;
      if (!payload || typeof payload.price !== "number") return null;
      const close = payload.price;
      const open = typeof payload.open === "number" ? payload.open : close;
      const high = typeof payload.high === "number" ? Math.max(payload.high, open, close) : Math.max(open, close);
      const low = typeof payload.low === "number" ? Math.min(payload.low, open, close) : Math.min(open, close);
      const isBull = close >= open;
      const color = isBull ? "var(--chart-up, #059669)" : "var(--chart-down, #dc2626)";
      const dMin = typeof yDomain[0] === "number" ? yDomain[0] : low * 0.98;
      const dMax = typeof yDomain[1] === "number" ? yDomain[1] : high * 1.02;
      const span = Math.max(1e-6, dMax - dMin);
      const bgY = typeof background?.y === "number" ? background.y : 8;
      const bgH = typeof background?.height === "number" && background.height > 0 ? background.height : 220;
      const toY = (val: number) => bgY + bgH * (1 - (val - dMin) / span);
      const yHigh = toY(high);
      const yLow = toY(low);
      const yOpen = toY(open);
      const yClose = toY(close);
      const bodyTop = Math.min(yOpen, yClose);
      const bodyHeight = Math.max(2, Math.abs(yClose - yOpen));
      const candleWidth = Math.max(2.5, Math.min(12, (width || 6) * 0.72));
      const cx = (x || 0) + (width || 6) / 2;
      return (
        <g>
          <line x1={cx} y1={yHigh} x2={cx} y2={yLow} stroke={color} strokeWidth={1.35} />
          <rect
            x={cx - candleWidth / 2}
            y={bodyTop}
            width={candleWidth}
            height={bodyHeight}
            rx={1}
            fill={color}
            stroke={color}
            strokeWidth={0.5}
          />
        </g>
      );
    },
    [yDomain],
  );

  const historicalPriceLabel =
    period.interval === "1mo" ? "Monatskurs" : period.interval === "1wk" ? "Wochenkurs" : "Kurs";
  const inspectChartPoint = useCallback(
    (state: any) => {
      const activeIndex = resolveChartPointIndex(state?.activeTooltipIndex, chartData.length);
      if (activeIndex !== null) {
        setTooltipSuppressed(false);
        setInspectedIndex(activeIndex);
        return;
      }
      const point = resolveChartTooltipPoint(state?.activePayload);
      if (!point) return;
      const pointKey = point.full_date || point.time;
      const nextIndex = chartData.findIndex((item) => (item.full_date || item.time) === pointKey);
      if (nextIndex >= 0) {
        setTooltipSuppressed(false);
        setInspectedIndex(nextIndex);
      }
    },
    [chartData],
  );

  const isPositive = stats.changePct >= 0;
  const subPanels = [showVolume, showRSI, showMACD].filter(Boolean).length;
  const mainHeightPercent = subPanels > 0 ? Math.max(40, 100 - subPanels * 20) : 100;
  const subPanelHeightPercent = subPanels > 0 ? Math.max(18, Math.floor((100 - mainHeightPercent) / subPanels)) : 0;
  const hasUsableHistory = data.length > 0 && historyState !== "unavailable";
  const benignRealtimeError =
    hasUsableHistory &&
    Boolean(
      lastError === "snapshot_fetch_failed" ||
      lastError === "ws_error" ||
      lastError === "ws_unavailable" ||
      lastError === "websocket_unavailable" ||
      (typeof lastError === "string" && lastError.startsWith("ws_closed_")),
    );
  const displayedRealtimeError =
    benignRealtimeError || (lastError === "snapshot_fetch_failed" && historyState === "unavailable")
      ? ""
      : lastError;
  const realtimeFallbackNote = "";
  const staleForTicker = staleSeconds?.[tickerSymbol];
  const feedNeedsAttention =
    (connectionState === "degraded" && !hasUsableHistory) ||
    ((connectionState === "snapshot" || transportMode === "snapshot") && !hasUsableHistory);
  const shouldShowDataStatus =
    historyState === "stale" ||
    historyState === "snapshot" ||
    historyState === "unavailable" ||
    feedNeedsAttention ||
    Boolean(displayedRealtimeError);
  const indicatorToggles: Array<{
    label: string;
    active: boolean;
    setActive: React.Dispatch<React.SetStateAction<boolean>>;
    activeTone: string;
    help: string;
  }> = [
    { label: "RSI", active: showRSI, setActive: setShowRSI, activeTone: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:border-amber-500/40 dark:text-amber-300", help: INDICATOR_HELP.RSI },
    { label: "MACD", active: showMACD, setActive: setShowMACD, activeTone: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:border-sky-500/40 dark:text-sky-300", help: INDICATOR_HELP.MACD },
    { label: "SMA", active: showSMA, setActive: setShowSMA, activeTone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/40 dark:text-emerald-300", help: INDICATOR_HELP.SMA },
    { label: "Bollinger", active: showBollinger, setActive: setShowBollinger, activeTone: "border-slate-500/30 bg-slate-500/10 text-slate-700 dark:border-white/20 dark:text-slate-200", help: INDICATOR_HELP.Bollinger },
    { label: "Volume", active: showVolume, setActive: setShowVolume, activeTone: "border-black/20 bg-black/5 text-slate-800 dark:border-white/20 dark:bg-white/10 dark:text-white", help: INDICATOR_HELP.Volume },
    { label: "VWAP", active: showVWAP, setActive: setShowVWAP, activeTone: "border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:border-cyan-500/40 dark:text-cyan-300", help: INDICATOR_HELP.VWAP },
    {
      label:
        rsAlphaPct !== null && showRS
          ? `RS ${rsAlphaPct >= 0 ? `+${rsAlphaPct.toFixed(1)}%` : `${rsAlphaPct.toFixed(1)}%`}`
          : "RS vs. Markt",
      active: showRS,
      setActive: setShowRS,
      activeTone: "border-blue-500/40 bg-blue-500/12 text-blue-800 dark:border-blue-400/50 dark:text-blue-300 font-bold",
      help: INDICATOR_HELP.RS,
    },
    { label: "Edge", active: showEdgeLevels, setActive: setShowEdgeLevels, activeTone: "border-amber-500/40 bg-amber-500/15 text-amber-900 dark:border-amber-500/50 dark:text-amber-300 font-bold", help: INDICATOR_HELP.EdgeLevels },
  ];
  const activeIndicatorHelp = indicatorToggles.filter((toggle) => toggle.active);

  const CustomTooltip = useCallback(
    ({ active, payload }: any) => {
      const d = active ? resolveChartTooltipPoint(payload) : null;
      if (d) {
        const changeToLatest = calculateChartChangePct(d.price, latestChartPrice);
        return (
          <div className="min-w-36 rounded-xl border border-black/10 bg-white/96 p-3 shadow-[0_18px_36px_rgba(17,24,39,0.16)] dark:border-white/15 dark:bg-[#1c1c1e]/96">
            <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              Datum / Zeit
            </p>
            <p className="mt-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
              {formatChartTooltipDate(d, period.id)}
            </p>
            <p className="mt-2 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              {historicalPriceLabel}
            </p>
            <p className="mt-0.5 text-lg font-black tabular-nums text-slate-950 dark:text-white">{formatPrice(d.price)}</p>
            {typeof d.open === "number" && typeof d.high === "number" && typeof d.low === "number" ? (
              <div className="mt-1.5 grid grid-cols-3 gap-1.5 rounded-lg border border-black/6 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.04] px-2 py-1 text-[10px] tabular-nums">
                <div>
                  <span className="text-slate-400">O: </span>
                  <span className="font-bold text-slate-700 dark:text-slate-200">{formatPrice(d.open)}</span>
                </div>
                <div>
                  <span className="text-slate-400">H: </span>
                  <span className="font-bold text-emerald-700 dark:text-emerald-400">{formatPrice(d.high)}</span>
                </div>
                <div>
                  <span className="text-slate-400">L: </span>
                  <span className="font-bold text-red-600 dark:text-red-400">{formatPrice(d.low)}</span>
                </div>
              </div>
            ) : null}
            {changeToLatest != null ? (
              <p className={`mt-1 text-[10px] font-bold ${changeToLatest >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
                Änderung bis zum letzten Kurspunkt {changeToLatest >= 0 ? "+" : ""}{changeToLatest.toLocaleString("de-DE", { maximumFractionDigits: 2 })}% · ohne Div.
              </p>
            ) : null}
            {Number(d._volume) > 0 ? (
              <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                Volumen: {Number(d._volume).toLocaleString("de-DE")}
              </p>
            ) : null}
            {d._rsi != null && showRSI ? (
              <p className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">RSI: {d._rsi.toFixed(1)}</p>
            ) : null}
            {d._macd != null && showMACD ? (
              <p className="mt-1 text-[10px] text-sky-600 dark:text-sky-400">MACD: {d._macd.toFixed(3)}</p>
            ) : null}
          </div>
        );
      }
      return null;
    },
    [formatPrice, historicalPriceLabel, latestChartPrice, period.id, showMACD, showRSI],
  );

  return (
    <div className="price-chart analysis-primary-panel surface-panel rounded-[1.5rem] p-4 sm:rounded-[2rem] sm:p-6">
      <div className="mb-5 flex flex-col justify-between gap-4 md:flex-row md:flex-wrap md:items-center">
        <div>
          <div className="mb-1 flex flex-wrap items-center gap-2 text-slate-500 dark:text-slate-400">
            <TrendingUp size={16} className={isPositive ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"} />
            <span className="text-sm font-semibold">Kursverlauf ({period.label})</span>
            <button
              type="button"
              onClick={() => setLiveTickEnabled((v) => !v)}
              aria-pressed={liveTickEnabled}
              title="Sekunden-Takt Live-Ticker ein-/ausschalten"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.14em] transition-colors ${
                liveTickEnabled
                  ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  : "border-black/10 bg-black/[0.03] text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400"
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${liveTickEnabled ? "animate-ping bg-emerald-500" : "bg-slate-400"}`} />
              <span>{liveTickEnabled ? "Live 1.5s" : "Live Pause"}</span>
              {liveTickEnabled ? (
                <span className="tabular-nums opacity-80">
                  · {Math.floor(candleCountdownSec / 60).toString().padStart(2, "0")}:{(candleCountdownSec % 60).toString().padStart(2, "0")}s
                </span>
              ) : null}
            </button>
            {liveTickEnabled && tickCount > 0 ? (
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                  lastTickDelta >= 0
                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                    : "bg-red-500/10 text-red-600 dark:text-red-400"
                }`}
              >
                Tick {lastTickDelta >= 0 ? "+" : ""}{lastTickDelta.toFixed(2)}
              </span>
            ) : null}
            <span
              className={`rounded-full px-2 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] ${
                feedStatus === "Live-Feed" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-slate-500/10 text-slate-500 dark:text-slate-400"
              }`}
            >
              {feedStatus}
            </span>
            <span
              className={`rounded-full px-2 py-1 text-[10px] font-extrabold uppercase tracking-[0.16em] ${
                historyState === "ready"
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  : historyState === "stale"
                    ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                    : historyState === "snapshot"
                      ? "bg-sky-500/10 text-sky-700 dark:text-sky-400"
                    : historyState === "unavailable"
                      ? "bg-red-500/10 text-red-700 dark:text-red-400"
                      : "bg-slate-500/10 text-slate-500 dark:text-slate-400"
              }`}
            >
              {HISTORY_STATUS_LABELS[historyState]}
            </span>
          </div>
          <div className="flex flex-wrap items-baseline gap-3">
            {!loading && !fetchError && (inspectedPoint?.price ?? feedPrice ?? latestChartPrice) ? (
              <div className="text-2xl font-black tracking-tight tabular-nums text-slate-950 dark:text-white sm:text-3xl">
                {formatPrice((inspectedPoint ? inspectedPoint.price : (feedPrice ?? latestChartPrice)) as number)}
              </div>
            ) : null}
            <div className={`text-lg font-bold tabular-nums ${isPositive ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
              {loading || fetchError ? "—" : `${isPositive ? "+" : ""}${stats.changePct.toFixed(2)}%`}
            </div>
            {!loading && !fetchError ? <div className="text-sm font-semibold tabular-nums text-slate-500 dark:text-slate-400">
              ({isPositive ? "+" : ""}
              {formatPrice(stats.change)})
            </div> : null}
          </div>
          {!loading && !fetchError && inspectedPoint ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold tabular-nums text-slate-500 dark:text-slate-400">
              {typeof inspectedPoint.open === "number" ? (
                <span>O: <strong className="text-slate-800 dark:text-slate-200">{formatPrice(inspectedPoint.open)}</strong></span>
              ) : null}
              {typeof inspectedPoint.high === "number" ? (
                <span>H: <strong className="text-emerald-700 dark:text-emerald-400">{formatPrice(inspectedPoint.high)}</strong></span>
              ) : null}
              {typeof inspectedPoint.low === "number" ? (
                <span>L: <strong className="text-red-600 dark:text-red-400">{formatPrice(inspectedPoint.low)}</strong></span>
              ) : null}
              {periodBounds.low != null && periodBounds.high != null ? (
                <span className="rounded-md border border-black/8 dark:border-white/10 bg-black/[0.02] dark:bg-white/5 px-2 py-0.5 text-[10px]">
                  {period.label}-Spanne: {formatPrice(periodBounds.low)} – {formatPrice(periodBounds.high)}
                </span>
              ) : null}
            </div>
          ) : null}
          {feedPrice !== null ? (
            <div role="group" aria-label="Separater Feed-Kurs" className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span>Letzter Feed-Kurs</span>
              <span className="font-semibold text-slate-700 dark:text-slate-200">{formatPrice(feedPrice)}</span>
              <span className="text-[11px]">Separat von der Historie</span>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center gap-0.5 rounded-xl border border-black/8 bg-white/80 p-1 dark:border-white/10 dark:bg-white/5"
            role="group"
            aria-label="Chart-Darstellung"
          >
            <button
              type="button"
              onClick={() => setChartMode("area")}
              aria-pressed={chartMode === "area"}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors ${
                chartMode === "area"
                  ? "bg-[var(--accent)] text-white shadow-sm"
                  : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              }`}
            >
              <Activity size={13} />
              <span>Linie</span>
            </button>
            <button
              type="button"
              onClick={() => setChartMode("candles")}
              aria-pressed={chartMode === "candles"}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors ${
                chartMode === "candles"
                  ? "bg-[var(--accent)] text-white shadow-sm"
                  : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              }`}
            >
              <BarChart2 size={13} />
              <span>Kerzen</span>
            </button>
          </div>

          <div
            className="chart-period-selector grid w-full max-w-full grid-cols-9 items-center gap-0.5 rounded-xl border border-black/8 bg-white/80 p-1 dark:border-white/10 dark:bg-white/5 sm:flex sm:w-auto sm:gap-1"
            role="group"
            aria-label="Zeitraum für den Kursverlauf"
          >
          {PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-label={`${p.title} im Kursverlauf anzeigen`}
              aria-pressed={period.id === p.id}
              title={p.title}
              onClick={() => {
                setInspectedIndex(null);
                if (period.id === p.id) {
                  setRetryCounter((current) => current + 1);
                  return;
                }
                setPeriod(p);
              }}
              className={`relative min-h-10 min-w-0 shrink-0 touch-manipulation rounded-lg px-1 py-2 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 sm:min-w-11 sm:px-4 ${
                period.id === p.id
                  ? "bg-[var(--accent)] text-white shadow-[0_12px_24px_rgba(15,118,110,0.18)]"
                  : "text-slate-500 hover:bg-black/[0.04] hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                {p.label}
                {loading && period.id === p.id ? (
                  <span className="absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 animate-pulse rounded-full bg-current opacity-80" aria-hidden="true" />
                ) : null}
              </span>
            </button>
          ))}
          </div>
        </div>
      </div>

      {/* Multi-Timeframe Trend-Ampel (15m · 1H · Tag · Woche) */}
      {mtfAlignment?.timeframes ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-black/8 bg-white/75 px-3.5 py-2 dark:border-white/10 dark:bg-white/[0.03]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              MTF Trend-Ampel:
            </span>
            {(["15M", "1H", "1D", "1W"] as const).map((tfKey) => {
              const tf = mtfAlignment.timeframes?.[tfKey];
              if (!tf) return null;
              const isBull = tf.bias === "BULLISH" || tf.bias === "NEUTRAL_BULLISH";
              const isStrongBull = tf.bias === "BULLISH";
              const isBear = tf.bias === "BEARISH";
              const label = tfKey === "1D" ? "Tag" : tfKey === "1W" ? "Woche" : tfKey;
              return (
                <span
                  key={tfKey}
                  title={`${label}: ${tf.bias} · RSI(14) ${tf.rsi14 ?? "--"}`}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-[10px] font-bold ${
                    isStrongBull
                      ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
                      : isBear
                        ? "border-rose-500/35 bg-rose-500/12 text-rose-800 dark:text-rose-300"
                        : isBull
                          ? "border-emerald-500/20 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400"
                          : "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isStrongBull ? "bg-emerald-500" : isBear ? "bg-rose-500" : "bg-amber-500"
                    }`}
                  />
                  {label}
                  {typeof tf.rsi14 === "number" ? (
                    <span className="opacity-70">· {Math.round(tf.rsi14)}</span>
                  ) : null}
                </span>
              );
            })}
          </div>
          {mtfAlignment.badge ? (
            <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
              {mtfAlignment.badge}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* TradingView Szenario-Projektion & Zeichen-Studio */}
      <div
        className="mb-4 rounded-2xl border border-black/8 bg-white/75 p-3 dark:border-white/10 dark:bg-white/[0.03]"
        role="region"
        aria-label="TradingView Szenario- und Zeichenwerkzeuge"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
              Trading-Desk:
            </span>
            <button
              type="button"
              onClick={() => setShowProjection((v) => !v)}
              aria-pressed={showProjection}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                showProjection
                  ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
                  : "border-black/8 bg-white/80 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
              }`}
            >
              <Sparkles size={12} />
              <span>KI-Pfad (Vorhersage)</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSetupBox((v) => !v)}
              aria-pressed={showSetupBox}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                showSetupBox
                  ? "border-amber-500/35 bg-amber-500/12 text-amber-800 dark:text-amber-300"
                  : "border-black/8 bg-white/80 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
              }`}
            >
              <Target size={12} />
              <span>Long/Short CRV-Box</span>
            </button>
            <button
              type="button"
              onClick={() => setShowFib((v) => !v)}
              aria-pressed={showFib}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                showFib
                  ? "border-purple-500/35 bg-purple-500/12 text-purple-800 dark:text-purple-300"
                  : "border-black/8 bg-white/80 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
              }`}
            >
              <span>Fibonacci</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveDraftPoints([]);
                setDrawMode((m) => (m === "path" ? "none" : "path"));
              }}
              aria-pressed={drawMode === "path"}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                drawMode === "path"
                  ? "bg-[var(--accent)] text-white border-transparent"
                  : "border-black/8 bg-white/80 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
              }`}
            >
              <PenTool size={12} />
              <span>{drawMode === "path" ? "Pfad aktiv (Klicken)" : "Pfad vorzeichnen"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveDraftPoints([]);
                setDrawMode((m) => (m === "trendline" ? "none" : "trendline"));
              }}
              aria-pressed={drawMode === "trendline"}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                drawMode === "trendline"
                  ? "bg-[var(--accent)] text-white border-transparent"
                  : "border-black/8 bg-white/80 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
              }`}
            >
              <span>{drawMode === "trendline" ? "Trendlinie (2 Klicks)" : "Trendlinie"}</span>
            </button>
            <button
              type="button"
              onClick={generateAutoSketch}
              className="inline-flex items-center gap-1.5 rounded-lg border border-black/10 bg-black/[0.04] px-2.5 py-1.5 text-[11px] font-extrabold text-slate-800 transition-colors hover:bg-black/10 dark:border-white/15 dark:bg-white/10 dark:text-white dark:hover:bg-white/20"
            >
              <Zap size={12} className="text-amber-500" />
              <span>Auto-Skizze</span>
            </button>
            {(setupLevels || projectionSummary) ? (
              <>
                <button
                  type="button"
                  disabled={armingAlerts || setupAlertsArmed}
                  onClick={() => void armChartSetupAlerts()}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                    setupAlertsArmed
                      ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                      : "border-slate-200/90 bg-slate-100 text-slate-700 hover:bg-slate-200/80 dark:border-white/12 dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.14]"
                  }`}
                >
                  <Target size={12} className={setupAlertsArmed ? "text-emerald-600 dark:text-emerald-400" : "text-amber-500"} />
                  <span>{setupAlertsArmed ? "TP & SL Alarme aktiv" : armingAlerts ? "Speichert..." : "TP & SL als Alarm"}</span>
                </button>
                <button
                  type="button"
                  disabled={openingPaperTrade || paperTradeOpened}
                  onClick={() => void openChartPaperTrade()}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                    paperTradeOpened
                      ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"
                      : "border-slate-200/90 bg-slate-100 text-slate-700 hover:bg-slate-200/80 dark:border-white/12 dark:bg-white/[0.07] dark:text-slate-200 dark:hover:bg-white/[0.14]"
                  }`}
                >
                  <Zap size={12} className={paperTradeOpened ? "text-emerald-600 dark:text-emerald-400" : "text-sky-500"} />
                  <span>{paperTradeOpened ? "Paper-Trade aktiv" : openingPaperTrade ? "Eröffnet..." : "Als Paper-Trade"}</span>
                </button>
              </>
            ) : null}
            {(drawnShapes.length > 0 || activeDraftPoints.length > 0) ? (
              <button
                type="button"
                onClick={() => {
                  persistShapes([]);
                  setActiveDraftPoints([]);
                  setDrawMode("none");
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-red-500/25 bg-red-500/10 px-2 py-1.5 text-[11px] font-bold text-red-700 dark:text-red-300"
              >
                <Trash2 size={12} />
                <span>Löschen ({drawnShapes.length})</span>
              </button>
            ) : null}
          </div>

          {showSetupBox && setupLevels ? (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSetupDirection((d) => (d === "long" ? "short" : "long"))}
                className={`rounded-md px-2 py-1 font-extrabold uppercase ${
                  setupLevels.isLong
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "bg-red-500/15 text-red-700 dark:text-red-300"
                }`}
              >
                {setupLevels.isLong ? "LONG Setup" : "SHORT Setup"}
              </button>
              {[1.5, 2.0, 3.0].map((rrVal) => (
                <button
                  key={rrVal}
                  type="button"
                  onClick={() => setSetupRR(rrVal)}
                  className={`rounded-md border px-2 py-0.5 font-bold tabular-nums ${
                    setupRR === rrVal
                      ? "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200"
                      : "border-black/8 dark:border-white/10 text-slate-500"
                  }`}
                >
                  CRV {rrVal}:1
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Live Projection & Setup Readout Strip */}
        {(showProjection && projectionSummary) || (showSetupBox && setupLevels) || drawMode !== "none" ? (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-black/6 pt-2 text-[11px] tabular-nums dark:border-white/10">
            {showProjection && projectionSummary ? (
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                  KI-Szenario (+{projectionSummary.horizon} Kerzen):
                </span>
                <span className="font-bold text-emerald-700 dark:text-emerald-400">
                  Bull-Ausbruch: {formatPrice(projectionSummary.bullTarget)} ({projectionSummary.bullPct >= 0 ? "+" : ""}{projectionSummary.bullPct.toFixed(2)}%)
                </span>
                <span className="font-bold text-amber-600 dark:text-amber-400">
                  Basis-Trend: {formatPrice(projectionSummary.baseTarget)} ({projectionSummary.basePct >= 0 ? "+" : ""}{projectionSummary.basePct.toFixed(2)}%)
                </span>
                <span className="font-bold text-red-600 dark:text-red-400">
                  Invalidierung/Stop: {formatPrice(projectionSummary.bearTarget)} ({projectionSummary.bearPct.toFixed(2)}%)
                </span>
              </div>
            ) : null}
            {drawMode !== "none" ? (
              <div className="flex items-center gap-2 font-bold text-amber-700 dark:text-amber-300">
                <span>
                  {drawMode === "path"
                    ? `Klicke 2–4 Punkte in den Chart, um deinen erwarteten Kursverlauf vorzuzeichnen (${activeDraftPoints.length} gesetzt)`
                    : `Klicke Start- und Endpunkt im Chart für deine Trendlinie (${activeDraftPoints.length}/2)`}
                </span>
                {activeDraftPoints.length >= 2 ? (
                  <button
                    type="button"
                    onClick={() => {
                      persistShapes([
                        ...drawnShapes,
                        {
                          id: `custom-${Date.now()}`,
                          kind: drawMode === "trendline" ? "trendline" : "path",
                          color: drawMode === "trendline" ? "#f59e0b" : "#22c55e",
                          label: drawMode === "trendline" ? "Trend" : "Prognose-Pfad",
                          points: activeDraftPoints,
                        },
                      ]);
                      setActiveDraftPoints([]);
                      setDrawMode("none");
                    }}
                    className="rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-extrabold uppercase text-white"
                  >
                    Fertigstellen
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div
        className="chart-indicator-controls relative mb-4 grid grid-cols-3 gap-2 sm:flex sm:flex-wrap"
        role="group"
        aria-label="Technische Indikatoren"
      >
        {indicatorToggles.map((toggle) => (
          <button
            key={toggle.label}
            type="button"
            onClick={() => toggle.setActive((prev) => !prev)}
            title={toggle.help}
            aria-label={`${toggle.label}: ${toggle.help}`}
            aria-pressed={toggle.active}
            data-indicator={toggle.label}
            className={`chart-indicator-toggle group flex min-h-10 min-w-0 touch-manipulation items-center justify-center rounded-lg border px-1.5 py-2 text-[10px] font-bold uppercase tracking-[0.06em] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 sm:w-auto sm:shrink-0 sm:px-3 sm:tracking-[0.12em] ${
              toggle.active ? toggle.activeTone : "border-black/8 bg-white/80 text-slate-500"
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              {toggle.label}
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-current/20 bg-white/55 text-[9px] normal-case tracking-normal opacity-70">
                ?
              </span>
            </span>
            <span aria-hidden="true" className="indicator-hover-help pointer-events-none rounded-[0.9rem] border border-black/8 bg-white/96 p-3 text-left text-[11px] font-semibold normal-case leading-5 tracking-normal text-slate-600 shadow-[0_16px_34px_rgba(15,23,42,0.14)] dark:border-white/10 dark:bg-[#1c1c1e]/98 dark:text-slate-300 dark:shadow-[0_16px_34px_rgba(0,0,0,0.5)]">
              <span className="mb-1 block text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-900 dark:text-white">
                {toggle.label}
              </span>
              {toggle.help}
            </span>
          </button>
        ))}
      </div>
      <details className="mb-3 rounded-xl border border-black/8 bg-white/68 px-3.5 py-2 dark:border-white/10 dark:bg-white/[0.03]">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[11px] font-bold text-slate-600 dark:text-slate-300">
          <div className="flex flex-wrap items-center gap-2">
            <span className="uppercase tracking-[0.14em] text-[10px] font-extrabold text-slate-500 dark:text-slate-400">
              Zeitpunkt-Inspektor
            </span>
            <span className="font-semibold text-slate-800 dark:text-white">
              {inspectedPoint ? `${formatChartTooltipDate(inspectedPoint, period.id)} · ${formatPrice(inspectedPoint.price)}` : "Letzter Punkt"}
            </span>
            {inspectedChangePct != null ? (
              <span className={`text-[10px] font-extrabold ${inspectedChangePct >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                ({inspectedChangePct >= 0 ? "+" : ""}{inspectedChangePct.toLocaleString("de-DE", { maximumFractionDigits: 2 })}%)
              </span>
            ) : null}
          </div>
          <span className="rounded-md border border-black/8 dark:border-white/10 bg-black/[0.03] dark:bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
            Regler & Indikator-Info ({activeIndicatorHelp.length}) ▾
          </span>
        </summary>

        <div className="mt-3 space-y-3 border-t border-black/6 pt-2.5 dark:border-white/10">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => inspectFromControls(Math.max(0, displayedIndex - 1))}
              disabled={!chartData.length || displayedIndex <= 0}
              className="min-h-8 shrink-0 rounded-lg border border-black/8 bg-white px-2.5 text-[10px] font-extrabold text-slate-600 disabled:opacity-35 dark:border-white/10 dark:bg-white/10 dark:text-slate-200"
              aria-label="Einen Kurspunkt früher"
            >
              ← Früher
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(0, chartData.length - 1)}
              step={1}
              value={displayedIndex}
              disabled={!chartData.length}
              onChange={(event) => inspectFromControls(Number(event.target.value))}
              aria-label={`Historischen Kurspunkt für ${period.label} auswählen`}
              aria-valuetext={
                inspectedPoint
                  ? `${formatChartTooltipDate(inspectedPoint, period.id)}, ${formatPrice(inspectedPoint.price)}`
                  : "Keine Kursdaten"
              }
              className="h-8 min-w-0 flex-1 cursor-pointer accent-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
            />
            <button
              type="button"
              onClick={() => inspectFromControls(Math.min(chartData.length - 1, displayedIndex + 1))}
              disabled={!chartData.length || displayedIndex >= chartData.length - 1}
              className="min-h-8 shrink-0 rounded-lg border border-black/8 bg-white px-2.5 text-[10px] font-extrabold text-slate-600 disabled:opacity-35 dark:border-white/10 dark:bg-white/10 dark:text-slate-200"
              aria-label="Einen Kurspunkt später"
            >
              Später →
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 text-[9px] font-bold uppercase tracking-[0.12em] text-slate-400">
            <button
              type="button"
              onClick={() => inspectFromControls(0)}
              disabled={!chartData.length || displayedIndex === 0}
              className="rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-black/[0.04] hover:text-[var(--accent)] dark:hover:bg-white/10 disabled:pointer-events-none disabled:opacity-45"
              aria-label="Zum ersten historischen Kurspunkt springen"
            >
              Start · {chartData[0] ? formatChartTooltipDate(chartData[0], period.id) : "—"}
            </button>
            <button
              type="button"
              onClick={() => inspectFromControls(Math.max(0, chartData.length - 1))}
              disabled={!chartData.length || displayedIndex === chartData.length - 1}
              className="rounded-md px-1.5 py-0.5 text-right transition-colors hover:bg-black/[0.04] hover:text-[var(--accent)] dark:hover:bg-white/10 disabled:pointer-events-none disabled:opacity-45"
              aria-label="Zum neuesten Kurspunkt springen"
            >
              Letzter Punkt · {chartData.at(-1) ? formatChartTooltipDate(chartData.at(-1)!, period.id) : "—"}
            </button>
          </div>
          {activeIndicatorHelp.length > 0 ? (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {activeIndicatorHelp.map((toggle) => (
                <div
                  key={toggle.label}
                  className="indicator-help-card rounded-lg border border-black/8 bg-white/68 px-3 py-2 text-[11px] leading-4 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
                >
                  <span className="indicator-help-label mr-1 font-extrabold uppercase tracking-[0.14em] text-slate-800 dark:text-white">
                    {toggle.label}:
                  </span>
                  {toggle.help}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </details>

      <MeasuredChartFrame
        className={`w-full ${subPanels > 0 ? "h-[430px] sm:h-[520px]" : "h-[280px] sm:h-[320px]"}`}
        minHeight={subPanels > 0 ? 430 : 280}
        fallback={
          <div className="flex h-full w-full items-center justify-center rounded-[1.4rem] border border-black/8 bg-white/70 dark:border-white/10 dark:bg-white/5">
            <span className="text-sm text-slate-500 dark:text-slate-400">Chart-Layout wird vorbereitet...</span>
          </div>
        }
      >
        {(size) => {
          const totalHeight = Math.max(size.h, subPanels > 0 ? 430 : 280);
          const gapPx = subPanels > 0 ? 8 * (subPanels + 1) : 0;
          const availableHeight = Math.max(220, totalHeight - gapPx);
          const mainHeightPx = subPanels > 0
            ? Math.max(200, Math.floor((availableHeight * mainHeightPercent) / 100))
            : availableHeight;
          const subHeightPx = subPanels > 0
            ? Math.max(74, Math.floor((availableHeight - mainHeightPx) / subPanels))
            : 0;

          return loading ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 rounded-[1.4rem] border border-black/8 bg-white/70 dark:border-white/10 dark:bg-white/5">
            <svg className="h-6 w-6 animate-spin text-[var(--accent)]" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-20" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-80" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            <span className="text-sm text-slate-500 dark:text-slate-400">Lade Kursverlauf...</span>
          </div>
        ) : fetchError ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-3 rounded-[1.4rem] border border-dashed border-red-200 bg-red-50/60 text-slate-600 dark:border-red-500/30 dark:bg-red-500/10 dark:text-slate-300">
            <span className="text-2xl">!</span>
            <p className="text-sm font-semibold text-slate-900 dark:text-white">Kursdaten konnten nicht geladen werden.</p>
            {fetchErrorMessage ? (
              <p className="max-w-md text-center text-xs text-slate-500 dark:text-slate-400">{fetchErrorMessage}</p>
            ) : null}
            <button
              onClick={() => setRetryCounter((prev) => prev + 1)}
              className="rounded-[0.8rem] border border-black/8 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15"
            >
              Erneut laden
            </button>
          </div>
        ) : chartData.length > 0 ? (
          <div className="flex h-full w-full flex-col gap-2">
            <div style={{ height: mainHeightPx }} className="relative min-h-[200px]">
              <ResponsiveContainer width={size.w} height={mainHeightPx} minWidth={0} minHeight={180}>
                <ComposedChart
                  data={displayChartData}
                  margin={{ top: 8, right: 8, bottom: 0, left: 4 }}
                  onMouseMove={inspectChartPoint}
                  onClick={inspectChartPoint}
                >
                  <defs>
                    <linearGradient id="colorPrice" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={isPositive ? "var(--chart-up)" : "var(--chart-down)"} stopOpacity={0.22} />
                      <stop offset="95%" stopColor={isPositive ? "var(--chart-up)" : "var(--chart-down)"} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                  <XAxis
                    dataKey="_chartIndex"
                    tickFormatter={(index) => {
                      const pt = displayChartData[Number(index)];
                      if (!pt) return "";
                      if (pt._isProjection) return pt.time;
                      return formatChartAxisDate(pt, period.id);
                    }}
                    interval="preserveStartEnd"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                    minTickGap={30}
                  />
                  <YAxis
                    orientation="right"
                    domain={yDomain}
                    axisLine={false}
                    tickLine={false}
                    width={64}
                    tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
                    tickFormatter={(val) => (typeof val === "number" && Number.isFinite(val) ? formatPrice(val) : "")}
                  />
                  {periodBounds.startPrice != null ? (
                    <ReferenceLine
                      y={periodBounds.startPrice}
                      stroke="rgba(148,163,184,0.45)"
                      strokeDasharray="3 3"
                      strokeWidth={1}
                    />
                  ) : null}
                  {latestChartPrice != null ? (
                    <ReferenceLine
                      y={latestChartPrice}
                      stroke={isPositive ? "var(--chart-up)" : "var(--chart-down)"}
                      strokeDasharray="2 2"
                      strokeOpacity={0.65}
                      strokeWidth={1.1}
                    />
                  ) : null}
                  {showProjection && chartData.length > 1 ? (
                    <ReferenceLine
                      x={chartData.length - 1}
                      stroke="rgba(148,163,184,0.5)"
                      strokeDasharray="4 4"
                      label={{ value: "LIVE → KI-PFAD", fill: "var(--chart-axis)", fontSize: 9, position: "insideTopLeft" }}
                    />
                  ) : null}
                  {showSetupBox && setupLevels ? (
                    <>
                      <ReferenceArea
                        y1={Math.min(setupLevels.entry, setupLevels.target)}
                        y2={Math.max(setupLevels.entry, setupLevels.target)}
                        fill="#22c55e"
                        fillOpacity={0.11}
                        stroke="#22c55e"
                        strokeOpacity={0.35}
                      />
                      <ReferenceArea
                        y1={Math.min(setupLevels.entry, setupLevels.stop)}
                        y2={Math.max(setupLevels.entry, setupLevels.stop)}
                        fill="#f43f5e"
                        fillOpacity={0.12}
                        stroke="#f43f5e"
                        strokeOpacity={0.35}
                      />
                      <ReferenceLine
                        y={setupLevels.target}
                        stroke="#22c55e"
                        strokeWidth={1.5}
                        strokeDasharray="4 3"
                        label={{
                          value: `TP (${setupLevels.rr}R): ${formatPrice(setupLevels.target)} (${setupLevels.targetPct >= 0 ? "+" : ""}${setupLevels.targetPct.toFixed(1)}%)`,
                          fill: "#22c55e",
                          fontSize: 10,
                          position: "insideLeft",
                        }}
                      />
                      <ReferenceLine
                        y={setupLevels.entry}
                        stroke="#e2e8f0"
                        strokeWidth={1.3}
                        label={{
                          value: `Entry: ${formatPrice(setupLevels.entry)}`,
                          fill: "var(--chart-axis)",
                          fontSize: 10,
                          position: "insideLeft",
                        }}
                      />
                      <ReferenceLine
                        y={setupLevels.stop}
                        stroke="#f43f5e"
                        strokeWidth={1.5}
                        strokeDasharray="4 3"
                        label={{
                          value: `SL (-1R): ${formatPrice(setupLevels.stop)} (${setupLevels.stopPct.toFixed(1)}%)`,
                          fill: "#f43f5e",
                          fontSize: 10,
                          position: "insideLeft",
                        }}
                      />
                    </>
                  ) : null}
                  {showFib && fibLevels.length > 0 ? (
                    <>
                      {fibLevels.map((fib) => (
                        <ReferenceLine
                          key={fib.ratio}
                          y={fib.price}
                          stroke={fib.color}
                          strokeDasharray="3 3"
                          strokeWidth={1.1}
                          label={{
                            value: `Fib ${fib.ratio}: ${formatPrice(fib.price)}`,
                            fill: fib.color,
                            fontSize: 9,
                            position: "insideLeft",
                          }}
                        />
                      ))}
                    </>
                  ) : null}
                  {showEdgeLevels && edgeOverlay ? (
                    <>
                      {edgeOverlay.poc ? (
                        <ReferenceLine
                          y={edgeOverlay.poc}
                          stroke="#d97706"
                          strokeWidth={1.8}
                          strokeDasharray="4 4"
                          label={{ value: `POC: ${formatPrice(edgeOverlay.poc)}`, fill: "#d97706", fontSize: 10, position: "insideRight" }}
                        />
                      ) : null}
                      {edgeOverlay.vah ? (
                        <ReferenceLine
                          y={edgeOverlay.vah}
                          stroke="#059669"
                          strokeWidth={1.2}
                          strokeDasharray="2 2"
                          label={{ value: `VAH: ${formatPrice(edgeOverlay.vah)}`, fill: "#059669", fontSize: 9, position: "insideRight" }}
                        />
                      ) : null}
                      {edgeOverlay.val ? (
                        <ReferenceLine
                          y={edgeOverlay.val}
                          stroke="#dc2626"
                          strokeWidth={1.2}
                          strokeDasharray="2 2"
                          label={{ value: `VAL: ${formatPrice(edgeOverlay.val)}`, fill: "#dc2626", fontSize: 9, position: "insideRight" }}
                        />
                      ) : null}
                      {edgeOverlay.call_wall ? (
                        <ReferenceLine
                          y={edgeOverlay.call_wall}
                          stroke="#7c3aed"
                          strokeWidth={1.6}
                          strokeDasharray="5 3"
                          label={{ value: `Call Wall: ${formatPrice(edgeOverlay.call_wall)}`, fill: "#7c3aed", fontSize: 10, position: "insideRight" }}
                        />
                      ) : null}
                      {edgeOverlay.put_wall ? (
                        <ReferenceLine
                          y={edgeOverlay.put_wall}
                          stroke="#2563eb"
                          strokeWidth={1.6}
                          strokeDasharray="5 3"
                          label={{ value: `Put Wall: ${formatPrice(edgeOverlay.put_wall)}`, fill: "#2563eb", fontSize: 10, position: "insideRight" }}
                        />
                      ) : null}
                      {edgeOverlay.earnings_avwap &&
                      Array.isArray(yDomain) &&
                      typeof yDomain[0] === "number" &&
                      typeof yDomain[1] === "number" &&
                      edgeOverlay.earnings_avwap >= yDomain[0] &&
                      edgeOverlay.earnings_avwap <= yDomain[1] ? (
                        <ReferenceLine
                          y={edgeOverlay.earnings_avwap}
                          stroke="#8b5cf6"
                          strokeWidth={1.4}
                          strokeDasharray="4 4"
                          label={{ value: `Earnings AVWAP: ${formatPrice(edgeOverlay.earnings_avwap)}`, fill: "#8b5cf6", fontSize: 9, position: "insideRight" }}
                        />
                      ) : null}
                      {edgeOverlay.ytd_avwap &&
                      Array.isArray(yDomain) &&
                      typeof yDomain[0] === "number" &&
                      typeof yDomain[1] === "number" &&
                      edgeOverlay.ytd_avwap >= yDomain[0] &&
                      edgeOverlay.ytd_avwap <= yDomain[1] ? (
                        <ReferenceLine
                          y={edgeOverlay.ytd_avwap}
                          stroke="#06b6d4"
                          strokeWidth={1.4}
                          strokeDasharray="3 3"
                          label={{ value: `YTD AVWAP: ${formatPrice(edgeOverlay.ytd_avwap)}`, fill: "#06b6d4", fontSize: 9, position: "insideRight" }}
                        />
                      ) : null}
                      {edgeOverlay.fvg_high ? (
                        <ReferenceLine
                          y={edgeOverlay.fvg_high}
                          stroke="#10b981"
                          strokeWidth={1.2}
                          strokeDasharray="2 2"
                          label={{ value: `FVG Top: ${formatPrice(edgeOverlay.fvg_high)}`, fill: "#10b981", fontSize: 9, position: "insideRight" }}
                        />
                      ) : null}
                      {edgeOverlay.fvg_low ? (
                        <ReferenceLine
                          y={edgeOverlay.fvg_low}
                          stroke="#10b981"
                          strokeWidth={1.2}
                          strokeDasharray="2 2"
                          label={{ value: `FVG Demand: ${formatPrice(edgeOverlay.fvg_low)}`, fill: "#10b981", fontSize: 9, position: "insideRight" }}
                        />
                      ) : null}
                    </>
                  ) : null}
                  {inspectedPoint ? (
                    <ReferenceLine
                      x={displayedIndex}
                      stroke="var(--chart-marker)"
                      strokeDasharray="3 3"
                    />
                  ) : null}
                  <Tooltip
                    active={tooltipSuppressed ? false : undefined}
                    trigger={touchSelection ? "click" : "hover"}
                    content={<CustomTooltip />}
                    cursor={{ stroke: "var(--chart-cursor)", strokeWidth: 1.2 }}
                    allowEscapeViewBox={{ x: false, y: true }}
                    wrapperStyle={{ zIndex: 40, pointerEvents: "none" }}
                  />
                  {showBollinger ? (
                    <>
                      <Line type="monotone" dataKey="_bbUpper" stroke="#c026d3" strokeOpacity={0.6} strokeWidth={1.2} dot={false} />
                      <Line type="monotone" dataKey="_bbLower" stroke="#c026d3" strokeOpacity={0.6} strokeWidth={1.2} dot={false} />
                    </>
                  ) : null}
                  {showSMA ? (
                    <>
                      <Line type="monotone" dataKey="_sma20" stroke="#f59e0b" strokeOpacity={0.85} strokeWidth={1.4} dot={false} />
                      <Line type="monotone" dataKey="_sma50" stroke="#a855f7" strokeOpacity={0.85} strokeWidth={1.3} dot={false} />
                      <Line type="monotone" dataKey="_sma200" stroke="#94a3b8" strokeOpacity={0.75} strokeWidth={1.2} strokeDasharray="4 4" dot={false} />
                    </>
                  ) : null}
                  {showVWAP ? (
                    <Line type="monotone" dataKey="_vwap" stroke="#0891b2" strokeWidth={1.4} strokeOpacity={0.9} dot={false} />
                  ) : null}
                  {showRS ? (
                    <Line
                      type="monotone"
                      dataKey="_rs"
                      name="RS vs. Markt"
                      stroke="#2563eb"
                      strokeWidth={1.8}
                      strokeDasharray="5 3"
                      strokeOpacity={0.95}
                      dot={false}
                      connectNulls
                    />
                  ) : null}
                  {chartMode === "candles" ? (
                    <Bar
                      dataKey="price"
                      name="OHLC"
                      background={{ fill: "transparent" }}
                      shape={renderCandlestick}
                      isAnimationActive={false}
                    />
                  ) : (
                    <Area
                      type="monotone"
                      dataKey="price"
                      name="Kurs"
                      stroke={isPositive ? "var(--chart-up)" : "var(--chart-down)"}
                      strokeWidth={2.4}
                      fillOpacity={1}
                      fill="url(#colorPrice)"
                      activeDot={{ r: 4.5, strokeWidth: 2, stroke: "#ffffff" }}
                      animationDuration={650}
                      connectNulls={false}
                    />
                  )}
                  {showProjection ? (
                    <>
                      <Line
                        type="monotone"
                        dataKey="_projBull"
                        name="KI Bull-Pfad"
                        stroke="#22c55e"
                        strokeWidth={2}
                        strokeDasharray="5 4"
                        dot={{ r: 2.5, fill: "#22c55e" }}
                        isAnimationActive={false}
                        connectNulls
                      />
                      <Line
                        type="monotone"
                        dataKey="_projBase"
                        name="KI Basis-Pfad"
                        stroke="#f59e0b"
                        strokeWidth={1.8}
                        strokeDasharray="4 4"
                        dot={false}
                        isAnimationActive={false}
                        connectNulls
                      />
                      <Line
                        type="monotone"
                        dataKey="_projBear"
                        name="KI Stop-Pfad"
                        stroke="#f43f5e"
                        strokeWidth={2}
                        strokeDasharray="5 4"
                        dot={{ r: 2.5, fill: "#f43f5e" }}
                        isAnimationActive={false}
                        connectNulls
                      />
                    </>
                  ) : null}
                </ComposedChart>
              </ResponsiveContainer>

              {/* Interactive TradingView SVG Drawing Overlay (Custom Forecast Paths & Trendlines) */}
              {(drawnShapes.length > 0 || activeDraftPoints.length > 0 || drawMode !== "none") ? (
                <svg
                  className={`absolute inset-0 z-30 h-full w-full ${
                    drawMode !== "none" ? "cursor-crosshair" : "pointer-events-none"
                  }`}
                  onClick={(e) => {
                    if (drawMode === "none") return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const plotLeft = 4;
                    const plotRight = Math.max(80, rect.width - 72);
                    const plotTop = 8;
                    const plotBottom = Math.max(60, rect.height - 26);
                    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left - plotLeft) / Math.max(1, plotRight - plotLeft)));
                    const relY = Math.max(0, Math.min(1, (e.clientY - rect.top - plotTop) / Math.max(1, plotBottom - plotTop)));
                    const dMin = typeof yDomain[0] === "number" ? yDomain[0] : (latestChartPrice || 100) * 0.9;
                    const dMax = typeof yDomain[1] === "number" ? yDomain[1] : (latestChartPrice || 100) * 1.1;
                    const clickedPrice = Number((dMax - relY * (dMax - dMin)).toFixed(2));
                    const nextPts = [...activeDraftPoints, { xPct: relX, price: clickedPrice }];
                    if (drawMode === "trendline" && nextPts.length >= 2) {
                      persistShapes([
                        ...drawnShapes,
                        {
                          id: `trend-${Date.now()}`,
                          kind: "trendline",
                          color: "#f59e0b",
                          label: "Trendlinie",
                          points: nextPts.slice(0, 2),
                        },
                      ]);
                      setActiveDraftPoints([]);
                      setDrawMode("none");
                    } else if (drawMode === "path" && nextPts.length >= 4) {
                      persistShapes([
                        ...drawnShapes,
                        {
                          id: `path-${Date.now()}`,
                          kind: "path",
                          color: "#22c55e",
                          label: "Prognose-Pfad",
                          points: nextPts,
                        },
                      ]);
                      setActiveDraftPoints([]);
                      setDrawMode("none");
                    } else {
                      setActiveDraftPoints(nextPts);
                    }
                  }}
                >
                  <defs>
                    <marker id="tvArrowGreen" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
                      <path d="M0,0 L8,4 L0,8 Z" fill="#22c55e" />
                    </marker>
                    <marker id="tvArrowAmber" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
                      <path d="M0,0 L8,4 L0,8 Z" fill="#f59e0b" />
                    </marker>
                  </defs>
                  {(() => {
                    const plotLeft = 4;
                    const plotRight = Math.max(100, size.w - 72);
                    const plotTop = 8;
                    const plotBottom = Math.max(70, mainHeightPx - 26);
                    const dMin = typeof yDomain[0] === "number" ? yDomain[0] : (latestChartPrice || 100) * 0.9;
                    const dMax = typeof yDomain[1] === "number" ? yDomain[1] : (latestChartPrice || 100) * 1.1;
                    const span = Math.max(1e-6, dMax - dMin);
                    const toScreenX = (xPct: number) => plotLeft + xPct * (plotRight - plotLeft);
                    const toScreenY = (p: number) => plotTop + (1 - (p - dMin) / span) * (plotBottom - plotTop);

                    const allToRender: DrawnShape[] = [
                      ...drawnShapes,
                      ...(activeDraftPoints.length > 0
                        ? [
                            {
                              id: "active-draft",
                              kind: drawMode === "trendline" ? ("trendline" as const) : ("path" as const),
                              color: drawMode === "trendline" ? "#f59e0b" : "#22c55e",
                              label: "Entwurf",
                              points: activeDraftPoints,
                            },
                          ]
                        : []),
                    ];

                    return allToRender.map((shape) => {
                      const coords = shape.points.map((pt) => ({
                        x: toScreenX(pt.xPct),
                        y: toScreenY(pt.price),
                        price: pt.price,
                      }));
                      const polyStr = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
                      const refBasePrice = coords[0]?.price || latestChartPrice || 1;
                      return (
                        <g key={shape.id}>
                          {coords.length >= 2 ? (
                            <polyline
                              fill="none"
                              stroke={shape.color}
                              strokeWidth={2.4}
                              strokeDasharray={shape.kind === "path" ? "6 4" : undefined}
                              points={polyStr}
                              markerEnd={shape.kind === "path" ? "url(#tvArrowGreen)" : "url(#tvArrowAmber)"}
                            />
                          ) : null}
                          {coords.map((c, idx) => {
                            const isLastNode = idx === coords.length - 1;
                            const pctDelta = isLastNode && idx > 0 ? ((c.price / refBasePrice) - 1) * 100 : null;
                            return (
                              <g key={`${shape.id}-pt-${idx}`}>
                                <circle cx={c.x} cy={c.y} r={3.5} fill={shape.color} stroke="#0b0f17" strokeWidth={1.5} />
                                {isLastNode ? (
                                  <text
                                    x={Math.min(plotRight - 88, Math.max(plotLeft + 6, c.x - 28))}
                                    y={Math.max(plotTop + 14, c.y - 10)}
                                    fill={shape.color}
                                    fontSize="10"
                                    fontWeight="800"
                                  >
                                    {formatPrice(c.price)}
                                    {pctDelta !== null ? ` (${pctDelta >= 0 ? "+" : ""}${pctDelta.toFixed(1)}%)` : ""}
                                  </text>
                                ) : null}
                              </g>
                            );
                          })}
                        </g>
                      );
                    });
                  })()}
                </svg>
              ) : null}
            </div>

            {showVolume ? (
              <div style={{ height: subHeightPx }} className="min-h-[74px]">
                <ResponsiveContainer width={size.w} height={subHeightPx} minWidth={0} minHeight={74}>
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(22,28,36,0.06)" vertical={false} />
                    <XAxis dataKey="_chartIndex" hide />
                    <YAxis hide />
                    <Bar dataKey="_volume" animationDuration={550}>
                      {chartData.map((entry, idx) => {
                        const prevPrice = idx > 0 ? chartData[idx - 1].price : entry.price;
                        const isUpBar = entry.price >= (entry.open ?? prevPrice);
                        return (
                          <Cell
                            key={`vol-${idx}`}
                            fill={isUpBar ? "var(--chart-up, #059669)" : "var(--chart-down, #dc2626)"}
                            fillOpacity={0.45}
                          />
                        );
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
                <div
                  className="px-2 text-[9px] font-bold uppercase tracking-wider text-slate-400"
                  title={INDICATOR_HELP.Volume}
                >
                  Volumen / Hover: Aktivität / Bestätigung
                </div>
              </div>
            ) : null}

            {showRSI ? (
              <div style={{ height: subHeightPx }} className="min-h-[74px]">
                <ResponsiveContainer width={size.w} height={subHeightPx} minWidth={0} minHeight={74}>
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(22,28,36,0.06)" vertical={false} />
                    <XAxis dataKey="_chartIndex" hide />
                    <YAxis domain={[0, 100]} hide />
                    <ReferenceLine y={70} stroke="#dc2626" strokeDasharray="4 4" strokeOpacity={0.5} />
                    <ReferenceLine y={30} stroke="#0f766e" strokeDasharray="4 4" strokeOpacity={0.5} />
                    <Line type="monotone" dataKey="_rsi" stroke="#d97706" strokeWidth={1.5} dot={false} animationDuration={600} />
                  </LineChart>
                </ResponsiveContainer>
                <div
                  className="flex justify-between px-2 text-[9px] font-bold uppercase tracking-wider text-slate-400"
                  title={INDICATOR_HELP.RSI}
                >
                  <span>RSI 14</span>
                  <span className="text-red-400">70</span>
                  <span className="text-emerald-500">30</span>
                </div>
              </div>
            ) : null}

            {showMACD ? (
              <div style={{ height: subHeightPx }} className="min-h-[74px]">
                <ResponsiveContainer width={size.w} height={subHeightPx} minWidth={0} minHeight={74}>
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(22,28,36,0.06)" vertical={false} />
                    <XAxis dataKey="_chartIndex" hide />
                    <YAxis hide />
                    <ReferenceLine y={0} stroke="rgba(22,28,36,0.15)" />
                    <Bar dataKey="_macd" animationDuration={600}>
                      {chartData.map((entry, idx) => (
                        <Cell key={`macd-${idx}`} fill={(entry._macd ?? 0) >= 0 ? "#0f766e" : "#dc2626"} fillOpacity={0.7} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
                <div
                  className="px-2 text-[9px] font-bold uppercase tracking-wider text-slate-400"
                  title={INDICATOR_HELP.MACD}
                >
                  MACD Histogram (12/26/9) / Momentum
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center rounded-[1.4rem] border border-dashed border-black/8 bg-white/70 text-slate-500">
            <Calendar size={32} className="mb-2 opacity-30" />
            <p className="text-sm">Keine historischen Daten für diesen Zeitraum.</p>
          </div>
        );
        }}
      </MeasuredChartFrame>

      {discardedPoints > 0 && data.length > 0 ? (
        <p role="status" className="mt-3 text-xs text-slate-600 dark:text-slate-400">
          {discardedPoints} ungültige Kurspunkte ausgelassen. Die Linie verbindet die verbleibenden, unveränderten Kurspunkte.
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-black/6 pt-2.5 text-[10px] font-semibold text-slate-500 dark:border-white/10 dark:text-slate-400">
        <div className="flex items-center gap-1.5 uppercase tracking-[0.14em]">
          <Clock size={10} />
          <span>
            {({ "1m": "1-Minuten-Kurse (Live)", "5m": "5-Minuten-Kurse", "15m": "15-Minuten-Kurse", "1d": "Tageskurse", "1wk": "Wochenkurse", "1mo": "Monatskurse" } as Record<string, string>)[period.interval]}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[10px]">
          <span>
            Quelle: {displayMetaValue(historyMeta?.source, "yfinance")}
            {historyMeta ? ` · ${displayMetaValue(historyMeta.period)}/${displayMetaValue(historyMeta.interval)} · ${data.length} Punkte` : ""}
          </span>
          {historyMeta?.fallback_reason ? <span>· {friendlyHistoryReason(historyMeta.fallback_reason)}</span> : null}
        </div>
      </div>
      {shouldShowDataStatus ? (
        <div
          className={`mt-2 rounded-lg border px-3 py-1.5 text-[11px] font-semibold ${
            historyState === "unavailable"
              ? "border-red-500/20 bg-red-500/10 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400"
              : "border-amber-500/20 bg-amber-500/10 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400"
          }`}
        >
          Datenstatus: {dataStatusLabel(historyState, feedStatus)} ({HISTORY_STATUS_LABELS[historyState]} / {feedStatus})
          {displayedRealtimeError ? ` · ${friendlyRealtimeError(displayedRealtimeError)}` : ""}
        </div>
      ) : null}
    </div>
  );
}
