/**
 * useMaetraPrograms — central hook for all Maetra on-chain interactions.
 *
 * Phase 3 (MagicBlock ER/TEE):
 *  - submit_performance       → TEE via Magic Router (raw inputs never on base layer)
 *  - opt_into_leaderboard     → TEE via Magic Router (commits score only to base layer)
 *  - delegate_vault/leaderboard → base layer (one-time creator setup)
 *  - subscribe/removeSubscription → base layer (blind_id privacy, no ER needed)
 */

import { useWallet } from "@solana/wallet-adapter-react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useMemo, useRef } from "react";
import { Connection, PublicKey, SendTransactionError, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmRawTransaction } from "@solana/web3.js";
import {
  getAssociatedTokenAddress,
  createTransferInstruction,
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
} from "@solana/spl-token";
import { AnchorProvider, Program, Idl } from "@coral-xyz/anchor";
import {
  getErConnection,
  DELEGATION_PROGRAM_ID,
  PERMISSION_PROGRAM_ID,
  TEE_VALIDATOR,
  TEE_RPC_URL,
  permissionPdaFromAccount,
  AUTHORITY_FLAG,
  TX_LOGS_FLAG,
  getAuthToken,
} from "@/lib/per-client";
import {
  TRUST_PROGRAM_ID,
  SUBSCRIPTION_PROGRAM_ID,
  KEY_ESCROW_PROGRAM_ID,
  CONTENT_PROGRAM_ID,
  deriveScoreAccountPDA,
  deriveSubscriptionConfigPDA,
  deriveKeyEscrowPDA,
  derivePostCounterPDA,
  deriveContentRecordPDA,
} from "@/lib/programs";
import { deriveBlindId } from "@/lib/crypto";
import maetraTrustIdl from "@/lib/idl/maetra_trust.json";
import maetraSubscriptionIdl from "@/lib/idl/maetra_subscription.json";

// Vertical enum matching the Rust program
export const Vertical = {
  Trading:    0,
  DefiYield:  1,
  Prediction: 2,
} as const;
export type VerticalValue = (typeof Vertical)[keyof typeof Vertical];

// ── Anchor discriminators (sha256("global:<name>")[0..8]) ────────────────────

// maetra_trust
const DISC_INIT_VAULT              = Buffer.from([77, 79, 85, 150, 33, 217, 52, 106]);
const DISC_CREATE_VAULT_PERMISSION = Buffer.from([95, 121, 57, 77, 190, 80, 103, 198]);
const DISC_DELEGATE_VAULT          = Buffer.from([166, 89, 17, 247, 90, 45, 115, 224]);
const DISC_INIT_LEADERBOARD        = Buffer.from([70, 179, 5, 151, 152, 16, 47, 15]);
const DISC_DELEGATE_LEADERBOARD    = Buffer.from([80, 13, 133, 118, 196, 123, 45, 102]);
const DISC_SUBMIT_PERFORMANCE      = Buffer.from([117, 17, 37, 108, 0, 28, 78, 243]);
const DISC_OPT_INTO_LEADERBOARD    = Buffer.from([214, 171, 14, 102, 167, 23, 38, 106]);
const DISC_UNDELEGATE_ALL          = Buffer.from([85, 123, 97, 145, 66, 22, 252, 69]);

// maetra_subscription
const DISC_SET_PRICE             = Buffer.from([16, 19, 182, 8, 149, 83, 72, 181]);
const DISC_DELEGATE_CONFIG       = Buffer.from([11, 27, 17, 32, 94, 173, 196, 237]);
const DISC_RECORD_SUBSCRIPTION   = Buffer.from([220, 114, 178, 155, 208, 163, 183, 1]);
const DISC_REMOVE_SUBSCRIPTION   = Buffer.from([115, 4, 5, 108, 220, 122, 181, 240]);

// maetra_key_escrow
const DISC_INIT_ESCROW           = Buffer.from([70, 46, 40, 23, 6, 11, 81, 139]);
const DISC_SET_ECDH_PUB          = Buffer.from([94, 179, 104, 175, 81, 138, 38, 137]);
const DISC_RECORD_CEK_GRANT      = Buffer.from([145, 103, 37, 8, 238, 9, 150, 92]);

