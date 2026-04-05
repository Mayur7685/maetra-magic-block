import { Hono } from "hono";
import { db } from "../lib/db.js";
import { authMiddleware } from "../middleware/auth.js";

const profile = new Hono();
profile.use("*", authMiddleware);

// GET /api/profile/me
profile.get("/me", async (c) => {
  const { userId } = c.get("user");

  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      username: true,
      displayName: true,
      bio: true,
      xHandle: true,
      solanaAddress: true,
      role: true,
      subscriptionPriceUsdc: true,
      createdAt: true,
    },
  });

  if (!user) {
    return c.json({ error: "User not found" }, 404);
  }

  return c.json({
    user: {
      ...user,
      subscriptionPriceUsdc: user.subscriptionPriceUsdc.toString(),
    },
  });
});

// PUT /api/profile/me
profile.put("/me", async (c) => {
  const { userId } = c.get("user");
  const body = await c.req.json<{
    username?: string;
    displayName?: string;
    bio?: string;
    xHandle?: string;
    role?: string;
    subscriptionPriceUsdc?: number;
  }>();

  if (body.username) {
    const existing = await db.user.findUnique({ where: { username: body.username } });
    if (existing && existing.id !== userId) {
      return c.json({ error: "Username already taken" }, 409);
    }
  }

  const user = await db.user.update({
    where: { id: userId },
    data: {
      ...(body.username !== undefined && { username: body.username }),
      ...(body.displayName !== undefined && { displayName: body.displayName }),
      ...(body.bio !== undefined && { bio: body.bio }),
      ...(body.xHandle !== undefined && { xHandle: body.xHandle }),
      ...(body.role !== undefined && { role: body.role }),
      ...(body.subscriptionPriceUsdc !== undefined && {
        subscriptionPriceUsdc: BigInt(body.subscriptionPriceUsdc),
      }),
    },
    select: {
      id: true,
      email: true,
      username: true,
      displayName: true,
      bio: true,
      xHandle: true,
      solanaAddress: true,
      role: true,
      subscriptionPriceUsdc: true,
    },
  });

  return c.json({
    user: {
      ...user,
      subscriptionPriceUsdc: user.subscriptionPriceUsdc.toString(),
    },
  });
});

// POST /api/profile/connect-wallet
// Accepts Solana address — kept as /connect-wallet for frontend API compat
profile.post("/connect-wallet", async (c) => {
  const { userId } = c.get("user");
  const { solanaAddress } = await c.req.json<{ solanaAddress?: string }>();

  if (!solanaAddress) {
    return c.json({ error: "Solana address is required" }, 400);
  }

  // Ensure the wallet isn't already connected to a different account
  const existing = await db.user.findUnique({ where: { solanaAddress } });
  if (existing && existing.id !== userId) {
    return c.json({ error: "Wallet already connected to another account" }, 409);
  }

  const user = await db.user.update({
    where: { id: userId },
    data: { solanaAddress },
    select: { id: true, solanaAddress: true },
  });

  return c.json({ user });
});

export default profile;
