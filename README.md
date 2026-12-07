# Instead — Everyday Spending vs. Solana RWAs

> **Track:** Long Tail: Consumer Apps with CoinGecko Data  
> **Stack:** Zero-build Node 18+ + Vercel Serverless + Vanilla HTML/CSS/ESM JS (`0 npm install`)  
> **Attribution:** Data powered by CoinGecko API

**Instead** is a single-screen USD consumer app built for people completely new to crypto. In 1 click, it compares everyday spending across **3 human profiles** (*Micro-Spends*, *Everyday Gear*, and *The Lambo Test*) against investing that exact dollar today in **verified Solana RWAs** (`GLDx` Gold xStock, `NVDAx` NVIDIA, `AAPLx` Apple, `GOOGLx` Alphabet/Google, `cbBTC` Bitcoin) versus a **traditional TradFi broker**.

---

## Quick Start (Zero Build, 0 `npm install`)

Requires **Node.js 18+**.

```bash
cp .env.example .env
# Add your CoinGecko Analyst API key to .env (COINGECKO_API_KEY=...)
node server.mjs
```

Open **http://localhost:3000** in your browser.

To run the full end-to-end verification suite:

```bash
node tests/verify.mjs
```

---

## How CoinGecko API is Used

All CoinGecko requests execute **strictly server-side** in `lib/coingecko.mjs` with `x-cg-pro-api-key` read from environment variables (never exposed to the browser) and protected by singleflight deduplication + tiered TTL caching (`60s` live / `10m` security / `6h` historical):

1. **Solana Onchain Token Prices & Top Pools** (`/onchain/networks/solana/tokens/multi/{mints}?include=top_pools`): Fetches real-time Solana DEX prices, active pool liquidity reserves, and 24h DEX volume for all 5 verified SPL mints (`GLDx`, `NVDAx`, `AAPLx`, `GOOGLx`, `cbBTC`).
2. **Spot Reference Prices** (`/simple/price`): Computes the exact **Solana DEX vs. Wall Street Spot spread (bps)** and surfaces an honest yellow warning whenever spreads widen (e.g., weekend illiquidity).
3. **Token Info & Security** (`/onchain/networks/solana/tokens/{mint}/info`): Translates onchain metadata and pool depth into a plain-English consumer safety check (*"Instant exit · $XM active pool liquidity · Verified SPL mint"*).
4. **Historical Price Series** (`/coins/{id}/market_chart`): Calculates real one-time and recurring DCA (`daily` / `weekly` / `monthly`) backtests over `1Y / 3Y / 5Y`. For newer tokenized equities (`GLDx`, `NVDAx`, `AAPLx`, `GOOGLx`), Instead never fabricates data — it automatically clamps to the exact available CoinGecko history and displays the start date transparently.

---

## How Solana is Used

- **1-Click Wallet Standard Connection:** Native zero-build discovery for Phantom, Solflare, Backpack, and Brave Wallet.
- **Devnet Savings Receipt (Solana Memo Program):** Any user or judge without mainnet funds can seal the canonical SHA-256 digest of their live CoinGecko comparison onto **Solana Devnet** via `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` (with an integrated `+ Devnet SOL` faucet button and Solscan Devnet verification link).
- **Mainnet Jupiter Routing:** Allowlisted `/api/jupiter-quote` endpoint quotes live `USDC → RWA SPL mint` routes and links directly to Jupiter Swap (`jup.ag`).
- **Native Solana Action / Blink:** Exposes `/api/actions/instead` (`GET`, `POST`, `OPTIONS` with full Actions CORS headers) + `/actions.json`, returning a live CoinGecko comparison card and an unsigned Solana Memo transaction testable on `dial.to` and shareable on X.

---

## Repository Structure

```text
Instead/
├── server.mjs               # Zero-dependency Node 18+ local static server & API router
├── vercel.json              # Vercel rewrites & CORS/Cache headers
├── .env.example             # Environment template (never commit real keys)
├── lib/
│   ├── catalog.mjs          # 3 human profiles + 5 verified Solana SPL mints
│   ├── coingecko.mjs        # Server-side CoinGecko Analyst REST client + singleflight cache
│   ├── compareEngine.mjs    # Deterministic Spend vs. Solana RWA vs. TradFi engine + SHA-256 digest
│   ├── jupiter.mjs          # Allowlisted Jupiter Mainnet quote client
│   └── card.mjs             # Dynamic 1200x630 Obsidian SVG Share Card generator
├── api/
│   ├── compare.js           # GET /api/compare
│   ├── jupiter-quote.js     # GET /api/jupiter-quote (403 on non-allowlisted mints)
│   ├── card.svg.js          # GET /api/card.svg
│   └── actions/instead.js   # Native Solana Action / Blink endpoint
├── public/
│   ├── index.html           # Single-screen consumer UI (Aevo obsidian design)
│   ├── style.css            # Obsidian monochrome tokens + surgical 1px borders
│   ├── app.js               # Native ES modules + Wallet Standard + SVG curve
│   └── actions.json         # Solana Actions discovery manifest
└── tests/
    └── verify.mjs           # Automated verification suite
```

---

*Data powered by CoinGecko API.*
