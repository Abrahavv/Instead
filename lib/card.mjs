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

function fmtCompact(n) {
  const v = Number(n || 0);
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

const PROFILE_ACCENTS = {
  micro: { color: '#f59e0b', tag: 'MICRO-SPENDS' },
  gear: { color: '#38bdf8', tag: 'EVERYDAY GEAR' },
  lambo: { color: '#facc15', tag: 'THE LAMBO TEST' }
};

function buildMiniCurveSvg(curve, x, y, w, h) {
  if (!Array.isArray(curve) || curve.length < 2) return '';
  const maxVal = Math.max(1, ...curve.map((p) => Math.max(p.solanaValueUsd, p.investedUsd))) * 1.08;
  const xOf = (i) => x + (i / (curve.length - 1)) * w;
  const yOf = (v) => y + h - (v / maxVal) * h;

  const solPts = curve.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.solanaValueUsd).toFixed(1)}`).join(' ');
  const invPts = curve.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.investedUsd).toFixed(1)}`).join(' ');
  const baseY = yOf(0).toFixed(1);
  const area = `M ${xOf(0).toFixed(1)},${baseY} L ${solPts.replace(/ /g, ' L ')} L ${xOf(curve.length - 1).toFixed(1)},${baseY} Z`;
  const last = curve[curve.length - 1];

  return `
  <rect x="${x - 16}" y="${y - 26}" width="${w + 32}" height="${h + 44}" rx="10" fill="#101319" stroke="#1c2028" stroke-width="1.2"/>
  <text x="${x}" y="${y - 9}" fill="#8b929e" font-size="11" letter-spacing="1.2" font-family="JetBrains Mono,monospace">COINGECKO REAL HISTORICAL GROWTH (${esc(curve[0].date)} → ${esc(last.date)})</text>
  <text x="${x + w}" y="${y - 9}" text-anchor="end" fill="#14f195" font-size="11" font-weight="700" font-family="JetBrains Mono,monospace">● OWNED ON SOLANA   <tspan fill="#f59e0b">-- PUT IN</tspan>   <tspan fill="#ef4444">-- SPENT ($0)</tspan></text>
  <path d="${area}" fill="rgba(20,241,149,0.12)"/>
  <line x1="${x}" y1="${baseY}" x2="${x + w}" y2="${baseY}" stroke="#ef4444" stroke-width="1.5" stroke-dasharray="4,4"/>
  <polyline points="${invPts}" fill="none" stroke="#f59e0b" stroke-width="1.5" stroke-dasharray="3,3"/>
  <polyline points="${solPts}" fill="none" stroke="#14f195" stroke-width="2.6"/>
  <circle cx="${xOf(curve.length - 1).toFixed(1)}" cy="${yOf(last.solanaValueUsd).toFixed(1)}" r="4.5" fill="#14f195"/>`;
}

