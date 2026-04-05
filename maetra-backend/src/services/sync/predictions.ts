/**
 * Prediction Markets vertical sync service.
 *
 * Data source: Polymarket CLOB API (no auth — wallet address only).
 *   GET https://clob.polymarket.com/trades?user=<address>&limit=500
 *   Cursor-paginated; next_cursor in response.
 *
 * Computes the five u32 inputs for maetra_trust vertical=2:
 *   i1 = brierInverse  (0–100, calibration quality, higher is better)
 *   i2 = resolvedCount (number of fully resolved market positions)
 *   i3 = winRateBps    (winning predictions / total, in basis points)
 *   i4 = earlyBonusBps (bonus for taking positions >7 days before resolution)
 *   i5 = roiBps        (realized ROI across all settled positions, in bps)
 *
 * Score formula (matches maetra_trust on-chain formula for vertical=2):
 *   oracle_score = brierInverse + (earlyBonusBps / 100)
 *   secondary    = (brierInverse × winRateBps) / 10_000   (calibrated win weight)
 *   weight_class = resolvedCount > 100 → 2 | > 30 → 1 | else → 0
 */

import { db } from "../../lib/db.js";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface PredictionMetrics {
  brierInverse: number;    // 0–100
  resolvedCount: number;
  winRateBps: number;      // 0–10_000
  earlyBonusBps: number;
  roiBps: number;          // can be negative (clamped to 0 for on-chain)
  // display-only
  totalPositions: number;
  settledPnlUsd: number;
  avgProbAccuracy: number; // 0–1
}

interface PolymarketTrade {
  id: string;
  market: string;
  outcome: string;          // "YES" | "NO"
  price: string;            // decimal string, e.g. "0.72"
  size: string;             // USDC size string
  side: "BUY" | "SELL";
  status: "MATCHED" | "CONFIRMED";
  matchedAt?: string;       // ISO timestamp
  // outcome data (only on resolved markets)
  outcomeIndex?: number;    // 0 = NO, 1 = YES
  finalOutcome?: string;    // "YES" | "NO" | null (unresolved)
}

interface PolymarketResponse {
  data: PolymarketTrade[];
  next_cursor?: string;
}

// ── Polymarket API ────────────────────────────────────────────────────────────

const POLYMARKET_CLOB = "https://clob.polymarket.com";

async function fetchAllTrades(walletAddress: string): Promise<PolymarketTrade[]> {
  const trades: PolymarketTrade[] = [];
  let cursor: string | undefined;
  const maxPages = 10; // guard against runaway pagination (≤ 5000 trades)

  for (let page = 0; page < maxPages; page++) {
    try {
      const url = new URL(`${POLYMARKET_CLOB}/trades`);
      url.searchParams.set("user", walletAddress);
      url.searchParams.set("limit", "500");
      if (cursor) url.searchParams.set("next_cursor", cursor);

      const res = await fetch(url.toString(), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) break;

      const body = await res.json() as PolymarketResponse;
      trades.push(...(body.data ?? []));

      if (!body.next_cursor || body.next_cursor === cursor) break;
      cursor = body.next_cursor;
    } catch {
      break;
    }
  }

  return trades;
}

// ── Metric computation ────────────────────────────────────────────────────────

function clampBps(v: number): number {
  return Math.min(Math.max(Math.round(v), 0), 0xFFFFFFFF);
}

/**
 * Group trades by market, separate into BUY (entry) and SELL/resolved (exit).
 * A position is "resolved" when we have a finalOutcome.
 */
interface PositionSummary {
  market: string;
  entryPrice: number;   // weighted average buy price (predictedProb)
  exitPrice: number;    // outcome (1 = correct, 0 = incorrect) or sell price
  outcome: number;      // 1 = WIN (bet on correct side), 0 = LOSS
  resolved: boolean;
  sizeUsdc: number;
  entryTimestamp: number;  // ms, earliest BUY
  resolutionTimestamp: number; // ms, resolution or SELL
  pnlUsdc: number;
}

