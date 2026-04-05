# Maetra

**Privacy-preserving trading reputation and alpha-sharing platform built on Solana + MagicBlock.**

Traders prove their on-chain performance without revealing raw trade data. Subscribers pay in USDC to access alpha posts. Trust scores are computed inside Intel TDX enclaves (MagicBlock PER/TEE). Subscription identity is hidden inside MagicBlock Ephemeral Rollups (ER). Nothing leaks.

---

## How It Works

```
Trader connects a data source (Hyperliquid / Binance / Polymarket wallet)
  → Backend syncs trade history, computes performance metrics
  → Frontend sends raw inputs to MagicBlock PER (Intel TDX enclave)
  → compute_and_publish() processes inside TEE — inputs never touch chain
  → Enclave calls commit_accounts() → score committed to ScoreAccount on Solana
  → Trader opts into leaderboard → score becomes public

Trader sets subscription price → MaetraSubscription.set_price()
Trader creates alpha posts → content AES-256-GCM encrypted in browser → hash on-chain

Subscriber finds creator on leaderboard
  → Approves USDC → MaetraSubscription.record_subscription() routed via Magic Router (ER)
  → ER hides subscriber wallet identity — creator only sees blind_id
  → Backend registers subscription using blind_id (SHA-256 hash, nonce in localStorage only)
  → Creator grants ECDH-wrapped CEK to subscriber
  → Subscriber decrypts alpha posts locally
```

---

## Privacy Guarantees

| Layer | What stays private |
|-------|--------------------|
| MagicBlock TEE (Intel TDX) | Raw trade inputs: profitDays, totalDays, tradeCount, avgVolume, winStreak — processed inside enclave, never exposed on-chain |
| MagicBlock ER | Subscriber wallet address — ER state hides who subscribed to whom from the base layer |
| blind_id scheme | `SHA-256(subscriber_pubkey \|\| creator_pubkey \|\| nonce)` stored in DB; nonce only in localStorage — backend cannot link subscription to a wallet |
| E2E encryption | Post content AES-256-GCM encrypted in browser; CEK distributed via ECDH P-256 key exchange — server stores only ciphertext |

**Public:** trust scores (after opt-in), subscription prices, subscriber counts, content hashes (tamper-proof timestamps), usernames.

---

## Architecture

```
┌──────────────────────────────────────────────────────────────────┐
│                         Browser / Client                         │
│  React + Vite · @solana/wallet-adapter · Anchor · Web Crypto API │
│                                                                  │
│  ┌──────────────┐  ┌──────────────────┐  ┌───────────────────┐  │
│  │ Proof submit │  │  Subscribe flow  │  │  Post encryption  │  │
│  │ (TEE inputs) │  │  (USDC + blind_id│  │  AES-256-GCM CEK  │  │
│  └──────┬───────┘  └───────┬──────────┘  └────────┬──────────┘  │
└─────────┼──────────────────┼─────────────────────-┼─────────────┘
          │                  │                       │
          ▼                  ▼                       ▼
  MagicBlock PER      Magic Router (ER)       Maetra Backend
  (Intel TDX TEE)     ──────────────────      (Hono / Prisma)
  compute_and_publish  record_subscription     PostgreSQL
  commit_accounts      remove_subscription        │
          │                  │                    │
          └──────────────────┴────────────────────┘
                             │
                             ▼
                    Solana Base Layer
                    ──────────────────
                    ScoreAccount (PDA)
                    SubscriptionConfig (PDA)
                    SubscriptionRecord (PDA)
                    ContentRecord (PDA)
                    KeyEscrowEntry (PDA)
```

---

## Repository Layout

```
maetra-magicblock/
  maetra-programs/          Anchor programs (Rust) — four Solana programs
  maetra-backend/           Hono API server (TypeScript) + Prisma + PostgreSQL
  maetra-frontend/          Vite + React frontend (TypeScript)
  DEPLOYMENT.md             Step-by-step Render (backend) + Vercel (frontend) guide
```

---

## Solana Programs

All four programs built with **Anchor 0.32.1** and deployed on Solana devnet.

### Program IDs

