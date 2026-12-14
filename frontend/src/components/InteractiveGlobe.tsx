import React, { useEffect, useMemo, useRef, useState } from "react";
import { geoGraticule10, geoInterpolate, geoOrthographic, geoPath, geoContains } from "d3-geo";
import { feature } from "topojson-client";
import worldAtlas from "world-atlas/countries-110m.json";
import { useTheme } from "../context/ThemeContext";

export type GlobeTone = "red" | "amber" | "blue" | "green" | "slate";

export interface GlobeRegionPin {
  label: string;
  displayLabel: string;
  flag: string;
  avgChange: string;
  assetTicker: string;
  tone: "positive" | "negative" | "neutral";
  coords: [number, number]; // [lon, lat]
  active: boolean;
}

export interface GlobeEventPin {
  id: string;
  title: string;
  region: string;
  icon: string;
  tone: GlobeTone;
  coords: [number, number]; // [lon, lat]
  active: boolean;
}

export interface GlobeCountryBrief {
  headline: string;
  category: string;
  tone: GlobeTone;
  detail?: string;
  assets?: string[];
  isRegionalFallback?: boolean;
}

interface InteractiveGlobeProps {
  selectedRegion: string;
  countryHighlights: Map<string, GlobeTone> | Record<string, GlobeTone>;
  countryBriefs?: Record<string, GlobeCountryBrief>;
  regionPins: GlobeRegionPin[];
  eventPins: GlobeEventPin[];
  showRegionPins?: boolean;
  showEventPins?: boolean;
  zoom?: number;
  onZoomChange?: (nextZoom: number) => void;
  onSelectRegion: (regionLabel: string) => void;
  onSelectEvent?: (eventId: string) => void;
}

// ISO-2 (used by WorldMarketMap highlights) -> ISO-3166 numeric IDs (used by world-atlas)
const ISO2_TO_NUMERIC: Record<string, string> = {
  us: "840", ca: "124", mx: "484", br: "076", ar: "032", cl: "152", co: "170",
  de: "276", fr: "250", gb: "826", uk: "826", it: "380", es: "724", nl: "528",
  be: "056", ch: "756", at: "040", se: "752", no: "578", dk: "208", fi: "246",
  pl: "616", cz: "203", pt: "620", ie: "372", gr: "300", hu: "348", ro: "642",
  ua: "804", ru: "643", tr: "792",
  cn: "156", jp: "392", kr: "410", tw: "158", hk: "344", in: "356", id: "360",
  au: "036", nz: "554", sg: "702", th: "764", vn: "704", my: "458", ph: "608",
  sa: "682", ae: "784", il: "376", ir: "364", iq: "368", qa: "634", kw: "414",
  eg: "818", za: "710", ng: "566", ma: "504",
};

const NUMERIC_TO_ISO2: Record<string, string> = Object.fromEntries(
  Object.entries(ISO2_TO_NUMERIC).map(([iso, num]) => [num, iso]),
);

const REGION_DISPLAY_DE: Record<string, string> = {
  USA: "USA / Nordamerika",
  Europe: "Europa",
  Asia: "Asien-Pazifik",
  "Middle East": "Naher Osten",
};

// Region focus camera targets: [lon, lat] (rotation is [-lon, -lat])
const REGION_CAMERA: Record<string, [number, number]> = {
  USA: [-96, 38],
  Europe: [12, 49],
  Europa: [12, 49],
  Asia: [108, 30],
  Asien: [108, 30],
  "Middle East": [46, 26],
  "Naher Osten": [46, 26],
  Commodities: [35, 22],
  Rohstoffe: [35, 22],
  Global: [10, 22],
};

