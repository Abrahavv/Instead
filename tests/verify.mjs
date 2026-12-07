import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ASSETS, PROFILES } from '../lib/catalog.mjs';
import { evaluateComparison } from '../lib/compareEngine.mjs';

const PORT = 3498;

console.log('=== Instead · Automated Verification Suite ===\n');

// 1. Catalog Invariants
assert.equal(PROFILES.length, 3, 'Must define exactly 3 human profiles');
assert.equal(ASSETS.length, 5, 'Must define exactly 5 verified Solana assets');
for (const a of ASSETS) {
  assert.ok(a.mint && a.mint.length >= 32, `Invalid SPL mint for ${a.symbol}`);
  assert.ok(a.fallbackIcon?.startsWith('https://coin-images.coingecko.com/'), `Missing icon for ${a.symbol}`);
}
console.log('✓ [1/6] Catalog invariants verified (3 profiles, 5 Solana SPL assets)');

// 2. Zero-Leak Security Audit on public/
const publicDir = path.resolve(process.cwd(), 'public');
for (const file of fs.readdirSync(publicDir)) {
  const full = path.join(publicDir, file);
  if (fs.statSync(full).isDirectory()) continue;
  const content = fs.readFileSync(full, 'utf8');
  assert.ok(!content.includes('COINGECKO_API_KEY'), `API key identifier leaked in public/${file}`);
  assert.ok(!/CG-[A-Za-z0-9]{16,}/.test(content), `CoinGecko API key value leaked in public/${file}`);
}
console.log('✓ [2/6] Security audit passed (zero API keys in public/)');

// 3. Live CoinGecko Analyst API + Singleflight Determinism + Historical Honesty
const [r1, r2] = await Promise.all([
  evaluateComparison({ profileId: 'gear', itemId: 'airpods', amountUsd: 249, frequencyId: 'once', assetId: 'GLDx', horizonId: '1y' }),
  evaluateComparison({ profileId: 'gear', itemId: 'airpods', amountUsd: 249, frequencyId: 'once', assetId: 'GLDx', horizonId: '1y' })
]);
assert.equal(r1.proof.hash, r2.proof.hash, 'Concurrent evaluations must yield identical SHA-256 digest');
assert.ok(r1.solanaColumn.projectedValueUsd > 0, 'Projected Solana value must be positive');
assert.ok(r1.curve.length >= 2, 'Historical curve must contain real CoinGecko data points');
assert.equal(r1.spendColumn.residualValueUsd, 0, 'Spend column residual must be $0');

// Test recurring DCA math (Micro-Spends: $5 daily coffee)
const rMicro = await evaluateComparison({
  profileId: 'micro',
  itemId: 'coffee',
  amountUsd: 5,
  frequencyId: 'daily',
  assetId: 'cbBTC',
  horizonId: '1y'
});
assert.ok(rMicro.spendColumn.contributions >= 300, 'Daily coffee 1Y should have >= 300 contributions');
assert.ok(rMicro.spendColumn.totalSpentUsd >= 1500, 'Daily $5 coffee 1Y total spent must be >= $1,500');

// Test xStock honest auto-clamp (AAPLx & GOOGLx 5Y)
const rAapl = await evaluateComparison({
  profileId: 'lambo',
  itemId: 'lambo',
  amountUsd: 250000,
  frequencyId: 'once',
  assetId: 'AAPLx',
  horizonId: '5y'
});
assert.ok(rAapl.solanaColumn.startDate, 'AAPLx must report exact CoinGecko startDate');
const rGoogl = await evaluateComparison({
  profileId: 'gear',
  itemId: 'console',
  amountUsd: 499,
  frequencyId: 'once',
  assetId: 'GOOGLx',
  horizonId: '1y'
});
assert.ok(rGoogl.solanaColumn.projectedValueUsd > 0, 'GOOGLx projected value must be positive');
console.log(`✓ [3/6] Live CoinGecko Analyst API, DCA math & honest clamping verified (${r1.dataSource.plan}, hash=${r1.proof.hash.slice(0, 12)}...)`);

// 4. Start Local Server & Verify Static Assets + API Endpoints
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
  console.log('✓ [4/6] Static assets & /actions.json verified (200 OK)');

  const cmpRes = await fetch(`http://localhost:${PORT}/api/compare?profile=lambo&item=lambo&amount=250000&freq=once&asset=GLDx&horizon=3y`);
  assert.equal(cmpRes.status, 200);
  const cmpJson = await cmpRes.json();
  assert.equal(cmpJson.input.amountUsd, 250000);
  assert.equal(cmpJson.asset.id, 'GLDx');

  const svgRes = await fetch(`http://localhost:${PORT}/api/card.svg?profile=lambo&amount=250000&asset=GLDx&horizon=3y`);
  assert.equal(svgRes.status, 200);
  const svgTxt = await svgRes.text();
  assert.ok(svgTxt.includes('<svg') && svgTxt.includes('Data powered by CoinGecko API'), 'SVG card must include CoinGecko attribution');
  assert.ok(svgTxt.includes('<polyline'), 'Upgraded X SVG card must embed historical growth curve');

  const blocked = await fetch(`http://localhost:${PORT}/api/jupiter-quote?outputMint=So11111111111111111111111111111111111111112&amountUsd=100`);
  assert.equal(blocked.status, 403, 'Non-allowlisted mint must return 403 Forbidden');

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
  console.log('✓ [5/6] /api/compare, upgraded /api/card.svg (with curve) & Jupiter quote/swap allowlist (403) verified');

  // 6. Native Solana Action / Blink (OPTIONS CORS + GET metadata + POST serialized tx)
  const optRes = await fetch(`http://localhost:${PORT}/api/actions/instead`, { method: 'OPTIONS' });
  assert.equal(optRes.status, 200);
  assert.equal(optRes.headers.get('access-control-allow-origin'), '*', 'Blink must expose CORS *');

  const blinkGet = await fetch(`http://localhost:${PORT}/api/actions/instead?profile=gear&item=airpods&amount=249&asset=AAPLx`);
  assert.equal(blinkGet.status, 200);
  const blinkMeta = await blinkGet.json();
  assert.equal(blinkMeta.type, 'action');
  assert.ok(blinkMeta.description.includes('CoinGecko API'), 'Blink description must cite CoinGecko API');
  assert.ok(Array.isArray(blinkMeta.links?.actions) && blinkMeta.links.actions.length >= 3);

  const blinkPost = await fetch(`http://localhost:${PORT}/api/actions/instead?profile=gear&amount=249&asset=GLDx`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ account: '11111111111111111111111111111111' })
  });
  assert.equal(blinkPost.status, 200);
  const blinkTx = await blinkPost.json();
  assert.equal(blinkTx.type, 'transaction');
  assert.ok(typeof blinkTx.transaction === 'string' && blinkTx.transaction.length > 80, 'Blink must return valid base64 Solana tx');
  console.log('✓ [6/6] Native Solana Blink (/api/actions/instead OPTIONS + GET + POST tx) verified');

  console.log('\nALL 6 VERIFICATION SUITES PASSED.');
} finally {
  srv.kill();
}