| Program | ID |
|---------|----|
| `maetra_trust` | `3K12xDms8GZ93gBgKZs1Msijwj3xPNkn1zCNkz8md8bX` |
| `maetra_subscription` | `CqQWXZjutderrjuk7b882crFAx4zddgXFzaHcif6BBMJ` |
| `maetra_key_escrow` | `GpeoeAd2RrAEhqxaHSn4jdey7sqYxjuaNYKN1fxdqwWH` |
| `maetra_content` | `4FWTj2pzRW1Nnh6Ez8eW5gyZ9K5rrXfYh1R15qNdVX66` |

---

### maetra_trust

Stores performance trust scores. Computation happens inside MagicBlock TEE (Intel TDX) — score is committed to Solana only after private processing.

**PDA:** `["score", trader, vertical]`

**Account layout (ScoreAccount):**

| Field | Type | Description |
|-------|------|-------------|
| `trader` | `Pubkey` | Trader wallet |
| `vertical` | `[u8; 32]` | Trading / DeFi Yield / Prediction (padded string) |
| `score` | `u64` | Computed trust score |
| `weight_class` | `u8` | 0 = Lightweight, 1 = Middleweight, 2 = Heavyweight |
| `timestamp` | `i64` | Unix timestamp of last submission |
| `active` | `bool` | Whether score has been committed |

**Instructions:**

| Instruction | Description |
|-------------|-------------|
| `init_score` | Initialize ScoreAccount PDA for trader + vertical |
| `compute_and_publish` | TEE entry point — receives raw inputs, processes inside enclave |
| `commit_accounts` | TEE exit — writes computed score to ScoreAccount |
| `opt_into_leaderboard` | Trader makes score public |

**Score formula (computed inside TEE, inputs never on-chain):**

```
winRate    = (profitDays × 10_000) / totalDays      // basis points
trustScore = (winRate × tradeCount) / 10_000
weightClass:
  avgVolume > $500K/day → 2 (Heavyweight)
  avgVolume > $100K/day → 1 (Middleweight)
  else                  → 0 (Lightweight)
```

---

### maetra_subscription

Manages creator subscription configs and subscriber records. Subscriber identity is hidden — `record_subscription` is routed through the Magic Router so the subscriber wallet is only visible inside the ER, never on the Solana base layer.

**PDAs:**

| Account | Seeds |
|---------|-------|
| `SubscriptionConfig` | `["subscription_config", creator]` |
| `SubscriptionRecord` | `["subscription_record", creator, blind_id]` |

**Instructions:**

| Instruction | Description |
|-------------|-------------|
| `init_config` | Creator initializes their SubscriptionConfig |
| `set_price` | Creator sets USDC subscription price (6 decimals) |
| `delegate_config` | Delegates SubscriptionConfig to MagicBlock ER validator |
| `record_subscription` | (ER) Records a new subscription — uses `blind_id`, not wallet address |
| `remove_subscription` | (ER) Sets `active = false` on SubscriptionRecord |

**SubscriptionConfig layout:**

| Field | Type | Description |
|-------|------|-------------|
| `creator` | `Pubkey` | Creator wallet |
| `price_usdc` | `u64` | Subscription price (USDC micro-units, 6 decimals) |
| `subscriber_count` | `u64` | Total active subscribers |

**SubscriptionRecord layout:**

| Field | Offset | Description |
|-------|--------|-------------|
| discriminator | 0–7 | Anchor 8-byte discriminator |
| `creator` | 8–39 | Creator pubkey |
| `blind_id` | 40–71 | `SHA-256(subscriber_pubkey \|\| creator_pubkey \|\| nonce)` — 32 bytes |
| `timestamp` | 72–79 | Subscription start time |
| `active` | 80 | 1 = active, 0 = cancelled |

---

### maetra_key_escrow

Stores ECDH public keys and encrypted Content Encryption Keys (CEKs) for the E2E content decryption system.

**Instructions:**

| Instruction | Description |
|-------------|-------------|
| `store_key` | Store ECDH P-256 public key for a user |
| `store_content_key` | Creator stores self-wrapped CEK |
| `grant_key` | Creator stores subscriber-wrapped CEK (ECDH(creator_priv, sub_pub)) |

