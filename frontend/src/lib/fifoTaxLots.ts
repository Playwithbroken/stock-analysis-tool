export interface FifoTaxLot {
  id: string;
  shares: number;
  buyPriceUsd: number;
  purchaseDate: string; // YYYY-MM-DD
}

export interface ConsumedFifoSlice {
  lotId: string;
  purchaseDate: string;
  sharesConsumed: number;
  buyPriceUsd: number;
}

const STORAGE_KEY = "brokerfreund:fifoTaxLots_v1";

type LotStore = Record<string, FifoTaxLot[]>;

function lotKey(portfolioId: string, ticker: string): string {
  return `${portfolioId || "default"}::${String(ticker || "").trim().toUpperCase()}`;
}

function readStore(): LotStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(store: LotStore): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage errors
  }
}

export function sortLotsFifo(lots: FifoTaxLot[]): FifoTaxLot[] {
  return [...lots]
    .filter((l) => Number(l.shares) > 0.000001)
    .sort((a, b) => String(a.purchaseDate || "").localeCompare(String(b.purchaseDate || "")));
}

export function getOrSeedFifoLots(
  portfolioId: string,
  ticker: string,
  holdingShares: number,
  holdingBuyPriceUsd?: number | null,
  holdingPurchaseDate?: string | null,
): FifoTaxLot[] {
  const key = lotKey(portfolioId, ticker);
  const store = readStore();
  const existing = sortLotsFifo(store[key] || []);
  const targetShares = Math.max(0, Number(holdingShares) || 0);
  const fallbackPrice = Number(holdingBuyPriceUsd || 0);
  const fallbackDate = holdingPurchaseDate || new Date().toISOString().slice(0, 10);

  if (targetShares <= 0) return [];

  if (existing.length === 0) {
    const seeded: FifoTaxLot[] = [
      {
        id: `seed-${Date.now()}`,
        shares: targetShares,
        buyPriceUsd: fallbackPrice,
        purchaseDate: fallbackDate,
      },
    ];
    store[key] = seeded;
    writeStore(store);
    return seeded;
  }

  // Reconcile if total shares in portfolio exceeds tracked lots (e.g. external add/import)
  const sumLots = existing.reduce((s, l) => s + Number(l.shares || 0), 0);
  if (targetShares - sumLots > 0.0001) {
    const diff = Number((targetShares - sumLots).toFixed(6));
    const reconciled = sortLotsFifo([
      ...existing,
      {
        id: `add-${Date.now()}`,
        shares: diff,
        buyPriceUsd: fallbackPrice,
        purchaseDate: new Date().toISOString().slice(0, 10),
      },
    ]);
    store[key] = reconciled;
    writeStore(store);
    return reconciled;
  }

  return existing;
}

export function saveFifoLots(portfolioId: string, ticker: string, lots: FifoTaxLot[]): FifoTaxLot[] {
  const key = lotKey(portfolioId, ticker);
  const store = readStore();
  const cleaned = sortLotsFifo(lots);
  if (cleaned.length === 0) {
    delete store[key];
  } else {
    store[key] = cleaned;
  }
  writeStore(store);
  return cleaned;
}

export function addManualFifoLot(
  portfolioId: string,
  ticker: string,
  lot: Omit<FifoTaxLot, "id">,
): { lots: FifoTaxLot[]; totalShares: number; weightedAvgUsd: number } {
  const key = lotKey(portfolioId, ticker);
  const store = readStore();
  const current = sortLotsFifo(store[key] || []);
  const next = sortLotsFifo([
    ...current,
    {
      id: `lot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      shares: Math.max(0, Number(lot.shares) || 0),
      buyPriceUsd: Math.max(0, Number(lot.buyPriceUsd) || 0),
      purchaseDate: lot.purchaseDate || new Date().toISOString().slice(0, 10),
    },
  ]);
  store[key] = next;
  writeStore(store);
  const totalShares = Number(next.reduce((s, l) => s + l.shares, 0).toFixed(6));
  const totalCost = next.reduce((s, l) => s + l.shares * l.buyPriceUsd, 0);
  const weightedAvgUsd = totalShares > 0 ? totalCost / totalShares : 0;
  return { lots: next, totalShares, weightedAvgUsd };
}

export function previewFifoSale(
  lots: FifoTaxLot[],
  sellShares: number,
): {
  consumed: ConsumedFifoSlice[];
  remainingLots: FifoTaxLot[];
  fifoCostBasisUsd: number;
  fifoAvgBuyPriceUsd: number;
  remainingShares: number;
  remainingWeightedAvgUsd: number;
} {
  const sorted = sortLotsFifo(lots);
  let toSell = Math.max(0, Number(sellShares) || 0);
  const consumed: ConsumedFifoSlice[] = [];
  const remainingLots: FifoTaxLot[] = [];

  for (const lot of sorted) {
    if (toSell <= 0.000001) {
      remainingLots.push({ ...lot });
      continue;
    }
    const take = Math.min(lot.shares, toSell);
    consumed.push({
      lotId: lot.id,
      purchaseDate: lot.purchaseDate,
      sharesConsumed: Number(take.toFixed(6)),
      buyPriceUsd: lot.buyPriceUsd,
    });
    const left = Number((lot.shares - take).toFixed(6));
    if (left > 0.000001) {
      remainingLots.push({ ...lot, shares: left });
    }
    toSell = Number((toSell - take).toFixed(6));
  }

  const soldTotal = consumed.reduce((s, c) => s + c.sharesConsumed, 0);
  const fifoCostBasisUsd = consumed.reduce((s, c) => s + c.sharesConsumed * c.buyPriceUsd, 0);
  const fifoAvgBuyPriceUsd = soldTotal > 0 ? fifoCostBasisUsd / soldTotal : 0;

  const remainingShares = Number(remainingLots.reduce((s, l) => s + l.shares, 0).toFixed(6));
  const remCost = remainingLots.reduce((s, l) => s + l.shares * l.buyPriceUsd, 0);
  const remainingWeightedAvgUsd = remainingShares > 0 ? remCost / remainingShares : 0;

  return {
    consumed,
    remainingLots,
    fifoCostBasisUsd,
    fifoAvgBuyPriceUsd,
    remainingShares,
    remainingWeightedAvgUsd,
  };
}