export function renderComparisonCardSvg(result) {
  const accent = PROFILE_ACCENTS[result.input.profileId] || PROFILE_ACCENTS.gear;
  const ret = result.solanaColumn.returnPct;
  const retColor = ret >= 0 ? '#14f195' : '#ef4444';
  const retSign = ret >= 0 ? '+' : '';
  const gainUsd = result.solanaColumn.netGainUsd;
  const mult = result.spendColumn.totalSpentUsd > 0
    ? (result.solanaColumn.projectedValueUsd / result.spendColumn.totalSpentUsd).toFixed(2)
    : '1.00';

  const spreadBps = result.asset.spreadBps;
  const spreadTxt = spreadBps != null ? `${spreadBps > 0 ? '+' : ''}${(spreadBps / 100).toFixed(2)}%` : '—';
  const spreadColor = result.asset.spreadStatus === 'WIDE_WARNING' ? '#eab308' : '#22c55e';
  const tradfiColor = result.tradfiColumn.marketStatus.isOpen ? '#22c55e' : '#ef4444';

  const freqTag =
    result.input.frequency === 'once'
      ? `${fmtUsd(result.input.amountUsd, 0)} one-time`
      : `${fmtUsd(result.input.amountUsd, 0)}/${result.input.frequency} (${fmtUsd(result.spendColumn.totalSpentUsd, 0)} total)`;

  const badgeText =
    gainUsd >= 0
      ? `${mult}× VALUE · +${fmtCompact(gainUsd)} GAIN`
      : `${ret.toFixed(1)}% HISTORICAL`;

  const curveSvg = buildMiniCurveSvg(result.curve, 80, 444, 1040, 82);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#07080a"/>
  <rect x="20" y="20" width="1160" height="590" rx="16" fill="#0d0f13" stroke="#1c2028" stroke-width="2"/>

  <!-- Top Header Strip -->
  <text x="64" y="68" fill="#14f195" font-size="13" font-weight="700" letter-spacing="2" font-family="JetBrains Mono,monospace">INSTEAD BY TARGETSFI</text>
  <rect x="292" y="50" width="164" height="24" rx="5" fill="#13161c" stroke="${accent.color}" stroke-width="1.2"/>
  <text x="374" y="66" text-anchor="middle" fill="${accent.color}" font-size="11" font-weight="700" font-family="JetBrains Mono,monospace">${esc(accent.tag)}</text>

  <rect x="860" y="46" width="276" height="34" rx="7" fill="rgba(20,241,149,0.1)" stroke="${retColor}" stroke-width="1.5"/>
  <text x="998" y="68" text-anchor="middle" fill="${retColor}" font-size="13.5" font-weight="700" font-family="JetBrains Mono,monospace">${esc(badgeText)}</text>

  <text x="64" y="122" fill="#ffffff" font-size="38" font-weight="700" font-family="Inter,system-ui,sans-serif">${esc(result.input.itemLabel)} vs. Owning ${esc(result.asset.symbol)}</text>
  <text x="64" y="152" fill="#8b929e" font-size="16" font-family="Inter,system-ui,sans-serif">${esc(freqTag)} · ${esc(result.asset.name)} on Solana vs. Traditional Stock Broker</text>

  <!-- Column 1: Spend It Today (Red Accent) -->
  <rect x="64" y="178" width="336" height="218" rx="10" fill="#13161c" stroke="#1c2028" stroke-width="1.5"/>
  <rect x="64" y="178" width="336" height="4" rx="2" fill="#ef4444"/>
  <text x="86" y="212" fill="#8b929e" font-size="11.5" letter-spacing="1.4" font-family="JetBrains Mono,monospace">1. SPEND IT TODAY</text>
  <text x="86" y="264" fill="#ef4444" font-size="40" font-weight="700" font-family="JetBrains Mono,monospace">$0.00</text>
  <text x="86" y="292" fill="#8b929e" font-size="14" font-family="Inter,system-ui,sans-serif">Value left after buying it</text>
  <line x1="86" y1="312" x2="378" y2="312" stroke="#1c2028"/>
  <text x="86" y="342" fill="#8b929e" font-size="12.5" font-family="JetBrains Mono,monospace">TOTAL SPENT</text>
  <text x="378" y="342" text-anchor="end" fill="#ffffff" font-size="14" font-weight="600" font-family="JetBrains Mono,monospace">${esc(fmtUsd(result.spendColumn.totalSpentUsd))}</text>
  <text x="86" y="372" fill="#8b929e" font-size="12.5" font-family="JetBrains Mono,monospace">RESULT</text>
  <text x="378" y="372" text-anchor="end" fill="#ef4444" font-size="13.5" font-weight="600" font-family="JetBrains Mono,monospace">Depreciates to $0</text>

  <!-- Column 2: Own It Instead on Solana (Mint Accent) -->
  <rect x="424" y="178" width="352" height="218" rx="10" fill="#13161c" stroke="rgba(20,241,149,0.55)" stroke-width="1.6"/>
  <rect x="424" y="178" width="352" height="4" rx="2" fill="#14f195"/>
  <text x="446" y="212" fill="#14f195" font-size="11.5" font-weight="700" letter-spacing="1.4" font-family="JetBrains Mono,monospace">2. OWN IT INSTEAD (SOLANA)</text>
  <text x="446" y="264" fill="#ffffff" font-size="40" font-weight="700" font-family="JetBrains Mono,monospace">${esc(fmtUsd(result.solanaColumn.projectedValueUsd, result.solanaColumn.projectedValueUsd >= 10000 ? 0 : 2))}</text>
  <text x="446" y="292" fill="${retColor}" font-size="15" font-weight="700" font-family="JetBrains Mono,monospace">${retSign}${ret.toFixed(2)}% real CoinGecko return</text>
  <line x1="446" y1="312" x2="754" y2="312" stroke="#2c323e"/>
  <text x="446" y="342" fill="#8b929e" font-size="12.5" font-family="JetBrains Mono,monospace">FAIRNESS / LIQUIDITY</text>
  <text x="754" y="342" text-anchor="end" fill="${spreadColor}" font-size="14" font-weight="600" font-family="JetBrains Mono,monospace">${esc(spreadTxt)} · ${esc(fmtCompact(result.asset.topPoolReserveUsd))}</text>
  <text x="446" y="372" fill="#8b929e" font-size="12.5" font-family="JetBrains Mono,monospace">ACCESS</text>
  <text x="754" y="372" text-anchor="end" fill="#14f195" font-size="13.5" font-weight="700" font-family="JetBrains Mono,monospace">24/7 · From $1 · &lt;1s</text>

  <!-- Column 3: Traditional Stock Broker (Sky Accent) -->
  <rect x="800" y="178" width="336" height="218" rx="10" fill="#13161c" stroke="#1c2028" stroke-width="1.5"/>
  <rect x="800" y="178" width="336" height="4" rx="2" fill="#38bdf8"/>
  <text x="822" y="212" fill="#38bdf8" font-size="11.5" font-weight="700" letter-spacing="1.4" font-family="JetBrains Mono,monospace">3. TRADITIONAL BROKER</text>
  <text x="822" y="264" fill="#ffffff" font-size="36" font-weight="700" font-family="JetBrains Mono,monospace">${esc(fmtUsd(result.tradfiColumn.netProjectedValueUsd, result.tradfiColumn.netProjectedValueUsd >= 10000 ? 0 : 2))}</text>
  <text x="822" y="292" fill="${tradfiColor}" font-size="14" font-weight="700" font-family="JetBrains Mono,monospace">${esc(result.tradfiColumn.marketStatus.label)}</text>
  <line x1="822" y1="312" x2="1114" y2="312" stroke="#1c2028"/>
  <text x="822" y="342" fill="#8b929e" font-size="12.5" font-family="JetBrains Mono,monospace">SETTLEMENT</text>
  <text x="1114" y="342" text-anchor="end" fill="#ffffff" font-size="13.5" font-family="JetBrains Mono,monospace">1–3 business days</text>
  <text x="822" y="372" fill="#8b929e" font-size="12.5" font-family="JetBrains Mono,monospace">EST. FEES</text>
  <text x="1114" y="372" text-anchor="end" fill="#eab308" font-size="13.5" font-weight="600" font-family="JetBrains Mono,monospace">-${esc(fmtUsd(result.tradfiColumn.estimatedFrictionUsd))}</text>

  <!-- Embedded Historical Wealth Curve -->
  ${curveSvg}

  <!-- Footer Attribution -->
  <text x="64" y="584" fill="#8b929e" font-size="12.5" font-family="JetBrains Mono,monospace">VERIFIED SHA-256: ${esc(result.proof.hash.slice(0, 24))}...</text>
  <text x="1136" y="584" text-anchor="end" fill="#ffffff" font-size="13" font-weight="700" font-family="JetBrains Mono,monospace">Data powered by CoinGecko API × Solana</text>
</svg>`;
}
