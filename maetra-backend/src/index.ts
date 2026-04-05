import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { serve } from "@hono/node-server";
import { env } from "./lib/env.js";
import auth from "./routes/auth.js";
import profile from "./routes/profile.js";
import leaderboard from "./routes/leaderboard.js";
import posts from "./routes/posts.js";
import subscriptions from "./routes/subscriptions.js";
import exchanges from "./routes/exchanges.js";
import keys from "./routes/keys.js";
import verticals, { verticalLeaderboard } from "./routes/verticals.js";
import { startSyncScheduler } from "./jobs/syncScheduler.js";

const app = new Hono();

// Global error handler — always return JSON, never plain text
app.onError((err, c) => {
  console.error("[API Error]", err);
  return c.json({ error: "Internal server error", message: err.message }, 500);
});

// Middleware
app.use("*", logger());
app.use(
  "*",
  cors({
    origin: process.env.CORS_ORIGINS
      ? process.env.CORS_ORIGINS.split(",")
      : ["http://localhost:3000"],
    credentials: true,
  })
);

// BigInt serialization — rewrite JSON response bodies so BigInt values become strings.
// We patch only outgoing responses, not the global JSON.stringify.
app.use("*", async (c, next) => {
  await next();
  const ct = c.res.headers.get("content-type") ?? "";
  if (!ct.includes("application/json")) return;
  const text = await c.res.text();
  const patched = text.replace(/:(\s*)(\d{16,})/g, ':$1"$2"');
  c.res = new Response(patched, {
    status: c.res.status,
    headers: c.res.headers,
  });
});

// Routes
app.route("/api/auth", auth);
app.route("/api/profile", profile);
app.route("/api/leaderboard", leaderboard);
app.route("/api/posts", posts);
app.route("/api/subscriptions", subscriptions);
app.route("/api/exchanges", exchanges);
app.route("/api/keys", keys);
app.route("/api/verticals", verticals);
app.route("/api/leaderboard", verticalLeaderboard);

// Health check
app.get("/api/health", (c) => {
  return c.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Start server
console.log(`Maetra API starting on port ${env.PORT}...`);
serve({
  fetch: app.fetch,
  port: env.PORT,
});
console.log(`Maetra API running at http://localhost:${env.PORT}`);

// Background jobs
startSyncScheduler();
