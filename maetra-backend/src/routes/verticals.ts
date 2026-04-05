/**
 * /api/verticals/:vertical/*  — data source management, sync, proof-inputs.
 * /api/leaderboard/:vertical/* — public vertical leaderboard + publish.
 *
 * Supported verticals: trading | defi-yield | prediction
 * Phase 2: trading only. Phase 6: defi-yield. Phase 7: prediction.
 */

import { Hono } from "hono";
import { PublicKey } from "@solana/web3.js";
import { db } from "../lib/db.js";
import { authMiddleware } from "../middleware/auth.js";
import { confirmTxFlexible, getSolanaConnection } from "../lib/chain-verify.js";
import {
  syncTrading,
  formatProofInputs,
  buildScoreDetail,
  type TradingMetrics,
} from "../services/sync/trading.js";
import {
  syncDefiYield,
  formatDefiProofInputs,
  buildDefiScoreDetail,
  type DefiYieldMetrics,
} from "../services/sync/defiYield.js";
import {
  syncPredictions,
  formatPredictionProofInputs,
  buildPredictionScoreDetail,
  type PredictionMetrics,
} from "../services/sync/predictions.js";
import { WEIGHT_CLASS_LABELS } from "../services/metrics.js";

const TRUST_PROGRAM_ID = new PublicKey("3K12xDms8GZ93gBgKZs1Msijwj3xPNkn1zCNkz8md8bX");

function verticalToByte(v: "TRADING" | "DEFI_YIELD" | "PREDICTION"): number {
  if (v === "TRADING")    return 0;
  if (v === "DEFI_YIELD") return 1;
  return 2;
}

/**
 * Read the ScoreAccount PDA for a trader+vertical.
 *
 * ScoreAccount layout (after 8-byte discriminator):
 *   32: trader pubkey
 *    1: vertical (u8)
 *    4: score (u32 LE)        ← offset 41
 *    4: secondary (u32 LE)   ← offset 45
 *    1: weight_class (u8)    ← offset 49
 *    1: opted_in (bool)
 *    8: last_updated (i64)
 *
 * Retries with exponential backoff — commit_accounts in the TEE propagates
 * to base-layer Solana asynchronously; may lag a few seconds.
 */
async function readLeaderboardEntry(
  solanaAddress: string,
  vertical: "TRADING" | "DEFI_YIELD" | "PREDICTION",
  maxAttempts = 8,
  initialDelayMs = 500
): Promise<{ score: number; secondary: number; weightClass: number }> {
  const trader = new PublicKey(solanaAddress);
  const vByte = verticalToByte(vertical);

  // New program uses [b"score", trader, vertical] seed
  const [scorePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("score"), trader.toBuffer(), Buffer.from([vByte])],
    TRUST_PROGRAM_ID
  );

  const connection = getSolanaConnection();

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const accountInfo = await connection.getAccountInfo(scorePda);

    if (accountInfo?.data && accountInfo.data.length >= 50) {
      const data = accountInfo.data;
      return {
        score:       data.readUInt32LE(41),
        secondary:   data.readUInt32LE(45),
        weightClass: data.readUInt8(49),
      };
    }

    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, initialDelayMs * 2 ** (attempt - 1)));
    }
  }

  throw new Error(
    "ScoreAccount not yet visible on base-layer Solana — the TEE commit may still be propagating. Try publishing again in a few seconds."
  );
}

type VerticalParam = "trading" | "defi-yield" | "prediction";

function toVerticalEnum(v: string): "TRADING" | "DEFI_YIELD" | "PREDICTION" | null {
  if (v === "trading") return "TRADING";
  if (v === "defi-yield") return "DEFI_YIELD";
  if (v === "prediction") return "PREDICTION";
  return null;
}

// ── /api/verticals/:vertical ─────────────────────────────────────────────────

const verticals = new Hono();
verticals.use("*", authMiddleware);

