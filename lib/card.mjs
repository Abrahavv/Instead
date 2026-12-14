import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const PROFILE_PNG_MAP = Object.freeze({
  micro: 'cafe.png',
  gear: 'apple.png',
  lambo: 'lambo.png'
});
const pngDataUriCache = new Map();

function getProfilePngDataUri(profileId) {
  const filename = PROFILE_PNG_MAP[profileId] || PROFILE_PNG_MAP.gear;
  if (pngDataUriCache.has(filename)) return pngDataUriCache.get(filename);
  try {
    const buf = fs.readFileSync(path.join(PUBLIC_DIR, filename));
    const uri = `data:image/png;base64,${buf.toString('base64')}`;
    if (pngDataUriCache.size < 3) pngDataUriCache.set(filename, uri);
    return uri;
  } catch {
    return '';
  }
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtUsd(n, dec = 2) {
  return '$' + Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec
  });
}

const PROFILE_ACCENTS = {
  micro: { color: '#f59e0b', bg: 'rgba(245,158,11,0.10)', tag: 'MICRO-SPENDS' },
  gear: { color: '#38bdf8', bg: 'rgba(56,189,248,0.10)', tag: 'EVERYDAY GEAR' },
  lambo: { color: '#facc15', bg: 'rgba(250,204,21,0.10)', tag: 'THE LAMBO TEST' }
};

