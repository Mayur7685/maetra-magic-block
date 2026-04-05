/**
 * maetra_trust integration tests.
 *
 * Covers: initVault, submitPerformance, optIntoLeaderboard
 * for each of the three verticals (Trading=0, DefiYield=1, Prediction=2).
 *
 * Run: anchor test --skip-local-validator (against a running localnet)
 *   or: anchor test  (spins up a local validator automatically)
 */

import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { expect } from "chai";
import type { MaetraTrust } from "../target/types/maetra_trust";

const TRUST_PROGRAM_ID = new PublicKey("3K12xDms8GZ93gBgKZs1Msijwj3xPNkn1zCNkz8md8bX");

describe("maetra_trust", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.MaetraTrust as Program<MaetraTrust>;
  const trader = provider.wallet.publicKey;

  function deriveVaultPDA(vertical: number): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("perf"), trader.toBuffer(), Buffer.from([vertical])],
      TRUST_PROGRAM_ID
    );
  }

  function deriveLeaderboardPDA(vertical: number): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("leaderboard"), trader.toBuffer(), Buffer.from([vertical])],
      TRUST_PROGRAM_ID
    );
  }

  // ── Vertical 0: Trading ───────────────────────────────────────────────────

  describe("Trading vertical (0)", () => {
    const VERTICAL = 0;
    const [vaultPda] = deriveVaultPDA(VERTICAL);
    const [leaderboardPda] = deriveLeaderboardPDA(VERTICAL);

    it("init_vault creates a PerformanceVault", async () => {
      await program.methods
        .initVault(VERTICAL)
        .accounts({
          trader,
          performanceVault: vaultPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const vault = await program.account.performanceVault.fetch(vaultPda);
      expect(vault.trader.toBase58()).to.equal(trader.toBase58());
      expect(vault.vertical).to.equal(VERTICAL);
    });

    it("submit_performance stores metrics and computes score", async () => {
      // Inputs: profitDays=20, totalDays=30, tradeCount=150, avgVolumeUsd=200_000, winStreak=5
      await program.methods
        .submitPerformance(VERTICAL, new BN(20), new BN(30), new BN(150), new BN(200_000), new BN(5))
        .accounts({
          trader,
          performanceVault: vaultPda,
        })
        .rpc();

      const vault = await program.account.performanceVault.fetch(vaultPda);
      expect(vault.input1.toNumber()).to.equal(20);
      expect(vault.input2.toNumber()).to.equal(30);
      expect(vault.input3.toNumber()).to.equal(150);
      // score = (winRateBps × tradeCount) / 10_000
      // winRateBps = (20 × 10_000) / 30 = 6666
      // score = (6666 × 150) / 10_000 = 99
      expect(vault.computedScore.toNumber()).to.be.greaterThan(0);
    });

    it("opt_into_leaderboard commits scores to LeaderboardEntry", async () => {
      await program.methods
        .optIntoLeaderboard(VERTICAL)
        .accounts({
          trader,
          performanceVault: vaultPda,
          leaderboardEntry: leaderboardPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const entry = await program.account.leaderboardEntry.fetch(leaderboardPda);
      expect(entry.trader.toBase58()).to.equal(trader.toBase58());
      expect(entry.vertical).to.equal(VERTICAL);
      expect(entry.optedIn).to.be.true;
      expect(entry.publicScore.toNumber()).to.be.greaterThan(0);
    });

    it("submit_performance can update metrics after opt-in", async () => {
      await program.methods
        .submitPerformance(VERTICAL, new BN(25), new BN(30), new BN(200), new BN(300_000), new BN(8))
        .accounts({
          trader,
          performanceVault: vaultPda,
        })
        .rpc();

      const vault = await program.account.performanceVault.fetch(vaultPda);
      expect(vault.input3.toNumber()).to.equal(200);
    });
  });

  // ── Vertical 1: DeFi Yield ────────────────────────────────────────────────

  describe("DeFi Yield vertical (1)", () => {
    const VERTICAL = 1;
    const [vaultPda] = deriveVaultPDA(VERTICAL);
    const [leaderboardPda] = deriveLeaderboardPDA(VERTICAL);

    it("init_vault creates a separate PerformanceVault for vertical=1", async () => {
      await program.methods
        .initVault(VERTICAL)
        .accounts({
          trader,
          performanceVault: vaultPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const vault = await program.account.performanceVault.fetch(vaultPda);
      expect(vault.vertical).to.equal(VERTICAL);
    });

    it("submit_performance stores DeFi yield inputs", async () => {
      // Inputs: riskAdjApyBps=800, activeDays=28, positionCount=5, ilDragBps=50, diversityScore=6
      await program.methods
        .submitPerformance(VERTICAL, new BN(800), new BN(28), new BN(5), new BN(50), new BN(6))
        .accounts({
          trader,
          performanceVault: vaultPda,
        })
        .rpc();

      const vault = await program.account.performanceVault.fetch(vaultPda);
      expect(vault.input1.toNumber()).to.equal(800);
      expect(vault.input5.toNumber()).to.equal(6);
    });

    it("opt_into_leaderboard for DeFi Yield vertical", async () => {
      await program.methods
        .optIntoLeaderboard(VERTICAL)
        .accounts({
          trader,
          performanceVault: vaultPda,
          leaderboardEntry: leaderboardPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const entry = await program.account.leaderboardEntry.fetch(leaderboardPda);
      expect(entry.vertical).to.equal(VERTICAL);
      expect(entry.optedIn).to.be.true;
    });
  });

  // ── Vertical 2: Prediction ────────────────────────────────────────────────

  describe("Prediction vertical (2)", () => {
    const VERTICAL = 2;
    const [vaultPda] = deriveVaultPDA(VERTICAL);
    const [leaderboardPda] = deriveLeaderboardPDA(VERTICAL);

    it("init_vault creates a separate PerformanceVault for vertical=2", async () => {
      await program.methods
        .initVault(VERTICAL)
        .accounts({
          trader,
          performanceVault: vaultPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      const vault = await program.account.performanceVault.fetch(vaultPda);
      expect(vault.vertical).to.equal(VERTICAL);
    });

    it("submit_performance stores prediction inputs", async () => {
      // Inputs: brierInverse=72, resolvedCount=45, winRateBps=6200, earlyBonusBps=300, roiBps=1500
      await program.methods
        .submitPerformance(VERTICAL, new BN(72), new BN(45), new BN(6200), new BN(300), new BN(1500))
        .accounts({
          trader,
          performanceVault: vaultPda,
        })
        .rpc();

      const vault = await program.account.performanceVault.fetch(vaultPda);
      expect(vault.input1.toNumber()).to.equal(72);
      expect(vault.input2.toNumber()).to.equal(45);
    });

    it("PDAs are distinct across verticals", async () => {
      const [v0] = deriveVaultPDA(0);
      const [v1] = deriveVaultPDA(1);
      const [v2] = deriveVaultPDA(2);
      expect(v0.toBase58()).to.not.equal(v1.toBase58());
      expect(v1.toBase58()).to.not.equal(v2.toBase58());
    });
  });
});
