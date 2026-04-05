/**
 * /api/keys — ECDH keypair backup + blind CEK distribution.
 *
 * Privacy model (Phase 4):
 *   - Subscriptions are keyed by blindId (hash) — no subscriber wallet/FK stored.
 *   - Creator grants CEKs keyed by blindId; never sees subscriber identity.
 *   - Subscriber retrieves their CEK by presenting blindId.
 *   - Creator's ECDH public key is stored here and on-chain (CreatorKeyEscrow PDA).
 */

import { Hono } from "hono";
import { db } from "../lib/db.js";
import { authMiddleware } from "../middleware/auth.js";

const keys = new Hono();
keys.use("*", authMiddleware);

// ── ECDH keypair backup (for cross-device recovery) ──────────────────────────

// POST /api/keys/store — Store user's ECDH public key + encrypted private key backup
keys.post("/store", async (c) => {
  const { userId } = c.get("user");
  const { publicKey, encryptedPrivateKey } = await c.req.json<{
    publicKey: string;
    encryptedPrivateKey: string;
  }>();

  if (!publicKey || !encryptedPrivateKey) {
    return c.json({ error: "publicKey and encryptedPrivateKey are required" }, 400);
  }

  await db.user.update({
    where: { id: userId },
    data: { publicKey, encryptedPrivateKey },
  });

  return c.json({ message: "Keys stored" });
});

// GET /api/keys/my-keys — Fetch my encrypted private key backup
keys.get("/my-keys", async (c) => {
  const { userId } = c.get("user");

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { publicKey: true, encryptedPrivateKey: true },
  });

  return c.json({
    publicKey: user?.publicKey ?? null,
    encryptedPrivateKey: user?.encryptedPrivateKey ?? null,
  });
});

// ── Creator CEK management ────────────────────────────────────────────────────

// POST /api/keys/content-key — Creator stores self-wrapped CEK backup + ECDH pub key
keys.post("/content-key", async (c) => {
  const { userId } = c.get("user");
  const body = await c.req.json<{ encryptedCek: string; ecdhPubKey?: string }>();

  if (!body.encryptedCek) {
    return c.json({ error: "encryptedCek is required" }, 400);
  }

  await db.creatorContentKey.upsert({
    where: { creatorId: userId },
    update: {
      encryptedCek: body.encryptedCek,
      ...(body.ecdhPubKey ? { ecdhPubKey: body.ecdhPubKey } : {}),
    },
    create: {
      creatorId:   userId,
      encryptedCek: body.encryptedCek,
      ecdhPubKey:  body.ecdhPubKey ?? null,
    },
  });

  return c.json({ message: "Content key stored" });
});

// GET /api/keys/content-key — Creator fetches their self-wrapped CEK backup
keys.get("/content-key", async (c) => {
  const { userId } = c.get("user");

  const key = await db.creatorContentKey.findUnique({
    where: { creatorId: userId },
  });

  return c.json({
    encryptedCek: key?.encryptedCek ?? null,
    ecdhPubKey:   key?.ecdhPubKey  ?? null,
  });
});

// ── CEK grant flow (blind_id model) ──────────────────────────────────────────

// GET /api/keys/pending-grants — Creator gets subscribers who need CEK grants.
//
// Privacy guarantee: returns only (subscriptionId, blindId, subscriberEcdhPub).
// Creator never sees subscriber wallet address or username.
keys.get("/pending-grants", async (c) => {
  const { userId } = c.get("user");

  const pending = await db.subscription.findMany({
    where: {
      creatorId:        userId,
      status:           "active",
      subscriberEcdhPub: { not: null },
      encryptedCek:     null,
    },
    select: {
      id:               true,
      blindId:          true,
      subscriberEcdhPub: true,
    },
  });

  type PendingSub = (typeof pending)[number];
  const pendingGrants = pending
    .filter((s: PendingSub) => s.subscriberEcdhPub)
    .map((s: PendingSub) => ({
      subscriptionId:    s.id,
      blindId:           s.blindId,          // hash only — not a wallet address
      subscriberPublicKey: s.subscriberEcdhPub!, // ECDH pub key for CEK wrapping
    }));

  return c.json({ pendingGrants });
});

// POST /api/keys/grant — Creator sends wrapped CEK for one subscriber
keys.post("/grant", async (c) => {
  const { userId } = c.get("user");
  const { subscriptionId, encryptedCek } = await c.req.json<{
    subscriptionId: string;
    encryptedCek: string;
  }>();

  if (!subscriptionId || !encryptedCek) {
    return c.json({ error: "subscriptionId and encryptedCek are required" }, 400);
  }

  const subscription = await db.subscription.findUnique({
    where: { id: subscriptionId },
    select: { id: true, creatorId: true, status: true },
  });

  if (!subscription || subscription.creatorId !== userId) {
    return c.json({ error: "Subscription not found" }, 404);
  }
  if (subscription.status !== "active") {
    return c.json({ error: "Subscription is not active" }, 400);
  }

  await db.subscription.update({
    where: { id: subscriptionId },
    data:  { encryptedCek },
  });

  return c.json({ message: "Key granted" });
});

// POST /api/keys/grant-bulk — Creator sends wrapped CEKs for multiple subscribers
keys.post("/grant-bulk", async (c) => {
  const { userId } = c.get("user");
  const { grants } = await c.req.json<{
    grants: Array<{ subscriptionId: string; encryptedCek: string }>;
  }>();

  if (!grants?.length) {
    return c.json({ error: "grants array is required" }, 400);
  }

  const subIds = grants.map((g) => g.subscriptionId);
  const subs = await db.subscription.findMany({
    where: { id: { in: subIds }, creatorId: userId, status: "active" },
    select: { id: true },
  });
  const validIds = new Set(subs.map((s: { id: string }) => s.id));

  let granted = 0;
  for (const grant of grants) {
    if (validIds.has(grant.subscriptionId)) {
      await db.subscription.update({
        where: { id: grant.subscriptionId },
        data:  { encryptedCek: grant.encryptedCek },
      });
      granted++;
    }
  }

  return c.json({ message: `Granted ${granted} keys` });
});

// GET /api/keys/subscriber-key/:creatorId?blindId=...
// Subscriber fetches their wrapped CEK + creator's ECDH public key.
//
// Privacy: subscriber presents blindId (a hash) — never their wallet address.
// Backend looks up subscription by (blindId, creatorId) and returns only the
// data the subscriber needs to decrypt content.
keys.get("/subscriber-key/:creatorId", async (c) => {
  const creatorId = c.req.param("creatorId");
  const blindId   = c.req.query("blindId");

  if (!blindId) {
    return c.json({ error: "blindId query param required" }, 400);
  }

  const subscription = await db.subscription.findUnique({
    where: { blindId_creatorId: { blindId, creatorId } },
    select: { status: true, encryptedCek: true },
  });

  if (!subscription || subscription.status !== "active") {
    return c.json({ error: "No active subscription" }, 403);
  }

  // Fetch creator's ECDH public key (stored on their User or CreatorContentKey)
  const creatorKey = await db.creatorContentKey.findUnique({
    where: { creatorId },
    select: { ecdhPubKey: true },
  });
  // Fall back to User.publicKey (the ECDH key stored on login)
  const creatorPublicKey = creatorKey?.ecdhPubKey ?? (await db.user.findUnique({
    where: { id: creatorId },
    select: { publicKey: true },
  }))?.publicKey ?? null;

  return c.json({
    encryptedCek:    subscription.encryptedCek ?? null,
    creatorPublicKey,
    pending:         !subscription.encryptedCek,
  });
});

export default keys;
