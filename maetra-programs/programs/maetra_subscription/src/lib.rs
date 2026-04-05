/// maetra_subscription — Phase 3: subscription tracking with blind_id privacy.
///
/// Phase 3 upgrade: SubscriptionConfig delegated to MagicBlock ER.
///   - Creator calls delegate_config once.
///   - Subscriber sends record_subscription directly to the ER RPC endpoint.
///   - Subscriber wallet is visible ONLY inside the ephemeral rollup — never on Solana base layer.
///   - SubscriptionConfig (subscriber_count) auto-commits to base layer every 30 seconds.
///   - SubscriptionRecord (blind_id hash) is committed with the config — no wallet in the record.
///
/// Privacy model:
///   - blind_id = SHA-256(subscriber_pubkey || creator_pubkey || nonce) — hash only
///   - Nonce lives only in subscriber's localStorage
///   - Subscriber wallet never appears on Solana base layer

use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::anchor::{delegate, ephemeral};
use ephemeral_rollups_sdk::cpi::DelegateConfig;

declare_id!("CqQWXZjutderrjuk7b882crFAx4zddgXFzaHcif6BBMJ");

// ── Accounts ──────────────────────────────────────────────────────────────────

/// PDA seeds: ["sub_config", creator]
#[account]
pub struct SubscriptionConfig {
    pub creator: Pubkey,
    pub price_usdc: u64,
    pub subscriber_count: u64,
    pub payment_destination: Pubkey,
}

impl SubscriptionConfig {
    pub const SIZE: usize = 8 + 32 + 8 + 8 + 32;
}

/// PDA seeds: ["sub_record", creator, blind_id]
#[account]
pub struct SubscriptionRecord {
    pub creator: Pubkey,
    pub blind_id: [u8; 32],
    pub subscribed_at: i64,
    pub active: bool,
}

impl SubscriptionRecord {
    pub const SIZE: usize = 8 + 32 + 32 + 8 + 1;
}

// ── Events ────────────────────────────────────────────────────────────────────

#[event]
pub struct SubscriptionRecorded {
    pub creator: Pubkey,
    pub blind_id: [u8; 32],
    pub timestamp: i64,
}

#[event]
pub struct SubscriptionRemoved {
    pub creator: Pubkey,
    pub blind_id: [u8; 32],
    pub timestamp: i64,
}

// ── Instructions ──────────────────────────────────────────────────────────────

#[ephemeral]
#[program]
pub mod maetra_subscription {
    use super::*;

    /// Set or update the creator's subscription price.
    /// Also initialises the SubscriptionConfig if it doesn't exist yet.
    pub fn set_price(ctx: Context<SetPrice>, price_usdc: u64) -> Result<()> {
        let config = &mut ctx.accounts.subscription_config;
        config.creator = ctx.accounts.creator.key();
        config.price_usdc = price_usdc;
        if config.payment_destination == Pubkey::default() {
            config.payment_destination = ctx.accounts.creator.key();
        }
        Ok(())
    }

    /// Delegate the creator's SubscriptionConfig to the ephemeral rollup.
    /// Call once after set_price. After this, all subscriber record_subscription
    /// transactions should be sent to the ER endpoint — subscriber wallet stays
    /// off the Solana base layer.
    pub fn delegate_config(ctx: Context<DelegateSubscriptionConfig>) -> Result<()> {
        ctx.accounts.delegate_subscription_config(
            &ctx.accounts.creator,
            &[b"sub_config", ctx.accounts.creator.key().as_ref()],
            DelegateConfig {
                validator: ctx.remaining_accounts.first().map(|a| a.key()),
                // Auto-commit subscriber_count to base layer every 30 seconds
                commit_frequency_ms: 30_000,
            },
        )?;
        Ok(())
    }

    /// Record a subscription on-chain using only the blind_id.
    ///
    /// Send this transaction to the ER RPC endpoint (not Solana base layer).
    /// The subscriber wallet will only appear in the ephemeral rollup.
    ///
    /// blind_id = SHA-256(subscriber_pubkey || creator_pubkey || nonce)
    pub fn record_subscription(
        ctx: Context<RecordSubscription>,
        blind_id: [u8; 32],
    ) -> Result<()> {
        let record = &mut ctx.accounts.subscription_record;
        record.creator = ctx.accounts.creator_config.creator;
        record.blind_id = blind_id;
        record.subscribed_at = Clock::get()?.unix_timestamp;
        record.active = true;

        let config = &mut ctx.accounts.creator_config;
        config.subscriber_count = config.subscriber_count.saturating_add(1);

        emit!(SubscriptionRecorded {
            creator: record.creator,
            blind_id,
            timestamp: record.subscribed_at,
        });
        Ok(())
    }

    /// Remove a subscription record. Decrements subscriber count.
    /// Send to ER endpoint if config is delegated.
    pub fn remove_subscription(
        ctx: Context<RemoveSubscription>,
        _blind_id: [u8; 32],
    ) -> Result<()> {
        let record = &mut ctx.accounts.subscription_record;
        require!(record.active, SubscriptionError::AlreadyInactive);
        record.active = false;

        let config = &mut ctx.accounts.creator_config;
        config.subscriber_count = config.subscriber_count.saturating_sub(1);

        emit!(SubscriptionRemoved {
            creator: record.creator,
            blind_id: record.blind_id,
            timestamp: Clock::get()?.unix_timestamp,
        });
        Ok(())
    }
}

// ── Errors ────────────────────────────────────────────────────────────────────

#[error_code]
pub enum SubscriptionError {
    #[msg("Subscription is already inactive")]
    AlreadyInactive,
}

// ── Account contexts ──────────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct SetPrice<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    #[account(
        init_if_needed,
        payer = creator,
        space = SubscriptionConfig::SIZE,
        seeds = [b"sub_config", creator.key().as_ref()],
        bump,
    )]
    pub subscription_config: Account<'info, SubscriptionConfig>,

    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateSubscriptionConfig<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    /// CHECK: Optional validator pubkey to pin to a specific ER region (Asia/EU/US/TEE)
    pub validator: Option<AccountInfo<'info>>,
    /// CHECK: Validated by delegation program
    #[account(
        mut, del,
        seeds = [b"sub_config", creator.key().as_ref()],
        bump,
    )]
    pub subscription_config: AccountInfo<'info>,
}

#[derive(Accounts)]
#[instruction(blind_id: [u8; 32])]
pub struct RecordSubscription<'info> {
    #[account(mut)]
    pub subscriber: Signer<'info>,

    #[account(
        mut,
        seeds = [b"sub_config", creator_config.creator.as_ref()],
        bump,
    )]
    pub creator_config: Account<'info, SubscriptionConfig>,

    #[account(
        init,
        payer = subscriber,
        space = SubscriptionRecord::SIZE,
        seeds = [b"sub_record", creator_config.creator.as_ref(), &blind_id],
        bump,
    )]
    pub subscription_record: Account<'info, SubscriptionRecord>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(blind_id: [u8; 32])]
pub struct RemoveSubscription<'info> {
    #[account(mut)]
    pub subscriber: Signer<'info>,

    #[account(
        mut,
        seeds = [b"sub_config", creator_config.creator.as_ref()],
        bump,
    )]
    pub creator_config: Account<'info, SubscriptionConfig>,

    #[account(
        mut,
        seeds = [b"sub_record", creator_config.creator.as_ref(), &blind_id],
        bump,
        constraint = subscription_record.blind_id == blind_id,
    )]
    pub subscription_record: Account<'info, SubscriptionRecord>,

    pub system_program: Program<'info, System>,
}