// Numeric country ID -> broad region label for clicking directly on a country
const NUMERIC_TO_REGION: Record<string, string> = {
  "840": "USA", "124": "USA", "484": "USA",
  "276": "Europe", "250": "Europe", "826": "Europe", "380": "Europe", "724": "Europe",
  "528": "Europe", "056": "Europe", "756": "Europe", "040": "Europe", "752": "Europe",
  "578": "Europe", "208": "Europe", "246": "Europe", "616": "Europe", "203": "Europe",
  "620": "Europe", "372": "Europe", "300": "Europe", "804": "Europe",
  "156": "Asia", "392": "Asia", "410": "Asia", "158": "Asia", "356": "Asia",
  "036": "Asia", "360": "Asia", "704": "Asia", "764": "Asia", "458": "Asia",
  "682": "Middle East", "784": "Middle East", "376": "Middle East", "364": "Middle East",
  "368": "Middle East", "634": "Middle East", "792": "Middle East", "818": "Middle East",
};

// Major global financial market corridors (Great-Circle arcs)
const MARKET_ARCS: Array<[[number, number], [number, number]]> = [
  [[-74.0, 40.7], [8.7, 50.1]],   // New York <-> Frankfurt
  [[-74.0, 40.7], [-0.1, 51.5]],  // New York <-> London
  [[8.7, 50.1], [55.3, 25.2]],    // Frankfurt <-> Dubai
  [[55.3, 25.2], [139.7, 35.7]],  // Dubai <-> Tokyo
  [[139.7, 35.7], [121.5, 31.2]], // Tokyo <-> Shanghai
  [[8.7, 50.1], [139.7, 35.7]],   // Frankfurt <-> Tokyo
];

interface ExchangeHub {
  code: string;
  city: string;
  tz: string;
  openMin: number;
  closeMin: number;
  coords: [number, number];
  region: string;
}

const EXCHANGE_HUBS: ExchangeHub[] = [
  { code: "NYSE", city: "New York", tz: "America/New_York", openMin: 9 * 60 + 30, closeMin: 16 * 60, coords: [-74.0, 40.7], region: "USA" },
  { code: "LSE", city: "London", tz: "Europe/London", openMin: 8 * 60, closeMin: 16 * 60 + 30, coords: [-0.1, 51.5], region: "Europe" },
  { code: "XETRA", city: "Frankfurt", tz: "Europe/Berlin", openMin: 9 * 60, closeMin: 17 * 60 + 30, coords: [8.7, 50.1], region: "Europe" },
  { code: "TSE", city: "Tokio", tz: "Asia/Tokyo", openMin: 9 * 60, closeMin: 15 * 60, coords: [139.7, 35.7], region: "Asia" },
];

function isExchangeOpenNow(hub: ExchangeHub, now: Date): boolean {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: hub.tz,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const weekday = parts.find((p) => p.type === "weekday")?.value || "";
    if (weekday === "Sat" || weekday === "Sun") return false;
    const hour = Number(parts.find((p) => p.type === "hour")?.value || 0);
    const minute = Number(parts.find((p) => p.type === "minute")?.value || 0);
    const mins = hour * 60 + minute;
    return mins >= hub.openMin && mins < hub.closeMin;
  } catch {
    return false;
  }
}

