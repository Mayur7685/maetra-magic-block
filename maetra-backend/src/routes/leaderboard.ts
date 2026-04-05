import { Hono } from "hono";
import { db } from "../lib/db.js";

const WEIGHT_CLASS_LABELS: Record<number, string> = { 0: "Lightweight", 1: "Middleweight", 2: "Heavyweight" };

const leaderboard = new Hono();

// GET /api/leaderboard?period=30D
leaderboard.get("/", async (c) => {
  const period = c.req.query("period") || "30D";

  const entries = await db.performanceCache.findMany({
    where: { period },
    orderBy: { trustScore: "desc" },
    include: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          xHandle: true,
          solanaAddress: true,
          subscriptionPriceUsdc: true,
        },
      },
    },
  });

  type EntryWithUser = (typeof entries)[number];
  const leaderboardData = entries.map((entry: EntryWithUser, index: number) => ({
    place: index + 1,
    userId: entry.userId,
    username: entry.user.username || entry.user.displayName || "Anonymous",
    displayName: entry.user.displayName,
    xHandle: entry.user.xHandle,
    winRate: entry.winRate ? Number(entry.winRate) : 0,
    winStreak: entry.winStreak || 0,
    trustScore: entry.trustScore ? Number(entry.trustScore) : 0,
    tradeCount: entry.tradeCount || 0,
    positionsOpened: entry.positionsOpened || 0,
    positionsClosed: entry.positionsClosed || 0,
    weightClass: entry.weightClass || "Lightweight",
    lastVerifiedAt: entry.lastVerifiedAt,
    hasAlpha: (entry.user.subscriptionPriceUsdc || 0n) > 0n,
    hasProfile: !!entry.user.username,
  }));

  return c.json({ leaderboard: leaderboardData, period });
});

// GET /api/leaderboard/creator/:username
// Reads from LeaderboardEntry (new system — score is the on-chain public_score).
leaderboard.get("/creator/:username", async (c) => {
  const username = c.req.param("username");

  const user = await db.user.findUnique({
    where: { username },
    select: {
      id: true,
      username: true,
      displayName: true,
      bio: true,
      xHandle: true,
      solanaAddress: true,
      subscriptionPriceUsdc: true,
      leaderboardEntries: {
        where: { vertical: "TRADING", period: "30D" },
        orderBy: { publishedAt: "desc" },
        take: 1,
      },
    },
  });

  if (!user) {
    return c.json({ error: "Creator not found" }, 404);
  }

  const entry = user.leaderboardEntries[0];
  const detail = (entry?.scoreDetail ?? {}) as Record<string, unknown>;

  return c.json({
    creator: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      bio: user.bio,
      xHandle: user.xHandle,
      solanaAddress: user.solanaAddress,
      subscriptionPriceUsdc: user.subscriptionPriceUsdc?.toString(),
      // Authoritative on-chain score (from LeaderboardEntry.score)
      trustScore: entry ? Math.round(entry.score) : 0,
      // Raw metric breakdown from scoreDetail (populated by buildScoreDetail)
      winRate:          detail.winRate          ? Number(detail.winRate)          : 0,
      winStreak:        detail.winStreak        ? Number(detail.winStreak)        : 0,
      tradeCount:       detail.tradeCount       ? Number(detail.tradeCount)       : 0,
      positionsOpened:  detail.positionsOpened  ? Number(detail.positionsOpened)  : 0,
      positionsClosed:  detail.positionsClosed  ? Number(detail.positionsClosed)  : 0,
      weightClass:      WEIGHT_CLASS_LABELS[entry?.weightClass ?? 0] ?? "Lightweight",
    },
  });
});

export default leaderboard;
