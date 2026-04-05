/// maetra_trust — Simplified score submission program using MagicBlock TEE.
///
/// Flow (matching official docs pattern):
///   1. init_score     (base layer) — create ScoreAccount PDA
///   2. delegate_score (base layer) — delegate ScoreAccount to TEE validator
///   3. compute_and_publish (TEE)  — raw inputs passed as args, score computed
///                                   inside TEE, ONLY score committed to base layer
///
/// Raw inputs (i1–i5) are instruction args that never touch on-chain storage.
/// The ScoreAccount stores only the derived score — identical privacy guarantee,
/// no PerformanceVault complexity.

use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::anchor::{delegate, ephemeral, commit};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::commit_accounts;

declare_id!("3K12xDms8GZ93gBgKZs1Msijwj3xPNkn1zCNkz8md8bX");

/// Public score committed to base layer. PDA: ["score", trader, &[vertical]]
#[account]
pub struct ScoreAccount {
    pub trader:       Pubkey, // 32
    pub vertical:     u8,     //  1
    pub score:        u32,    //  4
    pub secondary:    u32,    //  4
    pub weight_class: u8,     //  1
    pub opted_in:     bool,   //  1
    pub last_updated: i64,    //  8
}

impl ScoreAccount {
    pub const SIZE: usize = 8 + 32 + 1 + 4 + 4 + 1 + 1 + 8; // = 59
}

fn compute_scores(vertical: u8, i1: u32, i2: u32, i3: u32, i4: u32, i5: u32) -> (u32, u32, u8) {
    match vertical {
        // Trading: i1=profitDays, i2=totalDays, i3=tradeCount, i4=volumeUsd (cents), i5=unused
        0 => {
            let win_rate_bps = if i2 > 0 { (i1 as u64 * 10_000) / i2 as u64 } else { 0 };
            let score       = (win_rate_bps * i3 as u64) / 10_000;
            let weight_class: u8 = if i4 >= 500_000 { 2 } else if i4 >= 100_000 { 1 } else { 0 };
            (score.min(u32::MAX as u64) as u32, win_rate_bps.min(u32::MAX as u64) as u32, weight_class)
        }
        // DeFi Yield: i1=rawApyBps, i2=ilDragBps, i3=diversityScore, i4=positionCount, i5=riskFactor
        1 => {
            let base  = (i1 as u64 * i5 as u64) / 100;
            let score = base.saturating_sub(i4 as u64 / 100);
            (score.min(u32::MAX as u64) as u32, i1, 0)
        }
        // Prediction: i1=brierInverse, i2=resolvedCount, i3=winRateBps, i4=earlyBonusBps, i5=roiBps
        2 => {
            let bonus = (i4 as u64 / 100) * (i2 as u64 / 10);
            let score = (i1 as u64).saturating_add(bonus);
            (score.min(u32::MAX as u64) as u32, i3, 0)
        }
        _ => (0, 0, 0),
    }
}

#[ephemeral]
#[program]
pub mod maetra_trust {
    use super::*;

    /// 1. Initialize a ScoreAccount on base layer (once per trader+vertical).
    pub fn init_score(ctx: Context<InitScore>, vertical: u8) -> Result<()> {
        let s         = &mut ctx.accounts.score_account;
        s.trader      = ctx.accounts.trader.key();
        s.vertical    = vertical;
        s.score       = 0;
        s.secondary   = 0;
        s.weight_class = 0;
        s.opted_in    = false;
        s.last_updated = 0;
        Ok(())
    }

    /// 2. Delegate ScoreAccount to TEE validator (one-time per trader+vertical).
    ///    Uses the #[delegate] pattern from docs — Anchor resolves all PDAs automatically.
    ///    After this, compute_and_publish runs inside Intel TDX.
    pub fn delegate_score(ctx: Context<DelegateScore>, vertical: u8) -> Result<()> {
        let payer_key = ctx.accounts.payer.key();
        let validator = ctx.accounts.validator.as_ref().map(|v| v.key());
        ctx.accounts.delegate_score_account(
            &ctx.accounts.payer,
            &[b"score", payer_key.as_ref(), &[vertical]],
            DelegateConfig {
                validator,
                commit_frequency_ms: 0, // never auto-commit — score only via explicit call
            },
        )?;
        Ok(())
    }

    /// 3. Compute score from raw inputs in TEE, then commit ONLY the score to base layer.
    ///    Raw inputs (i1–i5) are instruction args — they're processed privately inside
    ///    Intel TDX and never written to any on-chain account.
    pub fn compute_and_publish(
        ctx: Context<ComputeAndPublish>,
        vertical: u8,
        i1: u32,
        i2: u32,
        i3: u32,
        i4: u32,
        i5: u32,
    ) -> Result<()> {
        let (score, secondary, weight_class) = compute_scores(vertical, i1, i2, i3, i4, i5);

        let s         = &mut ctx.accounts.score_account;
        s.score       = score;
        s.secondary   = secondary;
        s.weight_class = weight_class;
        s.opted_in    = true;
        s.last_updated = Clock::get()?.unix_timestamp;

        // Commit ONLY the score account to base layer.
        // Raw inputs were passed as args and are discarded after execution — private forever.
        commit_accounts(
            &ctx.accounts.trader.to_account_info(),
            vec![&ctx.accounts.score_account.to_account_info()],
            &ctx.accounts.magic_context,
            &ctx.accounts.magic_program,
        )?;
        Ok(())
    }
}

// ── Account Contexts ────────────────────────────────────────────────────────

#[derive(Accounts)]
#[instruction(vertical: u8)]
pub struct InitScore<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,

    #[account(
        init,
        payer = trader,
        space = 8 + ScoreAccount::SIZE,
        seeds = [b"score", trader.key().as_ref(), &[vertical]],
        bump,
    )]
    pub score_account: Account<'info, ScoreAccount>,

    pub system_program: Program<'info, System>,
}

/// Delegation context — matches the official docs DelegatePda pattern exactly.
/// The #[delegate] macro injects buffer/record/metadata accounts automatically.
#[delegate]
#[derive(Accounts)]
pub struct DelegateScore<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    /// CHECK: The ScoreAccount PDA to delegate. Validated by delegation program.
    #[account(mut, del)]
    pub score_account: AccountInfo<'info>,

    /// CHECK: Optional TEE validator pubkey.
    pub validator: Option<AccountInfo<'info>>,
}

/// Commit context — #[commit] injects magic_context + magic_program automatically.
#[commit]
#[derive(Accounts)]
#[instruction(vertical: u8)]
pub struct ComputeAndPublish<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,

    #[account(
        mut,
        seeds = [b"score", trader.key().as_ref(), &[vertical]],
        bump,
        constraint = score_account.trader == trader.key() @ ErrorCode::WrongTrader,
    )]
    pub score_account: Account<'info, ScoreAccount>,
}

#[error_code]
pub enum ErrorCode {
    #[msg("Score account does not belong to this trader.")]
    WrongTrader,
}