function getToneFill(tone: GlobeTone, isHud: boolean, isDark: boolean): { fill: string; stroke: string } {
  if (tone === "red") {
    return isHud
      ? { fill: "rgba(251, 113, 133, 0.42)", stroke: "rgba(253, 164, 175, 0.85)" }
      : isDark
        ? { fill: "rgba(244, 63, 94, 0.38)", stroke: "rgba(251, 113, 133, 0.8)" }
        : { fill: "rgba(225, 29, 72, 0.34)", stroke: "rgba(190, 18, 60, 0.78)" };
  }
  if (tone === "amber") {
    return isHud
      ? { fill: "rgba(251, 191, 36, 0.36)", stroke: "rgba(253, 224, 71, 0.82)" }
      : isDark
        ? { fill: "rgba(245, 158, 11, 0.36)", stroke: "rgba(251, 191, 36, 0.78)" }
        : { fill: "rgba(217, 119, 6, 0.32)", stroke: "rgba(180, 83, 9, 0.75)" };
  }
  if (tone === "green") {
    return isHud
      ? { fill: "rgba(45, 212, 191, 0.38)", stroke: "rgba(94, 234, 212, 0.85)" }
      : isDark
        ? { fill: "rgba(16, 185, 129, 0.36)", stroke: "rgba(52, 211, 153, 0.8)" }
        : { fill: "rgba(5, 150, 105, 0.32)", stroke: "rgba(4, 120, 87, 0.78)" };
  }
  if (tone === "blue") {
    return isHud
      ? { fill: "rgba(34, 211, 238, 0.38)", stroke: "rgba(103, 232, 249, 0.9)" }
      : isDark
        ? { fill: "rgba(56, 189, 248, 0.34)", stroke: "rgba(125, 211, 252, 0.8)" }
        : { fill: "rgba(37, 99, 235, 0.28)", stroke: "rgba(29, 78, 216, 0.75)" };
  }
  return isHud
    ? { fill: "rgba(148, 163, 184, 0.26)", stroke: "rgba(148, 163, 184, 0.55)" }
    : isDark
      ? { fill: "rgba(148, 163, 184, 0.24)", stroke: "rgba(148, 163, 184, 0.5)" }
      : { fill: "rgba(100, 116, 139, 0.24)", stroke: "rgba(71, 85, 105, 0.55)" };
}

function isPointVisible(lonLat: [number, number], rotation: [number, number, number]): boolean {
  const [lon, lat] = lonLat;
  const centerLon = -rotation[0];
  const centerLat = -rotation[1];
  const rad = Math.PI / 180;
  const cosAngle =
    Math.sin(lat * rad) * Math.sin(centerLat * rad) +
    Math.cos(lat * rad) * Math.cos(centerLat * rad) * Math.cos((lon - centerLon) * rad);
  return cosAngle > 0.08;
}

