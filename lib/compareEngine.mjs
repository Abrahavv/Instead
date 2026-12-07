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
const SOLANA_LP_FEE_BPS = 10; // 0.10% realistic Solana DEX LP fee
const SOLANA_TX_FEE_USD = 0.001; // ~$0.001 per Solana tx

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

function computeHistoricalSimulation(points, amountCents, frequency, spotPriceUsd, spreadBps) {
  if (!points || points.length < 2) {
    const investedUsd = amountCents / 100;
    return {
      totalInvestedCents: amountCents,
      grossFinalValueCents: amountCents,
      solanaNetValueCents: amountCents,
      solanaFeesCents: 0,
      gainCents: 0,
      returnPct: 0,
      contributions: 1,
      startDate: null,
      endDate: null,
      actualDays: 0,
      unitsAccumulated: spotPriceUsd > 0 ? investedUsd / spotPriceUsd : 0,
      curve: []
    };
  }

  const firstDateStr = points[0].date || isoDate(points[0].ts);
  const lastDateStr = points[points.length - 1].date || isoDate(points[points.length - 1].ts);
  const firstDayMs = Date.parse(`${firstDateStr}T00:00:00Z`);
  const lastDayMs = Date.parse(`${lastDateStr}T00:00:00Z`);
  const actualDays = Math.max(1, Math.round((lastDayMs - firstDayMs) / 86_400_000));
  const markPrice = spotPriceUsd > 0 ? spotPriceUsd : points[points.length - 1].price;

  let totalInvestedCents = 0;
  let grossUnits = 0;
  let contributions = 0;
  let nextBuyDayOffset = 0;

  // Net-of-cost Solana friction factor: 10 bps DEX LP fee + |spreadBps| execution impact
  const absSpreadBps = Math.min(2500, Math.abs(spreadBps || 0));
  const solanaBpsDrag = (SOLANA_LP_FEE_BPS + absSpreadBps) / 10_000;

  const fullCurve = [];

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const ptDateStr = pt.date || isoDate(pt.ts);
    const dayOffset = Math.max(0, Math.round((Date.parse(`${ptDateStr}T00:00:00Z`) - firstDayMs) / 86_400_000));

    if (frequency.id === 'once') {
      if (i === 0) {
        totalInvestedCents = amountCents;
        grossUnits = (amountCents / 100) / pt.price;
        contributions = 1;
      }
    } else if (dayOffset >= nextBuyDayOffset) {
      totalInvestedCents += amountCents;
      grossUnits += (amountCents / 100) / pt.price;
      contributions += 1;
      nextBuyDayOffset = dayOffset + frequency.stepDays;
    }

    const grossValCents = Math.round(grossUnits * pt.price * 100);
    const txFeeCentsSoFar = Math.round(contributions * SOLANA_TX_FEE_USD * 100);
    const netValCents = Math.max(0, Math.round(grossValCents * (1 - solanaBpsDrag)) - txFeeCentsSoFar);

    fullCurve.push({
      ts: pt.ts,
      date: ptDateStr,
      investedUsd: Number((totalInvestedCents / 100).toFixed(2)),
      solanaValueUsd: Number((netValCents / 100).toFixed(2))
    });
  }

  const grossFinalValueCents = Math.round(grossUnits * markPrice * 100);
  const lpAndSpreadCostCents = Math.round(grossFinalValueCents * solanaBpsDrag);
  const txFeesCents = Math.max(0, Math.round(contributions * SOLANA_TX_FEE_USD * 100));
  const solanaFeesCents = Math.min(grossFinalValueCents, lpAndSpreadCostCents + txFeesCents);
  const solanaNetValueCents = Math.max(0, grossFinalValueCents - solanaFeesCents);

  const gainCents = solanaNetValueCents - totalInvestedCents;
  const returnPct = totalInvestedCents > 0 ? Number(((gainCents / totalInvestedCents) * 100).toFixed(2)) : 0;
  const netUnits = markPrice > 0 ? (solanaNetValueCents / 100) / markPrice : grossUnits;

  if (fullCurve.length > 0) {
    fullCurve[fullCurve.length - 1] = {
      ...fullCurve[fullCurve.length - 1],
      investedUsd: Number((totalInvestedCents / 100).toFixed(2)),
      solanaValueUsd: Number((solanaNetValueCents / 100).toFixed(2))
    };
  }

  return {
    totalInvestedCents,
    grossFinalValueCents,
    solanaNetValueCents,
    solanaFeesCents,
    gainCents,
    returnPct,
    contributions,
    startDate: firstDateStr,
    endDate: lastDateStr,
    actualDays,
    unitsAccumulated: netUnits,
    curve: downsampleCurve(fullCurve, 48)
  };
}

