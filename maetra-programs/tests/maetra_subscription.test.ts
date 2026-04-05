/**
 * maetra_subscription integration tests.
 *
 * Covers: setPrice, recordSubscription, removeSubscription.
 * Uses a random blind_id to simulate a privacy-preserving subscriber.
 */

import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { expect } from "chai";
import * as crypto from "crypto";
import type { MaetraSubscription } from "../target/types/maetra_subscription";

const SUBSCRIPTION_PROGRAM_ID = new PublicKey("CqQWXZjutderrjuk7b882crFAx4zddgXFzaHcif6BBMJ");

describe("maetra_subscription", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.MaetraSubscription as Program<MaetraSubscription>;
  const creator = provider.wallet.publicKey;

  function deriveSubConfigPDA(): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("sub_config"), creator.toBuffer()],
      SUBSCRIPTION_PROGRAM_ID
    );
  }

  function deriveSubRecordPDA(blindIdBytes: Uint8Array): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("sub_record"), creator.toBuffer(), Buffer.from(blindIdBytes)],
      SUBSCRIPTION_PROGRAM_ID
    );
  }

  /** Simulate a blind_id: SHA-256(subscriber_pubkey || creator_pubkey || nonce) */
  function makeBlindId(): Uint8Array {
    const nonce = crypto.randomBytes(32);
    return new Uint8Array(
      crypto.createHash("sha256")
        .update(Buffer.concat([creator.toBuffer(), creator.toBuffer(), nonce]))
        .digest()
    );
  }

  const [subConfigPda] = deriveSubConfigPDA();

  // ── set_price ─────────────────────────────────────────────────────────────

  describe("set_price", () => {
    it("creates SubscriptionConfig with price on first call", async () => {
      const priceUsdc = new BN(10_000_000); // $10 USDC (6 decimals)

      await program.methods
        .setPrice(priceUsdc)
        .accounts({
          creator,
          subscriptionConfig: subConfigPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const config = await program.account.subscriptionConfig.fetch(subConfigPda);
      expect(config.creator.toBase58()).to.equal(creator.toBase58());
      expect(config.priceUsdc.toNumber()).to.equal(priceUsdc.toNumber());
    });

    it("updates price on subsequent calls", async () => {
      const newPrice = new BN(5_000_000); // $5 USDC

      await program.methods
        .setPrice(newPrice)
        .accounts({
          creator,
          subscriptionConfig: subConfigPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const config = await program.account.subscriptionConfig.fetch(subConfigPda);
      expect(config.priceUsdc.toNumber()).to.equal(newPrice.toNumber());
    });

    it("accepts price of 0 (free subscription)", async () => {
      await program.methods
        .setPrice(new BN(0))
        .accounts({
          creator,
          subscriptionConfig: subConfigPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const config = await program.account.subscriptionConfig.fetch(subConfigPda);
      expect(config.priceUsdc.toNumber()).to.equal(0);
    });
  });

  // ── record_subscription ───────────────────────────────────────────────────

  describe("record_subscription", () => {
    const blindId = makeBlindId();
    const [subRecordPda] = deriveSubRecordPDA(blindId);

    it("creates a SubscriptionRecord for a blind_id", async () => {
      await program.methods
        .recordSubscription(Array.from(blindId))
        .accounts({
          payer: creator,
          subscriptionRecord: subRecordPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const record = await program.account.subscriptionRecord.fetch(subRecordPda);
      expect(record.creator.toBase58()).to.equal(creator.toBase58());
      expect(Buffer.from(record.blindId).toString("hex")).to.equal(
        Buffer.from(blindId).toString("hex")
      );
      expect(record.active).to.be.true;
    });

    it("two different blind_ids produce independent records", async () => {
      const blindId2 = makeBlindId();
      const [subRecordPda2] = deriveSubRecordPDA(blindId2);

      await program.methods
        .recordSubscription(Array.from(blindId2))
        .accounts({
          payer: creator,
          subscriptionRecord: subRecordPda2,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      expect(subRecordPda.toBase58()).to.not.equal(subRecordPda2.toBase58());
      const r2 = await program.account.subscriptionRecord.fetch(subRecordPda2);
      expect(r2.active).to.be.true;
    });

    // ── remove_subscription ─────────────────────────────────────────────────

    it("remove_subscription marks the record inactive", async () => {
      await program.methods
        .removeSubscription(Array.from(blindId))
        .accounts({
          authority: creator,
          subscriptionRecord: subRecordPda,
        })
        .rpc();

      const record = await program.account.subscriptionRecord.fetch(subRecordPda);
      expect(record.active).to.be.false;
    });
  });
});
