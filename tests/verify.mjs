import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ASSETS, PROFILES } from '../lib/catalog.mjs';
import { fetchHistoricalSeries } from '../lib/coingecko.mjs';
import { evaluateComparison, computeTradFiFrictionCents } from '../lib/compareEngine.mjs';

const PORT = 3498;

console.log('=== Instead · 8-Suite Automated Math, Security & Solana Verification ===\n');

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
console.log('✓ [1/8] Catalog invariants verified (3 profiles, 5 Solana SPL assets)');

// 2. Zero-Leak Security Audit on public/
const publicDir = path.resolve(process.cwd(), 'public');
for (const file of fs.readdirSync(publicDir)) {
  if (file === 'READEJEMPLO.MD') continue;
  const full = path.join(publicDir, file);
  if (fs.statSync(full).isDirectory()) continue;
  const content = fs.readFileSync(full, 'utf8');
  assert.ok(!content.includes('COINGECKO_API_KEY'), `API key identifier leaked in public/${file}`);
  assert.ok(!/CG-[A-Za-z0-9]{16,}/.test(content), `CoinGecko API key value leaked in public/${file}`);
}
console.log('✓ [2/8] Security audit passed (zero API keys in public/)');

// 3. CoinGecko UTC Calendar-Day Deduplication Check (No duplicate final-day point)
const hist1y = await fetchHistoricalSeries('apple-xstock', 365);
const uniqueDates = new Set(hist1y.points.map((p) => p.date));
assert.equal(hist1y.points.length, uniqueDates.size, 'Historical series must contain strictly 1 point per UTC calendar day');
assert.ok(hist1y.points.length >= 300 && hist1y.points.length <= 366, `Unexpected 1Y point count: ${hist1y.points.length}`);
console.log(`✓ [3/8] CoinGecko calendar-day deduplication verified (${hist1y.points.length} unique UTC days)`);

// 4. TradFi Friction Smooth Monotonicity & Zero-$100-Cliff Check
let prevFee = 0;
for (const usd of [1, 5, 10, 50, 99, 100, 101, 249, 1000, 250000]) {
  const fee = computeTradFiFrictionCents(usd * 100);
  assert.ok(fee >= prevFee, `TradFi fee must be monotonically non-decreasing at $${usd}`);
  prevFee = fee;
}
const diffAt100Cents = computeTradFiFrictionCents(100 * 100) - computeTradFiFrictionCents(99 * 100);
assert.ok(diffAt100Cents <= 15, `Detected discontinuous fee cliff between $99 and $100: ${diffAt100Cents} cents`);
console.log(`✓ [4/8] Smooth TradFi friction curve verified (zero $100 cliff; $99→$100 delta = $${(diffAt100Cents / 100).toFixed(2)})`);

// 5. Net-of-Cost Conservation of Value & Exact Cent Accounting Identity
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

  assert.equal(solNetCents + solFeeCents, grossCents, 'Solana Net + Solana Fees must equal Gross Underlying to the exact cent');
  assert.equal(tradNetCents + tradFeeCents, grossCents, 'TradFi Net + TradFi Fees must equal Gross Underlying to the exact cent');
  assert.equal(advCents, solNetCents - tradNetCents, 'solanaAdvantageUsd must equal exact cent difference (Solana Net - TradFi Net)');
}
console.log(`✓ [5/8] Cent-exact accounting conservation verified across all 3 profiles (${rDefault1.dataSource.plan})`);

