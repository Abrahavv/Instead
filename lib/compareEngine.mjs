import crypto from 'node:crypto';
import {
  ASSETS,
  resolveAsset,
  resolveProfile,
  resolveFrequency,
  resolveHorizon
} from './catalog.mjs';
import {
  fetchLiveSolanaMarket,
  fetchTokenSecurityInfo,
  fetchHistoricalSeries
} from './coingecko.mjs';

const MIN_AMOUNT_USD = 1;
const MAX_AMOUNT_USD = 10_000_000;

export function getUsMarketStatus(nowMs = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(new Date(nowMs));

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const weekday = map.weekday;
  const hour = Number(map.hour === '24' ? 0 : map.hour);
  const minute = Number(map.minute || 0);
  const mins = hour * 60 + minute;

  const isWeekend = weekday === 'Sat' || weekday === 'Sun';
  const isOpen = !isWeekend && mins >= 570 && mins < 960; // 09:30 - 16:00 ET

  let reason = 'Open (Mon–Fri 09:30–16:00 ET)';
  if (isWeekend) reason = `Closed (${weekday} — Weekend)`;
  else if (mins < 570) reason = `Closed (Pre-market ${map.hour}:${map.minute} ET)`;
  else if (mins >= 960) reason = `Closed (After-hours ${map.hour}:${map.minute} ET)`;

  return {
    isOpen,
    label: isOpen ? 'MARKET OPEN' : 'CLOSED RIGHT NOW',
    reason,
    nyTime: `${weekday} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} ET`
  };
}

function isoDate(tsMs) {
  return new Date(tsMs).toISOString().slice(0, 10);
}

function downsampleCurve(rawCurve, maxPoints = 48) {
  if (rawCurve.length <= maxPoints) return rawCurve;
  const out = [];
  const step = (rawCurve.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    const idx = i === maxPoints - 1 ? rawCurve.length - 1 : Math.round(i * step);
    out.push(rawCurve[idx]);
  }
  return out;
}

function computeHistoricalSimulation(points, amountCents, frequency, currentPrice) {
  if (!points || points.length < 2) {
    const investedUsd = amountCents / 100;
    return {
      totalInvestedCents: amountCents,
      finalValueCents: amountCents,
      gainCents: 0,
      returnPct: 0,
      contributions: 1,
      startDate: null,
      endDate: null,
      actualDays: 0,
      unitsAccumulated: currentPrice > 0 ? investedUsd / currentPrice : 0,
      curve: []
    };
  }

  const startTs = points[0].ts;
  const endTs = points[points.length - 1].ts;
  const actualDays = Math.max(1, Math.round((endTs - startTs) / 86_400_000));
  const lastPrice = currentPrice > 0 ? currentPrice : points[points.length - 1].price;

  let totalInvestedCents = 0;
  let units = 0;
  let contributions = 0;
  const stepMs = frequency.stepDays > 0 ? frequency.stepDays * 86_400_000 : 0;
  let nextBuyTs = startTs;

  const fullCurve = [];

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (frequency.id === 'once') {
      if (i === 0) {
        totalInvestedCents = amountCents;
        units = (amountCents / 100) / pt.price;
        contributions = 1;
      }
    } else if (pt.ts >= nextBuyTs) {
      totalInvestedCents += amountCents;
      units += (amountCents / 100) / pt.price;
      contributions += 1;
      nextBuyTs = pt.ts + stepMs;
    }

    const valCents = Math.round(units * pt.price * 100);
    fullCurve.push({
      ts: pt.ts,
      date: isoDate(pt.ts),
      investedUsd: Number((totalInvestedCents / 100).toFixed(2)),
      solanaValueUsd: Number((valCents / 100).toFixed(2))
    });
  }

  const finalValueCents = Math.round(units * lastPrice * 100);
  const gainCents = finalValueCents - totalInvestedCents;
  const returnPct = totalInvestedCents > 0 ? Number(((gainCents / totalInvestedCents) * 100).toFixed(2)) : 0;

  // Ensure final point reflects live price
  if (fullCurve.length > 0) {
    fullCurve[fullCurve.length - 1] = {
      ...fullCurve[fullCurve.length - 1],
      investedUsd: Number((totalInvestedCents / 100).toFixed(2)),
      solanaValueUsd: Number((finalValueCents / 100).toFixed(2))
    };
  }

  return {
    totalInvestedCents,
    finalValueCents,
    gainCents,
    returnPct,
    contributions,
    startDate: isoDate(startTs),
    endDate: isoDate(endTs),
    actualDays,
    unitsAccumulated: units,
    curve: downsampleCurve(fullCurve, 48)
  };
}

