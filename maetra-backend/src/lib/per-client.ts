/**
 * Backend PER client — routes server-initiated transactions to the Magicblock PER.
 *
 * Phase 1: returns standard Solana connections.
 * Phase 2+: will use MagicRouter from @magicblock-labs/ephemeral-rollups-sdk
 *           for transaction routing once PER-specific program instructions are ready.
 */

import { Connection } from "@solana/web3.js";
import { env } from "./env.js";

/** PER connection for sending delegated account instructions. */
export function getPerConnection(): Connection {
  return new Connection(env.MAGICBLOCK_PER_URL, "confirmed");
}
