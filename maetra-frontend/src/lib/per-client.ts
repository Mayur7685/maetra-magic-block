/**
 * MagicBlock ER/TEE connection helpers.
 *
 * Architecture:
 *  - erConnection  — ConnectionMagicRouter pointed at devnet router.
 *                    Auto-routes to ER or TEE based on delegation status.
 *                    Used for: submit_performance, opt_into_leaderboard,
 *                    and any future ER subscription transactions.
 *  - baseConnection — Plain Connection to Solana devnet.
 *                     Used for: base-layer init/delegation txs and reads.
 *
 * TEE validator (Intel TDX, devnet):
 *   FnE6VJT5QNZdedZPnCoLsARgBwoE6DeJNjBs2H1gySXA
 *   When delegating PerformanceVault / LeaderboardEntry, pass this
 *   pubkey as the `validator` account to pin accounts to the TEE shard.
 *   Transactions routed through erConnection will then land in TEE
 *   automatically — raw inputs never visible outside the enclave.
 */

import { Connection } from "@solana/web3.js";
import { ConnectionMagicRouter } from "@magicblock-labs/ephemeral-rollups-sdk";

export {
  MAGIC_PROGRAM_ID,
  MAGIC_CONTEXT_ID,
  DELEGATION_PROGRAM_ID,
  PERMISSION_PROGRAM_ID,
} from "@magicblock-labs/ephemeral-rollups-sdk";

export {
  delegationRecordPdaFromDelegatedAccount,
  delegationMetadataPdaFromDelegatedAccount,
  delegateBufferPdaFromDelegatedAccountAndOwnerProgram,
  permissionPdaFromAccount,
} from "@magicblock-labs/ephemeral-rollups-sdk";

export {
  createDelegatePermissionInstruction,
} from "@magicblock-labs/ephemeral-rollups-sdk";

export {
  AUTHORITY_FLAG,
  TX_LOGS_FLAG,
  type Member,
} from "@magicblock-labs/ephemeral-rollups-sdk";

export {
  getAuthToken,
  waitUntilPermissionActive,
} from "@magicblock-labs/ephemeral-rollups-sdk";

const ER_ROUTER_URL =
  (import.meta.env.VITE_MAGICBLOCK_ER_URL as string | undefined) ||
  "https://devnet-router.magicblock.app";

const BASE_RPC_URL =
  (import.meta.env.VITE_SOLANA_RPC_URL as string | undefined) ||
  "https://api.devnet.solana.com";

/** TEE validator pubkey (Intel TDX, devnet). Pass as `validator` when delegating trust accounts. */
export const TEE_VALIDATOR = "FnE6VJT5QNZdedZPnCoLsARgBwoE6DeJNjBs2H1gySXA";

/** Direct TEE RPC endpoint — used after `getAuthToken` with `?token=…` suffix. */
export const TEE_RPC_URL =
  (import.meta.env.VITE_MAGICBLOCK_TEE_URL as string | undefined) ||
  "https://tee.magicblock.app";

/**
 * ConnectionMagicRouter — auto-routes ER/TEE transactions.
 * All writable accounts must be either ALL delegated or ALL undelegated.
 */
export function getErConnection(): ConnectionMagicRouter {
  return new ConnectionMagicRouter(ER_ROUTER_URL, "confirmed");
}

/** Plain base-layer connection for standard Solana RPC calls. */
export function getBaseConnection(): Connection {
  return new Connection(BASE_RPC_URL, "confirmed");
}

// Legacy export used by existing components
export const getPerConnection = getBaseConnection;