function groupIntoPositions(trades: PolymarketTrade[]): PositionSummary[] {
  const byMarket = new Map<string, PolymarketTrade[]>();
  for (const t of trades) {
    const arr = byMarket.get(t.market) ?? [];
    arr.push(t);
    byMarket.set(t.market, arr);
  }

  const positions: PositionSummary[] = [];

  for (const [market, mTrades] of byMarket) {
    const buys = mTrades.filter((t) => t.side === "BUY");
    const sells = mTrades.filter((t) => t.side === "SELL");

    if (buys.length === 0) continue;

    const totalBuySize = buys.reduce((s, t) => s + parseFloat(t.size), 0);
    const weightedBuyPrice = buys.reduce((s, t) => s + parseFloat(t.price) * parseFloat(t.size), 0) / totalBuySize;

    const hasResolution = buys.some((t) => t.finalOutcome !== undefined && t.finalOutcome !== null);
    const resolved = hasResolution || sells.length > 0;

    // If market resolved: outcome = 1 if bet matched result
    const finalOutcome = buys.find((t) => t.finalOutcome)?.finalOutcome ?? null;
    const betOutcome = buys[0]?.outcome ?? "YES";
    const won = finalOutcome !== null ? (finalOutcome === betOutcome ? 1 : 0) : 0;

    // Exit price: 1 if won resolution, 0 if lost, or weighted sell price
    let exitPrice = won;
    if (!hasResolution && sells.length > 0) {
      const totalSellSize = sells.reduce((s, t) => s + parseFloat(t.size), 0);
      exitPrice = sells.reduce((s, t) => s + parseFloat(t.price) * parseFloat(t.size), 0) / totalSellSize;
    }

    const pnlUsdc = (exitPrice - weightedBuyPrice) * totalBuySize;

    const entryTimestamp = Math.min(...buys.map((t) => t.matchedAt ? new Date(t.matchedAt).getTime() : Date.now()));
    const resolutionTimestamp = resolved
      ? Math.max(...(sells.length > 0 ? sells : buys).map((t) => t.matchedAt ? new Date(t.matchedAt).getTime() : Date.now()))
      : Date.now();

    positions.push({
      market,
      entryPrice: weightedBuyPrice,
      exitPrice,
      outcome: won,
      resolved: resolved && hasResolution,
      sizeUsdc: totalBuySize,
      entryTimestamp,
      resolutionTimestamp,
      pnlUsdc,
    });
  }

  return positions;
}

function computeMetrics(positions: PositionSummary[]): PredictionMetrics {
  if (positions.length === 0) {
    return {
      brierInverse: 0,
      resolvedCount: 0,
      winRateBps: 0,
      earlyBonusBps: 0,
      roiBps: 0,
      totalPositions: 0,
      settledPnlUsd: 0,
      avgProbAccuracy: 0,
    };
  }

  const resolved = positions.filter((p) => p.resolved);
  const resolvedCount = resolved.length;

  // Brier score: mean((predictedProb − outcome)²)
  let brierSum = 0;
  let wins = 0;
  let totalSizeResolved = 0;
  let settledPnl = 0;

  for (const p of resolved) {
    brierSum += Math.pow(p.entryPrice - p.outcome, 2);
    if (p.outcome === 1) wins++;
    totalSizeResolved += p.sizeUsdc;
    settledPnl += p.pnlUsdc;
  }

  const brierScore = resolvedCount > 0 ? brierSum / resolvedCount : 1;
  // brierInverse: 0–100, higher is better
  const brierInverse = Math.round(Math.max(0, (2 - brierScore) * 50));

  const winRateBps = resolvedCount > 0 ? clampBps((wins / resolvedCount) * 10_000) : 0;
  const roiBps = totalSizeResolved > 0
    ? Math.round((settledPnl / totalSizeResolved) * 10_000) // can be negative
    : 0;

  // Early entry bonus: avg days between entry and resolution for winning positions
  // Positions entered >7 days before resolution get full bonus weight
  const EARLY_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000;
  let earlyBonusWeightedSum = 0;
  let earlyBonusWeight = 0;
  for (const p of resolved) {
    const lead = p.resolutionTimestamp - p.entryTimestamp;
    if (lead >= EARLY_THRESHOLD_MS && p.outcome === 1) {
      // bonus proportional to days of lead time, capped at 30 days
      const days = Math.min(lead / (24 * 60 * 60 * 1000), 30);
      earlyBonusWeightedSum += (days / 30) * p.sizeUsdc;
      earlyBonusWeight += p.sizeUsdc;
    }
  }
  const earlyBonusBps = earlyBonusWeight > 0
    ? clampBps((earlyBonusWeightedSum / earlyBonusWeight) * 1000)
    : 0;

  const avgProbAccuracy = resolvedCount > 0 ? 1 - brierScore / 2 : 0;

  return {
    brierInverse,
    resolvedCount,
    winRateBps,
    earlyBonusBps,
    roiBps: Math.max(0, roiBps),  // clamp to 0 for on-chain (negative handled display-side)
    totalPositions: positions.length,
    settledPnlUsd: Math.round(settledPnl * 100) / 100,
    avgProbAccuracy: Math.round(avgProbAccuracy * 10_000) / 10_000,
  };
}

