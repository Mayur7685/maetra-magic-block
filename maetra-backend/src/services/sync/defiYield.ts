/**
 * DeFi Yield vertical sync service.
 *
 * Pulls Solana-native LP / lending positions from:
 *   - Kamino Finance  (lending + CLMM liquidity)
 *   - Raydium CLMM    (concentrated liquidity positions)
 *   - DeFiLlama       (historical APY fallback for IL-drag estimation)
 *
 * All sources are wallet-address-only — no API key required.
 *
 * Produces the five u32 inputs consumed by maetra_trust vertical=1:
 *   i1 = riskAdjApyBps   (APY × (1 − ilRatio), in bps)
 *   i2 = activeDays      (days with any open position in period)
 *   i3 = positionCount   (total distinct LP / lending slots)
 *   i4 = ilDragBps       (mean impermanent-loss drag across all positions, bps)
 *   i5 = diversityScore  (1–10: distinct protocols × pools, capped at 10)
 *
 * Score formula (matches maetra_trust on-chain formula for vertical=1):
 *   yieldScore = (riskAdjApyBps × diversityScore) / 100 − ilDragBps / 100
 */

import { db } from "../../lib/db.js";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface DefiYieldMetrics {
  riskAdjApyBps: number;
  activeDays: number;
  positionCount: number;
  ilDragBps: number;
  diversityScore: number;
  // display-only
  protocols: string[];
  totalValueUsd: number;
  rawApyBps: number;
}

interface KaminoPosition {
  strategyPubkey: string;
  tokenA: string;
  tokenB: string;
  currentApy?: number;       // decimal, e.g. 0.12 = 12%
  ilPercent?: number;        // decimal, e.g. 0.01 = 1%
  depositedValueUsd?: number;
  createdAt?: string;
}

interface RaydiumPosition {
  poolId: string;
  tokenMintA: string;
  tokenMintB: string;
  feeApr?: number;           // decimal APR
  il?: number;               // decimal IL
  amountUsd?: number;
}

// ── Kamino API ────────────────────────────────────────────────────────────────