---

### maetra_content

Minimal tamper-proof content timestamping. Encrypted blobs live in PostgreSQL; only the `keccak256` hash is published on-chain.

**PDA:** `["content", creator, post_id]`

**Instructions:**

| Instruction | Description |
|-------------|-------------|
| `publish_content` | Store `keccak256(encryptedBlob)` + owner, emit event, return post_id |
| `verify_content` | View — confirm stored hash matches a given hash |

---

## Backend API

Built with **Hono** (TypeScript), **Prisma ORM**, **PostgreSQL**.

### Auth

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/auth/register` | Create account |
| POST | `/api/auth/login` | Issue JWT |

### Profile

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/profile/me` | JWT | Get own profile |
| PUT | `/api/profile/me` | JWT | Update profile / subscription price |
| POST | `/api/profile/connect-wallet` | JWT | Link Solana address to account |

### Leaderboard

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/leaderboard` | — | Ranked trader list (`?vertical=TRADING&period=30D`) |
| GET | `/api/leaderboard/creator/:username` | — | Single creator stats |

### Exchanges / Data Sources

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/exchanges` | JWT | List connected exchanges |
| POST | `/api/exchanges/connect` | JWT | Add exchange API key or wallet address |
| DELETE | `/api/exchanges/:id` | JWT | Remove exchange |
| POST | `/api/exchanges/sync` | JWT | Sync trade history + compute metrics |
| POST | `/api/exchanges/mock-sync` | JWT | Generate demo metrics (no exchange needed) |
| GET | `/api/exchanges/proof-inputs` | JWT | Return cached metrics for TEE submission |

### Posts

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/api/posts` | JWT | Save encrypted post to DB |
| GET | `/api/posts/creator/:username/posts` | JWT | List posts (locked if no subscription) |

### Subscriptions

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/subscriptions` | JWT | List own subscriptions |
| POST | `/api/subscriptions/subscribe/:creatorId` | JWT | Record subscription (blind_id + txSig) |
| DELETE | `/api/subscriptions/subscribe/:creatorId` | JWT | Cancel subscription |

### Keys (E2E CEK Distribution)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/api/keys/store` | JWT | Store ECDH public key + encrypted private key backup |
| GET | `/api/keys/my-keys` | JWT | Retrieve key backup |
| POST | `/api/keys/content-key` | JWT | Creator stores self-wrapped CEK |
| GET | `/api/keys/content-key` | JWT | Creator retrieves CEK backup |
| GET | `/api/keys/pending-grants` | JWT | Creator gets subscribers needing CEK grant |
| POST | `/api/keys/grant-bulk` | JWT | Creator batch-grants encrypted CEK to subscribers |
| GET | `/api/keys/subscriber-key/:creatorId` | JWT | Subscriber retrieves ECDH-wrapped CEK |

### Verticals

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/verticals` | — | List available verticals (TRADING, DEFI_YIELD, PREDICTION) |

---

## Three Verticals

| Vertical | Data Sources | Score Name | Key Metrics |
|----------|-------------|------------|-------------|
| **TRADING** | Hyperliquid, Binance, Bybit, OKX | TrustScore | Win rate, trade count, avg volume, win streak |
| **DEFI_YIELD** | Kamino, Raydium (wallet address, no API key) | YieldScore | APY, TVL managed, consistency |
| **PREDICTION** | Polymarket (wallet address, no API key) | OracleScore | Prediction accuracy, volume, market count |

---

## User Flows

### Creator

```
1. Sign up → Setup profile (username, bio, subscription price)
2. Connect data source (exchange API key or wallet address)  OR  use Demo Data
3. Click "Sync & Prove":
   a. Backend syncs source → returns metrics
   b. Frontend sends raw inputs to MagicBlock TEE via compute_and_publish()
   c. Enclave processes inputs, calls commit_accounts() → ScoreAccount updated on Solana