// POST /api/verticals/:vertical/sources
verticals.post("/:vertical/sources", async (c) => {
  const { userId } = c.get("user");
  const verticalEnum = toVerticalEnum(c.req.param("vertical") as VerticalParam);
  if (!verticalEnum) return c.json({ error: "Unknown vertical" }, 400);

  const body = await c.req.json<{
    sourceType: string;
    identifier: string;
    secret?: string;
  }>();

  if (!body.sourceType || !body.identifier) {
    return c.json({ error: "sourceType and identifier are required" }, 400);
  }

  const source = await db.dataSource.upsert({
    where: {
      userId_vertical_sourceType: {
        userId,
        vertical: verticalEnum,
        sourceType: body.sourceType,
      },
    },
    create: {
      userId,
      vertical: verticalEnum,
      sourceType: body.sourceType,
      identifier: body.identifier,
      encryptedSecret: body.secret ?? null,
    },
    update: {
      identifier: body.identifier,
      encryptedSecret: body.secret ?? null,
    },
    select: { id: true, sourceType: true, vertical: true, lastSyncAt: true, createdAt: true },
  });

  return c.json({ source, message: `${body.sourceType} connected` });
});

// GET /api/verticals/:vertical/sources
verticals.get("/:vertical/sources", async (c) => {
  const { userId } = c.get("user");
  const verticalEnum = toVerticalEnum(c.req.param("vertical") as VerticalParam);
  if (!verticalEnum) return c.json({ error: "Unknown vertical" }, 400);

  const sources = await db.dataSource.findMany({
    where: { userId, vertical: verticalEnum },
    select: { id: true, sourceType: true, vertical: true, lastSyncAt: true, createdAt: true },
  });

  return c.json({ sources });
});

// DELETE /api/verticals/:vertical/sources/:sourceId
verticals.delete("/:vertical/sources/:sourceId", async (c) => {
  const { userId } = c.get("user");
  const sourceId = c.req.param("sourceId");

  await db.dataSource.deleteMany({ where: { id: sourceId, userId } });
  return c.json({ message: "Source removed" });
});

// POST /api/verticals/:vertical/sync
verticals.post("/:vertical/sync", async (c) => {
  const { userId } = c.get("user");
  const vertical = c.req.param("vertical") as VerticalParam;
  const verticalEnum = toVerticalEnum(vertical);
  if (!verticalEnum) return c.json({ error: "Unknown vertical" }, 400);

  const body = await c.req.json<{ period?: string }>().catch(() => ({ period: undefined }));
  const periodDays = parsePeriodDays(body.period || "30D");

  if (vertical === "trading") {
    const metrics = await syncTrading(userId, periodDays);
    if (!metrics) return c.json({ error: "No data sources connected or no trade data found" }, 404);
    return c.json({ metrics, computedAt: new Date().toISOString() });
  }

  if (vertical === "defi-yield") {
    const metrics = await syncDefiYield(userId, periodDays);
    if (!metrics) return c.json({ error: "No DeFi data sources connected or no position data found" }, 404);
    return c.json({ metrics, computedAt: new Date().toISOString() });
  }

  if (vertical === "prediction") {
    const metrics = await syncPredictions(userId, periodDays);
    if (!metrics) return c.json({ error: "No Polymarket source connected or no resolved positions found" }, 404);
    return c.json({ metrics, computedAt: new Date().toISOString() });
  }

  return c.json({ error: `${vertical} sync not yet implemented` }, 501);
});

