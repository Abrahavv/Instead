import { cgGet, withSingleflightCache } from './coingecko.mjs';
import { ASSETS, ALLOWED_MINTS } from './catalog.mjs';

const CHECK_TTL_MS = 60_000;
const BASE58_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidSolanaAddress(addr) {
  return typeof addr === 'string' && BASE58_MINT_RE.test(addr.trim());
}

function fmtDaysAge(createdAtIso) {
  if (!createdAtIso) return { days: null, label: 'Unknown' };
  const ts = Date.parse(createdAtIso);
  if (!Number.isFinite(ts)) return { days: null, label: 'Unknown' };
  const days = Math.max(0, Math.floor((Date.now() - ts) / 86_400_000));
  if (days >= 365) return { days, label: `${days}d (${(days / 365).toFixed(1)}y)` };
  return { days, label: `${days} days` };
}

async function fetchPool7dSparkline(poolAddress) {
  if (!poolAddress) return null;
  try {
    const res = await cgGet(
      `/onchain/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/hour?aggregate=4&limit=42`
    );
    const list = res.data?.data?.attributes?.ohlcv_list;
    if (!Array.isArray(list) || list.length < 2) return null;

    // CoinGecko returns newest first; reverse to chronological
    const chrono = [...list].reverse();
    const closes = [];
    let low = Infinity;
    let high = -Infinity;

    for (const c of chrono) {
      const h = Number(c[2]);
      const l = Number(c[3]);
      const close = Number(c[4]);
      if (Number.isFinite(close) && close > 0) closes.push(close);
      if (Number.isFinite(l) && l > 0 && l < low) low = l;
      if (Number.isFinite(h) && h > 0 && h > high) high = h;
    }
    if (closes.length < 2) return null;

    const first = closes[0];
    const last = closes[closes.length - 1];
    const change7dPct = first > 0 ? Number((((last - first) / first) * 100).toFixed(2)) : 0;

    return {
      prices: closes,
      low: Number.isFinite(low) ? low : Math.min(...closes),
      high: Number.isFinite(high) ? high : Math.max(...closes),
      change7dPct
    };
  } catch {
    return null;
  }
}

