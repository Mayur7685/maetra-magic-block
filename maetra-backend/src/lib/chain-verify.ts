/**
 * Solana transaction verification.
 * Replaces viem-based EVM chain-verify.ts from the Fhenix version.
 * Full implementation proxies to solana.ts helpers.
 */

export { confirmTx, confirmTxFlexible, getTxSigner, isValidSolanaPubkey, getSolanaConnection } from "./solana.js";