// POST /api/verticals/:vertical/demo-sync
// Injects realistic synthetic metrics — no real data sources required.
verticals.post("/:vertical/demo-sync", async (c) => {
  const { userId } = c.get("user");
  const vertical = c.req.param("vertical") as VerticalParam;
  const verticalEnum = toVerticalEnum(vertical);
  if (!verticalEnum) return c.json({ error: "Unknown vertical" }, 400);

  const ri = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min;
  const rf = (min: number, max: number, dp = 2) =>
    parseFloat((Math.random() * (max - min) + min).toFixed(dp));

  let metrics: object;
  if (verticalEnum === "TRADING") {
    const totalDays = 30;
    const profitDays = ri(12, 26);
    const tradeCount = ri(60, 220);
    const profitableTrades = Math.floor(tradeCount * rf(0.45, 0.82));
    const positionsOpened = ri(20, 80);
    const positionsClosed = Math.min(positionsOpened, positionsOpened - ri(0, 6));
    metrics = {
      profitDays, totalDays, tradeCount,
      avgVolumeUsd: ri(3000, 50000),
      winStreak: ri(1, 14),
      totalPnlUsd: rf(-500, 8000),
      profitableTrades, positionsOpened, positionsClosed,
    } satisfies TradingMetrics;
  } else if (verticalEnum === "DEFI_YIELD") {
    const rawApyBps = ri(400, 3500);
    const ilDragBps = ri(20, 400);
    const protocolPool = ["kamino", "raydium", "orca", "drift", "marginfi", "jito"];
    const protocolCount = ri(1, 4);
    const protocols = protocolPool.sort(() => Math.random() - 0.5).slice(0, protocolCount);
    metrics = {
      riskAdjApyBps: Math.max(0, rawApyBps - ilDragBps - ri(0, 200)),
      rawApyBps, ilDragBps,
      diversityScore: protocolCount,
      positionCount: ri(1, 8),
      protocols, totalValueUsd: ri(5000, 200000),
      activeDays: ri(14, 30),
    } satisfies DefiYieldMetrics;
  } else {
    const totalPositions = ri(20, 80);
    const resolvedCount = Math.floor(totalPositions * rf(0.6, 0.95));
    const winRateBps = ri(4000, 8500);
    metrics = {
      brierInverse: ri(55, 95),
      resolvedCount, totalPositions,
      winRateBps,
      earlyBonusBps: ri(0, 800),
      roiBps: ri(-200, 1200),
      settledPnlUsd: rf(-200, 4000),
      avgProbAccuracy: rf(0.52, 0.91),
    } satisfies PredictionMetrics;
  }

  await db.verticalMetrics.upsert({
    where: { userId_vertical: { userId, vertical: verticalEnum } },
    create: { userId, vertical: verticalEnum, metrics },
    update: { metrics },
  });

  return c.json({ metrics, demo: true, computedAt: new Date().toISOString() });
});

// GET /api/verticals/:vertical/sync/status
verticals.get("/:vertical/sync/status", async (c) => {
  const { userId } = c.get("user");
  const verticalEnum = toVerticalEnum(c.req.param("vertical") as VerticalParam);
  if (!verticalEnum) return c.json({ error: "Unknown vertical" }, 400);

  const vm = await db.verticalMetrics.findUnique({
    where: { userId_vertical: { userId, vertical: verticalEnum } },
    select: { computedAt: true },
  });

  const sources = await db.dataSource.findMany({
    where: { userId, vertical: verticalEnum },
    select: { lastSyncAt: true },
    orderBy: { lastSyncAt: "desc" },
  });

  const lastSyncAt = sources[0]?.lastSyncAt ?? null;
  const computedAt = vm?.computedAt ?? null;
  const isStale = !computedAt || Date.now() - computedAt.getTime() > 7 * 24 * 60 * 60 * 1000;

  return c.json({ lastSyncAt, computedAt, isStale });
});