// maetra_content
const DISC_PUBLISH_CONTENT       = Buffer.from([41, 221, 254, 187, 108, 89, 149, 156]);

// ContentRecord account discriminator (for on-chain reads)
const DISC_CONTENT_RECORD        = Buffer.from([22, 30, 119, 161, 251, 124, 237, 60]);

// Devnet USDC mint — swap for mainnet when deploying
const USDC_MINT = new PublicKey(
  (import.meta.env.VITE_USDC_MINT as string | undefined) ||
    "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU" // devnet USDC
);

/**
 * Convert a JWK ECDH P-256 public key to uncompressed 65-byte format:
 * 0x04 || x (32 bytes) || y (32 bytes)
 */
async function ecdhJwkToUncompressedBytes(jwkJson: string): Promise<Uint8Array> {
  const jwk = JSON.parse(jwkJson) as { x: string; y: string };
  const decode = (b64url: string) => {
    const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  };
  const x = decode(jwk.x);
  const y = decode(jwk.y);
  const out = new Uint8Array(65);
  out[0] = 0x04;
  out.set(x, 1);
  out.set(y, 33);
  return out;
}

/** Derive CekGrantRecord PDA: ["cek_grant", creator, blind_id] */
function deriveCekGrantPDA(creatorPubkey: PublicKey, blindIdBytes: Uint8Array): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("cek_grant"), creatorPubkey.toBuffer(), Buffer.from(blindIdBytes)],
    KEY_ESCROW_PROGRAM_ID
  );
}

/** Derive sub_record PDA: ["sub_record", creator, blind_id_bytes] */
function deriveSubRecordPDA(creatorPubkey: PublicKey, blindIdBytes: Uint8Array): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("sub_record"), creatorPubkey.toBuffer(), Buffer.from(blindIdBytes)],
    SUBSCRIPTION_PROGRAM_ID
  );
}

function encodeU8(v: number): Buffer {
  const b = Buffer.alloc(1);
  b.writeUInt8(v);
  return b;
}
function encodeU32(v: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v);
  return b;
}

