use anchor_lang::prelude::*;

declare_id!("4FWTj2pzRW1Nnh6Ez8eW5gyZ9K5rrXfYh1R15qNdVX66");

#[program]
pub mod maetra_content {
    use super::*;

    /// Publish an encrypted content blob's hash on-chain.
    ///
    /// The encrypted blob lives in PostgreSQL. Only its keccak256 hash is
    /// stored here for tamper-proof timestamping. The assigned post_id is
    /// emitted via ContentPublished (read from transaction logs).
    pub fn publish_content(ctx: Context<PublishContent>, content_hash: [u8; 32]) -> Result<()> {
        let counter = &mut ctx.accounts.post_counter;

        // First-time init: stamp the creator pubkey.
        if counter.creator == Pubkey::default() {
            counter.creator = ctx.accounts.creator.key();
        }

        let post_id = counter.count;

        let record = &mut ctx.accounts.content_record;
        record.post_id = post_id;
        record.creator = ctx.accounts.creator.key();
        record.content_hash = content_hash;
        record.created_at = Clock::get()?.unix_timestamp;

        counter.count = post_id
            .checked_add(1)
            .ok_or(ContentError::Overflow)?;

        emit!(ContentPublished {
            post_id,
            creator: record.creator,
            content_hash,
            created_at: record.created_at,
        });

        Ok(())
    }

    /// Verify that a ContentRecord's stored hash matches the provided hash.
    /// Reverts with HashMismatch if not — useful for tamper detection.
    pub fn verify_content(ctx: Context<VerifyContent>, expected_hash: [u8; 32]) -> Result<()> {
        let record = &ctx.accounts.content_record;
        require!(
            record.content_hash == expected_hash,
            ContentError::HashMismatch
        );
        Ok(())
    }
}

// ── Instruction Contexts ─────────────────────────────────────────────────────

#[derive(Accounts)]
#[instruction(content_hash: [u8; 32])]
pub struct PublishContent<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    /// Per-creator sequential post counter.
    /// PDA seeds: ["post_counter", creator]
    #[account(
        init_if_needed,
        payer = creator,
        space = CreatorPostCounter::SIZE,
        seeds = [b"post_counter", creator.key().as_ref()],
        bump,
    )]
    pub post_counter: Account<'info, CreatorPostCounter>,

    /// The content record for this specific post.
    /// PDA seeds: ["content", creator, &current_count_le_bytes]
    /// Client must read post_counter.count before building the tx to derive this address.
    #[account(
        init,
        payer = creator,
        space = ContentRecord::SIZE,
        seeds = [b"content", creator.key().as_ref(), &post_counter.count.to_le_bytes()],
        bump,
    )]
    pub content_record: Account<'info, ContentRecord>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct VerifyContent<'info> {
    pub content_record: Account<'info, ContentRecord>,
}

// ── Data Accounts ────────────────────────────────────────────────────────────

/// Tracks how many posts a creator has published.
/// Used to derive ContentRecord PDAs sequentially.
#[account]
pub struct CreatorPostCounter {
    /// The creator's pubkey (set on first publish).
    pub creator: Pubkey,
    /// Next post_id to assign. Also used as the ContentRecord PDA seed.
    pub count: u64,
}

impl CreatorPostCounter {
    // 8 (discriminator) + 32 (creator) + 8 (count)
    pub const SIZE: usize = 8 + 32 + 8;
}

/// Stores the keccak256 hash of one encrypted post blob.
/// The blob itself lives in PostgreSQL — only this fingerprint is on-chain.
#[account]
pub struct ContentRecord {
    /// Sequential ID for this creator (derived from CreatorPostCounter).
    pub post_id: u64,
    /// The creator's wallet pubkey.
    pub creator: Pubkey,
    /// keccak256(AES-GCM ciphertext) — tamper-proof timestamp anchor.
    pub content_hash: [u8; 32],
    /// Unix timestamp of publication (seconds).
    pub created_at: i64,
}

impl ContentRecord {
    // 8 (discriminator) + 8 (post_id) + 32 (creator) + 32 (hash) + 8 (created_at)
    pub const SIZE: usize = 8 + 8 + 32 + 32 + 8;
}

// ── Events ───────────────────────────────────────────────────────────────────

#[event]
pub struct ContentPublished {
    pub post_id: u64,
    pub creator: Pubkey,
    pub content_hash: [u8; 32],
    pub created_at: i64,
}

// ── Errors ───────────────────────────────────────────────────────────────────

#[error_code]
pub enum ContentError {
    #[msg("Stored hash does not match provided hash")]
    HashMismatch,
    #[msg("Post ID counter overflow")]
    Overflow,
}
