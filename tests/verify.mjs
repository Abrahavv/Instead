import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ASSETS, PROFILES } from '../lib/catalog.mjs';
import { fetchHistoricalSeries, getCacheStats } from '../lib/coingecko.mjs';
import {
  evaluateComparison,
  computeTradFiFrictionCents,
  computeCompoundedTradFiFrictionCents,
  computePriceImpactBps
} from '../lib/compareEngine.mjs';
import { runPreSwapTokenCheck, isValidSolanaAddress } from '../lib/preSwapCheck.mjs';
import jupiterSwapHandler from '../api/jupiter-swap.js';
import actionInsteadHandler from '../api/actions/instead.js';

if (process.argv.includes('--offline')) {
  process.env.INSTEAD_OFFLINE_FIXTURES = '1';
}
const IS_OFFLINE = process.env.INSTEAD_OFFLINE_FIXTURES === '1';
const PORT = IS_OFFLINE ? 3496 : 3498;

console.log(`=== Instead · 15-Suite Automated Quant, Security & Solana Verification (${IS_OFFLINE ? 'OFFLINE FIXTURES' : 'LIVE API'}) ===\n`);

// 1. Catalog Invariants
assert.equal(PROFILES.length, 3, 'Must define exactly 3 human profiles');
assert.equal(ASSETS.length, 5, 'Must define exactly 5 verified Solana assets');
for (const p of PROFILES) {
  assert.ok(p.defaultAsset, `Profile ${p.id} must define a signature defaultAsset`);
}
for (const a of ASSETS) {
  assert.ok(a.mint && a.mint.length >= 32, `Invalid SPL mint for ${a.symbol}`);
  assert.ok(a.fallbackIcon?.startsWith('https://coin-images.coingecko.com/'), `Missing icon for ${a.symbol}`);
}
console.log('✓ [1/15] Catalog invariants verified (3 profiles, 5 Solana SPL/Token-2022 assets)');

// 2. Zero-Leak Security Audit + CoinGecko Attribution Link + Zero Dead DOM IDs
const publicDir = path.resolve(process.cwd(), 'public');
for (const file of fs.readdirSync(publicDir)) {
  const full = path.join(publicDir, file);
  if (fs.statSync(full).isDirectory()) continue;
  const content = fs.readFileSync(full, 'utf8');
  assert.ok(!content.includes('COINGECKO_API_KEY'), `API key identifier leaked in public/${file}`);
  assert.ok(!/CG-[A-Za-z0-9]{16,}/.test(content), `CoinGecko API key value leaked in public/${file}`);
}
const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
assert.ok(html.includes('https://www.coingecko.com/en/api'), 'CoinGecko attribution must link to coingecko.com/en/api');
const dynamicIds = new Set(['blinkPrimaryExecBtn', 'blinkCustomSubmitBtn', 'blinkCustomInput']);
const jsIds = [...new Set([...js.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]))];
const orphanedIds = jsIds.filter((id) => !dynamicIds.has(id) && !new RegExp(`id=["']${id}["']`).test(html));
assert.deepEqual(orphanedIds, [], `Orphaned DOM IDs found in app.js: ${orphanedIds.join(', ')}`);
console.log('✓ [2/15] Security audit, clickable CoinGecko attribution & zero dead DOM IDs verified');

// 3. CoinGecko Calendar-Day Deduplication & Bounded Cache Check
const hist1y = await fetchHistoricalSeries('apple-xstock', 365);
const uniqueDates = new Set(hist1y.points.map((p) => p.date));
assert.equal(hist1y.points.length, uniqueDates.size, 'Historical series must contain strictly 1 point per UTC calendar day');
assert.ok(hist1y.points.length >= 300 && hist1y.points.length <= 366, `Unexpected 1Y point count: ${hist1y.points.length}`);
assert.ok(getCacheStats().entries <= getCacheStats().maxEntries, 'Bounded cache must stay within maxEntries');
console.log(`✓ [3/15] CoinGecko UTC day dedup (${hist1y.points.length} days) & bounded LRU cache verified`);