function buildTradFiReference(totalInvestedCents, finalValueCents, singleAmountCents, frequency, marketStatus) {
  // Transparent TradFi friction model:
  // - International/retail funding wire or FX friction (~0.65% or $15 min for cross-border, $0 commission on US broker)
  // - Micro-spend blocker: brokers block <$10 fractional weekend micro-buys or eat them in wire/FX fees
  const singleUsd = singleAmountCents / 100;
  const isMicroBlocked = singleUsd < 10 || !marketStatus.isOpen;
  const fxAndFundingDragCents = Math.min(
    Math.round(totalInvestedCents * 0.0065) + (singleUsd >= 100 ? 1500 : 0),
    Math.round(totalInvestedCents * 0.12)
  );
  const netFinalValueCents = Math.max(0, finalValueCents - fxAndFundingDragCents);

  return {
    marketStatus,
    canEnterNow: marketStatus.isOpen && singleUsd >= 10,
    entryVerdict: !marketStatus.isOpen
      ? `No — ${marketStatus.reason}`
      : singleUsd < 10
        ? 'Friction — Wire/FX fees & minimums crush <$10 buys'
        : 'Yes — During US market hours only (T+1 settlement)',
    settlement: 'T+1 Business Day (+1–3d bank funding)',
    feesSummary: 'FX/wire drag (~0.65%–$15) + KYC onboarding',
    estimatedFrictionUsd: Number((fxAndFundingDragCents / 100).toFixed(2)),
    netProjectedValueUsd: Number((netFinalValueCents / 100).toFixed(2)),
    isMicroBlocked,
    frequencyNote: frequency.id === 'once' ? 'One-time order' : `${frequency.label} auto-invest (weekdays only)`
  };
}