// ── Public API ────────────────────────────────────────────────────────────────

/** Sync Polymarket prediction data for a user and upsert VerticalMetrics. */
export async function syncPredictions(
  userId: string,
  _periodDays: number = 30,
): Promise<PredictionMetrics | null> {
  const sources = await db.dataSource.findMany({
    where: { userId, vertical: "PREDICTION" },
  });
  if (sources.length === 0) return null;

  let allPositions: PositionSummary[] = [];

  for (const src of sources) {
    if (src.sourceType !== "polymarket") continue;
    try {
      const trades = await fetchAllTrades(src.identifier);
      const positions = groupIntoPositions(trades);
      allPositions.push(...positions);
      await db.dataSource.update({
        where: { id: src.id },
        data: { lastSyncAt: new Date() },
      });
    } catch (err) {
      console.error(`[PredictionsSync] Error syncing polymarket for user ${userId}:`, err);
    }
  }

  if (allPositions.length === 0) return null;

  const metrics = computeMetrics(allPositions);

  await db.verticalMetrics.upsert({
    where: { userId_vertical: { userId, vertical: "PREDICTION" } },
    create: { userId, vertical: "PREDICTION", metrics: metrics as object },
    update: { metrics: metrics as object, computedAt: new Date() },
  });

  return metrics;
}

/** Format prediction metrics as 5 u32 inputs for maetra_trust submit_performance (vertical=2). */
export function formatPredictionProofInputs(m: PredictionMetrics): {
  i1: number; i2: number; i3: number; i4: number; i5: number;
} {
  return {
    i1: Math.min(m.brierInverse,    100),
    i2: Math.min(m.resolvedCount,   0xFFFFFFFF),
    i3: Math.min(m.winRateBps,      10_000),
    i4: Math.min(m.earlyBonusBps,   0xFFFFFFFF),
    i5: Math.min(m.roiBps,          0xFFFFFFFF),
  };
}

/** Compute oracle score (matches on-chain formula for vertical=2). */
export function computeOracleScore(m: PredictionMetrics): number {
  return m.brierInverse + m.earlyBonusBps / 100;
}

/** Build human-readable score detail for leaderboard display. */
export function buildPredictionScoreDetail(m: PredictionMetrics) {
  return {
    oracleScore:      Math.round(computeOracleScore(m) * 100) / 100,
    brierInverse:     m.brierInverse,
    resolvedCount:    m.resolvedCount,
    winRateBps:       m.winRateBps,
    earlyBonusBps:    m.earlyBonusBps,
    roiBps:           m.roiBps,
    totalPositions:   m.totalPositions,
    settledPnlUsd:    m.settledPnlUsd,
    avgProbAccuracy:  m.avgProbAccuracy,
  };
}
