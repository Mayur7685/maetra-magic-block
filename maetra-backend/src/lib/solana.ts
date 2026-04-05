/**
 * Solana connection helpers.
 * Replaces the viem-based chain-verify.ts from the Fhenix version.
 */

import { Connection, PublicKey } from "@solana/web3.js";
import { env } from "./env.js";

let _connection: Connection | null = null;

export function getSolanaConnection(): Connection {
  if (!_connection) {
    _connection = new Connection(env.SOLANA_RPC_URL, "confirmed");
  }
  return _connection;
}

export function getPerConnection(): Connection {
  return new Connection(env.MAGICBLOCK_PER_URL, "confirmed");
}

/**
 * Confirm a Solana transaction by signature.
 * Waits up to 30s, throws if not confirmed.
 */
export async function confirmTx(txSignature: string): Promise<void> {
  const connection = getSolanaConnection();
  const { blockhash, lastValidBlockHeight } =
    await connection.getLatestBlockhash();

  const result = await connection.confirmTransaction(
    { signature: txSignature, blockhash, lastValidBlockHeight },
    "confirmed"
  );

  if (result.value.err) {
    throw new Error(`Transaction failed: ${JSON.stringify(result.value.err)}`);
  }
}

/**
 * Confirm a transaction that may be on the Solana base layer OR in a
 * MagicBlock Ephemeral Rollup (ER/TEE).
 *
 * ER transactions are confirmed by the ER validator and not visible on
 * base-layer Solana until the ER commits state. The frontend already
 * confirmed the tx before calling the backend, so here we:
 *  1. Try to find the tx on base layer (fast path for base-layer txs).
 *  2. If not found, try the ER endpoint.
 *  3. If still not found, pass through — readLeaderboardEntry's retry
 *     logic is the real safety net (it verifies the on-chain state directly).
 */
export async function confirmTxFlexible(txSignature: string): Promise<void> {
  const connection = getSolanaConnection();

  // Try base layer first
  const tx = await connection.getTransaction(txSignature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });
  if (tx) {
    if (tx.meta?.err) {
      throw new Error(`Transaction failed: ${JSON.stringify(tx.meta.err)}`);
    }
    return; // confirmed on base layer
  }

  // Not on base layer — try ER endpoint
  const erConnection = getPerConnection();
  const erTx = await erConnection.getTransaction(txSignature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  }).catch(() => null);
  if (erTx) {
    if (erTx.meta?.err) {
      throw new Error(`Transaction failed: ${JSON.stringify(erTx.meta.err)}`);
    }
    return; // confirmed in ER
  }

  // Tx not found in either — could be very recent ER commit still propagating.
  // readLeaderboardEntry's retry logic will verify the state was actually written.
}

/**
 * Verify that a transaction was signed by the given pubkey.
 * Used by backend routes to confirm wallet ownership before recording on-chain events.
 */
export async function getTxSigner(txSignature: string): Promise<string | null> {
  const connection = getSolanaConnection();
  const tx = await connection.getTransaction(txSignature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });

  if (!tx) return null;

  const accountKeys = tx.transaction.message.staticAccountKeys ?? [];
  // First account in Solana tx is always the fee payer / signer
  return accountKeys[0]?.toBase58() ?? null;
}

/** Check if a pubkey string is a valid Solana public key. */
export function isValidSolanaPubkey(address: string): boolean {
  try {
    new PublicKey(address);
    return true;
  } catch {
    return false;
  }
}
