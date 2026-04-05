/// maetra_key_escrow — Phase 4 implementation.
///
/// Stores the creator's ECDH P-256 public key on-chain as a tamper-proof
/// registry. Subscribers can verify the key without trusting the backend.
///
/// Instructions:
///   init_escrow          — one-time init of CreatorKeyEscrow PDA
///   set_ecdh_pub         — set/update ECDH public key (separate tx to avoid Bumps issue)
///   record_cek_grant     — optional audit entry per grant (blind_id hash only)
use anchor_lang::prelude::*;

declare_id!("GpeoeAd2RrAEhqxaHSn4jdey7sqYxjuaNYKN1fxdqwWH");

// ── Accounts ─────────────────────────────────────────────────────────────────

/// Root escrow account per creator.
/// PDA seeds: ["key_escrow", creator]
#[account]
pub struct CreatorKeyEscrow {
    pub creator: Pubkey,
    /// ECDH P-256 public key, 65 bytes (04 || x || y uncompressed format).
    pub creator_ecdh_pub: [u8; 65],
    /// True once set_ecdh_pub has been called at least once.
    pub ecdh_pub_set: bool,
    /// Running count of CEK grants issued. Incremented by record_cek_grant.
    pub grant_count: u64,
}

impl CreatorKeyEscrow {
    // 8 discriminator + 32 + 65 + 1 + 8
    pub const SIZE: usize = 114;
}

/// Optional on-chain audit record for a single CEK grant.
/// PDA seeds: ["cek_grant", creator, blind_id]
#[account]
pub struct CekGrantRecord {
    pub creator: Pubkey,
    /// blind_id = SHA-256(subscriber_pubkey || creator_pubkey || nonce).
    pub blind_id: [u8; 32],
    pub granted_at: i64,
}

impl CekGrantRecord {
    // 8 + 32 + 32 + 8
    pub const SIZE: usize = 80;
}

// ── Events ────────────────────────────────────────────────────────────────────

#[event]
pub struct EcdhPubRegistered {
    pub creator: Pubkey,
    pub timestamp: i64,
}

#[event]
pub struct CekGrantIssued {
    pub creator: Pubkey,
    pub blind_id: [u8; 32],
    pub timestamp: i64,
}

// ── Instructions ──────────────────────────────────────────────────────────────

#[program]
pub mod maetra_key_escrow {
    use super::*;

    /// One-time initialisation of the CreatorKeyEscrow PDA.
    /// Call once per creator. Follow with set_ecdh_pub.
    pub fn init_escrow(ctx: Context<InitEscrow>) -> Result<()> {
        let escrow = &mut ctx.accounts.creator_key_escrow;
        escrow.creator = ctx.accounts.creator.key();
        escrow.ecdh_pub_set = false;
        escrow.grant_count = 0;
        Ok(())
    }

    /// Set or update the creator's ECDH P-256 public key.
    /// Can be called multiple times (key rotation).
    /// `ecdh_pub`: 65-byte uncompressed P-256 point (0x04 || x || y).
    pub fn set_ecdh_pub(
        ctx: Context<SetEcdhPub>,
        ecdh_pub: [u8; 65],
    ) -> Result<()> {
        require!(ecdh_pub[0] == 0x04, KeyEscrowError::InvalidEcdhPubFormat);

        let escrow = &mut ctx.accounts.creator_key_escrow;
        escrow.creator_ecdh_pub = ecdh_pub;
        escrow.ecdh_pub_set = true;

        emit!(EcdhPubRegistered {
            creator: escrow.creator,
            timestamp: Clock::get()?.unix_timestamp,
        });
        Ok(())
    }

    /// Record that a CEK grant was issued for a subscriber (blind_id only).
    /// Optional — use for tamper-proof audit trails without on-chain CEK storage.
    pub fn record_cek_grant(
        ctx: Context<RecordCekGrant>,
        blind_id: [u8; 32],
    ) -> Result<()> {
        require!(
            ctx.accounts.creator_key_escrow.ecdh_pub_set,
            KeyEscrowError::EcdhPubNotSet
        );

        let record = &mut ctx.accounts.cek_grant_record;
        record.creator = ctx.accounts.creator.key();
        record.blind_id = blind_id;
        record.granted_at = Clock::get()?.unix_timestamp;

        let escrow = &mut ctx.accounts.creator_key_escrow;
        escrow.grant_count = escrow.grant_count.saturating_add(1);

        emit!(CekGrantIssued {
            creator: record.creator,
            blind_id,
            timestamp: record.granted_at,
        });
        Ok(())
    }
}

// ── Errors ────────────────────────────────────────────────────────────────────

#[error_code]
pub enum KeyEscrowError {
    #[msg("ECDH public key must start with 0x04 (uncompressed P-256)")]
    InvalidEcdhPubFormat,
    #[msg("Creator ECDH public key has not been uploaded yet")]
    EcdhPubNotSet,
}

// ── Account contexts ──────────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct InitEscrow<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    #[account(
        init,
        payer = creator,
        space = CreatorKeyEscrow::SIZE,
        seeds = [b"key_escrow", creator.key().as_ref()],
        bump,
    )]
    pub creator_key_escrow: Account<'info, CreatorKeyEscrow>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetEcdhPub<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    #[account(
        mut,
        seeds = [b"key_escrow", creator.key().as_ref()],
        bump,
        constraint = creator_key_escrow.creator == creator.key(),
    )]
    pub creator_key_escrow: Account<'info, CreatorKeyEscrow>,
}

#[derive(Accounts)]
#[instruction(blind_id: [u8; 32])]
pub struct RecordCekGrant<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    #[account(
        mut,
        seeds = [b"key_escrow", creator.key().as_ref()],
        bump,
    )]
    pub creator_key_escrow: Account<'info, CreatorKeyEscrow>,

    #[account(
        init,
        payer = creator,
        space = CekGrantRecord::SIZE,
        seeds = [b"cek_grant", creator.key().as_ref(), &blind_id],
        bump,
    )]
    pub cek_grant_record: Account<'info, CekGrantRecord>,

    pub system_program: Program<'info, System>,
}