export function useMaetraPrograms() {
  const wallet = useWallet();
  const { publicKey, sendTransaction, signTransaction, signMessage } = wallet;
  const { connection } = useConnection();
  const erConnection = getErConnection();

  // TEE auth state — persists across renders via refs (like nullmeet)
  const authTokenRef = useRef<{ token: string; expiresAt: number } | null>(null);
  const teeConnectionRef = useRef<Connection | null>(null);

  // Anchor program clients — Anchor auto-resolves all PDAs from the IDL
  const program = useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const provider = new AnchorProvider(connection, wallet as any, { commitment: "confirmed" });
    return new Program(maetraTrustIdl as Idl, provider);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection, publicKey]);

  const subProgram = useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const provider = new AnchorProvider(connection, wallet as any, { commitment: "confirmed" });
    return new Program(maetraSubscriptionIdl as Idl, provider);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection, publicKey]);

  // ── Base-layer send/confirm ───────────────────────────────────────────────

  /** Send a transaction to Solana base layer and wait for confirmation. */
  async function sendAndConfirm(tx: Transaction): Promise<string> {
    if (!publicKey) throw new Error("Wallet not connected");
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
    tx.recentBlockhash = blockhash;
    tx.feePayer = publicKey;

    const sim = await connection.simulateTransaction(tx);
    if (sim.value.err) {
      const logs = sim.value.logs?.join("\n") ?? JSON.stringify(sim.value.err);
      throw new Error(`Transaction simulation failed:\n${logs}`);
    }

    try {
      // skipPreflight: our explicit simulation above already ran — skip the wallet
      // adapter's duplicate preflight so the tx reaches the chain and getLogs() works.
      const sig = await sendTransaction(tx, connection, { skipPreflight: true });
      const result = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");

      // confirmTransaction resolves even for failed txns — check the error explicitly
      if (result.value.err) {
        const txInfo = await connection.getTransaction(sig, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        }).catch(() => null);
        const logs = txInfo?.meta?.logMessages?.join("\n") ?? JSON.stringify(result.value.err);
        throw new Error(`Transaction failed (${sig.slice(0, 8)}…):\n${logs}`);
      }

      return sig;
    } catch (err) {
      if (err instanceof SendTransactionError) {
        const logs = await err.getLogs(connection).catch(() => null);
        const logText = Array.isArray(logs) ? logs.join("\n") : String(logs ?? err.message);
        throw new Error(`Transaction failed:\n${logText}`);
      }
      throw err;
    }
  }

  // ── TEE authentication (one-time per session) ────────────────────────────

  /**
   * Authenticate with the MagicBlock TEE using a wallet-signed message.
   * Stores the auth token and direct TEE connection in refs (like nullmeet).
   * Must be called before any TEE transaction (submitPerformance, optIntoLeaderboard).
   */
  async function authenticateTee(): Promise<void> {
    if (!publicKey || !signMessage) throw new Error("Wallet not connected");

    // Reuse existing token if still valid
    const existing = authTokenRef.current;
    if (existing && existing.expiresAt > Date.now() + 60_000) return;

    const authToken = await getAuthToken(TEE_RPC_URL, publicKey, signMessage);
    authTokenRef.current = authToken;

    const teeUrl = `${TEE_RPC_URL}?token=${authToken.token}`;
    teeConnectionRef.current = new Connection(teeUrl, {
      wsEndpoint: teeUrl.replace("https://", "wss://"),
      commitment: "confirmed",
    });
  }

  // ── ER/TEE send/confirm ───────────────────────────────────────────────────

  /**
   * Send via Magic Router (ER routing based on delegation status).
   * All writable accounts must be consistently delegated or undelegated.
   */
  async function sendAndConfirmViaRouter(tx: Transaction): Promise<string> {
    if (!publicKey || !signTransaction) throw new Error("Wallet not connected");
    tx.feePayer = publicKey;

    const bh = await erConnection.getLatestBlockhashForTransaction(tx);
    tx.recentBlockhash = bh.blockhash;

    const signed = await signTransaction(tx);
    const sig = await erConnection.sendRawTransaction(signed.serialize(), { skipPreflight: true });
    await erConnection.confirmTransaction(
      { signature: sig, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight },
      "confirmed"
    );
    return sig;
  }

  /**
   * Send directly to the TEE endpoint (authenticated connection).
   * Used for submit_performance and opt_into_leaderboard — same as nullmeet's signAndSendTee.
   * Must call authenticateTee() first.
   */
  async function sendAndConfirmViaTee(tx: Transaction): Promise<string> {
    if (!publicKey || !signTransaction) throw new Error("Wallet not connected");
    const teeConn = teeConnectionRef.current;
    if (!teeConn) throw new Error("TEE not authenticated — call authenticateTee() first");

    tx.feePayer = publicKey;
    tx.recentBlockhash = (await teeConn.getLatestBlockhash()).blockhash;

    const signed = await signTransaction(tx);
    try {
      const sig = await sendAndConfirmRawTransaction(teeConn, signed.serialize(), {
        skipPreflight: true,
        commitment: "confirmed",
      });
      return sig;
    } catch (err) {
      // Extract sig from timeout error and poll (same pattern as nullmeet)
      const msg = err instanceof Error ? err.message : "";
      const sigMatch = msg.match(/Check signature (\w+)/);
      if (msg.includes("was not confirmed") && sigMatch) {
        const sig = sigMatch[1];
        for (let i = 0; i < 4; i++) {
          await new Promise((r) => setTimeout(r, 5000));
          const status = await teeConn.getSignatureStatus(sig);
          if (status?.value?.confirmationStatus === "confirmed" || status?.value?.confirmationStatus === "finalized") {
            return sig;
          }
        }
      }
      throw err;
    }
  }

  // ── Permission Program (TEE access control) ──────────────────────────────

  /**
   * Create a Permission on the PerformanceVault PDA restricting read access
   * inside the TEE to the trader's wallet only.
   *
   * This calls the `create_vault_permission` Rust instruction which uses
   * invoke_signed (vault PDA signs via CPI) — cannot be done client-side.
   * Must be called BEFORE delegateVault.
   */
  async function createVaultPermission(vertical: VerticalValue): Promise<string> {
    if (!publicKey) throw new Error("Wallet not connected");
    const [vaultPda] = derivePerformanceVaultPDA(publicKey, vertical);
    const permissionPda = permissionPdaFromAccount(vaultPda);

    // Idempotent — skip if permission already exists
    if (await connection.getAccountInfo(permissionPda)) return "";

    // Borsh-encode Option<Vec<Member>> = Some([{ flags, pubkey: trader }])
    const flags = AUTHORITY_FLAG | TX_LOGS_FLAG;
    const memberBytes = Buffer.alloc(33);
    memberBytes.writeUInt8(flags, 0);
    publicKey.toBuffer().copy(memberBytes, 1);
    const membersData = Buffer.concat([
      Buffer.from([1]),           // Option::Some
      Buffer.from([1, 0, 0, 0]), // vec length = 1 (u32 LE)
      memberBytes,                // Member { flags, pubkey }
    ]);

    const data = Buffer.concat([DISC_CREATE_VAULT_PERMISSION, encodeU8(vertical), membersData]);
    const ix = new TransactionInstruction({
      programId: TRUST_PROGRAM_ID,
      keys: [
        { pubkey: publicKey,               isSigner: true,  isWritable: true },
        { pubkey: vaultPda,                isSigner: false, isWritable: false },
        { pubkey: permissionPda,           isSigner: false, isWritable: true },
        { pubkey: PERMISSION_PROGRAM_ID,   isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    });
    return sendAndConfirm(new Transaction().add(ix));
  }

  // ── One-time setup: init + delegate ScoreAccount ────────────────────────

  /**
   * Initialise a ScoreAccount on base layer (once per trader+vertical).
   * Idempotent — no-op if account already exists.
   */
  async function initScoreIfNeeded(vertical: VerticalValue): Promise<void> {
    if (!publicKey) throw new Error("Wallet not connected");
    const [scorePda] = deriveScoreAccountPDA(publicKey, vertical);
    if (await connection.getAccountInfo(scorePda)) return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ix = await (program.methods as any)
      .initScore(vertical)
      .accounts({ trader: publicKey, scoreAccount: scorePda })
      .instruction();
    await sendAndConfirm(new Transaction().add(ix));
  }

  /**
   * Delegate ScoreAccount to TEE validator (one-time per trader+vertical).
   * Uses Anchor client — matches docs pattern exactly (like nullmeet's delegatePda).
   * The #[delegate] macro on the Rust side handles all buffer/record/metadata PDAs.
   */
  async function delegateScoreAccount(vertical: VerticalValue): Promise<string> {
    if (!publicKey) throw new Error("Wallet not connected");
    const [scorePda] = deriveScoreAccountPDA(publicKey, vertical);
    const validatorPubkey = new PublicKey(TEE_VALIDATOR);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ix = await (program.methods as any)
      .delegateScore(vertical)
      .accounts({ payer: publicKey, scoreAccount: scorePda, validator: validatorPubkey })
      .instruction();
    return sendAndConfirm(new Transaction().add(ix));
  }

  /**
   * Delegate SubscriptionConfig to the regular ER (one-time per creator).
  /**
   * Delegate SubscriptionConfig to the regular ER (one-time per creator).
   * Uses Anchor client — Anchor resolves all buffer/record/metadata PDAs automatically.
   * After this, record_subscription transactions are routed to ER via Magic Router.
   */
  async function delegateSubscriptionConfig(): Promise<string> {
    if (!publicKey) throw new Error("Wallet not connected");
    const [configPda] = deriveSubscriptionConfigPDA(publicKey);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ix = await (subProgram.methods as any)
      .delegateConfig()
      .accounts({ creator: publicKey, subscriptionConfig: configPda, validator: null })
      .instruction();
    return sendAndConfirm(new Transaction().add(ix));
  }

  // ── Phase 2: maetra_trust (simplified) ──────────────────────────────────

  /**
   * Full upload flow (auto-setup + TEE submission + commit):
   *  1. init_score       (base layer, idempotent)
   *  2. delegate_score   (base layer, idempotent — skipped if already delegated)
   *  3. compute_and_publish (TEE) — inputs computed privately, only score committed
   *
   * `onTeeReady` fires after delegation is confirmed, before the TEE tx.
   *
   * Raw inputs (i1–i5) are instruction args to the TEE — never stored on-chain.
   */
  async function submitPerformance(
    vertical: VerticalValue,
    inputs: { i1: number; i2: number; i3: number; i4: number; i5: number },
    onTeeReady?: () => void
  ): Promise<string> {
    if (!publicKey) throw new Error("Wallet not connected");

    // Step 1: ensure ScoreAccount exists on base layer
    await initScoreIfNeeded(vertical);

    // Step 2: delegate to TEE (idempotent — skip if already delegated)
    const [scorePda] = deriveScoreAccountPDA(publicKey, vertical);
    const scoreInfo = await connection.getAccountInfo(scorePda);
    const alreadyDelegated = !!scoreInfo && scoreInfo.owner.toBase58() !== TRUST_PROGRAM_ID.toBase58();
    if (!alreadyDelegated) {
      await delegateScoreAccount(vertical);
    }

    // Signal UI: TEE setup done, now signing the TEE tx
    onTeeReady?.();

    // Step 3: compute score in TEE + commit to base layer
    const [, scoreBump] = deriveScoreAccountPDA(publicKey, vertical);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ix = await (program.methods as any)
      .computeAndPublish(vertical, inputs.i1, inputs.i2, inputs.i3, inputs.i4, inputs.i5)
      .accounts({ trader: publicKey, scoreAccount: scorePda })
      .instruction();

    await authenticateTee();
    return sendAndConfirmViaTee(new Transaction().add(ix));
  }

  /**
   * No-op shim — kept so ProofSubmitButton compiles without changes.
   * In the new program, compute_and_publish already commits the score;
   * there's no separate opt-in step.
   */
  async function optIntoLeaderboard(_vertical: VerticalValue): Promise<string> {
    return ""; // score was already committed in submitPerformance
  }

  // ── Phase 3: maetra_subscription ────────────────────────────────────────

  /**
   * Set or update the creator's subscription price on-chain.
   */
  async function setSubscriptionPrice(priceUsdc: number): Promise<string> {
    if (!publicKey) throw new Error("Wallet not connected");
    const [configPda] = deriveSubscriptionConfigPDA(publicKey);

    const priceBytes = Buffer.alloc(8);
    priceBytes.writeBigUInt64LE(BigInt(Math.round(priceUsdc)));

    const data = Buffer.concat([DISC_SET_PRICE, priceBytes]);
    const ix = new TransactionInstruction({
      programId: SUBSCRIPTION_PROGRAM_ID,
      keys: [
        { pubkey: publicKey,               isSigner: true,  isWritable: true },
        { pubkey: configPda,               isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    });
    return sendAndConfirm(new Transaction().add(ix));
  }

  /**
   * Subscribe to a creator.
   *
   * Privacy model:
   *  - blind_id = SHA-256(subscriber_pubkey || creator_pubkey || nonce)
   *  - Nonce lives only in subscriber's localStorage
   *  - The subscription record stores only the blind_id hash — never the wallet
   *
   * Routes via base layer (subscription config may or may not be delegated).
   * When config is delegated, the record is created in the ER — subscriber wallet
   * appears only in the ER, never on base-layer Solana.
   */
  async function subscribe(
    creatorPubkeyStr: string,
    priceUsdc: number
  ): Promise<string> {
    if (!publicKey) throw new Error("Wallet not connected");
    const creatorPubkey = new PublicKey(creatorPubkeyStr);

    const blindIdB64 = await deriveBlindId(publicKey.toBase58(), creatorPubkeyStr);
    const blindIdBytes = Uint8Array.from(atob(blindIdB64), (c) => c.charCodeAt(0));

    const [configPda] = deriveSubscriptionConfigPDA(creatorPubkey);
    const [recordPda] = deriveSubRecordPDA(creatorPubkey, blindIdBytes);

    const [configInfo, recordInfo] = await Promise.all([
      connection.getAccountInfo(configPda),
      connection.getAccountInfo(recordPda),
    ]);

    if (!configInfo) {
      if (priceUsdc > 0) throw new Error("Creator has not configured on-chain pricing yet");
      return ""; // Free sub with no config — backend-only
    }

    // SubscriptionRecord layout (after 8-byte discriminator):
    //   32 creator | 32 blind_id | 8 subscribed_at | 1 active
    // active flag is at byte offset 80.
    const isActiveOnChain =
      !!recordInfo && recordInfo.data.length >= 81 && recordInfo.data[80] === 1;
    const isCancelledOnChain =
      !!recordInfo && recordInfo.data.length >= 81 && recordInfo.data[80] !== 1;

    if (isActiveOnChain) return ""; // Already subscribed — nothing to do

    // Detect whether the creator's config is delegated to the ER.
    const isConfigDelegated =
      configInfo.owner.toBase58() !== SUBSCRIPTION_PROGRAM_ID.toBase58();

    // Build and send the USDC payment tx (always base layer, always separate).
    const buildAndSendPayment = async (): Promise<string> => {
      const payTx = new Transaction();
      const subscriberAta  = await getAssociatedTokenAddress(USDC_MINT, publicKey);
      const creatorAta     = await getAssociatedTokenAddress(USDC_MINT, creatorPubkey);
      const creatorAtaInfo = await connection.getAccountInfo(creatorAta);
      if (!creatorAtaInfo) {
        payTx.add(createAssociatedTokenAccountInstruction(
          publicKey, creatorAta, creatorPubkey, USDC_MINT,
          TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID
        ));
      }
      payTx.add(createTransferInstruction(
        subscriberAta, creatorAta, publicKey,
        BigInt(Math.round(priceUsdc))
      ));
      return sendAndConfirm(payTx);
    };

    // Re-subscribe path: account exists on-chain with active=false.
    // record_subscription uses `init` so it would fail — the account already exists.
    // Send payment only; use that txSig as proof. The DB upsert reactivates the record.
    if (isCancelledOnChain) {
      if (priceUsdc > 0) return buildAndSendPayment();
      return ""; // free re-subscribe — DB upsert handles reactivation
    }

    // First-time subscribe path.

    // Step 1: USDC payment (if paid)
    if (priceUsdc > 0) {
      await buildAndSendPayment();
    }

    // Step 2: subscription record — ER if config is delegated, base layer otherwise
    const data = Buffer.concat([DISC_RECORD_SUBSCRIPTION, Buffer.from(blindIdBytes)]);
    const recordTx = new Transaction().add(new TransactionInstruction({
      programId: SUBSCRIPTION_PROGRAM_ID,
      keys: [
        { pubkey: publicKey,               isSigner: true,  isWritable: true },
        { pubkey: configPda,               isSigner: false, isWritable: true },
        { pubkey: recordPda,               isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    }));

    return isConfigDelegated
      ? sendAndConfirmViaRouter(recordTx)
      : sendAndConfirm(recordTx);
  }

  /**
   * Check if the current wallet is subscribed to a creator (on-chain check).
   */
  async function checkMySubscription(creatorPubkeyStr: string): Promise<boolean> {
    if (!publicKey) return false;
    const blindIdB64 = await deriveBlindId(publicKey.toBase58(), creatorPubkeyStr);
    const blindIdBytes = Uint8Array.from(atob(blindIdB64), (c) => c.charCodeAt(0));
    const creatorPubkey = new PublicKey(creatorPubkeyStr);
    const [recordPda] = deriveSubRecordPDA(creatorPubkey, blindIdBytes);
    const account = await connection.getAccountInfo(recordPda);
    if (!account || account.data.length < 9) return false;
    // active flag offset: 8 discriminator + 32 creator + 32 blind_id + 8 timestamp = 80
    return account.data[80] === 1;
  }

  /**
   * Remove an on-chain subscription record.
   */
  async function removeSubscription(creatorPubkeyStr: string): Promise<string> {
    if (!publicKey) throw new Error("Wallet not connected");
    const creatorPubkey = new PublicKey(creatorPubkeyStr);
    const blindIdB64 = await deriveBlindId(publicKey.toBase58(), creatorPubkeyStr);
    const blindIdBytes = Uint8Array.from(atob(blindIdB64), (c) => c.charCodeAt(0));

    const [configPda] = deriveSubscriptionConfigPDA(creatorPubkey);
    const [recordPda] = deriveSubRecordPDA(creatorPubkey, blindIdBytes);

    const configInfo = await connection.getAccountInfo(configPda);
    const isConfigDelegated =
      !!configInfo && configInfo.owner.toBase58() !== SUBSCRIPTION_PROGRAM_ID.toBase58();

    const data = Buffer.concat([DISC_REMOVE_SUBSCRIPTION, Buffer.from(blindIdBytes)]);
    const ix = new TransactionInstruction({
      programId: SUBSCRIPTION_PROGRAM_ID,
      keys: [
        { pubkey: publicKey,               isSigner: true,  isWritable: true },
        { pubkey: configPda,               isSigner: false, isWritable: true },
        { pubkey: recordPda,               isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    });
    const tx = new Transaction().add(ix);
    return isConfigDelegated ? sendAndConfirmViaRouter(tx) : sendAndConfirm(tx);
  }

  // ── Phase 4: maetra_key_escrow ───────────────────────────────────────────

  async function uploadCreatorCek(ecdhPub: string, selfWrappedCek: string): Promise<string> {
    if (!publicKey) throw new Error("Wallet not connected");
    const [escrowPda] = deriveKeyEscrowPDA(publicKey);

    const tx = new Transaction();
    const escrowInfo = await connection.getAccountInfo(escrowPda);
    if (!escrowInfo) {
      tx.add(new TransactionInstruction({
        programId: KEY_ESCROW_PROGRAM_ID,
        keys: [
          { pubkey: publicKey,               isSigner: true,  isWritable: true },
          { pubkey: escrowPda,               isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: DISC_INIT_ESCROW,
      }));
    }

    const ecdhPubBytes = await ecdhJwkToUncompressedBytes(ecdhPub);
    tx.add(new TransactionInstruction({
      programId: KEY_ESCROW_PROGRAM_ID,
      keys: [
        { pubkey: publicKey, isSigner: true,  isWritable: true },
        { pubkey: escrowPda, isSigner: false, isWritable: true },
      ],
      data: Buffer.concat([DISC_SET_ECDH_PUB, Buffer.from(ecdhPubBytes)]),
    }));

    return sendAndConfirm(tx);
  }

  async function grantCekForSubscriber(blindId: string, _wrappedCekForSub: string): Promise<string> {
    if (!publicKey) throw new Error("Wallet not connected");
    const [escrowPda] = deriveKeyEscrowPDA(publicKey);
    const blindIdBytes = Uint8Array.from(atob(blindId), (c) => c.charCodeAt(0));
    const [grantPda] = deriveCekGrantPDA(publicKey, blindIdBytes);

    const data = Buffer.concat([DISC_RECORD_CEK_GRANT, Buffer.from(blindIdBytes)]);
    const ix = new TransactionInstruction({
      programId: KEY_ESCROW_PROGRAM_ID,
      keys: [
        { pubkey: publicKey,               isSigner: true,  isWritable: true },
        { pubkey: escrowPda,               isSigner: false, isWritable: true },
        { pubkey: grantPda,                isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    });
    return sendAndConfirm(new Transaction().add(ix));
  }

  async function fetchMyCek(creatorPubkeyStr: string): Promise<string | null> {
    if (!publicKey) return null;
    const blindId = await deriveBlindId(publicKey.toBase58(), creatorPubkeyStr);
    return blindId;
  }

  // ── Phase 5: maetra_content ──────────────────────────────────────────────

  async function publishContent(contentHash: Uint8Array): Promise<{ txSig: string; postId: bigint }> {
    if (!publicKey) throw new Error("Wallet not connected");
    if (contentHash.length !== 32) throw new Error("contentHash must be exactly 32 bytes");

    const [counterPda] = derivePostCounterPDA(publicKey);
    let currentCount = 0n;
    const counterInfo = await connection.getAccountInfo(counterPda);
    if (counterInfo) currentCount = counterInfo.data.readBigUInt64LE(8 + 32);

    const [contentRecordPda] = deriveContentRecordPDA(publicKey, currentCount);
    const data = Buffer.concat([DISC_PUBLISH_CONTENT, Buffer.from(contentHash)]);

    const ix = new TransactionInstruction({
      programId: CONTENT_PROGRAM_ID,
      keys: [
        { pubkey: publicKey,        isSigner: true,  isWritable: true },
        { pubkey: counterPda,       isSigner: false, isWritable: true },
        { pubkey: contentRecordPda, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data,
    });

    const txSig = await sendAndConfirm(new Transaction().add(ix));
    return { txSig, postId: currentCount };
  }

  async function fetchOnChainPosts(
    creatorPubkeyStr: string
  ): Promise<Array<{ postId: bigint; contentHash: string; createdAt: number }>> {
    const creatorPubkey = new PublicKey(creatorPubkeyStr);
    const [counterPda] = derivePostCounterPDA(creatorPubkey);
    const counterInfo = await connection.getAccountInfo(counterPda);
    if (!counterInfo) return [];
    const totalPosts = counterInfo.data.readBigUInt64LE(8 + 32);
    if (totalPosts === 0n) return [];

    const pdas: PublicKey[] = [];
    for (let i = 0n; i < totalPosts; i++) {
      const [pda] = deriveContentRecordPDA(creatorPubkey, i);
      pdas.push(pda);
    }

    const accounts = await connection.getMultipleAccountsInfo(pdas);
    const results: Array<{ postId: bigint; contentHash: string; createdAt: number }> = [];
    for (const acct of accounts) {
      if (!acct) continue;
      const buf = acct.data;
      if (buf.length < 88) continue;
      if (!buf.slice(0, 8).equals(DISC_CONTENT_RECORD)) continue;
      const postId    = buf.readBigUInt64LE(8);
      const hashBytes = buf.slice(8 + 8 + 32, 8 + 8 + 32 + 32);
      const createdAt = Number(buf.readBigInt64LE(8 + 8 + 32 + 32));
      results.push({ postId, contentHash: Buffer.from(hashBytes).toString("hex"), createdAt });
    }
    return results.sort((a, b) => (a.postId < b.postId ? -1 : 1));
  }

  async function verifyPostIntegrity(
    ciphertext: string,
    creatorPubkeyStr: string,
    chainPostId: string
  ): Promise<boolean> {
    try {
      const creatorPubkey = new PublicKey(creatorPubkeyStr);
      const postId = BigInt(chainPostId);
      const [contentRecordPda] = deriveContentRecordPDA(creatorPubkey, postId);
      const acct = await connection.getAccountInfo(contentRecordPda);
      if (!acct) return false;
      const onChainHash = acct.data.slice(8 + 8 + 32, 8 + 8 + 32 + 32);
      const enc = new TextEncoder();
      const localHashBuf = await crypto.subtle.digest("SHA-256", enc.encode(ciphertext).buffer as ArrayBuffer);
      const localHash = new Uint8Array(localHashBuf);
      return Buffer.from(localHash).equals(Buffer.from(onChainHash));
    } catch {
      return false;
    }
  }

  return {
    publicKey,
    connection,
    erConnection,
    // Compatibility shims
    connected: !!publicKey,
    pending: false as boolean,
    error: null as string | null,
    lastTxSig: null as string | null,
    // Phase 2 — trust score (TEE-routed after delegation)
    submitPerformance,
    optIntoLeaderboard,
    // TEE authentication (call before submitPerformance / optIntoLeaderboard if desired)
    authenticateTee,
    // Delegation setup (one-time per creator)
    initScoreIfNeeded,
    delegateScoreAccount,
    delegateSubscriptionConfig,
    // Phase 3 — subscriptions
    setSubscriptionPrice,
    subscribe,
    checkMySubscription,
    removeSubscription,
    /** Derive the blind_id for the current wallet + creator pair. */
    blindIdFor: (creatorPubkeyStr: string) =>
      publicKey ? deriveBlindId(publicKey.toBase58(), creatorPubkeyStr) : Promise.resolve(""),
    // Phase 4 — key escrow
    uploadCreatorCek,
    grantCekForSubscriber,
    fetchMyCek,
    blindIdBytes: async (creatorPubkeyStr: string) => {
      if (!publicKey) return null;
      return deriveBlindId(publicKey.toBase58(), creatorPubkeyStr);
    },
    // Phase 5 — content
    publishContent,
    fetchOnChainPosts,
    verifyPostIntegrity,
  };
}
