/**
 * maetra_content integration tests.
 *
 * Covers: publishContent (sequential post_id assignment), verifyContent.
 *
 * Key invariant: ContentRecord PDA seed uses post_counter.count BEFORE the tx.
 * Tests verify the sequential increment and tamper-detection via verifyContent.
 */

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { expect } from "chai";
import * as crypto from "crypto";
import type { MaetraContent } from "../target/types/maetra_content";

const CONTENT_PROGRAM_ID = new PublicKey("4FWTj2pzRW1Nnh6Ez8eW5gyZ9K5rrXfYh1R15qNdVX66");

describe("maetra_content", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.MaetraContent as Program<MaetraContent>;
  const creator = provider.wallet.publicKey;

  function derivePostCounterPDA(): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("post_counter"), creator.toBuffer()],
      CONTENT_PROGRAM_ID
    );
  }

  function deriveContentRecordPDA(postId: bigint): [PublicKey, number] {
    const idBuf = Buffer.alloc(8);
    idBuf.writeBigUInt64LE(postId);
    return PublicKey.findProgramAddressSync(
      [Buffer.from("content"), creator.toBuffer(), idBuf],
      CONTENT_PROGRAM_ID
    );
  }

  /** Simulate SHA-256(AES-GCM ciphertext) as a 32-byte content hash. */
  function makeContentHash(content: string): number[] {
    return Array.from(
      crypto.createHash("sha256").update(content).digest()
    );
  }

  const [counterPda] = derivePostCounterPDA();

  // ── publish_content ───────────────────────────────────────────────────────

  describe("publish_content", () => {
    it("creates PostCounter and first ContentRecord (post_id=0)", async () => {
      const hash0 = makeContentHash("encrypted-post-content-0");
      const [recordPda0] = deriveContentRecordPDA(0n);

      await program.methods
        .publishContent(hash0)
        .accounts({
          creator,
          postCounter: counterPda,
          contentRecord: recordPda0,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const counter = await program.account.creatorPostCounter.fetch(counterPda);
      expect(counter.count.toNumber()).to.equal(1); // incremented after assignment

      const record = await program.account.contentRecord.fetch(recordPda0);
      expect(record.postId.toNumber()).to.equal(0);
      expect(record.creator.toBase58()).to.equal(creator.toBase58());
      expect(Buffer.from(record.contentHash).toString("hex")).to.equal(
        Buffer.from(hash0).toString("hex")
      );
      expect(record.createdAt.toNumber()).to.be.greaterThan(0);
    });

    it("second publish assigns post_id=1", async () => {
      const hash1 = makeContentHash("encrypted-post-content-1");
      const [recordPda1] = deriveContentRecordPDA(1n);

      await program.methods
        .publishContent(hash1)
        .accounts({
          creator,
          postCounter: counterPda,
          contentRecord: recordPda1,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const counter = await program.account.creatorPostCounter.fetch(counterPda);
      expect(counter.count.toNumber()).to.equal(2);

      const record = await program.account.contentRecord.fetch(recordPda1);
      expect(record.postId.toNumber()).to.equal(1);
    });

    it("third publish assigns post_id=2", async () => {
      const hash2 = makeContentHash("encrypted-post-content-2");
      const [recordPda2] = deriveContentRecordPDA(2n);

      await program.methods
        .publishContent(hash2)
        .accounts({
          creator,
          postCounter: counterPda,
          contentRecord: recordPda2,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const record = await program.account.contentRecord.fetch(recordPda2);
      expect(record.postId.toNumber()).to.equal(2);
    });

    it("each ContentRecord PDA is unique", async () => {
      const [pda0] = deriveContentRecordPDA(0n);
      const [pda1] = deriveContentRecordPDA(1n);
      const [pda2] = deriveContentRecordPDA(2n);
      expect(pda0.toBase58()).to.not.equal(pda1.toBase58());
      expect(pda1.toBase58()).to.not.equal(pda2.toBase58());
    });
  });

  // ── verify_content ────────────────────────────────────────────────────────

  describe("verify_content", () => {
    it("succeeds when the expected hash matches the stored hash", async () => {
      const hash0 = makeContentHash("encrypted-post-content-0");
      const [recordPda0] = deriveContentRecordPDA(0n);

      // verify_content is a read-only view — it should not throw
      await program.methods
        .verifyContent(hash0)
        .accounts({ contentRecord: recordPda0 })
        .rpc();
    });

    it("throws HashMismatch when the expected hash differs", async () => {
      const wrongHash = makeContentHash("tampered-content");
      const [recordPda0] = deriveContentRecordPDA(0n);

      try {
        await program.methods
          .verifyContent(wrongHash)
          .accounts({ contentRecord: recordPda0 })
          .rpc();
        expect.fail("Expected HashMismatch error to be thrown");
      } catch (err: unknown) {
        const msg = String((err as { message?: string }).message ?? "");
        expect(msg).to.include("HashMismatch");
      }
    });
  });
});
