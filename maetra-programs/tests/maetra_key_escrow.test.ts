/**
 * maetra_key_escrow integration tests.
 *
 * Covers: initEscrow, setEcdhPub, recordCekGrant.
 *
 * Note: init_escrow and set_ecdh_pub are separate instructions due to an
 * Anchor 0.32.1 bug where init_if_needed + large array arg causes Bumps
 * trait derivation failure. Tests reflect this two-step pattern.
 */

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { expect } from "chai";
import * as crypto from "crypto";
import type { MaetraKeyEscrow } from "../target/types/maetra_key_escrow";

const KEY_ESCROW_PROGRAM_ID = new PublicKey("GpeoeAd2RrAEhqxaHSn4jdey7sqYxjuaNYKN1fxdqwWH");

describe("maetra_key_escrow", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.MaetraKeyEscrow as Program<MaetraKeyEscrow>;
  const creator = provider.wallet.publicKey;

  function deriveKeyEscrowPDA(): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("key_escrow"), creator.toBuffer()],
      KEY_ESCROW_PROGRAM_ID
    );
  }

  function deriveCekGrantPDA(blindIdBytes: Uint8Array): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("cek_grant"), creator.toBuffer(), Buffer.from(blindIdBytes)],
      KEY_ESCROW_PROGRAM_ID
    );
  }

  /** Produce a fake 65-byte uncompressed ECDH P-256 public key: 0x04 || x(32) || y(32) */
  function fakeEcdhPub(): number[] {
    const bytes = new Uint8Array(65);
    bytes[0] = 0x04;
    crypto.randomBytes(64).copy(Buffer.from(bytes.buffer), 1);
    return Array.from(bytes);
  }

  const [escrowPda] = deriveKeyEscrowPDA();

  // ── init_escrow ───────────────────────────────────────────────────────────

  describe("init_escrow", () => {
    it("creates a CreatorKeyEscrow PDA", async () => {
      await program.methods
        .initEscrow()
        .accounts({
          creator,
          creatorKeyEscrow: escrowPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const escrow = await program.account.creatorKeyEscrow.fetch(escrowPda);
      expect(escrow.creator.toBase58()).to.equal(creator.toBase58());
    });
  });

  // ── set_ecdh_pub ──────────────────────────────────────────────────────────

  describe("set_ecdh_pub", () => {
    it("stores the 65-byte ECDH public key", async () => {
      const ecdhPub = fakeEcdhPub();

      await program.methods
        .setEcdhPub(ecdhPub)
        .accounts({
          creator,
          creatorKeyEscrow: escrowPda,
        })
        .rpc();

      const escrow = await program.account.creatorKeyEscrow.fetch(escrowPda);
      // Verify the first byte is 0x04 (uncompressed point prefix)
      expect(escrow.ecdhPub[0]).to.equal(0x04);
    });

    it("can update the ECDH public key", async () => {
      const newEcdhPub = fakeEcdhPub();
      newEcdhPub[1] = 0xAB; // deterministic marker for assertion

      await program.methods
        .setEcdhPub(newEcdhPub)
        .accounts({
          creator,
          creatorKeyEscrow: escrowPda,
        })
        .rpc();

      const escrow = await program.account.creatorKeyEscrow.fetch(escrowPda);
      expect(escrow.ecdhPub[1]).to.equal(0xAB);
    });
  });

  // ── record_cek_grant ──────────────────────────────────────────────────────

  describe("record_cek_grant", () => {
    it("creates a CekGrantRecord for a blind_id", async () => {
      const blindId = new Uint8Array(crypto.randomBytes(32));
      const [grantPda] = deriveCekGrantPDA(blindId);

      await program.methods
        .recordCekGrant(Array.from(blindId))
        .accounts({
          creator,
          creatorKeyEscrow: escrowPda,
          cekGrantRecord: grantPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const grant = await program.account.cekGrantRecord.fetch(grantPda);
      expect(grant.creator.toBase58()).to.equal(creator.toBase58());
      expect(Buffer.from(grant.blindId).toString("hex")).to.equal(
        Buffer.from(blindId).toString("hex")
      );
    });

    it("different blind_ids produce different grant PDAs", async () => {
      const blindId1 = new Uint8Array(crypto.randomBytes(32));
      const blindId2 = new Uint8Array(crypto.randomBytes(32));
      const [pda1] = deriveCekGrantPDA(blindId1);
      const [pda2] = deriveCekGrantPDA(blindId2);
      expect(pda1.toBase58()).to.not.equal(pda2.toBase58());
    });
  });
});
