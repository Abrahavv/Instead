import crypto from 'node:crypto';
import {
  ASSETS,
  resolveAsset,
  resolveProfile,
  resolveFrequency,
  resolveHorizon,
  resolveBrokerMode
} from './catalog.mjs';
import {
  fetchLiveSolanaMarket,
  fetchTokenSecurityInfo,
  fetchHistoricalSeries
} from './coingecko.mjs';
import { fetchCachedJupiterImpact } from './jupiter.mjs';

const MIN_AMOUNT_USD = 1;
const MAX_AMOUNT_USD = 10_000_000;
const SOLANA_LP_FEE_BPS = 10; // 0.10% realistic Solana DEX LP fee
const SOLANA_TX_FEE_USD = 0.001; // ~$0.001 per Solana tx
const UNIT_SCALE = 10_000_000_000n; // 1e10 fixed-point precision for zero IEEE-754 DCA drift
const NANO_USD_SCALE = 1_000_000_000n;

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

function priceToNanoUsd(priceFloat) {
  const scaled = Math.round(Number(priceFloat) * 1_000_000_000);
  if (!Number.isFinite(scaled) || scaled <= 0) {
    throw new Error('Invalid non-positive price feed from CoinGecko');
  }
  return BigInt(scaled);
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

function computeHistoricalSimulation(
  points,
  amountCents,
  frequency,
  spotPriceUsd,
  spreadBps,
  priceImpactBps = 0,
  brokerModeId = 'global'
) {
  if (!Array.isArray(points) || points.length < 2) {
    throw new Error('Insufficient live CoinGecko historical price series (fail-closed)');
  }
  if (!Number.isFinite(spotPriceUsd) || spotPriceUsd <= 0) {
    throw new Error('Missing live CoinGecko reference price (fail-closed)');
  }

  const firstDateStr = points[0].date || isoDate(points[0].ts);
  const lastDateStr = points[points.length - 1].date || isoDate(points[points.length - 1].ts);
  const firstDayMs = Date.parse(`${firstDateStr}T00:00:00Z`);
  const lastDayMs = Date.parse(`${lastDateStr}T00:00:00Z`);
  const actualDays = Math.max(1, Math.round((lastDayMs - firstDayMs) / 86_400_000));

  const markPriceNano = priceToNanoUsd(spotPriceUsd);
  const amountCentsBig = BigInt(amountCents);

  let totalInvestedCents = 0;
  let grossUnitsScaled = 0n;
  let contributions = 0;
  let nextBuyDayOffset = 0;

  // Net-of-cost Solana friction: 10 bps LP fee + adverse positive DEX premium + pool-depth AMM price impact
  const adverseSpreadBps = spreadBps != null && spreadBps > 0 ? Math.min(2500, spreadBps) : 0;
  const clampedImpactBps = Math.max(0, Math.min(5000, Math.round(Number(priceImpactBps) || 0)));
  const solanaBpsDrag = BigInt(SOLANA_LP_FEE_BPS + adverseSpreadBps + clampedImpactBps);

  const fullCurve = [];

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const ptDateStr = pt.date || isoDate(pt.ts);
    const dayOffset = Math.max(0, Math.round((Date.parse(`${ptDateStr}T00:00:00Z`) - firstDayMs) / 86_400_000));
    const ptPriceNano = priceToNanoUsd(pt.price);

    if (frequency.id === 'once') {
      if (i === 0) {
        totalInvestedCents = amountCents;
        // (amountCents / 100) / (ptPriceNano / 1e9) * UNIT_SCALE = amountCents * 1e7 * UNIT_SCALE / ptPriceNano
        grossUnitsScaled = (amountCentsBig * 10_000_000n * UNIT_SCALE) / ptPriceNano;
        contributions = 1;
      }
    } else if (dayOffset >= nextBuyDayOffset) {
      totalInvestedCents += amountCents;
      grossUnitsScaled += (amountCentsBig * 10_000_000n * UNIT_SCALE) / ptPriceNano;
      contributions += 1;
      nextBuyDayOffset = dayOffset + frequency.stepDays;
    }

    const grossValBig = (grossUnitsScaled * ptPriceNano) / (UNIT_SCALE * 10_000_000n);
    const grossValCents = Number(grossValBig);
    const lpAndSpreadCost = Number((grossValBig * solanaBpsDrag + 5000n) / 10_000n);
    const txFeeCentsSoFar = Number((BigInt(contributions) + 5n) / 10n);
    const solanaFeesSoFar = Math.min(grossValCents, lpAndSpreadCost + txFeeCentsSoFar);
    const netValCents = Math.max(0, grossValCents - solanaFeesSoFar);
    const tradfiFrictionSoFar = computeCompoundedTradFiFrictionCents(totalInvestedCents, grossValCents, brokerModeId);
    const tradfiNetValCents = Math.max(0, grossValCents - tradfiFrictionSoFar);

    fullCurve.push({
      ts: pt.ts,
      date: ptDateStr,
      investedUsd: Number((totalInvestedCents / 100).toFixed(2)),
      solanaValueUsd: Number((netValCents / 100).toFixed(2)),
      tradfiValueUsd: Number((tradfiNetValCents / 100).toFixed(2))
    });
  }

  const grossFinalBig = (grossUnitsScaled * markPriceNano) / (UNIT_SCALE * 10_000_000n);
  const grossFinalValueCents = Number(grossFinalBig);
  const lpAndSpreadCostCents = Number((grossFinalBig * solanaBpsDrag + 5000n) / 10_000n);
  const txFeesCents = Number((BigInt(contributions) + 5n) / 10n);
  const solanaFeesCents = Math.min(grossFinalValueCents, lpAndSpreadCostCents + txFeesCents);
  const solanaNetValueCents = Math.max(0, grossFinalValueCents - solanaFeesCents);
  const tradfiFinalFrictionCents = computeCompoundedTradFiFrictionCents(
    totalInvestedCents,
    grossFinalValueCents,
    brokerModeId
  );
  const tradfiFinalNetCents = Math.max(0, grossFinalValueCents - tradfiFinalFrictionCents);

  const gainCents = solanaNetValueCents - totalInvestedCents;
  const returnPct = totalInvestedCents > 0 ? Number(((gainCents / totalInvestedCents) * 100).toFixed(2)) : 0;

  const grossUnitsFloat = Number(grossUnitsScaled) / Number(UNIT_SCALE);
  const netUnits = grossFinalValueCents > 0
    ? grossUnitsFloat * (solanaNetValueCents / grossFinalValueCents)
    : grossUnitsFloat;

  if (fullCurve.length > 0) {
    fullCurve[fullCurve.length - 1] = {
      ...fullCurve[fullCurve.length - 1],
      investedUsd: Number((totalInvestedCents / 100).toFixed(2)),
      solanaValueUsd: Number((solanaNetValueCents / 100).toFixed(2)),
      tradfiValueUsd: Number((tradfiFinalNetCents / 100).toFixed(2))
    };
  }

  return {
    totalInvestedCents,
    grossFinalValueCents,
    solanaNetValueCents,
    solanaFeesCents,
    adverseSpreadBps,
    priceImpactBps: clampedImpactBps,
    totalCostBps: Number(solanaBpsDrag),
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

export function computePriceImpactBps(singleOrderUsd, topPoolReserveUsd, totalReserveUsd) {
  const order = Number(singleOrderUsd);
  if (!Number.isFinite(order) || order <= 0) return 0;
  // Standard textbook Constant-Product AMM (x * y = k) fallback with zero arbitrary weights:
  // In a balanced pool of total reserve R, quote side reserve = R / 2, impact = dx / (R_quote + dx)
  const poolUsd = Math.max(0, Number(totalReserveUsd || 0), Number(topPoolReserveUsd || 0));
  const quoteReserveUsd = poolUsd / 2;
  if (!(quoteReserveUsd > 0)) return 5000;
  return Math.min(5000, Math.round((order / (quoteReserveUsd + order)) * 10_000));
}

export function computeTradFiFrictionCents(totalInvestedCents, brokerModeId = 'global') {
  if (brokerModeId === 'us') return 0; // Honest $0.00 commission & $0 FX on US domestic ACH brokers
  // Cross-border / non-US retail friction in exact BigInt cents: 0.75% (75 bps) FX + 4% (400 bps) wire capped at $15.00
  const inv = BigInt(Math.max(0, Math.trunc(Number(totalInvestedCents) || 0)));
  const fxDragCents = (inv * 75n + 5000n) / 10_000n;
  const wireRawCents = (inv * 400n + 5000n) / 10_000n;
  const settlementOverheadCents = wireRawCents < 1500n ? wireRawCents : 1500n;
  const total = fxDragCents + settlementOverheadCents;
  return Number(total < inv ? total : inv);
}

export function computeCompoundedTradFiFrictionCents(totalInvestedCents, grossValCents, brokerModeId = 'global') {
  const entryFriction = BigInt(computeTradFiFrictionCents(totalInvestedCents, brokerModeId));
  if (entryFriction <= 0n) return 0;
  const inv = BigInt(Math.max(0, Math.trunc(Number(totalInvestedCents) || 0)));
  const gross = BigInt(Math.max(0, Math.trunc(Number(grossValCents) || 0)));
  if (inv <= 0n || gross <= 0n) return 0;
  const compounded = (gross * entryFriction + inv / 2n) / inv;
  return Number(compounded < gross ? compounded : gross);
}

function buildTradFiReference(totalInvestedCents, grossFinalValueCents, singleAmountCents, frequency, marketStatus, brokerMode) {
  const singleUsd = singleAmountCents / 100;
  const isUsZeroFee = brokerMode.id === 'us';
  const isMicroBlocked = (!isUsZeroFee && singleUsd < 10) || !marketStatus.isOpen;
  const fxAndFundingDragCents = computeCompoundedTradFiFrictionCents(
    totalInvestedCents,
    grossFinalValueCents,
    brokerMode.id
  );
  const netFinalValueCents = Math.max(0, grossFinalValueCents - fxAndFundingDragCents);

  return {
    brokerMode: brokerMode.id,
    brokerModeLabel: brokerMode.label,
    marketStatus,
    canEnterNow: marketStatus.isOpen && (isUsZeroFee || singleUsd >= 10),
    entryVerdict: !marketStatus.isOpen
      ? `No — ${marketStatus.reason}`
      : !isUsZeroFee && singleUsd < 10
        ? 'High friction — <$10 orders require batched ACH/FX & weekday hours'
        : 'Yes — US market hours only (1–3d ACH/T+1 settlement)',
    settlement: 'T+1 Business Day (+1–3d bank funding)',
    feesSummary: brokerMode.feesSummary,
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
  amountUsd,
  frequencyId = '',
  assetId = '',
  horizonId = '1y',
  brokerModeId = 'global'
} = {}) {
  const profile = resolveProfile(profileId);
  const matchedItem = profile.items.find((i) => i.id === itemId) || null;
  const asset = resolveAsset(assetId || profile.defaultAsset || 'AAPLx');
  const frequency = resolveFrequency(
    frequencyId || matchedItem?.frequency || profile.defaultFrequency,
    profile.defaultFrequency
  );
  const horizon = resolveHorizon(horizonId);
  const brokerMode = resolveBrokerMode(brokerModeId);

  const parsedAmt = amountUsd != null && amountUsd !== '' ? Number(amountUsd) : NaN;
  const cleanAmountUsd = Number.isFinite(parsedAmt)
    ? Number(Math.max(MIN_AMOUNT_USD, Math.min(MAX_AMOUNT_USD, parsedAmt)).toFixed(2))
    : matchedItem?.amountUsd || profile.items[0].amountUsd;
  const singleAmountCents = Math.round(cleanAmountUsd * 100);

  const [live, security, hist, jupImpact] = await Promise.all([
    fetchLiveSolanaMarket(),
    fetchTokenSecurityInfo(asset.mint),
    fetchHistoricalSeries(asset.refId, horizon.days),
    fetchCachedJupiterImpact(asset.mint, cleanAmountUsd)
  ]);

  const onchain = live.onchainByMint[asset.mint] || null;
  const spotEntry = live.spot[asset.refId] || null;
  const spotPriceUsd = spotEntry?.usd != null ? Number(spotEntry.usd) : null;
  const dexPriceUsd = onchain?.dexPriceUsd != null ? Number(onchain.dexPriceUsd) : null;

  // Fail closed if CoinGecko returns neither live spot nor live onchain Solana price
  if (!(spotPriceUsd > 0) && !(dexPriceUsd > 0)) {
    throw new Error(`Live CoinGecko price feed missing for ${asset.symbol} (fail-closed)`);
  }

  const change24hPct = spotEntry?.usd_24h_change != null ? Number(Number(spotEntry.usd_24h_change).toFixed(2)) : null;
  const effectiveDexPriceUsd = dexPriceUsd ?? spotPriceUsd;
  const referencePriceUsd = spotPriceUsd ?? dexPriceUsd;

  let spreadBps = null;
  if (effectiveDexPriceUsd > 0 && referencePriceUsd > 0) {
    spreadBps = Math.round(((effectiveDexPriceUsd - referencePriceUsd) / referencePriceUsd) * 10_000);
  }

  const topPoolReserveUsd = onchain?.topPool?.reserveUsd || 0;
  const totalReserveUsd = onchain?.totalReserveUsd || topPoolReserveUsd;
  const absSpread = spreadBps != null ? Math.abs(spreadBps) : 0;
  const useLiveJup = Boolean(jupImpact?.available && Number.isFinite(jupImpact.priceImpactBps));
  const priceImpactBps = useLiveJup
    ? jupImpact.priceImpactBps
    : computePriceImpactBps(cleanAmountUsd, topPoolReserveUsd, totalReserveUsd);
  const priceImpactSource = useLiveJup ? 'jupiter-live-quote' : 'constant-product-xyk-fallback';
  const jupiterRouteCount = useLiveJup ? jupImpact.routeCount : null;

  const spreadStatus =
    spreadBps == null ? 'UNAVAILABLE' : absSpread <= 50 ? 'TIGHT' : absSpread <= 100 ? 'FAIR' : 'WIDE_WARNING';
  const liquidityStatus =
    totalReserveUsd >= 1_000_000 ? 'DEEP' : totalReserveUsd >= 250_000 ? 'ACTIVE' : 'THIN_WARNING';

  const sim = computeHistoricalSimulation(
    hist.points,
    singleAmountCents,
    frequency,
    referencePriceUsd,
    spreadBps,
    priceImpactBps,
    brokerMode.id
  );
  const clamped = sim.actualDays > 0 && sim.actualDays < Math.round(horizon.days * 0.85);
  const effectiveHorizonLabel = clamped ? `${sim.actualDays}d (since launch)` : horizon.label;

  const marketStatus = getUsMarketStatus(live.asOfTs);
  const tradfi = buildTradFiReference(
    sim.totalInvestedCents,
    sim.grossFinalValueCents,
    singleAmountCents,
    frequency,
    marketStatus,
    brokerMode
  );

  // Exact cent-accurate signed Solana vs. Traditional Broker advantage
  const solanaAdvantageCents = sim.solanaNetValueCents - tradfi.netProjectedValueCents;
  const solanaAdvantageUsd = Number((solanaAdvantageCents / 100).toFixed(2));
  const curve = sim.curve;

  const honestyWarnings = [];
  if (priceImpactBps >= 100) {
    const srcLabel = useLiveJup ? 'live Jupiter router quote' : 'AMM pool reserve model';
    honestyWarnings.push(
      `Large single order ($${cleanAmountUsd.toLocaleString('en-US')}) incurs ${(priceImpactBps / 100).toFixed(2)}% DEX price impact (${srcLabel} across $${(totalReserveUsd / 1e6).toFixed(2)}M Solana liquidity) — consider splitting via DCA.`
    );
  }
  if (spreadStatus === 'WIDE_WARNING') {
    honestyWarnings.push(
      `Solana DEX price differs by ${(spreadBps / 100).toFixed(2)}% from CoinGecko global reference price (weekend or lower-liquidity window).`
    );
  }
  if (liquidityStatus === 'THIN_WARNING') {
    honestyWarnings.push(
      `Active Solana pool liquidity is under $250K — large orders may experience higher slippage.`
    );
  }
  if (clamped && sim.startDate) {
    honestyWarnings.push(
      `${asset.symbol} launched recently on CoinGecko — showing exact real history since ${sim.startDate} (${sim.actualDays} days).`
    );
  }
  if (asset.refId !== asset.cgId && horizon.days > 365) {
    honestyWarnings.push(
      `${asset.symbol} multi-year history uses 1:1 underlying CoinGecko "${asset.refId}" spot series; live DEX price & liquidity come directly from Solana ${asset.symbol}.`
    );
  }

  const totalSpentUsd = Number((sim.totalInvestedCents / 100).toFixed(2));
  const grossUnderlyingUsd = Number((sim.grossFinalValueCents / 100).toFixed(2));
  const projectedSolanaUsd = Number((sim.solanaNetValueCents / 100).toFixed(2));
  const solanaFeesUsd = Number((sim.solanaFeesCents / 100).toFixed(2));
  const netGainUsd = Number((sim.gainCents / 100).toFixed(2));

  const canonical = JSON.stringify({
    v: 5,
    asOfTs: live.asOfTs,
    profile: profile.id,
    amountCents: singleAmountCents,
    frequency: frequency.id,
    asset: asset.id,
    mint: asset.mint,
    horizon: horizon.id,
    brokerMode: brokerMode.id,
    dexPriceUsd: Number(effectiveDexPriceUsd.toFixed(6)),
    spotPriceUsd: Number(referencePriceUsd.toFixed(6)),
    spreadBps,
    priceImpactBps,
    priceImpactSource,
    totalReserveUsd: Math.round(totalReserveUsd),
    totalInvestedCents: sim.totalInvestedCents,
    grossFinalValueCents: sim.grossFinalValueCents,
    solanaNetValueCents: sim.solanaNetValueCents,
    tradfiNetValueCents: tradfi.netProjectedValueCents
  });
  const hash = crypto.createHash('sha256').update(canonical).digest('hex');
  const memoPayload = `INSTEAD|v3|${asset.id}|$${cleanAmountUsd}|${frequency.id}|${horizon.id}|val:$${projectedSolanaUsd}|${hash.slice(0, 16)}`;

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
      change24hPct: sp.usd_24h_change != null ? Number(Number(sp.usd_24h_change).toFixed(2)) : null,
      spreadBps: spBps,
      topPoolReserveUsd: oc?.topPool?.reserveUsd || 0,
      totalReserveUsd: oc?.totalReserveUsd || oc?.topPool?.reserveUsd || 0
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
      horizonLabel: horizon.label,
      effectiveHorizonLabel,
      brokerMode: brokerMode.id,
      brokerModeLabel: brokerMode.label
    },
    headline,
    asset: {
      ...asset,
      imageUrl: onchain?.imageUrl || asset.fallbackIcon,
      dexPriceUsd: effectiveDexPriceUsd,
      spotPriceUsd: referencePriceUsd,
      change24hPct,
      spreadBps,
      spreadStatus,
      topPoolName: onchain?.topPool?.name || 'Solana Primary Pool',
      topPoolAddress: onchain?.topPool?.address || null,
      topPoolReserveUsd,
      totalReserveUsd,
      volume24hUsd: onchain?.volume24hUsd || 0,
      liquidityStatus,
      security: {
        available: security.available,
        gtScore: security.gtScore,
        holdersCount: security.holdersCount,
        verifiedMint: true,
        plainSummary:
          totalReserveUsd >= 250_000
            ? `Verified asset · $${(totalReserveUsd / 1e6).toFixed(2)}M total pool liquidity (${(topPoolReserveUsd / 1e3).toFixed(0)}K top pool)`
            : `Verified Solana asset · $${(totalReserveUsd / 1e3).toFixed(0)}K active pool liquidity`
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
      lpFeeBps: SOLANA_LP_FEE_BPS,
      adverseSpreadBps: sim.adverseSpreadBps,
      priceImpactBps: sim.priceImpactBps,
      priceImpactSource,
      jupiterRouteCount,
      totalCostBps: sim.totalCostBps,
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