function buildPosterCurveSvg(curve, x, y, w, h) {
  if (!Array.isArray(curve) || curve.length < 2) return '';
  const maxVal = Math.max(1, ...curve.map((p) => Math.max(p.solanaValueUsd, p.investedUsd))) * 1.1;
  const xOf = (i) => x + (i / (curve.length - 1)) * w;
  const yOf = (v) => y + h - (v / maxVal) * h;

  const solPts = curve.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.solanaValueUsd).toFixed(1)}`).join(' ');
  const tradPts = curve.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.tradfiValueUsd ?? p.solanaValueUsd).toFixed(1)}`).join(' ');
  const invPts = curve.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.investedUsd).toFixed(1)}`).join(' ');
  const baseY = yOf(0).toFixed(1);
  const area = `M ${xOf(0).toFixed(1)},${baseY} L ${solPts.replace(/ /g, ' L ')} L ${xOf(curve.length - 1).toFixed(1)},${baseY} Z`;
  const last = curve[curve.length - 1];

  return `
  <rect x="${x - 18}" y="${y - 26}" width="${w + 36}" height="${h + 52}" rx="12" fill="#101319" stroke="#1c2028" stroke-width="1.4"/>
  <text x="${x}" y="${y - 8}" fill="#8b929e" font-size="11.5" letter-spacing="1" font-family="JetBrains Mono,monospace">COINGECKO REAL HISTORY · ${esc(curve[0].date)} → ${esc(last.date)}</text>
  <path d="${area}" fill="rgba(20,241,149,0.14)"/>
  <line x1="${x}" y1="${baseY}" x2="${x + w}" y2="${baseY}" stroke="#ef4444" stroke-width="1.6" stroke-dasharray="5,5"/>
  <polyline points="${invPts}" fill="none" stroke="#f59e0b" stroke-width="1.8" stroke-dasharray="4,4"/>
  <polyline points="${tradPts}" fill="none" stroke="#38bdf8" stroke-width="1.8" stroke-dasharray="2,3"/>
  <polyline points="${solPts}" fill="none" stroke="#14f195" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="${xOf(curve.length - 1).toFixed(1)}" cy="${yOf(last.solanaValueUsd).toFixed(1)}" r="5.5" fill="#14f195"/>
  <text x="${x}" y="${y + h + 18}" fill="#14f195" font-size="11" font-weight="600" font-family="JetBrains Mono,monospace">● OWNED ON SOLANA   <tspan fill="#38bdf8">-- BROKER</tspan>   <tspan fill="#f59e0b">-- PUT IN</tspan>   <tspan fill="#ef4444">-- SPENT ($0)</tspan></text>`;
}

export function renderComparisonCardSvg(result) {
  const accent = PROFILE_ACCENTS[result.input.profileId] || PROFILE_ACCENTS.gear;
  const pngUri = getProfilePngDataUri(result.input.profileId);

  const ret = result.solanaColumn.returnPct;
  const gainUsd = result.solanaColumn.netGainUsd;
  const advUsd = Number(result.solanaColumn.solanaAdvantageUsd ?? 0);
  const advPositive = advUsd >= 0;
  const advColor = advPositive ? '#14f195' : '#eab308';
  const advBg = advPositive ? 'rgba(20,241,149,0.13)' : 'rgba(234,179,8,0.13)';

  const profitColor = gainUsd >= 0 ? '#14f195' : '#f59e0b';
  const profitBg = gainUsd >= 0 ? 'rgba(20,241,149,0.12)' : 'rgba(245,158,11,0.12)';
  const profitText =
    gainUsd >= 0
      ? `PROFIT: +${fmtUsd(gainUsd, gainUsd >= 1000 ? 0 : 2)} (+${ret.toFixed(1)}%)`
      : `VALUE KEPT: ${fmtUsd(result.solanaColumn.projectedValueUsd, result.solanaColumn.projectedValueUsd >= 10000 ? 0 : 2)} VS. $0 SPENT`;

  const impactBps = Number(result.solanaColumn.priceImpactBps || 0);
  const isUsZeroFee = result.input.brokerMode === 'us';
  const savingsBadge = advPositive
    ? `✓ YOU SAVE +${fmtUsd(advUsd, advUsd >= 1000 ? 0 : 2)} ON SOLANA VS. BROKER · 24/7`
    : impactBps >= 100
      ? `⚠ LIQUIDITY ALERT: -${fmtUsd(Math.abs(advUsd), Math.abs(advUsd) >= 1000 ? 0 : 2)} VS. BROKER (SPLIT VIA DCA)`
      : isUsZeroFee && result.asset.spreadStatus !== 'WIDE_WARNING'
        ? `⚡ 24/7 INSTANT ACCESS · -${fmtUsd(Math.abs(advUsd), 2)} DEX FEE VS. $0 US BROKER`
        : `⚠ WIDE SPREAD ALERT: -${fmtUsd(Math.abs(advUsd), 2)} VS. BROKER RIGHT NOW`;

  const spentLine =
    result.input.frequency === 'once'
      ? `${fmtUsd(result.spendColumn.totalSpentUsd, 0)} spent → $0 left`
      : `${fmtUsd(result.input.amountUsd, 0)}/${result.input.frequency} = ${fmtUsd(result.spendColumn.totalSpentUsd, 0)} spent`;

  const heroValText = fmtUsd(
    result.solanaColumn.projectedValueUsd,
    result.solanaColumn.projectedValueUsd >= 10000 ? 0 : 2
  );
  const heroFontSize = heroValText.length >= 11 ? 54 : heroValText.length >= 9 ? 62 : 72;
  const subTitleRaw = `OWN ${result.asset.name.toUpperCase()} (${result.asset.symbol}) ON SOLANA INSTEAD`;
  const subTitleText = subTitleRaw.length > 52 ? `${subTitleRaw.slice(0, 49)}...` : subTitleRaw;

  const curveSvg = buildPosterCurveSvg(result.curve, 476, 336, 636, 134);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#07080a"/>
  <rect x="20" y="20" width="1160" height="590" rx="18" fill="#0d0f13" stroke="#1c2028" stroke-width="2"/>

  <!-- Top Header Strip -->
  <text x="64" y="68" fill="#ffffff" font-size="18" font-weight="700" letter-spacing="1.5" font-family="Inter,system-ui,sans-serif">Instead</text>
  <rect x="148" y="48" width="144" height="26" rx="6" fill="${accent.bg}" stroke="${accent.color}" stroke-width="1.3"/>
  <text x="220" y="65" text-anchor="middle" fill="${accent.color}" font-size="11.5" font-weight="700" font-family="JetBrains Mono,monospace">${esc(accent.tag)}</text>

  <rect x="646" y="44" width="490" height="36" rx="8" fill="${advBg}" stroke="${advColor}" stroke-width="1.5"/>
  <text x="891" y="67" text-anchor="middle" fill="${advColor}" font-size="13.5" font-weight="700" font-family="JetBrains Mono,monospace">${esc(savingsBadge)}</text>

  <!-- LEFT HERO STAGE: Giant Full-Color Product Artwork -->
  <rect x="64" y="106" width="356" height="416" rx="14" fill="#13161c" stroke="#1c2028" stroke-width="1.5"/>
  <rect x="64" y="106" width="356" height="4" rx="2" fill="#ef4444"/>

  <rect x="112" y="138" width="260" height="218" rx="16" fill="${accent.bg}" stroke="${accent.color}" stroke-width="1.4"/>
  ${pngUri ? `<image href="${pngUri}" x="144" y="150" width="196" height="194" preserveAspectRatio="xMidYMid meet"/>` : ''}

  <text x="242" y="396" text-anchor="middle" fill="#8b929e" font-size="12.5" letter-spacing="1.4" font-family="JetBrains Mono,monospace">SPEND IT ON</text>
  <text x="242" y="432" text-anchor="middle" fill="#ffffff" font-size="28" font-weight="700" font-family="Inter,system-ui,sans-serif">${esc(result.input.itemLabel)}</text>
  <text x="242" y="464" text-anchor="middle" fill="#8b929e" font-size="15.5" font-family="JetBrains Mono,monospace">${esc(spentLine)}</text>
  <text x="242" y="498" text-anchor="middle" fill="#ef4444" font-size="22" font-weight="700" font-family="JetBrains Mono,monospace">$0.00 VALUE LEFT</text>

  <!-- RIGHT HERO STAGE: Massive Solana Wealth Reveal + Curve -->
  <text x="458" y="132" fill="#14f195" font-size="13.5" font-weight="700" letter-spacing="1.2" font-family="JetBrains Mono,monospace">${esc(subTitleText)}</text>
  <text x="458" y="212" fill="#ffffff" font-size="${heroFontSize}" font-weight="700" letter-spacing="-2" font-family="JetBrains Mono,monospace">${esc(heroValText)}</text>

  <rect x="458" y="232" width="460" height="38" rx="8" fill="${profitBg}" stroke="${profitColor}" stroke-width="1.3"/>
  <text x="476" y="256" fill="${profitColor}" font-size="16" font-weight="700" font-family="JetBrains Mono,monospace">${esc(profitText)}</text>

  <text x="1136" y="256" text-anchor="end" fill="#8b929e" font-size="14" font-family="JetBrains Mono,monospace">${esc(result.input.effectiveHorizonLabel || result.input.horizonLabel)} · ${esc(result.solanaColumn.unitsAccumulated)} ${esc(result.asset.symbol)}</text>

  <!-- Wide Clean Historical Growth Curve -->
  ${curveSvg}

  <!-- Bottom Comparison & Attribution Bar -->
  <line x1="64" y1="546" x2="1136" y2="546" stroke="#1c2028" stroke-width="1.2"/>
  <text x="64" y="582" fill="#14f195" font-size="13.5" font-weight="600" font-family="JetBrains Mono,monospace">Solana: -${esc(fmtUsd(result.solanaColumn.estimatedFeesUsd))} fee · &lt;1s   <tspan fill="#38bdf8">|   Broker: -${esc(fmtUsd(result.tradfiColumn.estimatedFrictionUsd))} fees · 1–3d wait</tspan></text>
  <text x="1136" y="582" text-anchor="end" fill="#ffffff" font-size="13.5" font-weight="700" font-family="JetBrains Mono,monospace">Data powered by CoinGecko API × Solana</text>
</svg>`;
}
