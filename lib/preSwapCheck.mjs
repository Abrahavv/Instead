import { cgGet, withSingleflightCache } from './coingecko.mjs';
import { ALLOWED_MINTS } from './catalog.mjs';

const CHECK_TTL_MS = 60_000;
const BASE58_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidSolanaAddress(addr) {
  return typeof addr === 'string' && BASE58_MINT_RE.test(addr.trim());
}

function fmtDaysAge(createdAtIso) {
  if (!createdAtIso) return { days: null, label: 'Unknown age' };
  const ts = Date.parse(createdAtIso);
  if (!Number.isFinite(ts)) return { days: null, label: 'Unknown age' };
  const days = Math.max(0, Math.floor((Date.now() - ts) / 86_400_000));
  if (days >= 365) {
    const yrs = (days / 365).toFixed(1);
    return { days, label: `${days} days (${yrs}y) — Established` };
  }
  if (days >= 30) return { days, label: `${days} days — Active` };
  if (days >= 7) return { days, label: `${days} days — Young pool` };
  return { days, label: `${days} days — Brand new (higher risk)` };
}

export async function runPreSwapTokenCheck(rawMint) {
  const mint = String(rawMint || '').trim();
  if (!isValidSolanaAddress(mint)) {
    throw new Error('Please enter a valid Solana token address (32–44 base58 characters)');
  }

  return withSingleflightCache(`preswap:${mint}`, CHECK_TTL_MS, async () => {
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

    // 1. Liquidity & Pool Age (Top Pools)
    let totalPoolLiquidityUsd = 0;
    let oldestPoolTs = Infinity;
    let oldestPoolIso = null;
    let topPool = null;

    for (const p of poolsList.slice(0, 10)) {
      const a = p.attributes || {};
      const resUsd = Number(a.reserve_in_usd || 0);
      totalPoolLiquidityUsd += resUsd;
      if (!topPool || resUsd > topPool.reserveUsd) {
        topPool = {
          name: a.name || 'Solana Pool',
          address: a.address || null,
          reserveUsd: resUsd,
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

    const poolAge = fmtDaysAge(oldestPoolIso || topPool?.createdAt);
    const liquidityStatus =
      totalPoolLiquidityUsd >= 500_000 ? 'GOOD' : totalPoolLiquidityUsd >= 100_000 ? 'FAIR' : 'RISK';
    const liquidityPlain =
      totalPoolLiquidityUsd >= 500_000
        ? 'Deep liquidity — easy to buy & cash out'
        : totalPoolLiquidityUsd >= 100_000
          ? 'Moderate liquidity — fine for everyday amounts'
          : 'Low liquidity — high slippage risk on swaps';

    // 2. Mint & Freeze Authority + Honeypot
    const isKnownRegulatedRwa = ALLOWED_MINTS.has(mint);
    const mintAuthActive = String(infoAttrs.mint_authority || '').toLowerCase() === 'yes';
    const freezeAuthActive = String(infoAttrs.freeze_authority || '').toLowerCase() === 'yes';
    const isHoneypot = String(infoAttrs.is_honeypot || '').toLowerCase() === 'yes';

    let authorityPlain = 'Mint & Freeze revoked (fixed supply, cannot freeze)';
    let authorityStatus = 'GOOD';
    if (isHoneypot) {
      authorityPlain = 'Honeypot flagged — DO NOT BUY';
      authorityStatus = 'RISK';
    } else if (mintAuthActive || freezeAuthActive) {
      if (isKnownRegulatedRwa) {
        authorityPlain = 'Issuer-managed (normal for regulated tokenized stocks & gold)';
        authorityStatus = 'FAIR';
      } else {
        const flags = [mintAuthActive ? 'Mintable' : null, freezeAuthActive ? 'Freezable' : null].filter(Boolean).join(' & ');
        authorityPlain = `${flags} — issuer can mint or freeze tokens`;
        authorityStatus = 'RISK';
      }
    }

    // 3. Holder Concentration (Top Holders)
    const holdersCount = infoAttrs.holders?.count != null ? Number(infoAttrs.holders.count) : null;
    const infoTop10 = infoAttrs.holders?.distribution_percentage?.top_10 != null
      ? Number(infoAttrs.holders.distribution_percentage.top_10)
      : null;
    const calcTop10 = holdersList.length > 0
      ? Number(holdersList.slice(0, 10).reduce((s, h) => s + Number(h.percentage || 0), 0).toFixed(2))
      : null;
    const top10Pct = infoTop10 ?? calcTop10;
    const top1Pct = holdersList[0]?.percentage != null ? Number(holdersList[0].percentage) : null;

    let holderStatus = 'GOOD';
    let holderPlain = 'Healthy holder distribution';
    if (top10Pct != null) {
      if (isKnownRegulatedRwa) {
        holderPlain = `Top 10 hold ${top10Pct.toFixed(1)}% (custody/bridge vaults — normal for RWAs)`;
        holderStatus = 'FAIR';
      } else if (top10Pct >= 50) {
        holderPlain = `High concentration — top 10 hold ${top10Pct.toFixed(1)}% of supply`;
        holderStatus = 'RISK';
      } else if (top10Pct >= 25) {
        holderPlain = `Moderate — top 10 hold ${top10Pct.toFixed(1)}% of supply`;
        holderStatus = 'FAIR';
      } else {
        holderPlain = `Well distributed — top 10 hold only ${top10Pct.toFixed(1)}%`;
        holderStatus = 'GOOD';
      }
    }

    // 4. Recent Sell Pressure (Latest DEX Trades)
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

    const pressureStatus = sellPressurePct >= 68 ? 'RISK' : sellPressurePct >= 55 ? 'FAIR' : 'GOOD';
    const pressurePlain =
      totalTrades === 0
        ? 'No recent DEX trades recorded'
        : sellPressurePct >= 68
          ? `Heavy selling (${sellPressurePct}% sell volume across last ${totalTrades} trades)`
          : buyPressurePct >= 55
            ? `Healthy demand (${buyPressurePct}% buy volume across last ${totalTrades} trades)`
            : `Balanced flow (${buyPressurePct}% buy / ${sellPressurePct}% sell in last ${totalTrades} trades)`;

    // Overall Plain-English Verdict
    const statuses = [liquidityStatus, authorityStatus, holderStatus, pressureStatus];
    const riskCount = statuses.filter((s) => s === 'RISK').length;
    let verdict = 'SAFE';
    let verdictLabel = 'LOOKS GOOD · READY TO BUY';
    if (isHoneypot || riskCount >= 2 || liquidityStatus === 'RISK') {
      verdict = 'HIGH_RISK';
      verdictLabel = 'HIGH RISK · REVIEW CAREFULLY';
    } else if (riskCount === 1 || statuses.includes('FAIR')) {
      verdict = 'CAUTION';
      verdictLabel = isKnownRegulatedRwa ? 'VERIFIED RWA · READY TO BUY' : 'CAUTION · CHECK DETAILS';
    }

    const rawImg = typeof infoAttrs.image_url === 'string' ? infoAttrs.image_url : '';

    return {
      asOfTs: Date.now(),
      mint,
      symbol: infoAttrs.symbol || topPool?.name?.split('/')[0]?.trim() || 'TOKEN',
      name: infoAttrs.name || 'Solana Token',
      imageUrl: rawImg && !rawImg.includes('missing') ? rawImg : null,
      gtScore: infoAttrs.gt_score != null ? Number(Number(infoAttrs.gt_score).toFixed(1)) : null,
      gtVerified: Boolean(infoAttrs.gt_verified),
      isKnownRegulatedRwa,
      verdict,
      verdictLabel,
      liquidity: {
        totalTopPoolsUsd: Number(totalPoolLiquidityUsd.toFixed(2)),
        topPoolName: topPool?.name || 'Solana Pool',
        topPoolAddress: topPool?.address || null,
        status: liquidityStatus,
        plain: liquidityPlain
      },
      poolAge: {
        days: poolAge.days,
        createdAt: oldestPoolIso || topPool?.createdAt || null,
        status: poolAge.days != null && poolAge.days < 7 ? 'RISK' : poolAge.days != null && poolAge.days < 30 ? 'FAIR' : 'GOOD',
        plain: poolAge.label
      },
      authority: {
        mintAuthority: mintAuthActive,
        freezeAuthority: freezeAuthActive,
        isHoneypot,
        status: authorityStatus,
        plain: authorityPlain
      },
      holders: {
        count: holdersCount,
        top10Pct,
        top1Pct,
        status: holderStatus,
        plain: holderPlain
      },
      sellPressure: {
        tradesAnalyzed: totalTrades,
        buyCount,
        sellCount,
        buyVolUsd: Number(buyVolUsd.toFixed(2)),
        sellVolUsd: Number(sellVolUsd.toFixed(2)),
        buyPct: buyPressurePct,
        sellPct: sellPressurePct,
        status: pressureStatus,
        plain: pressurePlain
      },
      jupiterBuyUrl: `https://jup.ag/swap/USDC-${mint}`
    };
  });
}