async function fetchKaminoPositions(walletAddress: string): Promise<KaminoPosition[]> {
  try {
    // Kamino's public user-positions endpoint (no auth required)
    const res = await fetch(
      `https://api.kamino.finance/v2/users/${walletAddress}/positions`,
      { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) return [];
    const data = await res.json() as { positions?: KaminoPosition[] };
    return data.positions ?? [];
  } catch {
    return [];
  }
}

// ── Raydium CLMM API ──────────────────────────────────────────────────────────

async function fetchRaydiumPositions(walletAddress: string): Promise<RaydiumPosition[]> {
  try {
    const res = await fetch(
      `https://api-v3.raydium.io/position/my-positions?wallet=${walletAddress}`,
      { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) return [];
    const data = await res.json() as { data?: RaydiumPosition[] };
    return data.data ?? [];
  } catch {
    return [];
  }
}

// ── DeFiLlama APY fallback ─────────────────────────────────────────────────

/**
 * Fetch current Solana pool APYs from DeFiLlama as a fallback when
 * Kamino / Raydium don't return APY data directly.
 * Returns a map of pool name → APY decimal.
 */
async function fetchDeFiLlamaApyMap(): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  try {
    const res = await fetch(
      "https://yields.llama.fi/pools",
      { signal: AbortSignal.timeout(10000) }
    );
    if (!res.ok) return map;
    const data = await res.json() as { data?: Array<{ pool: string; chain: string; project: string; apy: number }> };
    for (const p of data.data ?? []) {
      if (p.chain === "Solana" && typeof p.apy === "number") {
        map.set(p.pool, p.apy);
        map.set(p.project, p.apy); // also index by project name for fuzzy fallback
      }
    }
  } catch {
    // silently ignore — caller handles empty map
  }
  return map;
}

// ── Metric computation ────────────────────────────────────────────────────────

function clampBps(v: number): number {
  return Math.min(Math.max(Math.round(v), 0), 0xFFFFFFFF);
}

/**
 * Given Kamino + Raydium position arrays and a DeFiLlama APY fallback map,
 * compute the unified DefiYieldMetrics for the given period.
 */
function computeMetrics(
  kaminoPositions: KaminoPosition[],
  raydiumPositions: RaydiumPosition[],
  llamaApyMap: Map<string, number>,
  periodDays: number
): DefiYieldMetrics {
  const protocols = new Set<string>();
  const pools = new Set<string>();
  let totalApyWeightedSum = 0;
  let totalValueUsd = 0;
  let totalIlWeightedSum = 0;
  let totalWeight = 0;

  // ── Kamino ────────────────────────────────────────
  for (const p of kaminoPositions) {
    protocols.add("kamino");
    pools.add(p.strategyPubkey);

    const valueUsd = p.depositedValueUsd ?? 100;  // fallback weight
    // APY in decimal → bps; fall back to DeFiLlama if missing
    const apyDec = p.currentApy
      ?? llamaApyMap.get("kamino-v2")
      ?? llamaApyMap.get("kamino")
      ?? 0.05;  // 5% conservative default
    const ilDec = p.ilPercent ?? 0.005; // 0.5% conservative default

    totalApyWeightedSum += apyDec * valueUsd;
    totalIlWeightedSum  += ilDec  * valueUsd;
    totalWeight         += valueUsd;
    totalValueUsd       += valueUsd;
  }

  // ── Raydium ───────────────────────────────────────
  for (const p of raydiumPositions) {
    protocols.add("raydium");
    pools.add(p.poolId);

    const valueUsd = p.amountUsd ?? 100;
    const apyDec = p.feeApr
      ?? llamaApyMap.get("raydium-clmm")
      ?? llamaApyMap.get("raydium")
      ?? 0.04;
    const ilDec = p.il ?? 0.01;

    totalApyWeightedSum += apyDec * valueUsd;
    totalIlWeightedSum  += ilDec  * valueUsd;
    totalWeight         += valueUsd;
    totalValueUsd       += valueUsd;
  }

  if (totalWeight === 0) {
    // No live data — return zeroed metrics so the caller can detect no-data
    return {
      riskAdjApyBps: 0,
      activeDays: 0,
      positionCount: 0,
      ilDragBps: 0,
      diversityScore: 0,
      protocols: [],
      totalValueUsd: 0,
      rawApyBps: 0,
    };
  }

  const rawApyDec    = totalApyWeightedSum / totalWeight;
  const meanIlDec    = totalIlWeightedSum  / totalWeight;

  // Risk-adjusted APY: reduce by IL fraction
  const riskAdjApyDec = rawApyDec * (1 - meanIlDec);

  const rawApyBps    = clampBps(rawApyDec    * 10_000);
  const riskAdjApyBps = clampBps(riskAdjApyDec * 10_000);
  const ilDragBps    = clampBps(meanIlDec    * 10_000);

  // activeDays: we approximate from position count × average holding period
  // (no per-position timestamp in simplified integration — use period as ceiling)
  const activeDays = Math.min(periodDays, kaminoPositions.length + raydiumPositions.length > 0 ? periodDays : 0);

  // diversityScore: distinct protocols + pools (bonus for cross-protocol)
  const diversityScore = Math.min(
    10,
    protocols.size * 2 + Math.min(pools.size, 5)
  );

  return {
    riskAdjApyBps,
    activeDays,
    positionCount: kaminoPositions.length + raydiumPositions.length,
    ilDragBps,
    diversityScore,
    protocols: [...protocols],
    totalValueUsd: Math.round(totalValueUsd),
    rawApyBps,
  };
}

// ── Public API ────────────────────────────────────────────────────────────────

/** Sync all DeFi yield data sources for a user and upsert VerticalMetrics. */
export async function syncDefiYield(
  userId: string,
  periodDays: number = 30,
): Promise<DefiYieldMetrics | null> {
  const sources = await db.dataSource.findMany({
    where: { userId, vertical: "DEFI_YIELD" },
  });
  if (sources.length === 0) return null;

  // Fetch DeFiLlama APY map once (used as fallback across all sources)
  const llamaApyMap = await fetchDeFiLlamaApyMap();

  let allKamino: KaminoPosition[] = [];
  let allRaydium: RaydiumPosition[] = [];

  for (const src of sources) {
    try {
      if (src.sourceType === "kamino") {
        const positions = await fetchKaminoPositions(src.identifier);
        allKamino.push(...positions);
      } else if (src.sourceType === "raydium") {
        const positions = await fetchRaydiumPositions(src.identifier);
        allRaydium.push(...positions);
      }
      await db.dataSource.update({
        where: { id: src.id },
        data: { lastSyncAt: new Date() },
      });
    } catch (err) {
      console.error(`[DefiYieldSync] Error syncing ${src.sourceType} for user ${userId}:`, err);
    }
  }

  const metrics = computeMetrics(allKamino, allRaydium, llamaApyMap, periodDays);
  if (metrics.positionCount === 0 && metrics.activeDays === 0) return null;

  await db.verticalMetrics.upsert({
    where: { userId_vertical: { userId, vertical: "DEFI_YIELD" } },
    create: { userId, vertical: "DEFI_YIELD", metrics: metrics as object },
    update: { metrics: metrics as object, computedAt: new Date() },
  });

  return metrics;
}

/** Format DeFi yield metrics as 5 u32 inputs for maetra_trust submit_performance (vertical=1). */
export function formatDefiProofInputs(m: DefiYieldMetrics): {
  i1: number; i2: number; i3: number; i4: number; i5: number;
} {
  return {
    i1: clampBps(m.riskAdjApyBps),
    i2: Math.min(m.activeDays,    0xFFFFFFFF),
    i3: Math.min(m.positionCount, 0xFFFFFFFF),
    i4: clampBps(m.ilDragBps),
    i5: Math.min(m.diversityScore, 10),
  };
}

/** Compute yield score (matches on-chain formula for vertical=1). */
export function computeYieldScore(m: DefiYieldMetrics): number {
  return (m.riskAdjApyBps * m.diversityScore) / 100 - m.ilDragBps / 100;
}

/** Build human-readable score detail for leaderboard display. */
export function buildDefiScoreDetail(m: DefiYieldMetrics) {
  return {
    yieldScore:     Math.round(computeYieldScore(m) * 100) / 100,
    riskAdjApyBps:  m.riskAdjApyBps,
    rawApyBps:      m.rawApyBps,
    ilDragBps:      m.ilDragBps,
    diversityScore: m.diversityScore,
    positionCount:  m.positionCount,
    protocols:      m.protocols,
    totalValueUsd:  m.totalValueUsd,
  };
}