4. Click "Opt into Leaderboard" → score becomes public
5. Set subscription price → set_price() tx + backend profile update
6. Create alpha posts:
   a. Content AES-256-GCM encrypted in browser using CEK
   b. keccak256(encryptedBlob) published via publish_content()
   c. Encrypted blob stored in DB
7. Auto-grant CEK on page load:
   - Fetch pending-grants from backend
   - ECDH-wrap CEK for each subscriber's public key
   - Call grant-bulk
```

### Subscriber

```
1. Browse leaderboard → open creator profile
2. Click "Subscribe":
   a. USDC transfer tx (if price > 0)
   b. record_subscription() routed via Magic Router (ER) — wallet identity hidden
   c. Backend registers subscription using blind_id
3. Creator's CEK auto-granted on next creator page load
4. Posts decrypt in browser using subscriber's ECDH private key
```

### Re-subscribe (after cancel)

```
Cancel sets SubscriptionRecord.active = false (account kept, not closed).
Re-subscribe detects isCancelledOnChain → skips record_subscription (init would fail).
For paid subscriptions: USDC payment tx is sent, that txSig is used as proof.
```

---

## Local Development

### Prerequisites

- Rust + Anchor CLI 0.32.1
- Solana CLI (`solana-install install v2.x`)
- Node.js 20+
- PostgreSQL
- Phantom / any Solana wallet browser extension

### 1. Build Programs

```bash
cd maetra-programs
yarn install
anchor build
anchor keys list   # verify program IDs match Anchor.toml
```

### 2. Deploy to Devnet

```bash
solana config set --url devnet
anchor deploy --provider.cluster devnet
```

### 3. Backend

```bash
cd maetra-backend
npm install
cp .env.example .env
# Edit .env: DATABASE_URL, JWT_SECRET, SOLANA_RPC_URL, MAGICBLOCK_PER_URL
npx prisma migrate dev
npm run dev        # starts on :3001
```

### 4. Frontend

```bash
cd maetra-frontend
npm install
cp .env.example .env
# Edit .env: program IDs, VITE_USDC_MINT, VITE_SOLANA_RPC_URL
npm run dev        # starts on :3000
```

### 5. Demo without exchange

On My Page, click **"Generate Demo Data"** — calls `/api/exchanges/mock-sync` with realistic synthetic metrics, then runs the full TEE proof submission flow.

---

## Environment Variables

### `maetra-frontend/.env`

| Variable | Required | Description |
|----------|----------|-------------|
| `VITE_SOLANA_RPC_URL` | Yes | Solana RPC endpoint |
| `VITE_MAGICBLOCK_PER_URL` | Yes | MagicBlock PER endpoint |
| `VITE_TRUST_PROGRAM_ID` | Yes | `maetra_trust` program ID |
| `VITE_SUBSCRIPTION_PROGRAM_ID` | Yes | `maetra_subscription` program ID |
| `VITE_KEY_ESCROW_PROGRAM_ID` | Yes | `maetra_key_escrow` program ID |
| `VITE_CONTENT_PROGRAM_ID` | Yes | `maetra_content` program ID |
| `VITE_USDC_MINT` | Yes | USDC token mint address |
| `VITE_BACKEND_URL` | Prod only | Backend base URL (dev uses Vite proxy) |

### `maetra-backend/.env`

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `JWT_SECRET` | Yes | Token signing secret (`openssl rand -hex 32`) |
| `PORT` | No | HTTP port (default 3001) |
| `CORS_ORIGINS` | Yes | Comma-separated allowed origins |
| `SOLANA_RPC_URL` | Yes | Solana RPC for tx verification |
| `MAGICBLOCK_PER_URL` | Yes | MagicBlock PER endpoint |
| `CONTENT_ENCRYPTION_KEY` | Yes | AES-GCM key for post content at rest (`openssl rand -hex 32`) |
| `API_SECRET_ENCRYPTION_KEY` | Yes | AES-GCM key for exchange API secrets (`openssl rand -hex 32`) |

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Smart contracts | Anchor 0.32.1 (Rust), Solana |
| TEE computation | MagicBlock PER + Intel TDX (`compute_and_publish` / `commit_accounts`) |
| Privacy rollup | MagicBlock Ephemeral Rollup (Magic Router) |
| Backend API | Hono (TypeScript), Prisma ORM, PostgreSQL |
| Frontend | React 19, Vite 6, TypeScript |
| Wallet | `@solana/wallet-adapter`, Phantom / any Solana wallet |
| Anchor client | `@coral-xyz/anchor` 0.32.1 |
| Post encryption | Web Crypto API — AES-256-GCM (CEK) + ECDH P-256 (key exchange) |
| Hosting | Vercel (frontend), Render (backend) |

---

## Content Encryption (E2E Detail)

```
Creator side:
  generateKeyPair()             → ECDH P-256 keypair (localStorage)
  generateCEK()                 → AES-256-GCM Content Encryption Key
  wrapCEKForSelf(cek, pub, priv)  → ECDH-derive shared secret, AES-wrap CEK
  api.keys.storeContentKey()    → server stores only ciphertext
  aesEncrypt(cek, content)      → encrypt post → store ciphertext in DB

  On new subscriber detected (pending-grants):
  wrapCEKForSubscriber(cek, creatorPriv, subPub)  → wrap for subscriber
  api.keys.grantBulk()          → batch-store wrapped CEKs