// 4. TradFi Friction Smooth Monotonicity & Zero-$100-Cliff Check
let prevFee = 0;
for (const usd of [1, 5, 10, 50, 99, 100, 101, 249, 1000, 250000]) {
  const fee = computeTradFiFrictionCents(usd * 100);
  assert.ok(fee >= prevFee, `TradFi fee must be monotonically non-decreasing at $${usd}`);
  prevFee = fee;
}
const diffAt100Cents = computeTradFiFrictionCents(100 * 100) - computeTradFiFrictionCents(99 * 100);
assert.ok(diffAt100Cents <= 15, `Detected discontinuous fee cliff between $99 and $100: ${diffAt100Cents} cents`);
console.log(`✓ [4/15] Smooth TradFi friction curve verified ($99→$100 delta = $${(diffAt100Cents / 100).toFixed(2)})`);

// 5. BigInt Cent-Exact Conservation & Adverse-Only Spread Accounting
const [rDefault1, rDefault2] = await Promise.all([
  evaluateComparison({ profileId: 'gear', itemId: 'airpods', amountUsd: 249, frequencyId: 'once', horizonId: '1y' }),
  evaluateComparison({ profileId: 'gear', itemId: 'airpods', amountUsd: 249, frequencyId: 'once', horizonId: '1y' })
]);
assert.equal(rDefault1.proof.hash, rDefault2.proof.hash, 'Concurrent evaluations must yield identical SHA-256 digest');
assert.equal(rDefault1.asset.id, 'AAPLx', 'Everyday Gear (AirPods) must pair with AAPLx by default');

const rMicro = await evaluateComparison({
  profileId: 'micro',
  itemId: 'coffee',
  amountUsd: 5,
  frequencyId: 'daily',
  horizonId: '1y'
});
assert.equal(rMicro.spendColumn.contributions, hist1y.points.length, 'Daily 1Y contributions must equal exact unique calendar days');

const rLambo = await evaluateComparison({
  profileId: 'lambo',
  itemId: 'lambo',
  amountUsd: 250000,
  frequencyId: 'once',
  assetId: 'AAPLx',
  horizonId: '5y'
});
assert.ok(rLambo.solanaColumn.clamped && rLambo.solanaColumn.startDate, '5Y xStock must clamp honestly with exact startDate');

for (const r of [rDefault1, rMicro, rLambo]) {
  const grossCents = Math.round(r.solanaColumn.grossUnderlyingUsd * 100);
  const solNetCents = Math.round(r.solanaColumn.projectedValueUsd * 100);
  const solFeeCents = Math.round(r.solanaColumn.estimatedFeesUsd * 100);
  const tradNetCents = Math.round(r.tradfiColumn.netProjectedValueUsd * 100);
  const tradFeeCents = Math.round(r.tradfiColumn.estimatedFrictionUsd * 100);
  const advCents = Math.round(r.solanaColumn.solanaAdvantageUsd * 100);

  assert.equal(solNetCents + solFeeCents, grossCents, 'Solana Net + Fees must equal Gross Underlying');
  assert.equal(tradNetCents + tradFeeCents, grossCents, 'TradFi Net + Fees must equal Gross Underlying');
  assert.equal(advCents, solNetCents - tradNetCents, 'solanaAdvantageUsd must equal Solana Net - TradFi Net');
  assert.ok(r.curve.every((pt) => typeof pt.tradfiValueUsd === 'number'), 'Every curve point must include tradfiValueUsd');
  if (r.asset.spreadBps != null && r.asset.spreadBps < 0) {
    assert.equal(r.solanaColumn.adverseSpreadBps, 0, 'Negative DEX spread discount must not be penalized as a fee');
  }
}
console.log(`✓ [5/15] BigInt cent-exact conservation & adverse-only spread verified (${rDefault1.dataSource.plan})`);

// 6. Start Server & Verify Static Assets, Security Headers, Path Traversal & Malformed URIs
const srv = spawn('node', ['server.mjs'], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe']
});

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Server startup timeout')), 5000);
  srv.stdout.on('data', (d) => {
    if (d.toString().includes(String(PORT))) {
      clearTimeout(timer);
      resolve();
    }
  });
});

