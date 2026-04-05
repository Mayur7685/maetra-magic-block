import { Hono } from "hono";
import { db } from "../lib/db.js";
import { authMiddleware } from "../middleware/auth.js";
import { confirmTx } from "../lib/chain-verify.js";

const subscriptions = new Hono();
subscriptions.use("*", authMiddleware);

// GET /api/subscriptions — List subscriptions where the caller is the creator.
//
// Privacy note: subscriber identities are never stored in the DB.
// This endpoint only exposes what the creator already knows (count + blind IDs).
subscriptions.get("/", async (c) => {
  const { userId } = c.get("user");

  const subs = await db.subscription.findMany({
    where: { creatorId: userId, status: "active" },
    orderBy: { startedAt: "desc" },
  });

  type Sub = (typeof subs)[number];
  return c.json({
    subscriptions: subs.map((s: Sub) => ({
      id:        s.id,
      blindId:   s.blindId,   // hash only — no wallet address
      creatorId: s.creatorId,
      status:    s.status,
      priceUsdc: s.priceUsdc?.toString(),
      startedAt: s.startedAt,
      expiresAt: s.expiresAt,
    })),
  });
});

// POST /api/subscriptions/subscribe/:creatorId — Register a subscription.
//
// Privacy model:
//   - subscriber presents their blind_id (SHA-256 hash) — not their wallet address
//   - the DB record has NO subscriber user FK (blind_id scheme)
//   - txSig is the Solana signature from the PER subscribe instruction
subscriptions.post("/subscribe/:creatorId", async (c) => {
  const creatorId = c.req.param("creatorId");
  const body = await c.req.json<{ blindId: string; txSig?: string; subscriberEcdhPub?: string }>();
  const { blindId, txSig, subscriberEcdhPub } = body;

  if (!blindId) {
    return c.json({ error: "blindId required" }, 400);
  }

  const creator = await db.user.findUnique({ where: { id: creatorId } });
  if (!creator) {
    return c.json({ error: "Creator not found" }, 404);
  }

  // Fetch any existing record (active or cancelled)
  const existing = await db.subscription.findUnique({
    where: { blindId_creatorId: { blindId, creatorId } },
  });

  // Already active — idempotent
  if (existing?.status === "active") {
    return c.json({
      subscription: { ...existing, priceUsdc: existing.priceUsdc?.toString() ?? null },
    }, 200);
  }

  // If paid tier, a txSig proving payment is required.
  // This applies to both first-time subscribers and re-subscribers after cancellation.
  if (creator.subscriptionPriceUsdc > 0n) {
    if (!txSig) {
      return c.json({ error: "txSig required for paid subscription" }, 402);
    }
    // Prevent reuse of a txSig that's already tied to a currently active subscription
    const txReused = await db.subscription.findFirst({
      where: { txSig, status: "active" },
    });
    if (txReused) {
      return c.json({ error: "Transaction already used" }, 409);
    }
    // Confirm on-chain
    await confirmTx(txSig).catch((err) => {
      throw Object.assign(new Error(`On-chain verification failed: ${err.message}`), { status: 402 });
    });
  }

  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 30);

  const subscription = await db.subscription.upsert({
    where: { blindId_creatorId: { blindId, creatorId } },
    update: {
      status:           "active",
      startedAt:        new Date(),
      expiresAt,
      txSig:            txSig ?? null,
      subscriberEcdhPub: subscriberEcdhPub ?? null,
      encryptedCek:     null, // clear any old grant on re-subscribe
    },
    create: {
      blindId,
      creatorId,
      status:           "active",
      priceUsdc:        creator.subscriptionPriceUsdc,
      expiresAt,
      txSig:            txSig ?? null,
      subscriberEcdhPub: subscriberEcdhPub ?? null,
    },
  });

  return c.json({
    subscription: { ...subscription, priceUsdc: subscription.priceUsdc?.toString() ?? null },
  }, 201);
});

// GET /api/subscriptions/check/:creatorId?blindId=... — Check own subscription.
//
// Subscriber presents their blindId to check if they have an active subscription.
// The backend returns status without revealing any identity information.
subscriptions.get("/check/:creatorId", async (c) => {
  const creatorId = c.req.param("creatorId");
  const blindId = c.req.query("blindId");

  if (!blindId) {
    return c.json({ error: "blindId required" }, 400);
  }

  const subscription = await db.subscription.findUnique({
    where: { blindId_creatorId: { blindId, creatorId } },
  });

  const active = subscription?.status === "active";
  return c.json({
    active,
    subscription: active ? {
      id:        subscription!.id,
      blindId:   subscription!.blindId,
      creatorId: subscription!.creatorId,
      status:    subscription!.status,
      priceUsdc: subscription!.priceUsdc?.toString(),
      startedAt: subscription!.startedAt,
      expiresAt: subscription!.expiresAt,
    } : null,
  });
});

// DELETE /api/subscriptions/subscribe/:creatorId — Cancel subscription.
// Caller must provide the blindId that identifies their subscription.
subscriptions.delete("/subscribe/:creatorId", async (c) => {
  const creatorId = c.req.param("creatorId");
  const body = await c.req.json<{ blindId: string }>();
  const { blindId } = body;

  if (!blindId) {
    return c.json({ error: "blindId required" }, 400);
  }

  const subscription = await db.subscription.findUnique({
    where: { blindId_creatorId: { blindId, creatorId } },
  });
  if (!subscription) {
    return c.json({ error: "Subscription not found" }, 404);
  }

  await db.subscription.update({
    where: { id: subscription.id },
    data:  { status: "cancelled" },
  });

  return c.json({ message: "Subscription cancelled" });
});

export default subscriptions;