export async function evaluateComparison({
  profileId = 'gear',
  itemId = '',
  amountUsd = 249,
  frequencyId = '',
  assetId = 'GLDx',
  horizonId = '1y'
} = {}) {
  const profile = resolveProfile(profileId);
  const matchedItem = profile.items.find((i) => i.id === itemId) || null;
  const asset = resolveAsset(assetId);
  const frequency = resolveFrequency(
    frequencyId || matchedItem?.frequency || profile.defaultFrequency,
    profile.defaultFrequency
  );
  const horizon = resolveHorizon(horizonId);

  const parsedAmt = Number(amountUsd);
  const cleanAmountUsd = Number.isFinite(parsedAmt)
    ? Math.max(MIN_AMOUNT_USD, Math.min(MAX_AMOUNT_USD, parsedAmt))
    : matchedItem?.amountUsd || profile.items[0].amountUsd;
  const singleAmountCents = Math.round(cleanAmountUsd * 100);

  const [live, security, hist] = await Promise.all([
    fetchLiveSolanaMarket(),
    fetchTokenSecurityInfo(asset.mint),
    fetchHistoricalSeries(asset.refId, horizon.days)
  ]);

  const onchain = live.onchainByMint[asset.mint] || null;
  const spotEntry = live.spot[asset.refId] || {};
  const spotPriceUsd = spotEntry.usd != null ? Number(spotEntry.usd) : null;
  const change24hPct = spotEntry.usd_24h_change != null ? Number(spotEntry.usd_24h_change) : 0;
  const dexPriceUsd = onchain?.dexPriceUsd ?? spotPriceUsd ?? 0;
  const referencePriceUsd = spotPriceUsd ?? dexPriceUsd ?? 0;

  let spreadBps = null;
  if (dexPriceUsd > 0 && referencePriceUsd > 0) {
    spreadBps = Math.round(((dexPriceUsd - referencePriceUsd) / referencePriceUsd) * 10_000);
  }

  const topPoolReserveUsd = onchain?.topPool?.reserveUsd || onchain?.totalReserveUsd || 0;
  const absSpread = spreadBps != null ? Math.abs(spreadBps) : 0;

  const spreadStatus =
    spreadBps == null ? 'UNAVAILABLE' : absSpread <= 50 ? 'TIGHT' : absSpread <= 100 ? 'FAIR' : 'WIDE_WARNING';
  const liquidityStatus =
    topPoolReserveUsd >= 1_000_000 ? 'DEEP' : topPoolReserveUsd >= 250_000 ? 'ACTIVE' : 'THIN_WARNING';

  const sim = computeHistoricalSimulation(hist.points, singleAmountCents, frequency, dexPriceUsd || referencePriceUsd);
  const clamped = sim.actualDays > 0 && sim.actualDays < Math.round(horizon.days * 0.85);

  const marketStatus = getUsMarketStatus(live.asOfTs);
  const tradfi = buildTradFiReference(
    sim.totalInvestedCents,
    sim.finalValueCents,
    singleAmountCents,
    frequency,
    marketStatus
  );

  // Add TradFi net curve for SVG chart
  const frictionRatio =
    sim.finalValueCents > 0 ? (tradfi.netProjectedValueUsd * 100) / sim.finalValueCents : 1;
  const curve = sim.curve.map((pt) => ({
    ...pt,
    tradfiValueUsd: Number((pt.solanaValueUsd * frictionRatio).toFixed(2))
  }));

  // Honest plain-English security & liquidity verdict
  const honestyWarnings = [];
  if (spreadStatus === 'WIDE_WARNING') {
    honestyWarnings.push(
      `Solana DEX spread is currently ${(spreadBps / 100).toFixed(2)}% vs. Wall Street spot (likely weekend or low-volume window).`
    );
  }
  if (liquidityStatus === 'THIN_WARNING') {
    honestyWarnings.push(
      `Primary Solana pool depth is under $250K — large orders may experience higher price impact.`
    );
  }
  if (clamped && sim.startDate) {
    honestyWarnings.push(
      `${asset.symbol} launched recently on CoinGecko — showing exact live history since ${sim.startDate} (${sim.actualDays} days).`
    );
  }

  const totalSpentUsd = Number((sim.totalInvestedCents / 100).toFixed(2));
  const projectedSolanaUsd = Number((sim.finalValueCents / 100).toFixed(2));
  const netGainUsd = Number((sim.gainCents / 100).toFixed(2));

  // Build canonical deterministic SHA-256 receipt digest
  const canonical = JSON.stringify({
    v: 1,
    asOfTs: live.asOfTs,
    profile: profile.id,
    amountCents: singleAmountCents,
    frequency: frequency.id,
    asset: asset.id,
    mint: asset.mint,
    horizon: horizon.id,
    dexPriceUsd: Number(dexPriceUsd.toFixed(6)),
    spotPriceUsd: Number(referencePriceUsd.toFixed(6)),
    spreadBps,
    topPoolReserveUsd: Math.round(topPoolReserveUsd),
    totalInvestedCents: sim.totalInvestedCents,
    finalValueCents: sim.finalValueCents
  });
  const hash = crypto.createHash('sha256').update(canonical).digest('hex');
  const memoPayload = `INSTEAD|v1|${asset.id}|$${cleanAmountUsd}|${frequency.id}|${horizon.id}|val:$${projectedSolanaUsd}|${hash.slice(0, 16)}`;

  // Summary strip of all 5 verified assets for quick switching
  const assetsOverview = ASSETS.map((a) => {
    const oc = live.onchainByMint[a.mint];
    const sp = live.spot[a.refId] || {};
    const px = oc?.dexPriceUsd ?? sp.usd ?? null;
    const refPx = sp.usd ?? px;
    const spBps = px && refPx ? Math.round(((px - refPx) / refPx) * 10_000) : null;
    return {
      id: a.id,
      symbol: a.symbol,
      name: a.name,
      category: a.category,
      issuer: a.issuer,
      mint: a.mint,
      color: a.color,
      decimals: a.decimals,
      imageUrl: oc?.imageUrl || a.fallbackIcon,
      dexPriceUsd: px,
      spotPriceUsd: refPx,
      change24hPct: sp.usd_24h_change != null ? Number(sp.usd_24h_change) : 0,
      spreadBps: spBps,
      topPoolReserveUsd: oc?.topPool?.reserveUsd || oc?.totalReserveUsd || 0
    };
  });

  const itemLabel = matchedItem?.label || (profile.id === 'lambo' ? 'Lamborghini' : 'Custom Spend');
  const headline =
    frequency.id === 'once'
      ? `Spending $${cleanAmountUsd.toLocaleString('en-US')} on ${itemLabel} leaves $0. Investing it in ${asset.symbol} on Solana would be worth $${projectedSolanaUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${sim.returnPct >= 0 ? '+' : ''}${sim.returnPct.toFixed(1)}%).`
      : `$${cleanAmountUsd.toLocaleString('en-US')} ${frequency.label.toLowerCase()} on ${itemLabel} adds up to $${totalSpentUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} spent ($0 left). DCA'd into ${asset.symbol} on Solana: $${projectedSolanaUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${sim.returnPct >= 0 ? '+' : ''}${sim.returnPct.toFixed(1)}%).`;

  return {
    asOfTs: live.asOfTs,
    dataSource: {
      provider: 'CoinGecko API',
      plan: live.plan,
      cached: live.cached,
      cacheAgeSec: live.cacheAgeSec,
      latencyMs: live.latencyMs
    },
    input: {
      profileId: profile.id,
      profileLabel: profile.label,
      itemId: matchedItem?.id || 'custom',
      itemLabel,
      amountUsd: cleanAmountUsd,
      frequency: frequency.id,
      frequencyLabel: frequency.label,
      horizon: horizon.id,
      horizonLabel: horizon.label
    },
    headline,
    asset: {
      ...asset,
      imageUrl: onchain?.imageUrl || asset.fallbackIcon,
      dexPriceUsd,
      spotPriceUsd: referencePriceUsd,
      change24hPct,
      spreadBps,
      spreadStatus,
      topPoolName: onchain?.topPool?.name || 'Solana Primary Pool',
      topPoolAddress: onchain?.topPool?.address || null,
      topPoolReserveUsd,
      volume24hUsd: onchain?.volume24hUsd || 0,
      liquidityStatus,
      security: {
        gtScore: security.gtScore,
        holdersCount: security.holdersCount,
        verifiedMint: true,
        plainSummary:
          topPoolReserveUsd >= 250_000
            ? `Instant exit · $${(topPoolReserveUsd / 1e6).toFixed(2)}M active pool liquidity · Verified SPL mint`
            : `Active Solana SPL mint · $${(topPoolReserveUsd / 1e3).toFixed(0)}K pool depth`
      }
    },
    spendColumn: {
      singleAmountUsd: cleanAmountUsd,
      totalSpentUsd,
      residualValueUsd: 0,
      contributions: sim.contributions,
      verdict: 'Depreciates immediately to $0'
    },
    solanaColumn: {
      totalInvestedUsd: totalSpentUsd,
      projectedValueUsd: projectedSolanaUsd,
      netGainUsd,
      returnPct: sim.returnPct,
      unitsAccumulated: Number(sim.unitsAccumulated.toFixed(asset.decimals >= 8 ? 6 : 4)),
      canEnterNow: true,
      entryVerdict: 'Yes — 24/7 fractional from $1 (<1s finality)',
      settlement: '< 1 second on Solana',
      networkFeeUsd: 0.001,
      startDate: sim.startDate,
      endDate: sim.endDate,
      actualDays: sim.actualDays,
      clamped
    },
    tradfiColumn: tradfi,
    honestyWarnings,
    curve,
    assetsOverview,
    proof: {
      hash,
      memoPayload
    }
  };
}