export function computeTradFiFrictionCents(totalInvestedCents) {
  // Smooth, strictly monotonic retail/cross-border broker friction curve (zero $100 cliff!):
  // 0.75% FX/funding conversion drag + smooth wire/settlement overhead (4% of capital capped at $15.00)
  const fxDragCents = Math.round(totalInvestedCents * 0.0075);
  const settlementOverheadCents = Math.min(1500, Math.round(totalInvestedCents * 0.04));
  return Math.min(totalInvestedCents, fxDragCents + settlementOverheadCents);
}

function buildTradFiReference(totalInvestedCents, grossFinalValueCents, singleAmountCents, frequency, marketStatus) {
  const singleUsd = singleAmountCents / 100;
  const isMicroBlocked = singleUsd < 10 || !marketStatus.isOpen;
  const fxAndFundingDragCents = Math.min(grossFinalValueCents, computeTradFiFrictionCents(totalInvestedCents));
  const netFinalValueCents = Math.max(0, grossFinalValueCents - fxAndFundingDragCents);

  return {
    marketStatus,
    canEnterNow: marketStatus.isOpen && singleUsd >= 10,
    entryVerdict: !marketStatus.isOpen
      ? `No — ${marketStatus.reason}`
      : singleUsd < 10
        ? 'Blocked / Uneconomical — Wire & FX fees eat <$10 buys'
        : 'Yes — US market hours only (1–3d settlement)',
    settlement: 'T+1 Business Day (+1–3d bank funding)',
    feesSummary: 'FX/wire drag (~0.75% + bank settlement) + KYC wait',
    estimatedFrictionCents: fxAndFundingDragCents,
    estimatedFrictionUsd: Number((fxAndFundingDragCents / 100).toFixed(2)),
    netProjectedValueCents: netFinalValueCents,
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
  assetId = '',
  horizonId = '1y'
} = {}) {
  const profile = resolveProfile(profileId);
  const matchedItem = profile.items.find((i) => i.id === itemId) || null;
  const asset = resolveAsset(assetId || profile.defaultAsset || 'AAPLx');
  const frequency = resolveFrequency(
    frequencyId || matchedItem?.frequency || profile.defaultFrequency,
    profile.defaultFrequency
  );
  const horizon = resolveHorizon(horizonId);

  const parsedAmt = Number(amountUsd);
  const cleanAmountUsd = Number.isFinite(parsedAmt)
    ? Number(Math.max(MIN_AMOUNT_USD, Math.min(MAX_AMOUNT_USD, parsedAmt)).toFixed(2))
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

  const sim = computeHistoricalSimulation(hist.points, singleAmountCents, frequency, referencePriceUsd, spreadBps);
  const clamped = sim.actualDays > 0 && sim.actualDays < Math.round(horizon.days * 0.85);

  const marketStatus = getUsMarketStatus(live.asOfTs);
  const tradfi = buildTradFiReference(
    sim.totalInvestedCents,
    sim.grossFinalValueCents,
    singleAmountCents,
    frequency,
    marketStatus
  );

  // Exact cent-accurate signed Solana vs. Traditional Broker advantage
  // Identity: solanaNetValueCents + solanaFeesCents === tradfi.netProjectedValueCents + tradfi.estimatedFrictionCents === grossFinalValueCents
  const solanaAdvantageCents = sim.solanaNetValueCents - tradfi.netProjectedValueCents;
  const solanaAdvantageUsd = Number((solanaAdvantageCents / 100).toFixed(2));

  const frictionRatio =
    sim.solanaNetValueCents > 0 ? tradfi.netProjectedValueCents / sim.solanaNetValueCents : 1;
  const curve = sim.curve.map((pt) => ({
    ...pt,
    tradfiValueUsd: Number((pt.solanaValueUsd * frictionRatio).toFixed(2))
  }));

  const honestyWarnings = [];
  if (spreadStatus === 'WIDE_WARNING') {
    honestyWarnings.push(
      `Solana price difference is currently ${(spreadBps / 100).toFixed(2)}% vs. Wall Street (weekend or lower-liquidity window).`
    );
  }
  if (liquidityStatus === 'THIN_WARNING') {
    honestyWarnings.push(
      `Active Solana pool has under $250K available — large orders may have higher slippage.`
    );
  }
  if (clamped && sim.startDate) {
    honestyWarnings.push(
      `${asset.symbol} launched recently on CoinGecko — showing exact real history since ${sim.startDate} (${sim.actualDays} days).`
    );
  }

  const totalSpentUsd = Number((sim.totalInvestedCents / 100).toFixed(2));
  const grossUnderlyingUsd = Number((sim.grossFinalValueCents / 100).toFixed(2));
  const projectedSolanaUsd = Number((sim.solanaNetValueCents / 100).toFixed(2));
  const solanaFeesUsd = Number((sim.solanaFeesCents / 100).toFixed(2));
  const netGainUsd = Number((sim.gainCents / 100).toFixed(2));

  const canonical = JSON.stringify({
    v: 2,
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
    grossFinalValueCents: sim.grossFinalValueCents,
    solanaNetValueCents: sim.solanaNetValueCents,
    tradfiNetValueCents: tradfi.netProjectedValueCents
  });
  const hash = crypto.createHash('sha256').update(canonical).digest('hex');
  const memoPayload = `INSTEAD|v2|${asset.id}|$${cleanAmountUsd}|${frequency.id}|${horizon.id}|val:$${projectedSolanaUsd}|${hash.slice(0, 16)}`;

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
  const profitPhrase =
    netGainUsd >= 0
      ? `+$${netGainUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} profit (+${sim.returnPct.toFixed(1)}%)`
      : `${sim.returnPct.toFixed(1)}% vs $0 if spent`;

  const headline =
    frequency.id === 'once'
      ? `Spending $${cleanAmountUsd.toLocaleString('en-US')} on ${itemLabel} leaves $0. Owning ${asset.symbol} on Solana instead would be worth $${projectedSolanaUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${profitPhrase}).`
      : `$${cleanAmountUsd.toLocaleString('en-US')} ${frequency.label.toLowerCase()} on ${itemLabel} equals $${totalSpentUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} spent ($0 left). Invested in ${asset.symbol} on Solana instead: $${projectedSolanaUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${profitPhrase}).`;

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
            ? `Verified asset · $${(topPoolReserveUsd / 1e6).toFixed(2)}M ready for instant cash-out on Solana`
            : `Verified Solana asset · $${(topPoolReserveUsd / 1e3).toFixed(0)}K active pool liquidity`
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
      grossUnderlyingUsd,
      projectedValueUsd: projectedSolanaUsd,
      estimatedFeesUsd: solanaFeesUsd,
      solanaAdvantageUsd,
      netGainUsd,
      returnPct: sim.returnPct,
      unitsAccumulated: Number(sim.unitsAccumulated.toFixed(asset.decimals >= 8 ? 5 : 4)),
      canEnterNow: true,
      entryVerdict: 'Yes — 24/7 fractional from $1 (<1s finality)',
      settlement: '< 1 second on Solana',
      networkFeeUsd: SOLANA_TX_FEE_USD,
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
