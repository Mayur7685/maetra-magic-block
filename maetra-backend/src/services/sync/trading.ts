/**
 * Trading vertical sync service.
 * Wraps Hyperliquid exchange data and produces
 * a VerticalMetrics JSON blob for the TRADING vertical.
 *
 * Hyperliquid only — no API key required (wallet address only).
 */

import { db } from "../../lib/db.js";
import { computeHyperliquidMetrics } from "../../lib/exchanges/hyperliquid.js";
import { computeWeightClassInt } from "../metrics.js";

export interface TradingMetrics {
  profitDays: number;
  totalDays: number;
  tradeCount: number;
  avgVolumeUsd: number;
  winStreak: number;
  totalPnlUsd: number;
  profitableTrades: number;
  positionsOpened: number;
  positionsClosed: number;
}

/** Compute trust score from trading metrics (matches maetra_trust formula). */
export function computeTrustScore(m: TradingMetrics): number {
  const winRateBps = m.totalDays > 0 ? (m.profitDays / m.totalDays) * 10_000 : 0;
  return (winRateBps * m.tradeCount) / 10_000;
}

/** Sync all trading data sources for a user and upsert VerticalMetrics. */
export async function syncTrading(
  userId: string,
  periodDays: number = 30,
): Promise<TradingMetrics | null> {
  const sources = await db.dataSource.findMany({
    where: { userId, vertical: "TRADING" },
  });

  if (sources.length === 0) return null;

  let combined: TradingMetrics = {
    profitDays: 0,
    totalDays: periodDays,
    tradeCount: 0,
    avgVolumeUsd: 0,
    winStreak: 0,
    totalPnlUsd: 0,
    profitableTrades: 0,
    positionsOpened: 0,
    positionsClosed: 0,
  };

  for (const src of sources) {
    try {
      if (src.sourceType === "hyperliquid") {
        const m = await computeHyperliquidMetrics(src.identifier, periodDays);
        combined.profitDays = Math.max(combined.profitDays, m.profitableDays);
        combined.tradeCount += m.totalTrades;
        combined.avgVolumeUsd += m.avgVolumeUsd;
        combined.winStreak = Math.max(combined.winStreak, m.currentStreak);
        combined.totalPnlUsd += m.totalPnl;
        combined.profitableTrades += m.profitableTrades;
        combined.positionsOpened += m.positionsOpened;
        combined.positionsClosed += m.positionsClosed;
      }

      await db.dataSource.update({
        where: { id: src.id },
        data: { lastSyncAt: new Date() },
      });
    } catch (err) {
      console.error(`[TradingSync] Error syncing ${src.sourceType} for user ${userId}:`, err);
    }
  }

  if (combined.tradeCount === 0) return null;

  await db.verticalMetrics.upsert({
    where: { userId_vertical: { userId, vertical: "TRADING" } },
    create: { userId, vertical: "TRADING", metrics: combined as object },
    update: { metrics: combined as object, computedAt: new Date() },
  });

  return combined;
}

/** Format trading metrics as 5 u32 inputs for maetra_trust submit_performance. */
export function formatProofInputs(m: TradingMetrics): {
  i1: number; i2: number; i3: number; i4: number; i5: number;
} {
  return {
    i1: Math.min(m.profitDays, 0xFFFFFFFF),          // profitDays
    i2: Math.min(m.totalDays, 0xFFFFFFFF),            // totalDays
    i3: Math.min(m.tradeCount, 0xFFFFFFFF),           // tradeCount
    i4: Math.min(Math.round(m.avgVolumeUsd), 0xFFFFFFFF), // avgVolumeUsd (USD, rounded)
    i5: Math.min(m.winStreak, 0xFFFFFFFF),            // winStreak
  };
}

/** Score detail for leaderboard display. */
export function buildScoreDetail(m: TradingMetrics) {
  const winRate = m.totalDays > 0 ? (m.profitDays / m.totalDays) * 100 : 0;
  const trustScore = computeTrustScore(m);
  const weightClass = computeWeightClassInt(m.avgVolumeUsd);
  return {
    winRate: Math.round(winRate * 100) / 100,
    winStreak: m.winStreak,
    trustScore: Math.round(trustScore * 100) / 100,
    tradeCount: m.tradeCount,
    positionsOpened: m.positionsOpened,
    positionsClosed: m.positionsClosed,
    weightClass,
    totalPnlUsd: Math.round(m.totalPnlUsd * 100) / 100,
  };
}