// GET /api/verticals/:vertical/proof-inputs
verticals.get("/:vertical/proof-inputs", async (c) => {
  const { userId } = c.get("user");
  const vertical = c.req.param("vertical") as VerticalParam;
  const verticalEnum = toVerticalEnum(vertical);
  if (!verticalEnum) return c.json({ error: "Unknown vertical" }, 400);

  const vm = await db.verticalMetrics.findUnique({
    where: { userId_vertical: { userId, vertical: verticalEnum } },
  });

  if (!vm) {
    return c.json({ error: "No metrics found — run sync first" }, 404);
  }

  const age = Date.now() - vm.computedAt.getTime();
  if (age > 7 * 24 * 60 * 60 * 1000) {
    return c.json({ error: "Metrics are stale — run Sync (or Demo Sync) again before uploading your score." }, 400);
  }

  if (vertical === "trading") {
    const m = vm.metrics as unknown as TradingMetrics;
    const inputs = formatProofInputs(m);
    const detail = buildScoreDetail(m);
    return c.json({
      vertical: verticalEnum,
      proofInputs: inputs,
      scorePreview: detail,
      computedAt: vm.computedAt.toISOString(),
    });
  }

  if (vertical === "defi-yield") {
    const m = vm.metrics as unknown as DefiYieldMetrics;
    const inputs = formatDefiProofInputs(m);
    const detail = buildDefiScoreDetail(m);
    return c.json({
      vertical: verticalEnum,
      proofInputs: inputs,
      scorePreview: detail,
      computedAt: vm.computedAt.toISOString(),
    });
  }

  if (vertical === "prediction") {
    const m = vm.metrics as unknown as PredictionMetrics;
    const inputs = formatPredictionProofInputs(m);
    const detail = buildPredictionScoreDetail(m);
    return c.json({
      vertical: verticalEnum,
      proofInputs: inputs,
      scorePreview: detail,
      computedAt: vm.computedAt.toISOString(),
    });
  }

  return c.json({ error: `${vertical} proof-inputs not yet implemented` }, 501);
});

// ── /api/leaderboard/:vertical ───────────────────────────────────────────────

export const verticalLeaderboard = new Hono();

// GET /api/leaderboard/:vertical  (public)
verticalLeaderboard.get("/:vertical", async (c) => {
  const verticalEnum = toVerticalEnum(c.req.param("vertical") as VerticalParam);
  if (!verticalEnum) return c.json({ error: "Unknown vertical" }, 400);

  const period = c.req.query("period") || "30D";
  const limitRaw = parseInt(c.req.query("limit") || "50");
  const limit = Math.min(limitRaw, 100);
  const offset = parseInt(c.req.query("offset") || "0");

  const entries = await db.leaderboardEntry.findMany({
    where: { vertical: verticalEnum, period },
    orderBy: { score: "desc" },
    take: limit,
    skip: offset,
    include: {
      user: {
        select: { id: true, username: true, displayName: true, xHandle: true, subscriptionPriceUsdc: true },
      },
    },
  });

  type EntryWithUser = (typeof entries)[number];
  const leaderboard = entries.map((e: EntryWithUser, idx: number) => ({
    place: offset + idx + 1,
    userId: e.userId,
    username: e.username,
    displayName: e.user.displayName,
    xHandle: e.user.xHandle,
    score: e.score,
    scoreDetail: e.scoreDetail,
    weightClass: WEIGHT_CLASS_LABELS[e.weightClass] ?? "Lightweight",
    publishedAt: e.publishedAt,
    hasAlpha: (e.user.subscriptionPriceUsdc || 0n) > 0n,
  }));

  return c.json({ leaderboard, vertical: verticalEnum, period });
});

// GET /api/leaderboard/:vertical/creator/:username  (public)
verticalLeaderboard.get("/:vertical/creator/:username", async (c) => {
  const verticalEnum = toVerticalEnum(c.req.param("vertical") as VerticalParam);
  if (!verticalEnum) return c.json({ error: "Unknown vertical" }, 400);

  const username = c.req.param("username");
  const period = c.req.query("period") || "30D";

  const entry = await db.leaderboardEntry.findFirst({
    where: { username, vertical: verticalEnum, period },
    include: {
      user: { select: { id: true, username: true, displayName: true, bio: true, xHandle: true } },
    },
  });

  if (!entry) return c.json({ error: "No entry found for this creator" }, 404);

  return c.json({
    entry: {
      userId: entry.userId,
      username: entry.username,
      displayName: entry.user.displayName,
      bio: entry.user.bio,
      xHandle: entry.user.xHandle,
      score: entry.score,
      scoreDetail: entry.scoreDetail,
      weightClass: WEIGHT_CLASS_LABELS[entry.weightClass] ?? "Lightweight",
      rank: entry.rank,
      publishedAt: entry.publishedAt,
    },
  });
});