export default function InteractiveGlobe({
  selectedRegion,
  countryHighlights,
  countryBriefs = {},
  regionPins,
  eventPins,
  showRegionPins = true,
  showEventPins = true,
  zoom = 1,
  onZoomChange,
  onSelectRegion,
  onSelectEvent,
}: InteractiveGlobeProps) {
  const { theme } = useTheme();
  const isHud = theme === "terminal-hud";
  const isDark = theme === "dark" || isHud;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 720, height: 420 });
  const [autoRotate, setAutoRotate] = useState<boolean>(true);
  const [hoveredCountry, setHoveredCountry] = useState<{
    id: string;
    iso2?: string;
    region?: string;
    name: string;
    x: number;
    y: number;
  } | null>(null);
  const [projectedPins, setProjectedPins] = useState<{
    regions: Array<GlobeRegionPin & { x: number; y: number }>;
    events: Array<GlobeEventPin & { x: number; y: number }>;
  }>({ regions: [], events: [] });

  // Mutable animation state (no React re-render per frame!)
  const rotationRef = useRef<[number, number, number]>([-12, -46, 0]);
  const targetRotationRef = useRef<[number, number, number] | null>(null);
  const draggingRef = useRef<{ active: boolean; lastX: number; lastY: number; moved: boolean }>({
    active: false,
    lastX: 0,
    lastY: 0,
    moved: false,
  });
  const hoveredIdRef = useRef<string | null>(null);

  // Parse TopoJSON countries once
  const countries = useMemo(() => {
    const topo = worldAtlas as any;
    const geo = feature(topo, topo.objects.countries) as any;
    return (geo.features || []) as Array<{ id?: string | number; properties?: { name?: string }; geometry: any }>;
  }, []);

  const graticule = useMemo(() => geoGraticule10(), []);

  // Compute live open/closed exchange hub status (refreshes every 60s)
  const [exchangeNow, setExchangeNow] = useState<Date>(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setExchangeNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const exchangeStatuses = useMemo(
    () => EXCHANGE_HUBS.map((hub) => ({ ...hub, isOpen: isExchangeOpenNow(hub, exchangeNow) })),
    [exchangeNow],
  );

  // Build numeric highlight lookup
  const numericHighlights = useMemo(() => {
    const map: Record<string, GlobeTone> = {};
    const entries =
      countryHighlights instanceof Map
        ? Array.from(countryHighlights.entries())
        : Object.entries(countryHighlights || {});
    for (const [iso2, tone] of entries) {
      const num = ISO2_TO_NUMERIC[iso2.toLowerCase()];
      if (num) map[num] = tone;
    }
    return map;
  }, [countryHighlights]);

  // Smooth fly-to whenever selectedRegion changes
  useEffect(() => {
    const target = REGION_CAMERA[selectedRegion];
    if (target) {
      targetRotationRef.current = [-target[0], -target[1], 0];
    }
  }, [selectedRegion]);

  // Observe container dimensions
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Main 60fps render loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let pinSyncCounter = 0;

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const rot = rotationRef.current;

      // Smooth fly-to animation
      if (targetRotationRef.current && !draggingRef.current.active) {
        const [tx, ty] = targetRotationRef.current;
        // Shortest longitude angular delta
        let dx = ((tx - rot[0] + 540) % 360) - 180;
        let dy = ty - rot[1];
        const ease = 1 - Math.pow(0.0018, dt);
        rot[0] += dx * ease;
        rot[1] += dy * ease;
        if (Math.abs(dx) < 0.15 && Math.abs(dy) < 0.15) {
          rot[0] = tx;
          rot[1] = ty;
          targetRotationRef.current = null;
        }
      } else if (autoRotate && !draggingRef.current.active && !hoveredIdRef.current) {
        // Gentle ambient spin
        rot[0] = (rot[0] - dt * 3.2) % 360;
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = size.width;
        const h = size.height;
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.clearRect(0, 0, w, h);

          const baseRadius = Math.min(w, h) * 0.43;
          const radius = baseRadius * Math.max(0.75, Math.min(2.8, zoom));
          const cx = w * 0.5;
          const cy = h * 0.5;

          const projection = geoOrthographic()
            .scale(radius)
            .translate([cx, cy])
            .rotate(rot)
            .clipAngle(90);

          const path = geoPath(projection, ctx);

          // 1. Subtle outer atmospheric halo
          const haloGrad = ctx.createRadialGradient(cx, cy, radius * 0.92, cx, cy, radius * 1.14);
          if (isHud) {
            haloGrad.addColorStop(0, "rgba(34, 211, 238, 0.16)");
            haloGrad.addColorStop(0.55, "rgba(34, 211, 238, 0.05)");
            haloGrad.addColorStop(1, "rgba(34, 211, 238, 0)");
          } else if (isDark) {
            haloGrad.addColorStop(0, "rgba(148, 163, 184, 0.12)");
            haloGrad.addColorStop(0.6, "rgba(148, 163, 184, 0.03)");
            haloGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
          } else {
            haloGrad.addColorStop(0, "rgba(15, 23, 42, 0.08)");
            haloGrad.addColorStop(0.6, "rgba(15, 23, 42, 0.02)");
            haloGrad.addColorStop(1, "rgba(15, 23, 42, 0)");
          }
          ctx.beginPath();
          ctx.arc(cx, cy, radius * 1.14, 0, Math.PI * 2);
          ctx.fillStyle = haloGrad;
          ctx.fill();

          // 2. 3D Ocean sphere with directional lighting gradient
          const oceanGrad = ctx.createRadialGradient(
            cx - radius * 0.32,
            cy - radius * 0.32,
            radius * 0.08,
            cx,
            cy,
            radius,
          );
          if (isHud) {
            oceanGrad.addColorStop(0, "#0c2238");
            oceanGrad.addColorStop(0.6, "#071322");
            oceanGrad.addColorStop(1, "#030811");
          } else if (isDark) {
            oceanGrad.addColorStop(0, "#1c2028");
            oceanGrad.addColorStop(0.6, "#12151b");
            oceanGrad.addColorStop(1, "#090b0f");
          } else {
            oceanGrad.addColorStop(0, "#f8fafc");
            oceanGrad.addColorStop(0.65, "#e8eef5");
            oceanGrad.addColorStop(1, "#d5dfe9");
          }
          ctx.beginPath();
          path({ type: "Sphere" });
          ctx.fillStyle = oceanGrad;
          ctx.fill();

          // 3. Fine Graticule (lat/lon grid)
          ctx.beginPath();
          path(graticule);
          ctx.strokeStyle = isHud
            ? "rgba(34, 211, 238, 0.09)"
            : isDark
              ? "rgba(255, 255, 255, 0.05)"
              : "rgba(15, 23, 42, 0.06)";
          ctx.lineWidth = 0.65;
          ctx.stroke();

          // 4. Countries (base fill + macro highlights + hover)
          for (const country of countries) {
            const cid = String(country.id ?? "").padStart(3, "0");
            const highlightTone = numericHighlights[cid];
            const isHovered = hoveredIdRef.current === cid;

            ctx.beginPath();
            path(country as any);

            if (highlightTone) {
              const colors = getToneFill(highlightTone, isHud, isDark);
              ctx.fillStyle = colors.fill;
              ctx.strokeStyle = isHovered ? "#ffffff" : colors.stroke;
              ctx.lineWidth = isHovered ? 1.4 : 0.9;
            } else {
              ctx.fillStyle = isHovered
                ? isHud
                  ? "rgba(34, 211, 238, 0.24)"
                  : isDark
                    ? "rgba(255, 255, 255, 0.18)"
                    : "rgba(15, 23, 42, 0.16)"
                : isHud
                  ? "rgba(17, 42, 66, 0.85)"
                  : isDark
                    ? "#232730"
                    : "#cbd5e1";
              ctx.strokeStyle = isHud
                ? "rgba(34, 211, 238, 0.28)"
                : isDark
                  ? "rgba(255, 255, 255, 0.10)"
                  : "rgba(255, 255, 255, 0.85)";
              ctx.lineWidth = isHovered ? 1.2 : 0.6;
            }
            ctx.fill();
            ctx.stroke();
          }

          // 5. Great-Circle Financial Hub Arcs
          ctx.save();
          ctx.setLineDash([3, 3]);
          ctx.lineWidth = 1;
          ctx.strokeStyle = isHud
            ? "rgba(34, 211, 238, 0.38)"
            : isDark
              ? "rgba(148, 163, 184, 0.24)"
              : "rgba(15, 23, 42, 0.20)";
          for (const [start, end] of MARKET_ARCS) {
            const interp = geoInterpolate(start, end);
            const coords: Array<[number, number]> = [];
            for (let i = 0; i <= 24; i++) {
              coords.push(interp(i / 24));
            }
            ctx.beginPath();
            path({ type: "LineString", coordinates: coords } as any);
            ctx.stroke();
          }
          ctx.restore();

          // 5b. Live Financial Exchange Hub Dots directly on the 3D sphere
          for (const hub of exchangeStatuses) {
            if (!isPointVisible(hub.coords, rot)) continue;
            const pt = projection(hub.coords);
            if (!pt) continue;
            if (hub.isOpen) {
              ctx.beginPath();
              ctx.arc(pt[0], pt[1], 6.5, 0, Math.PI * 2);
              ctx.fillStyle = "rgba(16, 185, 129, 0.24)";
              ctx.fill();
            }
            ctx.beginPath();
            ctx.arc(pt[0], pt[1], 3, 0, Math.PI * 2);
            ctx.fillStyle = hub.isOpen ? "#10b981" : isHud ? "#64748b" : "#94a3b8";
            ctx.fill();
            ctx.strokeStyle = isDark ? "#050a12" : "#ffffff";
            ctx.lineWidth = 1;
            ctx.stroke();
          }

          // 6. Crisp Sphere Rim Border
          ctx.beginPath();
          path({ type: "Sphere" });
          ctx.strokeStyle = isHud
            ? "rgba(34, 211, 238, 0.42)"
            : isDark
              ? "rgba(255, 255, 255, 0.14)"
              : "rgba(15, 23, 42, 0.15)";
          ctx.lineWidth = 1.2;
          ctx.stroke();

          ctx.restore();

          // Sync projected HTML pins every 2 frames (~30fps for DOM overlay, zero jank)
          pinSyncCounter = (pinSyncCounter + 1) % 2;
          if (pinSyncCounter === 0) {
            const nextRegions: Array<GlobeRegionPin & { x: number; y: number }> = [];
            if (showRegionPins) {
              for (const pin of regionPins) {
                if (!isPointVisible(pin.coords, rot)) continue;
                const pt = projection(pin.coords);
                if (pt && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
                  nextRegions.push({ ...pin, x: pt[0], y: pt[1] });
                }
              }
            }
            const nextEvents: Array<GlobeEventPin & { x: number; y: number }> = [];
            if (showEventPins) {
              for (const pin of eventPins) {
                if (!isPointVisible(pin.coords, rot)) continue;
                const pt = projection(pin.coords);
                if (pt && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
                  nextEvents.push({ ...pin, x: pt[0], y: pt[1] });
                }
              }
            }
            setProjectedPins({ regions: nextRegions, events: nextEvents });
          }
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [size, zoom, isHud, isDark, autoRotate, countries, graticule, numericHighlights, exchangeStatuses, regionPins, eventPins, showRegionPins, showEventPins]);

  // Helper to get current projection for hit testing
  const getCurrentProjection = () => {
    const w = size.width;
    const h = size.height;
    const radius = Math.min(w, h) * 0.43 * Math.max(0.75, Math.min(2.8, zoom));
    return geoOrthographic()
      .scale(radius)
      .translate([w * 0.5, h * 0.5])
      .rotate(rotationRef.current)
      .clipAngle(90);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    targetRotationRef.current = null;
    draggingRef.current = { active: true, lastX: e.clientX, lastY: e.clientY, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (draggingRef.current.active) {
      const dx = e.clientX - draggingRef.current.lastX;
      const dy = e.clientY - draggingRef.current.lastY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) draggingRef.current.moved = true;
      draggingRef.current.lastX = e.clientX;
      draggingRef.current.lastY = e.clientY;
      const sensitivity = 0.34 / Math.max(0.8, zoom);
      rotationRef.current = [
        rotationRef.current[0] + dx * sensitivity,
        Math.max(-62, Math.min(62, rotationRef.current[1] - dy * sensitivity)),
        0,
      ];
      return;
    }

    // Hover hit-test country
    const proj = getCurrentProjection();
    const lonLat = proj.invert?.([x, y]);
    if (!lonLat) {
      hoveredIdRef.current = null;
      setHoveredCountry(null);
      return;
    }
    const hit = countries.find((c) => geoContains(c as any, lonLat));
    if (hit) {
      const cid = String(hit.id ?? "").padStart(3, "0");
      hoveredIdRef.current = cid;
      const iso2 = NUMERIC_TO_ISO2[cid];
      const region = NUMERIC_TO_REGION[cid];
      let displayName = hit.properties?.name || "Region";
      if (iso2 && typeof Intl !== "undefined" && typeof (Intl as any).DisplayNames === "function") {
        try {
          const dn = new (Intl as any).DisplayNames(["de"], { type: "region" });
          const localized = dn.of(iso2.toUpperCase());
          if (localized) displayName = localized;
        } catch {
          // keep fallback name
        }
      }
      setHoveredCountry({ id: cid, iso2, region, name: displayName, x, y });
    } else {
      hoveredIdRef.current = null;
      setHoveredCountry(null);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasMoved = draggingRef.current.moved;
    draggingRef.current.active = false;
    if (!wasMoved) {
      const rect = e.currentTarget.getBoundingClientRect();
      const proj = getCurrentProjection();
      const lonLat = proj.invert?.([e.clientX - rect.left, e.clientY - rect.top]);
      if (lonLat) {
        const hit = countries.find((c) => geoContains(c as any, lonLat));
        if (hit) {
          const cid = String(hit.id ?? "").padStart(3, "0");
          const mappedRegion = NUMERIC_TO_REGION[cid];
          if (mappedRegion) {
            onSelectRegion(mappedRegion);
          }
        }
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!onZoomChange) return;
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY < 0 ? 0.16 : -0.16;
    onZoomChange(Number(Math.max(0.8, Math.min(2.6, zoom + delta)).toFixed(2)));
  };

  return (
    <div ref={containerRef} className="relative h-full w-full select-none overflow-hidden">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          draggingRef.current.active = false;
          hoveredIdRef.current = null;
          setHoveredCountry(null);
        }}
        onWheel={handleWheel}
        className="h-full w-full cursor-grab active:cursor-grabbing"
        aria-label="Interaktiver 3D-Weltmarkt-Globus"
      />

      {/* Live Global Exchange Status Strip (top center) */}
      <div className="absolute left-1/2 top-3 z-20 hidden -translate-x-1/2 items-center gap-2 rounded-full border border-black/10 bg-white/88 px-3 py-1 text-[9px] font-bold uppercase tracking-[0.12em] text-slate-700 backdrop-blur-sm dark:border-white/12 dark:bg-[#0c121c]/88 dark:text-slate-300 md:flex">
        {exchangeStatuses.map((hub) => (
          <button
            key={hub.code}
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onSelectRegion(hub.region)}
            title={`${hub.city} (${hub.code}): ${hub.isOpen ? "Geöffnet" : "Geschlossen"}`}
            className="inline-flex items-center gap-1 whitespace-nowrap transition hover:text-slate-950 dark:hover:text-white"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${hub.isOpen ? "bg-emerald-500" : "bg-slate-400/70 dark:bg-slate-600"}`} />
            <span>{hub.code}</span>
          </button>
        ))}
      </div>

      {/* Auto-rotation toggle pill (bottom center) */}
      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => setAutoRotate((prev) => !prev)}
        className="absolute bottom-4 left-1/2 z-30 -translate-x-1/2 rounded-full border border-black/10 bg-white/90 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-700 transition hover:bg-white dark:border-white/15 dark:bg-[#141820]/90 dark:text-slate-200 dark:hover:bg-[#1e2530]"
      >
        {autoRotate ? "Rotation: An" : "Rotation: Aus"}
      </button>

      {/* Country hover tooltip with live problem / news preview */}
      {hoveredCountry && !draggingRef.current.active ? (() => {
        const directBrief = hoveredCountry.iso2 ? countryBriefs[hoveredCountry.iso2] : undefined;
        const regionBrief = !directBrief && hoveredCountry.region ? countryBriefs[`region:${hoveredCountry.region}`] : undefined;
        const brief = directBrief || regionBrief;
        const clampedLeft = Math.max(150, Math.min(size.width - 150, hoveredCountry.x));
        const openBelow = hoveredCountry.y < 145;
        const badgeTone =
          brief?.tone === "red"
            ? "bg-rose-500/20 text-rose-300 border-rose-500/35"
            : brief?.tone === "amber"
              ? "bg-amber-500/20 text-amber-300 border-amber-500/35"
              : brief?.tone === "blue"
                ? "bg-sky-500/20 text-sky-300 border-sky-500/35"
                : brief?.tone === "green"
                  ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/35"
                  : "bg-slate-500/20 text-slate-300 border-slate-500/35";

        return (
          <div
            className={`pointer-events-none absolute z-40 w-72 -translate-x-1/2 rounded-xl border border-slate-700/80 bg-[#0b1220]/95 p-3 text-left text-white shadow-2xl backdrop-blur-md ${
              openBelow ? "mt-3" : "-translate-y-full -mt-3"
            }`}
            style={{
              left: clampedLeft,
              top: openBelow ? hoveredCountry.y + 8 : Math.max(12, hoveredCountry.y - 8),
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-black text-white">
                {hoveredCountry.name}
              </span>
              {brief ? (
                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider ${badgeTone}`}>
                  {brief.category}
                </span>
              ) : (
                <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-emerald-300">
                  Ruhig
                </span>
              )}
            </div>
            {brief ? (
              <>
                {brief.isRegionalFallback && hoveredCountry.region ? (
                  <div className="mt-1 text-[9px] font-bold uppercase tracking-wider text-slate-400">
                    Region {REGION_DISPLAY_DE[hoveredCountry.region] || hoveredCountry.region}
                  </div>
                ) : null}
                <div className="mt-1.5 line-clamp-3 text-[11px] font-semibold leading-snug text-slate-100">
                  {brief.headline}
                </div>
                {brief.detail ? (
                  <div className="mt-1 line-clamp-2 text-[10px] leading-snug text-slate-400">
                    {brief.detail}
                  </div>
                ) : null}
                {brief.assets && brief.assets.length > 0 ? (
                  <div className="mt-2 flex flex-wrap items-center gap-1">
                    <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Fokus:</span>
                    {brief.assets.slice(0, 4).map((asset) => (
                      <span
                        key={asset}
                        className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[9px] font-bold text-cyan-300"
                      >
                        {asset}
                      </span>
                    ))}
                  </div>
                ) : null}
              </>
            ) : (
              <div className="mt-1 text-[11px] text-slate-400">
                Keine akute Krisen- oder Marktmeldung für dieses Land im aktuellen Feed.
              </div>
            )}
          </div>
        );
      })() : null}

      {/* Projected 3D Region Pins */}
      {projectedPins.regions.map((pin) => (
        <button
          key={pin.label}
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => onSelectRegion(pin.label)}
          style={{ left: pin.x, top: pin.y }}
          className={`absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
            pin.active
              ? "border-cyan-400/70 bg-[#0b1726]/95 text-white shadow-md dark:border-cyan-400"
              : "border-black/10 bg-white/92 text-slate-900 hover:border-black/25 dark:border-white/15 dark:bg-[#12161e]/90 dark:text-white dark:hover:border-white/30"
          }`}
        >
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="text-[10px] font-extrabold uppercase tracking-[0.12em]">
              {pin.displayLabel}
            </span>
            <span
              className={`font-mono text-[10px] font-bold ${
                pin.tone === "positive"
                  ? "text-emerald-600 dark:text-emerald-400"
                  : pin.tone === "negative"
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-slate-500 dark:text-slate-300"
              }`}
            >
              {pin.avgChange}
            </span>
          </div>
          <div className="text-[9px] font-semibold text-slate-500 dark:text-slate-400">
            {pin.assetTicker}
          </div>
        </button>
      ))}

      {/* Projected 3D Macro Event Markers */}
      {projectedPins.events.map((pin) => {
        const dotColor =
          pin.tone === "red"
            ? "bg-rose-500"
            : pin.tone === "amber"
              ? "bg-amber-500"
              : pin.tone === "green"
                ? "bg-emerald-500"
                : pin.tone === "blue"
                  ? "bg-cyan-400"
                  : "bg-slate-400";
        return (
          <button
            key={pin.id}
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onSelectEvent?.(pin.id)}
            title={`${pin.icon}: ${pin.title}`}
            style={{ left: pin.x, top: pin.y }}
            className={`group absolute z-20 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.12em] transition ${
              pin.active
                ? "border-cyan-400 bg-[#0b1726]/95 text-white scale-110"
                : "border-black/15 bg-white/92 text-slate-800 hover:scale-105 dark:border-white/15 dark:bg-[#12161e]/92 dark:text-slate-100"
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${dotColor}`} />
            <span>{pin.icon}</span>
          </button>
        );
      })}
    </div>
  );
}
