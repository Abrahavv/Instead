# Instead

**Consumer-first spending vs. Solana RWA simulator, live Pre-Swap Token Safety Inspector, and onchain Portfolio viewer — helping people completely new to crypto compare everyday spending against owning Tokenized Gold, Apple, NVIDIA, Google, and Bitcoin on Solana vs. a traditional broker, powered live by CoinGecko API.**

| | |
| --- | --- |
| **Live App** | **[https://insteadsol.vercel.app](https://insteadsol.vercel.app)** · **[Solana Blink Endpoint](https://insteadsol.vercel.app/api/actions/instead)** |
| **Track** | Long Tail: Consumer Apps with CoinGecko Data |
| **Built by** | **TargetsFi** (`targetsfi`) |
| **Coverage** | **3 Human Profiles** (*Micro-Spends*, *Everyday Gear*, *The Lambo Test*) · **5 Verified Solana Assets** (`GLDx`, `NVDAx`, `AAPLx`, `GOOGLx`, `cbBTC`) + **Any Solana Token Address** in Pre-Swap Check |
| **CoinGecko Layer** | **CoinGecko Analyst Pro REST API** (server-side only): Historical `market_chart`, Solana Onchain Multi-Token Prices, Top Pools, 7-Day Pool OHLCV, Token Security Info, Top Holders & Recent DEX Trades |
| **Architecture** | **Zero-Build** (`0 npm install`, pure Node 18+ ESM + Vanilla HTML/CSS/SVG + Vercel Functions) |
| **Solana Layer** | **Wallet Standard** (`Phantom`, `Solflare`, `Backpack`, `Brave`) + **Native Solana Blink** (`/api/actions/instead` + `actions.json`) + **Live SPL & Token-2022 Portfolio** + **Devnet Memo Receipt** + **Jupiter Direct Buy** |
| **Data Attribution** | **Market, historical & onchain data powered by CoinGecko API** |
| **License** | Apache-2.0 |

> ### `Zero-Build (0 npm install) · 3 Human Profiles · 5 Verified Solana RWAs · Builder-Kit 4-Card Pre-Swap Safety Check · Live SPL + Token-2022 Portfolio · Poster X Card (/api/card.svg) · Native Solana Blink · 0 Leaked Secrets`
>
> People completely new to crypto do not care about DEX order books or 10-tab DeFi dashboards. They have two simple questions: **"What does my everyday spending actually cost me over time?"** and **"Why would I own Gold, Apple, or NVIDIA on Solana instead of a traditional stock broker?"**
>
> **Instead** answers both in 3 seconds on one USD screen. Pick a 1-click profile (*$5 Daily Coffee*, *$249 AirPods Pro*, or *$250,000 Lamborghini*), compare **Spend Today ($0)** vs. **Own It Instead on Solana (24/7, fractional from $1)** vs. **Traditional Stock Broker (market hours, wire/FX drag, 1–3d settlement)** with cent-exact CoinGecko math, inspect any Solana token's safety in plain English before swapping, view your live Solana RWA portfolio, and share a viral poster card or native Solana Blink on X.

---

## For Judges: Verify in 60 Seconds

```bash
# 1. Configure environment (COINGECKO_API_KEY stays strictly server-side)
cp .env.example .env

# 2. Run the 15-suite automated verification (live CoinGecko + live Jupiter quote impact, or --offline deterministic fixtures)
node tests/verify.mjs
node tests/verify.mjs --offline

# 3. Launch the zero-build server (0 npm install required)
node server.mjs
# Open http://localhost:3000 (or test production live at https://insteadsol.vercel.app)
```

### Before vs. After (Generic Crypto Apps vs. Instead)

| Dimension | Generic Crypto / DeFi Dashboards | Instead |
| :--- | :--- | :--- |
| **First-Time Crypto UX** | 10-tab jargon, mandatory wallet walls, confusing tickers | **1-click human profiles in USD** (*$5 Coffee*, *$249 AirPods*, *$250K Lambo*) understood in 3 seconds |
| **Honesty vs. Hype** | Cherry-picked charts, ignores DEX spreads & whale slippage | **Live Jupiter router price impact** (`priceImpactPct`) + **`Global FX` vs. `US $0-Fee` broker toggle** + point-in-time curve & launch-date clamping |
| **Pre-Swap Safety** | Blind swaps into unverified tokens or thin pools | **4-Card Builder-Kit Inspector** (7-day sparkline, GT Score, mint/freeze, top-10 holders, live sell pressure across 300 trades) + direct Jupiter buy |
| **Solana Integration** | Wallet connect button with no real utility | **SPL + Token-2022 Live Portfolio**, **Native Solana Blink** (with built-in live preview), **Free Devnet Memo Receipt ($0)** & **Jupiter Swap** |
| **Shareability & Footprint** | Heavy React/Webpack builds, no viral output | **0 `npm install`**, pure SVG charts, **1200×630 Poster X Card (`/api/card.svg`)** with embedded full-color artwork & 1-click PNG copy |

---

## Screenshots

### 1. Consumer Simulator — Everyday Spending vs. Solana RWAs vs. Traditional Broker
![Instead Consumer Simulator](docs/screenshots/01-instead-simulator.png)

### 2. Historical Dual-Curve Chart & 4-Card Pre-Swap Token Safety Check
![Historical Chart and Pre-Swap Safety Inspector](docs/screenshots/02-chart-and-preswap.png)

### 3. Viral 1200×630 Poster Card Ready to Share on X
![Share on X Poster Card Modal](docs/screenshots/03-share-x-poster-card.png)

### 4. Native Interactive Solana Blink Preview
![Interactive Solana Action Blink Preview](docs/screenshots/04-solana-blink-card.png)

---

## 1. What It Is

**In one sentence:** A zero-jargon USD consumer app that turns everyday purchases into live Solana RWA comparisons, paired with a plain-English Pre-Swap Token Safety Inspector and live Solana portfolio — all driven by CoinGecko API.

### Core Capabilities

1. **3 Human Spending Profiles (1-Click, USD Only):**
   - **1. Micro-Spends (`cafe.png`):** Daily Coffee (`$5/day`), Food Delivery (`$15/wk`), Subscriptions (`$18/mo`) — exposes how traditional brokers lock out `<$10` weekend micro-habits while Solana allows `$1+` 24/7 fractional entry.
   - **2. Everyday Gear (`apple.png`):** AirPods Pro (`$249` paired by default with **Apple `AAPLx`**), Sneakers (`$140`), Game Console (`$499`).
   - **3. The Lambo Test (`lambo.png`):** Lamborghini (`$250,000`), Luxury Watch (`$15,000`), or any custom USD amount (`$1`–`$10,000,000`).
2. **Cent-Exact 3-Column Comparison + Pure SVG Growth Curve:** Compares **Spend It Today ($0)** vs. **Own It Instead (24/7 on Solana)** vs. **Traditional Stock Broker** (live NYSE/NASDAQ `America/New_York` market-hours clock, smooth retail FX/settlement friction, zero `$100` cliff) with exact UTC calendar-day deduplication on CoinGecko historical series.
3. **4-Card CoinGecko Builder-Kit Pre-Swap Token Check (`/api/token-check`):** Paste **any** Solana token address (or quick-check `GLDx`, `NVDAx`, `AAPLx`, `GOOGLx`, `cbBTC`) to inspect:
   - **Card 1 (`PRICE, LAST 7 DAYS`):** Live 42-candle 4h pool OHLCV sparkline + 7d Low/High/% change.
   - **Card 2 (`SAFETY CHECKS`):** CoinGecko GT Score pill, Mint Authority, Freeze Authority, Top 10 Holders %, Total Holders, and Honeypot flag.
   - **Card 3 (`RECENT TRADES`):** Buy vs. Sell pressure bar, trade counts, USD volumes across the latest 300 onchain DEX trades, and exact Pool Age.
   - **Card 4 (`MARKET`):** Total pool liquidity, 24h volume, issuer verification note, GeckoTerminal/CoinGecko links, and **1-click `Buy Directly on Jupiter ↗`**.
4. **Dedicated `My Solana RWA Portfolio` Section (`/api/wallet-balances`):** Connects via **Solana Wallet Standard** (`Phantom`, `Solflare`, `Backpack`, `Brave`) and reads live Mainnet balances across **both SPL Token (`cbBTC`, `USDC`) and Token-2022 (`GLDx`, `NVDAx`, `AAPLx`, `GOOGLx`)**, valued in real time with CoinGecko prices.
5. **1200×630 Poster X Card (`/api/card.svg`) + Native Solana Blink (`/api/actions/instead`):** Server-rendered viral poster card embedding full-color product artwork, massive Solana wealth reveal, `✓ YOU SAVE +$X.XX ON SOLANA VS. BROKER` badge, and live CoinGecko growth curve — plus an in-app **Interactive Blink Simulator** that works live on both `localhost` and Vercel HTTPS.

---

## 2. Deterministic Comparison & Pre-Swap Pipeline

```mermaid
flowchart LR
    A["User: Profile + USD + Asset"] --> B["CoinGecko Analyst API (Server-Side)"]
    B --> C["UTC Calendar-Day Dedup + Net-of-Cost Math"]
    C --> D["3-Column Comparator + Pure SVG Curve"]
    C --> E["1200x630 Poster X Card (/api/card.svg)"]
    C --> F["Native Solana Blink (/api/actions/instead)"]
    A --> G["Pre-Swap Check (4 Onchain Endpoints + 7d OHLCV)"]
    G --> H["4-Card Builder-Kit Report + Direct Jupiter Buy"]
```

---

## 3. How CoinGecko API is Used

All requests execute strictly server-side in [`lib/coingecko.mjs`](lib/coingecko.mjs) and [`lib/preSwapCheck.mjs`](lib/preSwapCheck.mjs) with `x-cg-pro-api-key` read from environment variables (zero client leaks), protected by HTTP `429` exponential backoff with jitter, singleflight coalescing, bounded LRU in-memory TTL caches (`200` max entries · `60s` live / `60s` Pre-Swap / `10m` token info / `6h` historical), `45s` Vercel Edge CDN caching (`stale-while-revalidate=120`), and bounded FIFO per-IP rate limiting ([`lib/rateLimit.mjs`](lib/rateLimit.mjs)) across all API endpoints:

1. **Historical Prices (`/coins/{id}/market_chart?days=365|1095|1825&interval=daily`):** Deduplicated to 1 unique point per UTC calendar day to compute exact one-time and recurring DCA (`daily` / `weekly` / `monthly`) backtests. Newer tokenized stocks (`xStocks`) auto-clamp honestly to their exact CoinGecko launch date — zero fabricated numbers. For `cbBTC` (`coinbase-wrapped-btc`), multi-year backtests transparently reference 1:1 underlying `bitcoin` spot history while pulling live DEX price and pool liquidity directly from Solana `cbBTC` (disclosed via an in-app Honesty Notice on `3Y`/`5Y` horizons).
2. **Solana Onchain Multi-Token Prices & Top Pools (`/onchain/networks/solana/tokens/multi/{mints}?include=top_pools`):** Fetches live Solana DEX prices, official token icons, 24h volumes, and primary pool liquidity reserves for all 5 verified assets.
3. **Spot Reference Prices (`/simple/price?include_24hr_change=true`):** Computes exact Solana DEX vs. CoinGecko global reference price spread (bps) and surfaces honest yellow warnings during weekend/thin-liquidity spread spikes.
4. **Pre-Swap 4-Endpoint + 7-Day OHLCV Suite (`/api/token-check`):**
   - `/onchain/networks/solana/tokens/{mint}/info` (GT Score, mint/freeze authority, honeypot, holder stats)
   - `/onchain/networks/solana/tokens/{mint}/pools?page=1` (liquidity across top pools + pool creation age)
   - `/onchain/networks/solana/tokens/{mint}/top_holders` (top-10 holder concentration)
   - `/onchain/networks/solana/tokens/{mint}/trades` (buy vs. sell pressure across the latest 300 DEX trades)
   - `/onchain/networks/solana/pools/{pool}/ohlcv/hour?aggregate=4&limit=42` (live 7-day price sparkline with `quote_token` inversion & top-4 pool fallback)

### Transparent Cost & Execution Methodology (`lib/compareEngine.mjs` & `lib/jupiter.mjs`)

- **BigInt DCA Accumulation:** Historical shares accumulate in fixed-point `BigInt` (`10^10` scale) with zero IEEE-754 floating-point drift.
- **Live Jupiter Router Price Impact (Zero Heuristic Weights):** For every evaluated order size (`$5`, `$249`, `$250,000`), the server queries **Jupiter's live Solana swap router** (`fetchCachedJupiterImpact` in [`lib/jupiter.mjs`](lib/jupiter.mjs), coalesced with a `45s` TTL cache) for the exact executable `priceImpactPct` across split Solana DEX routes — falling back to pure textbook Constant-Product AMM ($x \cdot y = k$, $R_{\text{quote}} = R / 2$, zero arbitrary multipliers) only if Jupiter is offline. Combines `10 bps` baseline LP fee + `$0.001` Solana tx fee + adverse positive DEX spread + live Jupiter price impact.
- **Selectable Broker Fee Regime (`Global FX` vs. `US $0-Fee`) with Compounded Opportunity Cost:** Users and judges can switch directly between **Global Non-US Retail (`?broker=global`)** (`0.75%` cross-border FX conversion + smooth bank wire/funding overhead up to `$15.00`, compounded proportionally with asset growth in exact `BigInt` cents so entry fees never earn phantom returns) and **US Domestic `$0`-Commission Broker (`?broker=us`)** (**`$0.00` fee**, isolating Solana's pure `24/7` instant settlement & self-custody vs. weekday market-hours & `T+1` ACH locks).
- **Two-Tier Rate Limiting & Offline Test Resilience:** Vercel Global Anycast Edge CDN caching (`s-maxage=45, stale-while-revalidate=120` strictly on `200 OK`, `no-store` on errors) absorbs read bursts globally before hitting serverless isolates, backed by per-isolate bounded FIFO/LRU rate limiters emitting standard `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` headers. Run `node tests/verify.mjs --offline` (`npm run test:offline`) to execute all 15 verification suites deterministically with zero external network calls.

---

## 4. How Solana is Used

- **5 Verified Solana Mainnet Assets (Token-2022 xStocks + SPL Bitcoin):**
  - **Tokenized Gold:** `GLDx` ([`Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re`](https://solscan.io/token/Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re))
  - **NVIDIA:** `NVDAx` ([`Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh`](https://solscan.io/token/Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh))
  - **Apple:** `AAPLx` ([`XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp`](https://solscan.io/token/XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp))
  - **Alphabet (Google):** `GOOGLx` ([`XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN`](https://solscan.io/token/XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN))
  - **Bitcoin:** `cbBTC` ([`cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij`](https://solscan.io/token/cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij))
- **Live SPL + Token-2022 Wallet Portfolio (`/api/wallet-balances`):** Queries both `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA` and `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb` on Solana Mainnet to display exact user holdings + USD value in real time.
- **Native Solana Action / Blink (`/api/actions/instead` + `public/actions.json`):** Full Actions v2.1 CORS headers, live `GET` metadata, zero-dependency `POST` unsigned Solana Memo transaction serializer, and an in-app **Interactive Blink Simulator** testable locally or on `dial.to` once deployed.
- **Free Test Receipt (Solana Devnet Memo Program):** Allows any beginner or judge with `$0` mainnet funds to seal the canonical SHA-256 comparison digest onto `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` with a 1-click `+ Test SOL` faucet helper and Solscan Devnet verification link.
- **Jupiter Mainnet Integration:** Direct 1-click `Buy Directly on Jupiter ↗` links (`https://jup.ag/swap/USDC-<mint>`) + in-app `Swap USDC in Wallet` button backed by allowlisted `/api/jupiter-quote` & `/api/jupiter-swap` endpoints (`403` on unverified mints).

---

## 5. Built vs. Roadmap

`●` = built & verified · `—` = not claimed.

| Capability | Built & Tested | Roadmap | Status Today |
| :--- | :---: | :---: | :--- |
| **3 Human Profiles + 5 Verified Solana Assets + BigInt Cent-Exact Net-of-Cost Math** | ● | — | ✅ Verified across 15 automated suites (`node tests/verify.mjs`) |
| **4-Card Builder-Kit Pre-Swap Token Check + 7-Day OHLCV Sparkline** | ● | — | ✅ Live for any Solana token address via 5 CoinGecko onchain endpoints |
| **Dedicated `My Solana RWA Portfolio` (SPL + Token-2022 Live Balances)** | ● | — | ✅ Auto-loads live wallet holdings + USDC + SOL on connect |
| **1200×630 Poster X Card (`/api/card.svg`) + 1-Click PNG Copy** | ● | — | ✅ Embedded full-color artwork, savings badge & live CoinGecko curve |
| **Native Solana Blink (`/api/actions/instead`) + In-App Blink Preview** | ● | — | ✅ Works live on `localhost` & Vercel HTTPS (`actions.json` mapped) |
| **Automated Recurring DCA Scheduling (Solana Clockwork / Jupiter DCA)** | — | ● | Planned post-hackathon for hands-free daily coffee-to-RWA habits |

---

## 6. Stack & Repository Layout

```text
Instead/
├── server.mjs               # Zero-dependency Node 18+ static server + API router
├── package.json             # Zero-dependency ESM manifest (start, test, test:offline)
├── vercel.json              # Vercel rewrites (/api/card.svg, /api/actions/instead) + Actions CORS
├── .env.example             # Server-only COINGECKO_API_KEY, Solana RPC & PUBLIC_ORIGIN template
├── LICENSE                  # Apache-2.0 License
├── api/
│   ├── compare.js           # GET /api/compare -> deterministic 3-column comparison JSON
│   ├── token-check.js       # GET /api/token-check -> 4-card Pre-Swap Safety Check + 7d OHLCV
│   ├── wallet-balances.js   # GET /api/wallet-balances -> live SPL + Token-2022 Mainnet holdings
│   ├── jupiter-quote.js     # GET /api/jupiter-quote -> allowlisted Jupiter Mainnet quotes
│   ├── jupiter-swap.js      # POST /api/jupiter-swap -> allowlisted Jupiter Mainnet swap builder
│   ├── card.svg.js          # GET /api/card.svg -> live 1200x630 Poster X Share Card
│   └── actions/instead.js   # GET/POST/OPTIONS -> Native Solana Action / Blink endpoint
├── lib/
│   ├── catalog.mjs          # 3 human profiles + 5 verified Solana SPL/Token-2022 mints
│   ├── coingecko.mjs        # Server-side CoinGecko Analyst REST client + UTC day dedup + cache
│   ├── compareEngine.mjs    # Cent-exact net-of-cost math, US market clock & SHA-256 digest
│   ├── preSwapCheck.mjs     # 4-endpoint onchain safety analyzer + 32-byte Base58 & per-trade pool direction
│   ├── rateLimit.mjs        # Bounded FIFO per-IP rate limiter across API routes
│   ├── jupiter.mjs          # Allowlisted Jupiter quote & swap client
│   └── card.mjs             # Pure SVG 1200x630 Poster X Card renderer with embedded PNGs
├── tests/
│   ├── verify.mjs           # 15-suite E2E verification (CoinGecko, Jupiter, 32-byte Base58, CDN cache, Blink)
│   └── fixtures.mjs         # Deterministic offline CoinGecko & Solana snapshots for `node tests/verify.mjs --offline`
├── docs/
│   └── screenshots/         # 4 live UI screenshots referenced in README.md
└── public/
    ├── index.html           # Single-screen consumer UI + 4-card Pre-Swap Check + Portfolio + Blink Modal
    ├── style.css            # Aevo obsidian design system (#07080a) + vibrant semantic accents
    ├── app.js               # Pure SVG charts, Wallet Standard, Portfolio, Blink Simulator & PNG export
    ├── actions.json         # Solana Actions root discovery manifest
    ├── robots.txt           # SEO crawl policy (indexes /, protects /api/* from bot quota drain)
    └── TargesFi Logo.png / cafe.png / apple.png / lambo.png / og-card.png / Solana.svg / coingeko.svg / xcom.svg
```

---

## 7. Local Setup & Live Embed Example

```bash
cp .env.example .env
# Set COINGECKO_API_KEY in .env
node tests/verify.mjs
node server.mjs
```

### Live X / Newsletter / GitHub Poster Card Embed

```html
<!-- Everyday Gear: $249 AirPods Pro vs. Owning Apple (AAPLx) on Solana -->
<img src="https://insteadsol.vercel.app/api/card.svg?profile=gear&item=airpods&amount=249&freq=once&asset=AAPLx&horizon=1y" alt="Instead AirPods vs AAPLx" width="1200" height="630" />

<!-- The Lambo Test: $250,000 Lamborghini vs. Owning NVIDIA (NVDAx) on Solana -->
<img src="https://insteadsol.vercel.app/api/card.svg?profile=lambo&item=lambo&amount=250000&freq=once&asset=NVDAx&horizon=3y" alt="Instead Lambo vs NVDAx" width="1200" height="630" />
```

---

## 8. What This Repository Will Not Do

- **No exposed API keys:** `COINGECKO_API_KEY` never enters `public/` or client code — enforced automatically by `node tests/verify.mjs`.
- **No fabricated historical returns:** Every historical point, pool reserve, holder distribution, and trade comes live from CoinGecko API; newer tokenized stocks auto-clamp transparently to their exact launch date.
- **No custody of user funds:** 100% stateless verification and user-signed transactions via **Solana Wallet Standard** (`Phantom`, `Solflare`, `Backpack`, `Brave`).
- **No financial advice:** Consumer education and live market transparency powered by CoinGecko API.