try {
  for (const p of ['/', '/style.css', '/app.js', '/actions.json', '/robots.txt', '/Solana.svg', '/coingeko.svg', '/TargesFi%20Logo.png', '/xcom.svg', '/cafe.png', '/apple.png', '/lambo.png']) {
    const res = await fetch(`http://localhost:${PORT}${p}`);
    assert.equal(res.status, 200, `Expected 200 for ${p}, got ${res.status}`);
    if (p === '/') {
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('x-frame-options'), 'DENY');
    }
  }
  const travStatus = await new Promise((resolve, reject) => {
    http.get({ hostname: 'localhost', port: PORT, path: '/%2e%2e/.env' }, (r) => {
      r.resume();
      resolve(r.statusCode);
    }).on('error', reject);
  });
  assert.equal(travStatus, 403, 'Path traversal attempt must return 403 Forbidden');
  const badPct = await fetch(`http://localhost:${PORT}/%E0%A4%A`);
  assert.equal(badPct.status, 400, 'Malformed URI must return 400 Bad Request');
  console.log('✓ [6/15] Static assets, security headers, path traversal (403) & malformed URI (400) verified');

  // 7. /api/compare, /api/card.svg (405 POST + PNG + broker curve), Jupiter Allowlists & Malformed JSON (400)
  const cmpRes = await fetch(`http://localhost:${PORT}/api/compare?profile=gear&item=airpods&amount=249&freq=once&horizon=1y`);
  assert.equal(cmpRes.status, 200);
  const cmpJson = await cmpRes.json();
  assert.equal(cmpJson.asset.id, 'AAPLx');

  const cardPost = await fetch(`http://localhost:${PORT}/api/card.svg`, { method: 'POST' });
  assert.equal(cardPost.status, 405, 'POST /api/card.svg must return 405 Method Not Allowed');

  const svgRes = await fetch(`http://localhost:${PORT}/api/card.svg?profile=gear&item=airpods&amount=249&horizon=1y`);
  assert.equal(svgRes.status, 200);
  const svgTxt = await svgRes.text();
  assert.ok(svgTxt.includes('data:image/png;base64,'), 'X SVG card must embed base64 profile PNG');
  assert.ok(svgTxt.includes('#38bdf8'), 'X SVG card must plot Traditional Broker curve');
  assert.ok(svgTxt.includes('Data powered by CoinGecko API'), 'X SVG card must include CoinGecko attribution');

  const blockedQuote = await fetch(`http://localhost:${PORT}/api/jupiter-quote?outputMint=So11111111111111111111111111111111111111112&amountUsd=100`);
  assert.equal(blockedQuote.status, 403, 'Non-allowlisted quote mint must return 403');

  const badJsonSwap = await fetch(`http://localhost:${PORT}/api/jupiter-swap`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{bad-json'
  });
  assert.equal(badJsonSwap.status, 400, 'Malformed JSON on /api/jupiter-swap must return 400');

  const blockedSwap = await fetch(`http://localhost:${PORT}/api/jupiter-swap`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      outputMint: 'So11111111111111111111111111111111111111112',
      amountUsd: 100,
      userPublicKey: '11111111111111111111111111111111'
    })
  });
  assert.equal(blockedSwap.status, 403, 'Non-allowlisted swap mint must return 403');
  console.log('✓ [7/15] /api/compare, /api/card.svg (405 + curve), Jupiter allowlists (403) & malformed JSON (400) verified');

  // 8. Pre-Swap Token Check Parity & Quote-Token Pool Handling (WSOL + AAPLx)
  const psRes = await fetch(`http://localhost:${PORT}/api/token-check?mint=XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp`);
  assert.equal(psRes.status, 200);
  const psJson = await psRes.json();
  assert.equal(psJson.liquidity.totalTopPoolsUsd, Number(cmpJson.asset.totalReserveUsd.toFixed(2)), 'Pre-Swap & Compare must report identical AAPLx pool liquidity');
  assert.equal(psJson.liquidity.volume24hUsd, Number(cmpJson.asset.volume24hUsd.toFixed(2)), 'Pre-Swap & Compare must report identical AAPLx 24h volume');
  assert.equal(psJson.change24hPct, cmpJson.asset.change24hPct, 'Pre-Swap & Compare must report identical AAPLx 24h % change');

  const wsolReport = await runPreSwapTokenCheck('So11111111111111111111111111111111111111112');
  assert.equal(wsolReport.poolSide, 'quote', 'WSOL top pool (MONERO/SOL) must be detected as quote_token');
  assert.ok(wsolReport.priceUsd > 5 && wsolReport.priceUsd < 250, `WSOL quote_token price sanity failed: ${wsolReport.priceUsd}`);
  assert.ok(wsolReport.sparkline7d?.prices?.length >= 10, 'WSOL quote_token OHLCV must return valid 7d sparkline');

  const badPs = await fetch(`http://localhost:${PORT}/api/token-check?mint=not-a-valid-mint`);
  assert.equal(badPs.status, 400, 'Invalid Solana address must return 400');
  console.log('✓ [8/15] Pre-Swap parity (AAPLx) & quote_token pool inversion (WSOL) verified');

  // 9. /api/wallet-balances Input & Method Validation
  const badBal = await fetch(`http://localhost:${PORT}/api/wallet-balances?wallet=invalid`);
  assert.equal(badBal.status, 400, 'Invalid wallet address must return 400');
  const postBal = await fetch(`http://localhost:${PORT}/api/wallet-balances`, { method: 'POST' });
  assert.equal(postBal.status, 405, 'POST /api/wallet-balances must return 405');
  console.log('✓ [9/15] /api/wallet-balances 400/405 validation verified');

  // 10. Native Solana Blink (/api/actions/instead OPTIONS + GET profile preservation + POST tx + 400)
  const optRes = await fetch(`http://localhost:${PORT}/api/actions/instead`, { method: 'OPTIONS' });
  assert.equal(optRes.status, 200);
  assert.equal(optRes.headers.get('access-control-allow-origin'), '*', 'Blink must expose CORS *');

  const blinkGet = await fetch(`http://localhost:${PORT}/api/actions/instead?profile=lambo&item=lambo&amount=250000&asset=NVDAx`);
  assert.equal(blinkGet.status, 200);
  const blinkMeta = await blinkGet.json();
  assert.equal(blinkMeta.type, 'action');
  assert.ok(blinkMeta.description.includes('CoinGecko API'));
  const customAct = blinkMeta.links.actions.find((a) => Array.isArray(a.parameters));
  assert.ok(customAct?.href.includes('profile=lambo'), 'Custom Blink action must preserve originating profile');

  const blinkPost = await fetch(`http://localhost:${PORT}/api/actions/instead?profile=gear&amount=249`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ account: '11111111111111111111111111111111' })
  });
  assert.equal(blinkPost.status, 200);
  const blinkTx = await blinkPost.json();
  assert.equal(blinkTx.type, 'transaction');
  assert.ok(typeof blinkTx.transaction === 'string' && blinkTx.transaction.length > 80);
  console.log('✓ [10/15] Native Solana Blink (OPTIONS + GET profile + POST tx) verified');

  // 11. Strict HTTP 400/404 Validation Semantics across API endpoints
  for (const badQuery of [
    '/api/compare?amount=abc&asset=AAPLx',
    '/api/compare?amount=-5',
    '/api/compare?asset=FAKE',
    '/api/compare?horizon=99y',
    '/api/compare?profile=unknown',
    '/api/card.svg?amount=-1',
    '/api/actions/instead?amount=0'
  ]) {
    const r = await fetch(`http://localhost:${PORT}${badQuery}`);
    assert.equal(r.status, 400, `${badQuery} must return HTTP 400 (got ${r.status})`);
    await r.text();
  }
  const notFoundToken = await fetch(`http://localhost:${PORT}/api/token-check?mint=11111111111111111111111111111111`);
  assert.equal(notFoundToken.status, 404, `Unindexed Solana program address must return HTTP 404 (got ${notFoundToken.status})`);
  await notFoundToken.text();
  console.log('✓ [11/15] Strict HTTP 400 (invalid compare/card/Blink queries) & 404 (unindexed mint) verified');

  // 12. AMM Price Impact Monotonicity, Point-in-Time Broker Curve Parity & Honest Clamping
  const imp5 = computePriceImpactBps(5, 2_300_000, 4_000_000);
  const imp249 = computePriceImpactBps(249, 2_300_000, 4_000_000);
  const imp15k = computePriceImpactBps(15_000, 2_300_000, 4_000_000);
  const imp250k = computePriceImpactBps(250_000, 2_300_000, 4_000_000);
  assert.ok(imp5 <= imp249 && imp249 < imp15k && imp15k < imp250k, `Price impact must increase monotonically with order size (${imp5}, ${imp249}, ${imp15k}, ${imp250k})`);
  assert.equal(computePriceImpactBps(100, 0, 0), 5000, 'Zero-liquidity pool must fail-closed to max impact (5000 bps)');

  const lamboRes = await fetch(`http://localhost:${PORT}/api/compare?profile=lambo&item=lambo&amount=250000&freq=once&asset=NVDAx&horizon=3y`, {
    headers: { connection: 'close' }
  });
  assert.equal(lamboRes.status, 200);
  const lamboJson = await lamboRes.json();
  assert.ok(lamboJson.solanaColumn.priceImpactBps >= 100, `Expected significant DEX price impact on $250K single order (got ${lamboJson.solanaColumn.priceImpactBps} bps)`);
  assert.ok(lamboJson.solanaColumn.clamped === true, 'NVDAx 3y must be marked clamped');
  assert.ok(lamboJson.input.effectiveHorizonLabel.includes('since launch'), `Expected honest clamped horizon label, got: ${lamboJson.input.effectiveHorizonLabel}`);
  const lastCurvePt = lamboJson.curve[lamboJson.curve.length - 1];
  assert.equal(lastCurvePt.solanaValueUsd, lamboJson.solanaColumn.projectedValueUsd, 'Curve last Solana point must match column exactly ($0.00 diff)');
  assert.equal(lastCurvePt.tradfiValueUsd, lamboJson.tradfiColumn.netProjectedValueUsd, 'Curve last Broker point must match column exactly ($0.00 diff)');
  console.log(`✓ [12/15] AMM slippage (${lamboJson.solanaColumn.priceImpactBps} bps on $250K), point-in-time Broker curve & clamped label (${lamboJson.input.effectiveHorizonLabel}) verified`);

  // 13. Blink Base58 400, Vercel Pre-Parsed 413 Enforcement, Profile Default Amounts, Wallet Mint 400 & CSP
  const rootCheck = await fetch(`http://localhost:${PORT}/`);
  assert.ok((rootCheck.headers.get('content-security-policy') || '').includes('https://assets.coingecko.com'), 'CSP must allow https://assets.coingecko.com');
  await rootCheck.text();

  const badBlinkAcct = await fetch(`http://localhost:${PORT}/api/actions/instead?profile=gear&amount=249`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ account: '0'.repeat(32) })
  });
  assert.equal(badBlinkAcct.status, 400, `Non-base58 Blink account must return 400, got ${badBlinkAcct.status}`);
  await badBlinkAcct.text();

  const bigBody = JSON.stringify({ account: '1'.repeat(32), pad: 'x'.repeat(9000) });
  const stream413 = await fetch(`http://localhost:${PORT}/api/actions/instead`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: bigBody
  });
  assert.equal(stream413.status, 413, `Oversized Blink POST must return 413, got ${stream413.status}`);
  await stream413.text();

  // Simulate Vercel pre-parsed req.body > 8192 bytes on both POST handlers
  for (const fn of [jupiterSwapHandler, actionInsteadHandler]) {
    let capturedStatus = 0;
    const mockReq = {
      method: 'POST',
      url: '/api/test',
      headers: { host: 'localhost' },
      socket: { remoteAddress: '127.0.0.1' },
      body: { pad: 'y'.repeat(9000) }
    };
    const mockRes = {
      setHeader() {},
      end() {},
      set statusCode(v) { capturedStatus = v; },
      get statusCode() { return capturedStatus; }
    };
    await fn(mockReq, mockRes);
    assert.equal(capturedStatus, 413, 'Pre-parsed Vercel req.body > 8192 bytes must return 413');
  }

  const microDef = await (await fetch(`http://localhost:${PORT}/api/compare?profile=micro`)).json();
  assert.equal(microDef.input.amountUsd, 5, `Omitted amount on profile=micro must default to $5, got ${microDef.input.amountUsd}`);
  const lamboDef = await (await fetch(`http://localhost:${PORT}/api/compare?profile=lambo`)).json();
  assert.equal(lamboDef.input.amountUsd, 250000, `Omitted amount on profile=lambo must default to $250,000, got ${lamboDef.input.amountUsd}`);

  const badOptMint = await fetch(`http://localhost:${PORT}/api/wallet-balances?wallet=11111111111111111111111111111111&mint=invalid`);
  assert.equal(badOptMint.status, 400, 'Invalid optional mint on /api/wallet-balances must return 400');
  await badOptMint.text();

  console.log('✓ [13/15] Blink Base58 400, Vercel pre-parsed 413, profile defaults ($5/$250K), optional mint 400 & CSP verified');

  // 14. Live Jupiter Router Price Impact, US $0-Commission Broker Mode ($0.00 fee) & X-RateLimit-* Headers
  assert.equal(computeTradFiFrictionCents(250_000 * 100, 'us'), 0, 'US $0-commission broker mode must charge $0.00 friction');
  assert.ok(computeTradFiFrictionCents(250_000 * 100, 'global') > 0, 'Global FX broker mode must charge FX/wire friction');

  const badBroker = await fetch(`http://localhost:${PORT}/api/compare?broker=robinhood_invalid`);
  assert.equal(badBroker.status, 400, 'Invalid broker mode must return HTTP 400');
  await badBroker.text();

  const usBrokerRes = await fetch(`http://localhost:${PORT}/api/compare?profile=gear&item=airpods&amount=249&freq=once&asset=AAPLx&horizon=1y&broker=us`);
  assert.equal(usBrokerRes.status, 200);
  assert.ok(usBrokerRes.headers.get('x-ratelimit-limit'), 'API must emit X-RateLimit-Limit header');
  assert.ok(usBrokerRes.headers.get('x-ratelimit-remaining') != null, 'API must emit X-RateLimit-Remaining header');
  const usJson = await usBrokerRes.json();
  assert.equal(usJson.input.brokerMode, 'us');
  assert.equal(usJson.tradfiColumn.estimatedFrictionUsd, 0, 'US $0-Fee mode must report $0.00 broker friction');
  assert.equal(usJson.tradfiColumn.netProjectedValueUsd, usJson.solanaColumn.grossUnderlyingUsd, 'US $0-Fee net value must equal gross underlying ($0.00 fee)');
  const expectedImpactSrc = IS_OFFLINE ? 'constant-product-xyk-fallback' : 'jupiter-live-quote';
  assert.equal(usJson.solanaColumn.priceImpactSource, expectedImpactSrc, `Expected priceImpactSource=${expectedImpactSrc}, got ${usJson.solanaColumn.priceImpactSource}`);
  console.log(`✓ [14/15] Price impact source (${usJson.solanaColumn.priceImpactSource}), US $0-Fee broker ($0.00) & X-RateLimit-* headers verified`);

  // 15. 10/10 Audit Hardening: 32-Byte Base58, Error no-store Cache, Host Header Defense, Static 405/204, Compounded Fee & Multi-Pool Trades
  const overlongBase58 = 'z'.repeat(44); // Valid base58 chars & 44 len, but 33 bytes (!== 32 bytes)
  assert.equal(isValidSolanaAddress(overlongBase58), false, '33-byte base58 string must fail 32-byte Solana PublicKey check');
  for (const ep of [
    `/api/token-check?mint=${overlongBase58}`,
    `/api/wallet-balances?wallet=${overlongBase58}`
  ]) {
    const r = await fetch(`http://localhost:${PORT}${ep}`);
    assert.equal(r.status, 400, `${ep} must reject 33-byte base58 with HTTP 400`);
    assert.equal(r.headers.get('cache-control'), 'no-store', 'Error responses must emit Cache-Control: no-store');
    await r.text();
  }

  const okCmpCache = cmpRes.headers.get('cache-control') || '';
  assert.ok(okCmpCache.includes('s-maxage=45'), '200 OK /api/compare must emit Edge s-maxage=45');
  const errCmp = await fetch(`http://localhost:${PORT}/api/compare?amount=-99`);
  assert.equal(errCmp.status, 400);
  assert.equal(errCmp.headers.get('cache-control'), 'no-store', '400 /api/compare must emit Cache-Control: no-store');
  await errCmp.text();

  const staticPost = await fetch(`http://localhost:${PORT}/`, { method: 'POST' });
  assert.equal(staticPost.status, 405, 'POST / on static server must return 405');
  await staticPost.text();

  const actionsOpt = await fetch(`http://localhost:${PORT}/actions.json`, { method: 'OPTIONS' });
  assert.equal(actionsOpt.status, 204, 'OPTIONS /actions.json must return 204 No Content');
  await actionsOpt.text();

  // Host Header Injection defense on Solana Blink
  const spoofedHostMeta = await new Promise((resolve, reject) => {
    http.get(
      {
        hostname: 'localhost',
        port: PORT,
        path: '/api/actions/instead?profile=gear&amount=249',
        headers: { Host: 'evil.attacker.tld', 'X-Forwarded-Proto': 'http' }
      },
      (r) => {
        let raw = '';
        r.on('data', (c) => { raw += c; });
        r.on('end', () => resolve(JSON.parse(raw)));
      }
    ).on('error', reject);
  });
  assert.ok(
    spoofedHostMeta.icon.startsWith('https://insteadsol.vercel.app/'),
    `Untrusted Host header must fall back to safe origin, got: ${spoofedHostMeta.icon}`
  );

  // Compounded TradFi fee symmetry & cbBTC multi-year proxy disclosure
  const baseEntryFee = computeTradFiFrictionCents(10_000, 'global');
  const doubledCompoundedFee = computeCompoundedTradFiFrictionCents(10_000, 20_000, 'global');
  assert.equal(doubledCompoundedFee, baseEntryFee * 2, 'Compounded TradFi friction must scale proportionally with asset growth');
  assert.equal(computeCompoundedTradFiFrictionCents(10_000, 20_000, 'us'), 0, 'US $0-Fee compounded friction must stay 0');

  const cbBtc3y = await evaluateComparison({ profileId: 'gear', amountUsd: 249, assetId: 'cbBTC', horizonId: '3y' });
  assert.ok(
    cbBtc3y.honestyWarnings.some((w) => w.includes('bitcoin')),
    'Multi-year cbBTC comparison must disclose 1:1 bitcoin spot series proxy'
  );

  if (IS_OFFLINE) {
    // Offline WSOL fixture has 3 trades: 1 quote-pool sell (= buy WSOL $4200), 1 base-pool buy (= buy WSOL $1800), 1 from_token_address=WSOL (= sell WSOL $2000)
    assert.equal(wsolReport.sellPressure.buyCount, 2, 'Multi-pool WSOL must classify quote-pool sell & base-pool buy both as WSOL buys');
    assert.equal(wsolReport.sellPressure.sellCount, 1, 'from_token_address === mint must classify as sell regardless of kind');
    assert.equal(wsolReport.sellPressure.buyVolUsd, 6000);
    assert.equal(wsolReport.sellPressure.sellVolUsd, 2000);
  }

  assert.ok(!html.includes('seg-group') && !html.includes('seg-btn'), 'Undefined seg-group/seg-btn classes must not exist in index.html');
  console.log('✓ [15/15] 32-byte Base58, error no-store cache, Host-header defense, compounded fees, multi-pool trades & CSS parity verified');

  console.log('\nALL 15 VERIFICATION SUITES PASSED.');
} finally {
  srv.kill();
}