// POST /api/leaderboard/:vertical/publish  (auth required)
verticalLeaderboard.post("/:vertical/publish", authMiddleware, async (c) => {
  const { userId } = c.get("user");
  const verticalEnum = toVerticalEnum(c.req.param("vertical") as VerticalParam);
  if (!verticalEnum) return c.json({ error: "Unknown vertical" }, 400);

  const body = await c.req.json<{
    txSignature: string;   // compute_and_publish TEE tx (score committed to base layer)
    optSignature?: string; // legacy field — ignored in new program
    period?: string;
  }>();
  if (!body.txSignature) {
    return c.json({ error: "txSignature is required" }, 400);
  }
  const period = body.period || "30D";

  // Confirm the compute_and_publish tx
  try {
    await confirmTxFlexible(body.txSignature);
  } catch {
    return c.json({ error: "compute_and_publish transaction not confirmed on-chain" }, 400);
  }

  // Load cached raw metrics (for scoreDetail sidebar display only)
  const vm = await db.verticalMetrics.findUnique({
    where: { userId_vertical: { userId, vertical: verticalEnum } },
  });
  if (!vm) return c.json({ error: "No metrics found — sync first" }, 404);

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { username: true, solanaAddress: true },
  });
  if (!user?.username) return c.json({ error: "Set a username before publishing" }, 400);
  if (!user.solanaAddress) return c.json({ error: "Wallet not connected" }, 400);

  // Read the authoritative score from the on-chain LeaderboardEntry PDA.
  // The Anchor program computed this — we do NOT recalculate it here.
  let onChain: { score: number; secondary: number; weightClass: number };
  try {
    onChain = await readLeaderboardEntry(user.solanaAddress, verticalEnum);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }

  // Build scoreDetail from raw metrics (used by leaderboard sidebar display)
  let scoreDetail: object = {};
  if (verticalEnum === "TRADING") {
    scoreDetail = buildScoreDetail(vm.metrics as unknown as TradingMetrics);
  } else if (verticalEnum === "DEFI_YIELD") {
    scoreDetail = buildDefiScoreDetail(vm.metrics as unknown as DefiYieldMetrics);
  } else if (verticalEnum === "PREDICTION") {
    scoreDetail = buildPredictionScoreDetail(vm.metrics as unknown as PredictionMetrics);
  }

  const entry = await db.leaderboardEntry.upsert({
    where: { userId_vertical_period: { userId, vertical: verticalEnum, period } },
    create: {
      userId,
      username: user.username,
      vertical: verticalEnum,
      score: onChain.score,
      scoreDetail,
      weightClass: onChain.weightClass,
      period,
    },
    update: {
      score: onChain.score,
      scoreDetail,
      weightClass: onChain.weightClass,
      publishedAt: new Date(),
    },
  });

  // Mark metrics as submitted
  await db.verticalMetrics.update({
    where: { userId_vertical: { userId, vertical: verticalEnum } },
    data: { submittedAt: new Date(), onChainTx: body.txSignature },
  });

  return c.json({ entry, message: "Leaderboard entry published" });
});

function parsePeriodDays(period: string): number {
  switch (period) {
    case "7D": return 7;
    case "30D": return 30;
    case "90D": return 90;
    case "ALL": return 365;
    default: return 30;
  }
}

export default verticals;
