/**
 * Background sync scheduler — runs periodic re-syncs for all active DataSources.
 *
 * Default schedule: every 6 hours (matches PLAN.md spec).
 * Override with DEFAULT_SYNC_INTERVAL_HOURS env var.
 *
 * Logic per run:
 *  1. Group active DataSources by (userId, vertical)
 *  2. For each group, call the appropriate sync service
 *  3. Errors are isolated per user — one failure doesn't block others
 */

import cron from "node-cron";
import { db } from "../lib/db.js";
import { syncTrading } from "../services/sync/trading.js";
import { syncDefiYield } from "../services/sync/defiYield.js";
import { syncPredictions } from "../services/sync/predictions.js";

const INTERVAL_HOURS = parseInt(process.env.DEFAULT_SYNC_INTERVAL_HOURS || "6", 10);

// Build cron expression from interval hours: "0 */N * * *"
function buildCronExpr(hours: number): string {
  return hours === 1 ? "0 * * * *" : `0 */${hours} * * *`;
}

export async function runSyncForAllUsers(): Promise<void> {
  console.log("[SyncScheduler] Starting scheduled sync run…");

  // Collect distinct (userId, vertical) pairs that have at least one active source
  const sources = await db.dataSource.findMany({
    select: { userId: true, vertical: true },
    distinct: ["userId", "vertical"],
  });

  let synced = 0;
  let errors = 0;

  for (const { userId, vertical } of sources) {
    try {
      if (vertical === "TRADING") {
        await syncTrading(userId);
      } else if (vertical === "DEFI_YIELD") {
        await syncDefiYield(userId);
      } else if (vertical === "PREDICTION") {
        await syncPredictions(userId);
      }
      synced++;
    } catch (err) {
      errors++;
      console.error(`[SyncScheduler] Failed for userId=${userId} vertical=${vertical}:`, err);
    }
  }

  console.log(`[SyncScheduler] Done — ${synced} synced, ${errors} errors`);
}

/**
 * Register the cron job. Called once on server startup.
 * Returns the scheduled task so callers can stop it in tests.
 */
export function startSyncScheduler(): ReturnType<typeof cron.schedule> {
  const expr = buildCronExpr(INTERVAL_HOURS);
  console.log(`[SyncScheduler] Scheduling background sync every ${INTERVAL_HOURS}h (${expr})`);

  const task = cron.schedule(expr, () => {
    runSyncForAllUsers().catch((err) =>
      console.error("[SyncScheduler] Unhandled error in sync run:", err)
    );
  });

  return task;
}
