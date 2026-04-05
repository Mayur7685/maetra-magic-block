# Maetra Deployment Guide

Backend → **Render** (Web Service + Managed PostgreSQL)  
Frontend → **Vercel** (Static SPA)

---

## Overview

| Service | Platform | Type |
|---|---|---|
| `maetra-backend` | Render | Node.js Web Service |
| PostgreSQL | Render | Managed Database |
| `maetra-frontend` | Vercel | Vite static SPA |

---

## Part 1 — Backend on Render

### 1.1 Create a PostgreSQL database

1. Go to **render.com → New + → PostgreSQL**
2. Name it `maetra-db`, choose a region close to your users
3. Select **Free** tier (or paid for persistence across restarts)
4. After creation, copy the **Internal Database URL** — used as `DATABASE_URL`

### 1.2 Create a Web Service

1. **New + → Web Service** → connect your GitHub repo
2. Set **Root Directory** to `maetra-backend`
3. Set the following:

| Field | Value |
|---|---|
| Runtime | Node |
| Build Command | `npm install && npx prisma generate && npx prisma db push` |
| Start Command | `npm run start` |
| Node Version | `20` (add as environment variable: `NODE_VERSION = 20`) |

### 1.3 Environment variables

In the Web Service → **Environment** tab:

```
DATABASE_URL              = <Internal Database URL from step 1.1>
PORT                      = 3001
JWT_SECRET                = <generate: openssl rand -hex 32>
CONTENT_ENCRYPTION_KEY    = <generate: openssl rand -hex 32>
API_SECRET_ENCRYPTION_KEY = <generate: openssl rand -hex 32>
SOLANA_RPC_URL            = https://api.devnet.solana.com
MAGICBLOCK_PER_URL        = https://devnet.magicblock.app
CORS_ORIGINS              = https://your-app.vercel.app
```

Generate secrets locally:

```bash
openssl rand -hex 32   # run once per secret key
```

> `CORS_ORIGINS` must match your Vercel URL exactly. Multiple origins are comma-separated:
> `https://your-app.vercel.app,https://your-custom-domain.com`

### 1.4 Deploy

Click **Deploy**. Watch the build logs — you should see:

```
✓ Generated Prisma Client
✓ Your database is now in sync with your Prisma schema
```

Your backend URL will be: `https://your-backend.onrender.com`

---

## Part 2 — Frontend on Vercel

### 2.1 Add `vercel.json` for SPA routing

React Router needs all paths to serve `index.html`. Create this file at `maetra-frontend/vercel.json`:

```json
{
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```

Commit and push this file before deploying.

### 2.2 Import project on Vercel

1. Go to **vercel.com → Add New Project** → import your GitHub repo
2. Set **Root Directory** to `maetra-frontend`
3. Framework preset: **Vite** (auto-detected)

Vercel uses these build settings (no changes needed):

| Field | Value |
|---|---|
| Build Command | `npm run build` |
| Output Directory | `dist` |
| Install Command | `npm install` |

### 2.3 Environment variables

In **Project Settings → Environment Variables**:

```
VITE_BACKEND_URL             = https://maetra-backend.onrender.com
VITE_SOLANA_RPC_URL          = https://api.devnet.solana.com
VITE_MAGICBLOCK_PER_URL      = https://devnet.magicblock.app
VITE_TRUST_PROGRAM_ID        = 3K12xDms8GZ93gBgKZs1Msijwj3xPNkn1zCNkz8md8bX
VITE_SUBSCRIPTION_PROGRAM_ID = CqQWXZjutderrjuk7b882crFAx4zddgXFzaHcif6BBMJ
VITE_KEY_ESCROW_PROGRAM_ID   = GpeoeAd2RrAEhqxaHSn4jdey7sqYxjuaNYKN1fxdqwWH
VITE_CONTENT_PROGRAM_ID      = 4FWTj2pzRW1Nnh6Ez8eW5gyZ9K5rrXfYh1R15qNdVX66
VITE_USDC_MINT               = 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU
```

> `VITE_BACKEND_URL` is required in production. Without it, the Vite dev proxy config (`/api → localhost:3001`) is used, which does not exist in a deployed environment.

### 2.4 Deploy

Click **Deploy**. Build takes ~60 seconds.

Your frontend URL will be: `https://your-app.vercel.app`

**After deploying**, go back to Render and update `CORS_ORIGINS` with the actual Vercel URL, then trigger a redeploy of the backend.

---

## Part 3 — Post-deployment checklist

### Verify the backend is running

```bash
curl https://your-backend.onrender.com/api/health
```

### Verify CORS is correct

Open browser DevTools on the Vercel URL and make a login request. If you see a CORS error, `CORS_ORIGINS` on Render is wrong or missing.

### Run database migrations after schema changes

Use the **Shell** tab on Render or run via CLI:

```bash
npx prisma db push
# or for versioned migrations:
npx prisma migrate deploy
```

---

## Environment variable reference

### Backend (Render)

| Variable | Description |
|---|---|
| `DATABASE_URL` | Render internal PostgreSQL connection string |
| `PORT` | `3001` (Render overrides this with its own binding) |
| `JWT_SECRET` | 64-char hex — signs all JWTs |
| `CONTENT_ENCRYPTION_KEY` | 64-char hex — encrypts post content at rest |
| `API_SECRET_ENCRYPTION_KEY` | 64-char hex — encrypts stored exchange API keys |
| `SOLANA_RPC_URL` | `https://api.devnet.solana.com` (swap for mainnet at launch) |
| `MAGICBLOCK_PER_URL` | `https://devnet.magicblock.app` |
| `CORS_ORIGINS` | Comma-separated list of allowed frontend origins |

### Frontend (Vercel)

| Variable | Description |
|---|---|
| `VITE_BACKEND_URL` | Deployed backend URL, no trailing slash |
| `VITE_SOLANA_RPC_URL` | Solana RPC endpoint |
| `VITE_MAGICBLOCK_PER_URL` | MagicBlock TEE/ER endpoint |
| `VITE_TRUST_PROGRAM_ID` | `maetra_trust` program ID |
| `VITE_SUBSCRIPTION_PROGRAM_ID` | `maetra_subscription` program ID |
| `VITE_KEY_ESCROW_PROGRAM_ID` | `maetra_key_escrow` program ID |
| `VITE_CONTENT_PROGRAM_ID` | `maetra_content` program ID |
| `VITE_USDC_MINT` | USDC mint address (devnet faucet or mainnet) |

---

## Switching to mainnet

1. Redeploy programs to mainnet: `anchor deploy --provider.cluster mainnet`
2. Update all `VITE_*_PROGRAM_ID` vars with the new mainnet program IDs
3. Change `VITE_SOLANA_RPC_URL` and `SOLANA_RPC_URL` to your mainnet RPC provider
4. Change `VITE_USDC_MINT` to the mainnet USDC mint: `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`
5. Change `VITE_MAGICBLOCK_PER_URL` to the mainnet MagicBlock endpoint (check MagicBlock docs for current URL)