Subscriber side:
  api.keys.subscriberKey()      → fetch creator's wrapped CEK + creator pub key
  unwrapCEKAsSubscriber(wrapped, subPriv, creatorPub)  → recover CEK
  aesDecrypt(cek, ciphertext)   → decrypt post body in browser
```

The server stores: ECDH public keys, ECDH-wrapped CEKs (encrypted), AES-GCM ciphertext.
The server never sees: raw metrics, CEK plaintext, post plaintext, private keys.

---

## Key Design Decisions

**Why Intel TDX (TEE) instead of ZK proofs for trust scores?**
TEE allows the full score computation to run in a private enclave with no circuit compilation, no trusted setup, and no prover infrastructure. Raw trade data (profit days, volume, streaks) never appears in any transaction. ZK would require off-chain proving and on-chain verification, adding latency and complexity for no privacy gain on the computation side.

**Why MagicBlock Ephemeral Rollup for subscriptions instead of ZK or FHE?**
ER provides network-level subscriber anonymity — the subscriber wallet interacts only with the ER validator, never with the Solana base layer directly. This is a simple, low-latency, Solana-native privacy layer. The ER state (SubscriptionRecord with `blind_id`) eventually settles on-chain, but the subscriber's wallet identity never does.

**Why `blind_id` instead of ZK proofs for backend subscription records?**
`SHA-256(subscriber_pubkey || creator_pubkey || nonce)` with a browser-only nonce means the backend can verify subscription existence without ever knowing who the subscriber is. Even if the DB is compromised, subscriptions cannot be linked to wallets. ZK would require an on-chain verifier circuit; blind_id achieves the same unlinkability without any circuit.

**Why is `record_subscription` skipped on re-subscribe?**
The Rust `RecordSubscription` context uses `init`, which fails if the account already exists. Rather than requiring a program upgrade to `init_if_needed`, the frontend detects a cancelled on-chain record (`active = false` at byte offset 80) and skips the instruction entirely. The USDC payment transaction signature serves as proof of payment for the backend.

**Why Hono instead of Express?**
Hono is edge-compatible (runs on Cloudflare Workers, Deno Deploy, Bun) and has a smaller surface area. It uses native `Request`/`Response` objects, making deployment to Render or any platform straightforward.

**Why post content in PostgreSQL instead of on-chain or IPFS?**
Content can be large and updated frequently. Storing AES-GCM ciphertext off-chain and publishing only the `keccak256` hash on-chain gives tamper-proof timestamping without block gas costs or calldata bloat. Subscribers can verify authenticity by hashing the decrypted content and comparing to the on-chain hash.

---

## Deployment

See [DEPLOYMENT.md](./DEPLOYMENT.md) for the full step-by-step guide for:
- Render (backend + PostgreSQL)
- Vercel (frontend)
- All environment variables
- Post-deployment checklist
- Mainnet migration notes