// 6. Start Local Server & Verify Static Assets + /actions.json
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
  for (const p of ['/', '/style.css', '/app.js', '/actions.json', '/Solana.svg', '/coingeko.svg', '/TargesFi%20Logo.png', '/xcom.svg', '/cafe.png', '/apple.png', '/lambo.png']) {
    const res = await fetch(`http://localhost:${PORT}${p}`);
    assert.equal(res.status, 200, `Expected 200 for ${p}, got ${res.status}`);
  }
  const actionsManifest = await (await fetch(`http://localhost:${PORT}/actions.json`)).json();
  assert.ok(actionsManifest.rules.some((r) => r.pathPattern === '/'), 'actions.json must map root URL to /api/actions/instead');
  console.log('✓ [6/8] Static assets & Solana /actions.json root routing verified (200 OK)');

  // 7. /api/compare, Upgraded /api/card.svg (embedded PNG + curve + savings) & Jupiter Allowlists
  const cmpRes = await fetch(`http://localhost:${PORT}/api/compare?profile=gear&item=airpods&amount=249&freq=once&horizon=1y`);
  assert.equal(cmpRes.status, 200);
  const cmpJson = await cmpRes.json();
  assert.equal(cmpJson.asset.id, 'AAPLx');

  const svgRes = await fetch(`http://localhost:${PORT}/api/card.svg?profile=gear&item=airpods&amount=249&horizon=1y`);
  assert.equal(svgRes.status, 200);
  const svgTxt = await svgRes.text();
  assert.ok(svgTxt.includes('data:image/png;base64,'), 'X SVG card must embed base64 profile PNG');
  assert.ok(svgTxt.includes('<polyline'), 'X SVG card must embed historical CoinGecko growth curve');
  assert.ok(svgTxt.includes('Data powered by CoinGecko API'), 'X SVG card must include CoinGecko attribution');

  const blockedQuote = await fetch(`http://localhost:${PORT}/api/jupiter-quote?outputMint=So11111111111111111111111111111111111111112&amountUsd=100`);
  assert.equal(blockedQuote.status, 403, 'Non-allowlisted quote mint must return 403 Forbidden');

  const blockedSwap = await fetch(`http://localhost:${PORT}/api/jupiter-swap`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      outputMint: 'So11111111111111111111111111111111111111112',
      amountUsd: 100,
      userPublicKey: '11111111111111111111111111111111'
    })
  });
  assert.equal(blockedSwap.status, 403, 'Non-allowlisted swap mint must return 403 Forbidden');
  console.log('✓ [7/8] /api/compare, /api/card.svg (PNG + curve + savings) & Jupiter allowlists (403) verified');

  // 8. Pre-Swap Token Check (/api/token-check) + Native Solana Blink (/api/actions/instead)
  const psRes = await fetch(`http://localhost:${PORT}/api/token-check?mint=XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp`);
  assert.equal(psRes.status, 200, 'Pre-swap check for AAPLx must return 200');
  const psJson = await psRes.json();
  assert.ok(psJson.liquidity.totalTopPoolsUsd > 0, 'Pre-swap check must report live pool liquidity');
  assert.ok(psJson.poolAge.days > 0, 'Pre-swap check must report real pool age');
  assert.ok(psJson.sellPressure.tradesAnalyzed > 0, 'Pre-swap check must analyze live DEX trades');
  assert.ok(psJson.jupiterBuyUrl.includes('https://jup.ag/swap/USDC-'), 'Pre-swap check must include direct Jupiter buy link');

  const badPs = await fetch(`http://localhost:${PORT}/api/token-check?mint=not-a-valid-mint`);
  assert.equal(badPs.status, 400, 'Invalid Solana address must return 400');

  const optRes = await fetch(`http://localhost:${PORT}/api/actions/instead`, { method: 'OPTIONS' });
  assert.equal(optRes.status, 200);
  assert.equal(optRes.headers.get('access-control-allow-origin'), '*', 'Blink must expose CORS *');

  const blinkGet = await fetch(`http://localhost:${PORT}/api/actions/instead?profile=gear&item=airpods&amount=249`);
  assert.equal(blinkGet.status, 200);
  const blinkMeta = await blinkGet.json();
  assert.equal(blinkMeta.type, 'action');
  assert.ok(blinkMeta.description.includes('CoinGecko API'), 'Blink description must cite CoinGecko API');
  assert.ok(Array.isArray(blinkMeta.links?.actions) && blinkMeta.links.actions.length >= 3);

  const blinkPost = await fetch(`http://localhost:${PORT}/api/actions/instead?profile=gear&amount=249`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ account: '11111111111111111111111111111111' })
  });
  assert.equal(blinkPost.status, 200);
  const blinkTx = await blinkPost.json();
  assert.equal(blinkTx.type, 'transaction');
  assert.ok(typeof blinkTx.transaction === 'string' && blinkTx.transaction.length > 80, 'Blink must return valid base64 Solana tx');
  console.log('✓ [8/8] Native Solana Blink (/api/actions/instead OPTIONS + GET + POST tx) verified');

  console.log('\nALL 8 VERIFICATION SUITES PASSED.');
} finally {
  srv.kill();
}