export async function runPreSwapTokenCheck(rawMint) {
  const mint = String(rawMint || '').trim();
  if (!isValidSolanaAddress(mint)) {
    throw new Error('Please enter a valid Solana token address (32–44 base58 characters)');
  }

  return withSingleflightCache(`preswap:v2:${mint}`, CHECK_TTL_MS, async () => {
    const enc = encodeURIComponent(mint);
    const [infoRes, poolsRes, holdersRes, tradesRes] = await Promise.allSettled([
      cgGet(`/onchain/networks/solana/tokens/${enc}/info`),
      cgGet(`/onchain/networks/solana/tokens/${enc}/pools?page=1`),
      cgGet(`/onchain/networks/solana/tokens/${enc}/top_holders`),
      cgGet(`/onchain/networks/solana/tokens/${enc}/trades`)
    ]);

    const infoAttrs = infoRes.status === 'fulfilled' ? infoRes.value.data?.data?.attributes || {} : {};
    const poolsList = poolsRes.status === 'fulfilled' && Array.isArray(poolsRes.value.data?.data)
      ? poolsRes.value.data.data
      : [];
    const holdersList = holdersRes.status === 'fulfilled' && Array.isArray(holdersRes.value.data?.data?.attributes?.holders)
      ? holdersRes.value.data.data.attributes.holders
      : [];
    const tradesList = tradesRes.status === 'fulfilled' && Array.isArray(tradesRes.value.data?.data)
      ? tradesRes.value.data.data
      : [];

    if (!infoAttrs.symbol && poolsList.length === 0) {
      throw new Error('Token not found on Solana via CoinGecko Onchain API');
    }

    // 1. Liquidity, Price, 24h Change & Pool Age
    let totalPoolLiquidityUsd = 0;
    let totalVol24hUsd = 0;
    let oldestPoolTs = Infinity;
    let oldestPoolIso = null;
    let topPool = null;

    for (const p of poolsList.slice(0, 10)) {
      const a = p.attributes || {};
      const resUsd = Number(a.reserve_in_usd || 0);
      const vol24 = Number(a.volume_usd?.h24 || 0);
      totalPoolLiquidityUsd += resUsd;
      totalVol24hUsd += vol24;

      if (!topPool || resUsd > topPool.reserveUsd) {
        topPool = {
          name: a.name || 'Solana Pool',
          address: a.address || null,
          reserveUsd: resUsd,
          basePriceUsd: a.base_token_price_usd != null ? Number(a.base_token_price_usd) : null,
          change24hPct: a.price_change_percentage?.h24 != null ? Number(a.price_change_percentage.h24) : null,
          createdAt: a.pool_created_at || null
        };
      }
      if (a.pool_created_at) {
        const ts = Date.parse(a.pool_created_at);
        if (Number.isFinite(ts) && ts < oldestPoolTs) {
          oldestPoolTs = ts;
          oldestPoolIso = a.pool_created_at;
        }
      }
    }

    const sparkline7d = await fetchPool7dSparkline(topPool?.address);
    const poolAge = fmtDaysAge(oldestPoolIso || topPool?.createdAt);

    const liquidityStatus =
      totalPoolLiquidityUsd >= 500_000 ? 'GOOD' : totalPoolLiquidityUsd >= 100_000 ? 'FAIR' : 'RISK';

    // 2. Mint & Freeze Authority + Honeypot
    const catalogMatch = ASSETS.find((a) => a.mint === mint) || null;
    const isKnownRegulatedRwa = ALLOWED_MINTS.has(mint);
    const rawMintAuth = String(infoAttrs.mint_authority || '').toLowerCase();
    const rawFreezeAuth = String(infoAttrs.freeze_authority || '').toLowerCase();
    const rawHoneypot = String(infoAttrs.is_honeypot || '').toLowerCase();

    const mintAuthActive = rawMintAuth === 'yes';
    const freezeAuthActive = rawFreezeAuth === 'yes';
    const isHoneypot = rawHoneypot === 'yes';

    const mintAuthLabel = rawMintAuth === 'yes' ? 'Active' : rawMintAuth === 'no' ? 'Revoked' : 'n/a';
    const freezeAuthLabel = rawFreezeAuth === 'yes' ? 'Active' : rawFreezeAuth === 'no' ? 'Revoked' : 'n/a';
    const honeypotLabel = rawHoneypot === 'yes' ? 'YES (RISK)' : rawHoneypot === 'no' ? 'No' : 'Unknown';

    // 3. Holder Concentration
    const holdersCount = infoAttrs.holders?.count != null ? Number(infoAttrs.holders.count) : null;
    const infoTop10 = infoAttrs.holders?.distribution_percentage?.top_10 != null
      ? Number(infoAttrs.holders.distribution_percentage.top_10)
      : null;
    const calcTop10 = holdersList.length > 0
      ? Number(holdersList.slice(0, 10).reduce((s, h) => s + Number(h.percentage || 0), 0).toFixed(2))
      : null;
    const top10Pct = infoTop10 ?? calcTop10;

    // Count Builder-Kit-style flags
    let flagsCount = 0;
    if (mintAuthActive) flagsCount++;
    if (freezeAuthActive) flagsCount++;
    if (top10Pct != null && top10Pct >= 50) flagsCount++;
    if (isHoneypot) flagsCount++;
    if (totalPoolLiquidityUsd < 100_000) flagsCount++;

    // 4. Recent Trades & Sell Pressure
    let buyCount = 0;
    let sellCount = 0;
    let buyVolUsd = 0;
    let sellVolUsd = 0;
    for (const tr of tradesList) {
      const a = tr.attributes || {};
      const vol = Number(a.volume_in_usd || 0);
      if (a.kind === 'buy') {
        buyCount++;
        buyVolUsd += vol;
      } else if (a.kind === 'sell') {
        sellCount++;
        sellVolUsd += vol;
      }
    }
    const totalVol = buyVolUsd + sellVolUsd;
    const totalTrades = buyCount + sellCount;
    const sellPressurePct = totalVol > 0
      ? Number(((sellVolUsd / totalVol) * 100).toFixed(1))
      : totalTrades > 0
        ? Number(((sellCount / totalTrades) * 100).toFixed(1))
        : 50;
    const buyPressurePct = Number((100 - sellPressurePct).toFixed(1));

    const gtScore = infoAttrs.gt_score != null ? Math.round(Number(infoAttrs.gt_score)) : null;
    const rawImg = typeof infoAttrs.image_url === 'string' ? infoAttrs.image_url : '';
    const symbol = infoAttrs.symbol || catalogMatch?.symbol || topPool?.name?.split('/')[0]?.trim() || 'TOKEN';
    const name = infoAttrs.name || catalogMatch?.name || 'Solana Token';
    const cgId = infoAttrs.coingecko_coin_id || catalogMatch?.cgId || null;

    const categoryBadge = catalogMatch
      ? `${catalogMatch.category.replace('Tokenized ', '')} · ${catalogMatch.issuer}`
      : infoAttrs.gt_verified
        ? 'Verified · Solana'
        : 'Solana SPL';

    const issuerNote = catalogMatch
      ? `${catalogMatch.name}, issued by ${catalogMatch.issuer}. Matched by Solana contract address.`
      : `${name} on Solana. Matched live by contract address via CoinGecko Onchain API.`;

    const priceUsd = topPool?.basePriceUsd ?? sparkline7d?.prices?.at(-1) ?? null;

    return {
      asOfTs: Date.now(),
      mint,
      symbol,
      name,
      categoryBadge,
      issuerNote,
      imageUrl: rawImg && !rawImg.includes('missing') ? rawImg : (catalogMatch?.fallbackIcon || null),
      priceUsd,
      change24hPct: topPool?.change24hPct ?? 0,
      gtScore,
      flagsCount,
      gtVerified: Boolean(infoAttrs.gt_verified),
      isKnownRegulatedRwa,
      sparkline7d,
      liquidity: {
        totalTopPoolsUsd: Number(totalPoolLiquidityUsd.toFixed(2)),
        volume24hUsd: Number(totalVol24hUsd.toFixed(2)),
        topPoolName: topPool?.name || 'Solana Pool',
        topPoolAddress: topPool?.address || null,
        status: liquidityStatus
      },
      poolAge: {
        days: poolAge.days,
        label: poolAge.label
      },
      authority: {
        mintAuthority: mintAuthActive,
        mintAuthLabel,
        freezeAuthority: freezeAuthActive,
        freezeAuthLabel,
        isHoneypot,
        honeypotLabel
      },
      holders: {
        count: holdersCount,
        top10Pct
      },
      sellPressure: {
        tradesAnalyzed: totalTrades,
        buyCount,
        sellCount,
        buyVolUsd: Number(buyVolUsd.toFixed(2)),
        sellVolUsd: Number(sellVolUsd.toFixed(2)),
        buyPct: buyPressurePct,
        sellPct: sellPressurePct
      },
      geckoTerminalUrl: `https://www.geckoterminal.com/solana/tokens/${mint}`,
      coingeckoUrl: cgId ? `https://www.coingecko.com/en/coins/${cgId}` : null,
      jupiterBuyUrl: `https://jup.ag/swap/USDC-${mint}`
    };
  });
}
