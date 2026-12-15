const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const DEVNET_RPC = 'https://api.devnet.solana.com';
const MAINNET_RPCS = ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'];

const PROFILE_ART = {
  micro: { src: '/cafe.png', tintClass: 'tint-micro', alt: 'Daily Coffee' },
  gear: { src: '/apple.png', tintClass: 'tint-gear', alt: 'Apple Headphones' },
  lambo: { src: '/lambo.png', tintClass: 'tint-lambo', alt: 'Lamborghini' }
};

const VALID_FREQS = new Set(['once', 'daily', 'weekly', 'monthly']);
const VALID_HORIZONS = new Set(['1y', '3y', '5y']);
const VALID_BROKERS = new Set(['global', 'us']);
const VALID_ASSETS = new Map([
  ['gldx', 'GLDx'],
  ['nvdax', 'NVDAx'],
  ['aaplx', 'AAPLx'],
  ['googlx', 'GOOGLx'],
  ['cbbtc', 'cbBTC']
]);

const PROFILES = {
  micro: {
    id: 'micro',
    defaultFreq: 'daily',
    defaultAsset: 'GLDx',
    items: [
      { id: 'coffee', label: 'Coffee $5', amount: 5, freq: 'daily' },
      { id: 'delivery', label: 'Delivery $15', amount: 15, freq: 'weekly' },
      { id: 'subs', label: 'Subs $18', amount: 18, freq: 'monthly' }
    ]
  },
  gear: {
    id: 'gear',
    defaultFreq: 'once',
    defaultAsset: 'AAPLx',
    items: [
      { id: 'airpods', label: 'AirPods $249', amount: 249, freq: 'once' },
      { id: 'sneakers', label: 'Sneakers $140', amount: 140, freq: 'once' },
      { id: 'console', label: 'Console $499', amount: 499, freq: 'once' }
    ]
  },
  lambo: {
    id: 'lambo',
    defaultFreq: 'once',
    defaultAsset: 'NVDAx',
    items: [
      { id: 'lambo', label: 'Lambo $250K', amount: 250000, freq: 'once' },
      { id: 'watch', label: 'Watch $15K', amount: 15000, freq: 'once' },
      { id: 'custom', label: 'Goal $50K', amount: 50000, freq: 'once' }
    ]
  }
};

const state = {
  profile: 'gear',
  item: 'airpods',
  amount: 249,
  freq: 'once',
  asset: 'AAPLx',
  horizon: '1y',
  broker: 'global',
  data: null,
  wallet: null,
  walletBalances: null,
  lastCheckedReport: null,
  lastAutoCheckedMint: ''
};

// Strictly validated hydration from shareable URL query params
(function initFromUrl() {
  const q = new URLSearchParams(window.location.search);
  const p = q.get('profile');
  if (p && PROFILES[p]) {
    state.profile = p;
    state.asset = PROFILES[p].defaultAsset;
    state.item = PROFILES[p].items[0].id;
    state.amount = PROFILES[p].items[0].amount;
    state.freq = PROFILES[p].items[0].freq;
  }
  const it = q.get('item');
  if (it) state.item = it;

  const rawAmt = Number(q.get('amount'));
  if (q.has('amount') && Number.isFinite(rawAmt) && rawAmt >= 1) {
    state.amount = Number(Math.min(10_000_000, rawAmt).toFixed(2));
  }
  const fq = (q.get('freq') || '').toLowerCase();
  if (VALID_FREQS.has(fq)) state.freq = fq;

  const as = VALID_ASSETS.get((q.get('asset') || '').toLowerCase());
  if (as) state.asset = as;

  const hz = (q.get('horizon') || '').toLowerCase();
  if (VALID_HORIZONS.has(hz)) state.horizon = hz;

  const br = (q.get('broker') || '').toLowerCase();
  if (VALID_BROKERS.has(br)) state.broker = br;
})();

function syncUrlState() {
  const qs = new URLSearchParams({
    profile: state.profile,
    item: state.item,
    amount: String(state.amount),
    freq: state.freq,
    asset: state.asset,
    horizon: state.horizon,
    broker: state.broker
  });
  window.history.replaceState(null, '', `?${qs.toString()}`);
}

// Solana Wallet Standard discovery (0 build step)
const standardWallets = new Map();

function registerStandardWallet(wallet) {
  if (!wallet || !wallet.name || !wallet.features) return;
  const isSolana =
    (Array.isArray(wallet.chains) && wallet.chains.some((c) => String(c).startsWith('solana:'))) ||
    Boolean(wallet.features['solana:signTransaction']) ||
    Boolean(wallet.features['solana:signAndSendTransaction']);
  if (!isSolana) return;
  standardWallets.set(wallet.name.toLowerCase(), wallet);
}

(function initWalletStandard() {
  const api = Object.freeze({
    register(...wallets) {
      wallets.forEach(registerStandardWallet);
      return () => {};
    }
  });
  window.addEventListener('wallet-standard:register-wallet', (e) => {
    if (typeof e?.detail === 'function') e.detail(api);
  });
  try {
    window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: api }));
  } catch {}
})();

function getDetectedWallets() {
  const list = [];
  const seen = new Set();
  for (const w of standardWallets.values()) {
    const key = w.name.toLowerCase();
    seen.add(key);
    list.push({ name: w.name, icon: w.icon || '', kind: 'standard', standardWallet: w });
  }
  const legacy = [
    { name: 'Phantom', provider: window.phantom?.solana },
    { name: 'Solflare', provider: window.solflare },
    { name: 'Backpack', provider: window.backpack?.solana },
    { name: 'Brave Wallet', provider: window.braveSolana },
    { name: 'Injected Solana', provider: window.solana }
  ];
  for (const c of legacy) {
    if (!c.provider || typeof c.provider.connect !== 'function') continue;
    const key = c.name.toLowerCase();
    if (seen.has(key) || (c.name === 'Injected Solana' && list.length > 0)) continue;
    seen.add(key);
    list.push({ name: c.name, icon: '', kind: 'legacy', legacyProvider: c.provider });
  }
  return list;
}

function encodeBase58(bytes) {
  if (!bytes || !bytes.length) return '';
  const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let x = BigInt('0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''));
  let out = '';
  for (let step = 0; step < 128 && x > 0n; step++) {
    out = ALPHABET[Number(x % 58n)] + out;
    x /= 58n;
  }
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) out = '1' + out;
  return out;
}

function formatAtomicBigInt(rawAmountStr, decimals, displayScale = 5) {
  try {
    const amt = BigInt(rawAmountStr || '0');
    if (amt <= 0n) return '0';
    const dec = Math.max(0, Number(decimals || 0));
    const divisor = 10n ** BigInt(dec);
    const whole = amt / divisor;
    const rem = amt % divisor;
    const frac = rem.toString().padStart(dec, '0').slice(0, displayScale);
    return frac ? `${whole}.${frac}` : `${whole}`;
  } catch {
    return '0';
  }
}

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeImgUrl(rawUrl, allowDataImage = false) {
  const u = String(rawUrl || '').trim();
  if (!u) return '';
  if (u.startsWith('/') && !u.startsWith('//')) return u;
  if (/^https:\/\//i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(u)) return u;
  if (allowDataImage && /^data:image\/(png|svg\+xml|webp|jpeg|jpg|gif);base64,/i.test(u)) return u;
  return '';
}

function fmtUsd(val, decimals = 2) {
  if (val == null || !Number.isFinite(Number(val))) return '—';
  return '$' + Number(val).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

function fmtCompactUsd(val) {
  const n = Number(val || 0);
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function fmtCompactCount(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(2)}K`;
  return String(v);
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

async function copyTextSafe(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(okMsg);
  } catch {
    showError('Clipboard permission unavailable in this browser context');
  }
}

function showError(msg) {
  const el = document.getElementById('errorBanner');
  if (!el) return;
  if (!msg) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.textContent = msg;
  el.hidden = false;
}

function buildQueryParams() {
  return new URLSearchParams({
    profile: state.profile,
    item: state.item,
    amount: String(state.amount),
    freq: state.freq,
    asset: state.asset,
    horizon: state.horizon,
    broker: state.broker
  });
}

function buildCardUrl() {
  const qs = buildQueryParams();
  qs.set('t', String(Date.now()));
  return `/api/card.svg?${qs.toString()}`;
}

function buildActionApiUrl() {
  return `${window.location.origin}/api/actions/instead?${buildQueryParams().toString()}`;
}

function isLocalOrigin() {
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

function renderPresets() {
  const prof = PROFILES[state.profile] || PROFILES.gear;
  const host = document.getElementById('presetPills');
  if (!host) return;
  host.innerHTML = prof.items
    .map(
      (it) =>
        `<button class="preset-btn ${state.item === it.id && Number(state.amount) === it.amount ? 'active' : ''}" data-preset="${escHtml(it.id)}" type="button">${escHtml(it.label)}</button>`
    )
    .join('');

  host.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const chosen = prof.items.find((i) => i.id === btn.dataset.preset);
      if (!chosen) return;
      state.item = chosen.id;
      state.amount = chosen.amount;
      state.freq = chosen.freq;
      syncControls();
      runComparison();
    });
  });
}

function syncControls() {
  document.querySelectorAll('[data-profile]').forEach((b) => {
    b.classList.toggle('active', b.dataset.profile === state.profile);
  });
  const amtEl = document.getElementById('amountInput');
  if (amtEl) amtEl.value = state.amount;
  document.querySelectorAll('[data-freq]').forEach((b) => {
    b.classList.toggle('active', b.dataset.freq === state.freq);
  });
  document.querySelectorAll('[data-horizon]').forEach((b) => {
    b.classList.toggle('active', b.dataset.horizon === state.horizon);
  });
  document.querySelectorAll('[data-broker]').forEach((b) => {
    b.classList.toggle('active', b.dataset.broker === state.broker);
  });
  renderPresets();
}

function renderAssetPills(assetsOverview) {
  const host = document.getElementById('assetPills');
  if (!host) return;
  host.innerHTML = assetsOverview
    .map((a) => {
      const hasChg = a.change24hPct != null && Number.isFinite(Number(a.change24hPct));
      const chg = hasChg ? Number(a.change24hPct) : 0;
      const chgCls = !hasChg ? 'muted' : chg >= 0 ? 'pos' : 'neg';
      const chgTxt = !hasChg ? 'n/a' : `${chg >= 0 ? '+' : ''}${chg.toFixed(1)}%`;
      const active = a.id.toLowerCase() === state.asset.toLowerCase();
      const activeStyle = active && a.color ? `style="border-color:${escHtml(a.color)}"` : '';
      const owned = state.walletBalances?.balances?.[a.mint];
      const ownedTag =
        owned != null && owned > 0
          ? `<span class="accent-mint mono tiny">· Own ${owned < 1 ? owned.toFixed(4) : owned.toFixed(2)}</span>`
          : '';
      const safeIcon = safeImgUrl(a.imageUrl);
      return `
      <button class="asset-pill ${active ? 'active' : ''}" data-asset="${escHtml(a.id)}" ${activeStyle} type="button">
        ${safeIcon ? `<img class="asset-icon" src="${escHtml(safeIcon)}" alt="${escHtml(a.symbol)}" style="border-color:${escHtml(a.color || '#2c323e')}" loading="lazy" />` : ''}
        <div class="asset-pill-meta">
          <div class="asset-pill-top">
            <span>${escHtml(a.symbol)}</span>
            <span class="${chgCls} tiny">${chgTxt}</span>
          </div>
          <span class="asset-pill-sub">${escHtml(a.category)} ${ownedTag}</span>
        </div>
      </button>`;
    })
    .join('');

  host.querySelectorAll('[data-asset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.asset = btn.dataset.asset;
      runComparison();
    });
  });
}

function renderGrowthCurveSvg(d) {
  const host = document.getElementById('growth-chart');
  if (!host) return;
  const curve = d.curve || [];
  if (curve.length < 2) {
    host.innerHTML = '<div class="mono muted tiny">Insufficient historical data points for chart.</div>';
    return;
  }

  const W = 640;
  const H = 220;
  const padL = 62;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxVal = Math.max(
    1,
    ...curve.map((p) => Math.max(p.solanaValueUsd, p.investedUsd, p.tradfiValueUsd || 0))
  ) * 1.06;

  const xOf = (idx) => padL + (idx / (curve.length - 1)) * plotW;
  const yOf = (val) => padT + plotH - (val / maxVal) * plotH;

  const solPoints = curve.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.solanaValueUsd).toFixed(1)}`).join(' ');
  const tradPoints = curve.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.tradfiValueUsd ?? p.solanaValueUsd).toFixed(1)}`).join(' ');
  const invPoints = curve.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.investedUsd).toFixed(1)}`).join(' ');
  const zeroY = yOf(0).toFixed(1);

  const areaPath = `M ${xOf(0).toFixed(1)},${zeroY} L ${solPoints.replace(/ /g, ' L ')} L ${xOf(curve.length - 1).toFixed(1)},${zeroY} Z`;

  const gridTicks = [0, 0.5, 1].map((frac) => {
    const val = maxVal * frac;
    const y = yOf(val).toFixed(1);
    return `
      <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#1c2028" stroke-width="1"/>
      <text x="${padL - 8}" y="${Number(y) + 3}" text-anchor="end" fill="#8b929e" font-size="10" font-family="JetBrains Mono,monospace">${escHtml(fmtCompactUsd(val))}</text>`;
  }).join('');

  const startDate = curve[0].date;
  const midDate = curve[Math.floor(curve.length / 2)].date;
  const endDate = curve[curve.length - 1].date;

  host.innerHTML = `
  <svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Historical Growth Curve">
    ${gridTicks}
    <path d="${areaPath}" fill="rgba(20,241,149,0.11)"/>
    <line x1="${padL}" y1="${zeroY}" x2="${W - padR}" y2="${zeroY}" stroke="#ef4444" stroke-width="1.6" stroke-dasharray="4,4"/>
    <polyline points="${invPoints}" fill="none" stroke="#f59e0b" stroke-width="1.6" stroke-dasharray="3,3"/>
    <polyline points="${tradPoints}" fill="none" stroke="#38bdf8" stroke-width="1.6" stroke-dasharray="2,3"/>
    <polyline points="${solPoints}" fill="none" stroke="#14f195" stroke-width="2.5"/>
    <circle cx="${xOf(curve.length - 1).toFixed(1)}" cy="${yOf(curve[curve.length - 1].solanaValueUsd).toFixed(1)}" r="4.5" fill="#14f195"/>
    <text x="${padL}" y="${H - 8}" fill="#8b929e" font-size="10" font-family="JetBrains Mono,monospace">${escHtml(startDate)}</text>
    <text x="${(padL + plotW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#8b929e" font-size="10" font-family="JetBrains Mono,monospace">${escHtml(midDate)}</text>
    <text x="${W - padR}" y="${H - 8}" text-anchor="end" fill="#8b929e" font-size="10" font-family="JetBrains Mono,monospace">${escHtml(endDate)}</text>
  </svg>`;
}

function renderComparison(d) {
  state.data = d;
  state.asset = d.asset.id;
  document.getElementById('app-main')?.classList.remove('is-loading');

  const cgDot = document.getElementById('cgStatusDot');
  const cgTxt = document.getElementById('cgStatusText');
  if (cgDot) cgDot.className = 'status-dot';
  if (cgTxt) cgTxt.textContent = 'LIVE';

  const cardUrl = buildCardUrl();
  const openSvg = document.getElementById('btn-open-svg');
  if (openSvg) openSvg.href = cardUrl;
  const thumbEl = document.getElementById('liveCardThumb');
  if (thumbEl) thumbEl.src = cardUrl;

  if (!state.lastCheckedReport || state.lastAutoCheckedMint !== d.asset.mint) {
    state.lastAutoCheckedMint = d.asset.mint;
    runPreSwapCheck(d.asset.mint);
  }

  renderAssetPills(d.assetsOverview);
  renderPortfolioSection();

  const swapStatus = document.getElementById('walletSwapStatus');
  if (swapStatus) swapStatus.hidden = true;
  const swapBtn = document.getElementById('walletSwapBtn');
  if (swapBtn) {
    swapBtn.textContent = `Swap ${fmtUsd(d.input.amountUsd, d.input.amountUsd % 1 ? 2 : 0)} USDC → ${d.asset.symbol} in Wallet`;
  }

  const warnEl = document.getElementById('honestyBanner');
  if (warnEl) {
    if (d.honestyWarnings && d.honestyWarnings.length > 0) {
      warnEl.textContent = `Honesty Notice: ${d.honestyWarnings.join(' · ')}`;
      warnEl.hidden = false;
    } else {
      warnEl.hidden = true;
    }
  }

  document.getElementById('verdictHeadline').textContent = d.headline;
  document.getElementById('verdictMeta').textContent =
    `Data powered by CoinGecko API · Window: ${d.solanaColumn.startDate || 'N/A'} → ${d.solanaColumn.endDate || 'Today'} (${d.solanaColumn.actualDays}d) · SHA-256 ${d.proof.hash.slice(0, 16)}...`;

  // Column 1: Spend Today
  const art = PROFILE_ART[d.input.profileId] || PROFILE_ART.gear;
  const artEl = document.getElementById('spendProfileArt');
  const badgeEl = document.getElementById('spendArtBadge');
  if (artEl) {
    artEl.src = art.src;
    artEl.alt = art.alt;
  }
  if (badgeEl) badgeEl.className = `spend-art-badge ${art.tintClass}`;
  document.getElementById('colSpendTotal').textContent = fmtUsd(d.spendColumn.totalSpentUsd);
  document.getElementById('colSpendSub').textContent =
    d.input.frequency === 'once'
      ? `One-time purchase of ${d.input.itemLabel}`
      : `${d.spendColumn.contributions} × ${fmtUsd(d.spendColumn.singleAmountUsd, d.spendColumn.singleAmountUsd % 1 ? 2 : 0)} (${d.input.frequencyLabel})`;

  // Column 2: Own It Instead on Solana
  const ret = d.solanaColumn.returnPct;
  const gainUsd = d.solanaColumn.netGainUsd;
  const advUsd = Number(d.solanaColumn.solanaAdvantageUsd ?? 0);

  document.getElementById('colSolanaBadge').textContent = `${d.asset.symbol} · ${d.asset.issuer}`;
  document.getElementById('colSolanaValue').textContent = fmtUsd(d.solanaColumn.projectedValueUsd, 2);
  const retEl = document.getElementById('colSolanaReturn');
  retEl.textContent =
    gainUsd >= 0
      ? `Profit: +${fmtUsd(gainUsd)} (+${ret.toFixed(1)}%) · ${d.solanaColumn.unitsAccumulated} ${d.asset.symbol}`
      : `Value kept: ${fmtUsd(d.solanaColumn.projectedValueUsd)} (${ret.toFixed(1)}% vs $0 spent) · ${d.solanaColumn.unitsAccumulated} ${d.asset.symbol}`;
  retEl.className = `card-sub mono ${gainUsd >= 0 ? 'pos' : 'warn'}`;

  const savEl = document.getElementById('colSolanaSavings');
  if (savEl) {
    const impactBps = Number(d.solanaColumn.priceImpactBps || 0);
    const isUsZero = d.input.brokerMode === 'us';
    const impSrc = d.solanaColumn.priceImpactSource === 'jupiter-live-quote' ? 'JUPITER IMPACT' : 'DEX IMPACT';
    if (advUsd >= 0) {
      savEl.textContent = `✓ YOU SAVE +${fmtUsd(advUsd)} ON SOLANA VS. ${isUsZero ? 'US $0-FEE ' : 'TRADITIONAL '}BROKER`;
      savEl.className = 'savings-callout mono';
    } else if (impactBps >= 100) {
      savEl.textContent = `⚠ LIQUIDITY ALERT: -${fmtUsd(Math.abs(advUsd))} VS. BROKER (${(impactBps / 100).toFixed(2)}% ${impSrc} — SPLIT VIA DCA)`;
      savEl.className = 'savings-callout warn-callout mono';
    } else if (isUsZero && d.asset.spreadStatus !== 'WIDE_WARNING') {
      savEl.textContent = `⚡ 24/7 INSTANT ACCESS · -${fmtUsd(Math.abs(advUsd))} DEX COST VS. $0 US BROKER (NO T+1/WEEKEND LOCK)`;
      savEl.className = 'savings-callout mono';
    } else {
      savEl.textContent = `⚠ HONEST SPREAD ALERT: -${fmtUsd(Math.abs(advUsd))} VS. BROKER RIGHT NOW`;
      savEl.className = 'savings-callout warn-callout mono';
    }
  }

  const spBps = d.asset.spreadBps;
  const spEl = document.getElementById('colSolanaSpread');
  spEl.textContent = spBps != null ? `${spBps > 0 ? '+' : ''}${(spBps / 100).toFixed(2)}% (${d.asset.spreadStatus.replace('_WARNING', '')})` : '—';
  spEl.className = `mono ${d.asset.spreadStatus === 'WIDE_WARNING' ? 'warn' : 'pos'}`;

  document.getElementById('colSolanaLiquidity').textContent = `${fmtCompactUsd(d.asset.totalReserveUsd)} total`;
  const solFeesEl = document.getElementById('colSolanaFees');
  if (solFeesEl) {
    const lpBps = d.solanaColumn.lpFeeBps ?? 10;
    const advSpBps = d.solanaColumn.adverseSpreadBps ?? 0;
    const impBps = d.solanaColumn.priceImpactBps ?? 0;
    const impTag = d.solanaColumn.priceImpactSource === 'jupiter-live-quote' ? 'Jupiter impact' : 'AMM impact';
    const parts = [`${(lpBps / 100).toFixed(2)}% LP`];
    if (advSpBps > 0) parts.push(`${(advSpBps / 100).toFixed(2)}% spread`);
    if (impBps > 0) parts.push(`${(impBps / 100).toFixed(2)}% ${impTag}`);
    solFeesEl.textContent = `-${fmtUsd(d.solanaColumn.estimatedFeesUsd ?? 0)} (${parts.join(' + ')})`;
    solFeesEl.className = `mono ${impBps >= 100 ? 'warn' : 'pos'}`;
  }

  // Column 3: Traditional Stock Broker
  const clockEl = document.getElementById('colTradfiClock');
  clockEl.textContent = d.tradfiColumn.marketStatus.label;
  clockEl.className = `tag-pill ${d.tradfiColumn.marketStatus.isOpen ? 'pos' : 'neg'}`;

  document.getElementById('colTradfiValue').textContent = fmtUsd(d.tradfiColumn.netProjectedValueUsd, 2);
  document.getElementById('colTradfiSub').textContent = `Ref: ${d.asset.tradfiRef}`;
  const entryEl = document.getElementById('colTradfiEntry');
  entryEl.textContent = d.tradfiColumn.entryVerdict;
  entryEl.className = `mono ${d.tradfiColumn.canEnterNow ? 'pos' : 'neg'}`;
  document.getElementById('colTradfiHours').textContent = d.tradfiColumn.marketStatus.nyTime;
  const fricUsd = Number(d.tradfiColumn.estimatedFrictionUsd || 0);
  const fricEl = document.getElementById('colTradfiFriction');
  fricEl.textContent = fricUsd === 0 ? '$0.00 (US $0-Fee)' : `-${fmtUsd(fricUsd)}`;
  fricEl.className = `mono ${fricUsd === 0 ? 'pos' : 'warn'}`;
  const noteEl = document.getElementById('colTradfiModelNote');
  if (noteEl) {
    noteEl.textContent = d.input.brokerMode === 'us' ? '$0 fee · T+1 & market-hours lock' : '0.75% FX + ≤$15 wire';
  }

  // Chart & Transparency
  const effectiveHorizon = d.input.effectiveHorizonLabel || d.input.horizonLabel;
  document.getElementById('chartTitle').textContent = `${d.input.itemLabel} vs. ${d.asset.symbol} (${effectiveHorizon})`;
  document.getElementById('chartWindowPill').textContent =
    d.solanaColumn.clamped && d.solanaColumn.startDate
      ? `Since ${d.solanaColumn.startDate}`
      : `${d.solanaColumn.actualDays} days`;
  renderGrowthCurveSvg(d);

  document.getElementById('transparencyTitle').textContent = `${d.asset.symbol} (${d.asset.name}) Price Check`;
  const assetSolscanEl = document.getElementById('assetSolscanLink');
  if (assetSolscanEl && d.asset.mint) {
    assetSolscanEl.href = `https://solscan.io/token/${encodeURIComponent(d.asset.mint)}`;
  }
  if (d.asset.topPoolAddress) {
    document.getElementById('poolExplorerLink').href = `https://www.geckoterminal.com/solana/pools/${encodeURIComponent(d.asset.topPoolAddress)}`;
  }
  document.getElementById('statDexPrice').textContent = fmtUsd(d.asset.dexPriceUsd, d.asset.dexPriceUsd < 10 ? 4 : 2);
  document.getElementById('statSpotPrice').textContent = fmtUsd(d.asset.spotPriceUsd, d.asset.spotPriceUsd < 10 ? 4 : 2);
  const statSp = document.getElementById('statSpread');
  statSp.textContent = spBps != null ? `${spBps > 0 ? '+' : ''}${(spBps / 100).toFixed(2)}%` : '—';
  statSp.className = `stat-val mono ${d.asset.spreadStatus === 'WIDE_WARNING' ? 'warn' : 'pos'}`;
  document.getElementById('statVol24h').textContent = fmtCompactUsd(d.asset.volume24hUsd);
  document.getElementById('safetyPlainBox').textContent = d.asset.security.plainSummary;

  document.getElementById('memoPayloadBox').textContent = d.proof.memoPayload;
  document.getElementById('fullHashBox').textContent = d.proof.hash;
}

let cmpAbort = null;
async function runComparison() {
  if (cmpAbort) cmpAbort.abort();
  cmpAbort = new AbortController();
  const signal = cmpAbort.signal;

  showError('');
  syncUrlState();
  document.getElementById('app-main')?.classList.add('is-loading');

  try {
    const res = await fetch(`/api/compare?${buildQueryParams().toString()}`, { signal });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    renderComparison(data);
  } catch (err) {
    if (err?.name === 'AbortError') return;
    document.getElementById('app-main')?.classList.remove('is-loading');
    const dot = document.getElementById('cgStatusDot');
    if (dot) dot.className = 'status-dot err';
    showError(`Comparison error: ${err.message}`);
  }
}

function renderPortfolioSection() {
  const discEl = document.getElementById('portfolioDisconnected');
  const connEl = document.getElementById('portfolioConnected');
  const pillsEl = document.getElementById('portfolioSummaryPills');
  const bodyEl = document.getElementById('portfolioBody');
  if (!discEl || !connEl || !bodyEl) return;

  if (!state.wallet) {
    discEl.hidden = false;
    connEl.hidden = true;
    if (pillsEl) pillsEl.hidden = true;
    return;
  }

  discEl.hidden = true;
  connEl.hidden = false;
  if (pillsEl) pillsEl.hidden = false;

  const assets = state.data?.assetsOverview || [];
  const wb = state.walletBalances;
  if (!wb) {
    bodyEl.innerHTML = '<tr><td colspan="6" class="mono muted tiny" style="padding:14px;text-align:center">Fetching live SPL &amp; Token-2022 balances from Solana Mainnet...</td></tr>';
    return;
  }

  let totalRwaUsd = 0;
  const rowsHtml = assets
    .map((a) => {
      const qty = Number(wb.balances?.[a.mint] || 0);
      const px = Number(a.dexPriceUsd || a.spotPriceUsd || 0);
      const valUsd = qty * px;
      totalRwaUsd += valUsd;
      const hasChg = a.change24hPct != null && Number.isFinite(Number(a.change24hPct));
      const chg = hasChg ? Number(a.change24hPct) : 0;
      const chgCls = !hasChg ? 'muted' : chg >= 0 ? 'pos' : 'neg';
      const chgTxt = !hasChg ? 'n/a' : `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`;
      const safeIcon = safeImgUrl(a.imageUrl);
      return `
      <tr>
        <td>
          <div class="pf-asset-cell">
            ${safeIcon ? `<img class="asset-icon" src="${escHtml(safeIcon)}" alt="${escHtml(a.symbol)}" style="border-color:${escHtml(a.color || '#2c323e')}" loading="lazy" />` : ''}
            <div>
              <a class="mono" href="https://solscan.io/token/${encodeURIComponent(a.mint)}" target="_blank" rel="noopener noreferrer" style="font-weight:700">${escHtml(a.symbol)} ↗</a>
              <div class="muted tiny">${escHtml(a.name)}</div>
            </div>
          </div>
        </td>
        <td class="num mono">${fmtUsd(px, px < 1 ? 5 : 2)}</td>
        <td class="num mono ${chgCls}">${chgTxt}</td>
        <td class="num mono ${qty > 0 ? 'accent-mint' : 'muted'}">${qty > 0 ? (qty < 1 ? qty.toFixed(5) : qty.toFixed(3)) : '0'} ${escHtml(a.symbol)}</td>
        <td class="num mono"><strong>${fmtUsd(valUsd)}</strong></td>
        <td class="num">
          <a class="btn btn-xs" href="https://jup.ag/swap/USDC-${encodeURIComponent(a.mint)}" target="_blank" rel="noopener noreferrer">Buy ↗</a>
        </td>
      </tr>`;
    })
    .join('');

  bodyEl.innerHTML = rowsHtml;
  document.getElementById('pfTotalUsd').textContent = `RWA Total: ${fmtUsd(totalRwaUsd)}`;
  document.getElementById('pfUsdcBal').textContent = `USDC: ${fmtUsd(wb.usdcBalance || 0)}`;
  document.getElementById('pfSolBal').textContent = `SOL: ${Number(wb.solBalance || 0).toFixed(3)}`;
}

let walletBalAbort = null;
async function fetchConnectedWalletBalances(extraMint = '') {
  if (walletBalAbort) walletBalAbort.abort();
  if (!state.wallet?.pubkey) {
    state.walletBalances = null;
    renderPortfolioSection();
    if (state.data?.assetsOverview) renderAssetPills(state.data.assetsOverview);
    return;
  }
  walletBalAbort = new AbortController();
  const signal = walletBalAbort.signal;
  renderPortfolioSection();
  try {
    const qs = new URLSearchParams({ wallet: state.wallet.pubkey });
    if (extraMint) qs.set('mint', extraMint);
    const res = await fetch(`/api/wallet-balances?${qs.toString()}`, { signal });
    if (!res.ok) return;
    const json = await res.json();
    state.walletBalances = json;
    renderPortfolioSection();
    if (state.data?.assetsOverview) renderAssetPills(state.data.assetsOverview);
  } catch (err) {
    if (err?.name === 'AbortError') return;
  }
}

// Wallet UI & Connection
function updateWalletUi() {
  const btn = document.getElementById('connectWalletBtn');
  const box = document.getElementById('walletConnectedBox');
  const freeBtn = document.getElementById('freePrimaryBtn');

  if (state.wallet) {
    if (btn) btn.hidden = true;
    if (box) box.hidden = false;
    document.getElementById('walletAddrText').textContent =
      `${state.wallet.pubkey.slice(0, 4)}...${state.wallet.pubkey.slice(-4)}`;
    const iconEl = document.getElementById('walletActiveIcon');
    if (iconEl) {
      const safeWalletIcon = safeImgUrl(state.wallet.icon, true);
      if (safeWalletIcon) {
        iconEl.src = safeWalletIcon;
        iconEl.hidden = false;
      } else {
        iconEl.hidden = true;
      }
    }
    if (freeBtn) freeBtn.textContent = 'Save Free Test Receipt ($0)';
    fetchConnectedWalletBalances(state.lastCheckedReport?.mint || '');
  } else {
    if (btn) btn.hidden = false;
    if (box) box.hidden = true;
    state.walletBalances = null;
    if (freeBtn) freeBtn.textContent = 'Free Test Receipt ($0)';
    renderPortfolioSection();
    if (state.data?.assetsOverview) renderAssetPills(state.data.assetsOverview);
  }
}

function openWalletModal() {
  const modal = document.getElementById('wallet-modal');
  const listEl = document.getElementById('walletList');
  const wallets = getDetectedWallets();

  if (wallets.length === 0) {
    listEl.innerHTML = `
      <a class="wallet-option" href="https://phantom.app/" target="_blank" rel="noopener noreferrer">
        <span class="wallet-option-left"><span>Phantom</span></span>
        <span class="pill">Install ↗</span>
      </a>
      <a class="wallet-option" href="https://solflare.com/" target="_blank" rel="noopener noreferrer">
        <span class="wallet-option-left"><span>Solflare</span></span>
        <span class="pill">Install ↗</span>
      </a>
      <a class="wallet-option" href="https://backpack.app/" target="_blank" rel="noopener noreferrer">
        <span class="wallet-option-left"><span>Backpack</span></span>
        <span class="pill">Install ↗</span>
      </a>`;
  } else {
    listEl.innerHTML = wallets
      .map(
        (w, idx) => `
      <button class="wallet-option" data-wallet-idx="${idx}" type="button">
        <span class="wallet-option-left">
          ${safeImgUrl(w.icon, true) ? `<img class="wallet-option-icon" src="${escHtml(safeImgUrl(w.icon, true))}" alt="" />` : '<span class="mono">◎</span>'}
          <span>${escHtml(w.name)}</span>
        </span>
        <span class="pill pos">DETECTED</span>
      </button>`
      )
      .join('');

    listEl.querySelectorAll('[data-wallet-idx]').forEach((btn) => {
      btn.addEventListener('click', () => connectWallet(wallets[Number(btn.dataset.walletIdx)]));
    });
  }
  modal.hidden = false;
}

async function connectWallet(entry) {
  showError('');
  try {
    if (entry.kind === 'standard') {
      const w = entry.standardWallet;
      const connectFeat = w.features?.['standard:connect'];
      if (!connectFeat || typeof connectFeat.connect !== 'function') {
        throw new Error(`${w.name} does not expose standard:connect`);
      }
      const res = await connectFeat.connect();
      const account = res?.accounts?.[0] || w.accounts?.[0];
      if (!account?.address) throw new Error('No account returned');

      let unsubscribe = null;
      const eventsFeat = w.features?.['standard:events'];
      if (eventsFeat && typeof eventsFeat.on === 'function') {
        unsubscribe = eventsFeat.on('change', ({ accounts }) => {
          if (!accounts || accounts.length === 0) {
            state.wallet = null;
            updateWalletUi();
          } else if (state.wallet) {
            state.wallet.standardAccount = accounts[0];
            state.wallet.pubkey = accounts[0].address;
            updateWalletUi();
          }
        });
      }

      state.wallet = {
        name: w.name,
        icon: w.icon || '',
        pubkey: account.address,
        kind: 'standard',
        standardWallet: w,
        standardAccount: account,
        unsubscribe
      };
    } else {
      const p = entry.legacyProvider;
      const resp = await p.connect();
      const pk = (resp?.publicKey || p.publicKey)?.toString();
      if (!pk) throw new Error('No publicKey returned');

      const onDisc = () => {
        state.wallet = null;
        updateWalletUi();
      };
      if (typeof p.on === 'function') p.on('disconnect', onDisc);

      state.wallet = {
        name: entry.name,
        icon: '',
        pubkey: pk,
        kind: 'legacy',
        legacyProvider: p,
        unsubscribe: () => {
          if (typeof p.off === 'function') p.off('disconnect', onDisc);
        }
      };
    }
    document.getElementById('wallet-modal').hidden = true;
    updateWalletUi();
    showToast(`Connected ${state.wallet.name}`);
  } catch (err) {
    showError(`Wallet connection failed: ${err.message}`);
  }
}

async function disconnectWallet() {
  if (!state.wallet) return;
  const w = state.wallet;
  state.wallet = null;
  updateWalletUi();
  try {
    if (typeof w.unsubscribe === 'function') w.unsubscribe();
    if (w.kind === 'standard') {
      await w.standardWallet?.features?.['standard:disconnect']?.disconnect?.();
    } else {
      await w.legacyProvider?.disconnect?.();
    }
  } catch {}
  showToast('Wallet disconnected');
}

let cachedWeb3Promise = null;
function loadSolanaWeb3() {
  if (!cachedWeb3Promise) {
    cachedWeb3Promise = import('https://esm.sh/@solana/web3.js@1.95.8').catch((err) => {
      cachedWeb3Promise = null;
      throw err;
    });
  }
  return cachedWeb3Promise;
}

async function confirmSignatureBounded(conn, signature, blockhashCtx = null, timeoutMs = 25_000) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Transaction confirmation timed out — check Solscan')), timeoutMs);
  });
  try {
    if (blockhashCtx?.blockhash && blockhashCtx?.lastValidBlockHeight) {
      const res = await Promise.race([
        conn.confirmTransaction(
          {
            signature,
            blockhash: blockhashCtx.blockhash,
            lastValidBlockHeight: blockhashCtx.lastValidBlockHeight
          },
          'confirmed'
        ),
        timeoutPromise
      ]);
      if (res?.value?.err) {
        throw new Error(`Onchain execution failed: ${JSON.stringify(res.value.err)}`);
      }
      return signature;
    }

    const deadline = Date.now() + timeoutMs;
    for (let poll = 0; poll < 22 && Date.now() < deadline; poll++) {
      const stRes = await Promise.race([conn.getSignatureStatuses([signature]), timeoutPromise]);
      const st = stRes?.value?.[0];
      if (st?.err) {
        throw new Error(`Onchain execution failed: ${JSON.stringify(st.err)}`);
      }
      if (st?.confirmationStatus === 'confirmed' || st?.confirmationStatus === 'finalized') {
        return signature;
      }
      if (blockhashCtx?.lastValidBlockHeight) {
        const bh = await Promise.race([conn.getBlockHeight('confirmed'), timeoutPromise]);
        if (bh > blockhashCtx.lastValidBlockHeight) {
          throw new Error('Transaction blockhash expired before confirmation — please retry');
        }
      }
      await new Promise((r) => setTimeout(r, 1100));
    }
    throw new Error('Transaction confirmation timed out — check Solscan');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function signAndSendDevnetTxBytes(serializedBytes, blockhashCtx = null) {
  const web3 = await loadSolanaWeb3();
  const conn = new web3.Connection(DEVNET_RPC, 'confirmed');
  const payer = new web3.PublicKey(state.wallet.pubkey);
  const bal = await conn.getBalance(payer);
  if (bal < 5000) throw new Error('0 Devnet SOL on this wallet. Click "+ Test SOL" first.');

  if (state.wallet.kind === 'standard') {
    const sw = state.wallet.standardWallet;
    const acct = state.wallet.standardAccount;
    if (sw.features['solana:signTransaction']?.signTransaction) {
      const [out] = await sw.features['solana:signTransaction'].signTransaction({
        transaction: serializedBytes,
        account: acct,
        chain: 'solana:devnet'
      });
      const sig = await conn.sendRawTransaction(out.signedTransaction);
      await confirmSignatureBounded(conn, sig, blockhashCtx);
      return sig;
    }
    if (sw.features['solana:signAndSendTransaction']?.signAndSendTransaction) {
      const [out] = await sw.features['solana:signAndSendTransaction'].signAndSendTransaction({
        transaction: serializedBytes,
        account: acct,
        chain: 'solana:devnet'
      });
      const sig = typeof out.signature === 'string' ? out.signature : encodeBase58(out.signature);
      await confirmSignatureBounded(conn, sig, blockhashCtx);
      return sig;
    }
    throw new Error(`${sw.name} does not support Solana signing`);
  }

  const tx = web3.Transaction.from(serializedBytes);
  const p = state.wallet.legacyProvider;
  if (typeof p.signTransaction === 'function') {
    const signed = await p.signTransaction(tx);
    const sig = await conn.sendRawTransaction(signed.serialize());
    await confirmSignatureBounded(conn, sig, blockhashCtx);
    return sig;
  }
  const resp = await p.signAndSendTransaction(tx);
  const sig = typeof resp === 'string' ? resp : resp.signature;
  await confirmSignatureBounded(conn, sig, blockhashCtx);
  return sig;
}

async function requestDevnetAirdrop() {
  if (!state.wallet) {
    openWalletModal();
    showToast('Connect a wallet first');
    return;
  }
  const btn = document.getElementById('airdropDevnetBtn');
  btn.disabled = true;
  btn.textContent = 'Requesting...';
  try {
    const web3 = await loadSolanaWeb3();
    const conn = new web3.Connection(DEVNET_RPC, 'confirmed');
    const latest = await conn.getLatestBlockhash('confirmed');
    const sig = await conn.requestAirdrop(new web3.PublicKey(state.wallet.pubkey), 0.05 * web3.LAMPORTS_PER_SOL);
    await confirmSignatureBounded(conn, sig, latest);
    showToast('Received free Devnet test fee (0.05 SOL)!');
  } catch (err) {
    showError(`Test faucet busy (${err.message}). Get free test SOL at https://faucet.solana.com`);
  } finally {
    btn.disabled = false;
    btn.textContent = '+ Test SOL';
  }
}

function flushPendingAmountInput() {
  const amtEl = document.getElementById('amountInput');
  if (!amtEl) return;
  const v = Number(amtEl.value);
  if (!Number.isFinite(v) || v < 1) {
    amtEl.value = state.amount;
    amtEl.parentElement?.classList.remove('is-invalid');
  } else {
    state.amount = Number(Math.min(10_000_000, v).toFixed(2));
    amtEl.value = state.amount;
    amtEl.parentElement?.classList.remove('is-invalid');
  }
}

async function signDevnetMemoReceipt() {
  flushPendingAmountInput();
  if (!state.data) return;
  if (!state.wallet) {
    openWalletModal();
    showToast('Connect a free Solana wallet to save your test receipt');
    return;
  }
  showError('');
  const btn = document.getElementById('freePrimaryBtn');
  btn.disabled = true;
  btn.textContent = 'Saving Receipt...';
  try {
    const web3 = await loadSolanaWeb3();
    const conn = new web3.Connection(DEVNET_RPC, 'confirmed');
    const payer = new web3.PublicKey(state.wallet.pubkey);
    const ix = new web3.TransactionInstruction({
      keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
      programId: new web3.PublicKey(MEMO_PROGRAM_ID),
      data: new TextEncoder().encode(state.data.proof.memoPayload)
    });
    const latest = await conn.getLatestBlockhash('confirmed');
    const tx = new web3.Transaction({ recentBlockhash: latest.blockhash, feePayer: payer }).add(ix);
    const serialized = new Uint8Array(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));

    const sig = await signAndSendDevnetTxBytes(serialized, latest);

    const box = document.getElementById('txResultBox');
    box.innerHTML = `
      <div class="pos" style="font-weight:700">✓ FREE TEST RECEIPT SAVED ON SOLANA DEVNET</div>
      <div style="margin-top:4px">Tx: ${escHtml(sig)}</div>
      <div style="margin-top:6px"><a href="https://solscan.io/tx/${encodeURIComponent(sig)}?cluster=devnet" target="_blank" rel="noopener noreferrer">Verify Receipt on Solscan ↗</a></div>`;
    box.hidden = false;
    showToast('Free test receipt saved on Solana!');
  } catch (err) {
    showError(`Test Receipt: ${err.message}`);
  } finally {
    btn.disabled = false;
    updateWalletUi();
  }
}

async function checkMainnetUsdcPreflight(pubkey, neededUsd) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`/api/wallet-balances?wallet=${encodeURIComponent(pubkey)}`, {
      signal: controller.signal
    });
    if (!res.ok) return { checked: false };
    const json = await res.json();
    const sol = Number(json?.solBalance || 0);
    const usdc = Number(json?.usdcBalance || 0);
    return { checked: true, sol, usdc, enoughUsdc: usdc >= neededUsd, enoughSol: sol >= 0.002 };
  } catch {
    return { checked: false };
  } finally {
    clearTimeout(timer);
  }
}

async function confirmMainnetSwapSignature(sig, lastValidBlockHeight) {
  try {
    const web3 = await loadSolanaWeb3();
    for (const rpcUrl of MAINNET_RPCS) {
      try {
        const conn = new web3.Connection(rpcUrl, 'confirmed');
        await confirmSignatureBounded(conn, sig, lastValidBlockHeight ? { lastValidBlockHeight } : null, 22_000);
        return { confirmed: true };
      } catch (err) {
        if (/Onchain execution failed|expired/i.test(err?.message || '')) {
          throw err;
        }
      }
    }
    return { confirmed: false };
  } catch (err) {
    if (/Onchain execution failed|expired/i.test(err?.message || '')) throw err;
    return { confirmed: false };
  }
}

async function executeWalletJupiterSwap() {
  flushPendingAmountInput();
  if (!state.data) return;
  if (!state.wallet) {
    openWalletModal();
    showToast('Connect your Solana wallet to swap USDC directly');
    return;
  }
  const asset = state.data.asset;
  const buyAmt = state.data.input.amountUsd;
  const btn = document.getElementById('walletSwapBtn');
  const box = document.getElementById('walletSwapStatus');
  if (!btn || !box) return;

  btn.disabled = true;
  btn.textContent = 'Checking Wallet Balance...';
  box.hidden = true;

  try {
    const pre = await checkMainnetUsdcPreflight(state.wallet.pubkey, buyAmt);
    if (pre.checked && (!pre.enoughUsdc || !pre.enoughSol)) {
      const missing = [];
      if (!pre.enoughUsdc) missing.push(`${fmtUsd(buyAmt)} USDC (have ${fmtUsd(pre.usdc)})`);
      if (!pre.enoughSol) missing.push(`~0.002 SOL fee (have ${pre.sol.toFixed(4)} SOL)`);
      box.innerHTML = `<span class="warn">Insufficient Mainnet balance: need ${escHtml(missing.join(' + '))}. Use "Buy Directly on Jupiter ↗" to pay with any token, or test free with "Free Test Receipt ($0)".</span>`;
      box.hidden = false;
      return;
    }

    btn.textContent = `Building ${asset.symbol} Swap...`;
    const res = await fetch('/api/jupiter-swap', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        outputMint: asset.mint,
        amountUsd: buyAmt,
        userPublicKey: state.wallet.pubkey,
        slippageBps: 50
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Swap build failed');

    const rawBytes = Uint8Array.from(atob(data.swapTransaction), (c) => c.charCodeAt(0));
    btn.textContent = `Approve in ${state.wallet.name}...`;
    let sig;

    if (state.wallet.kind === 'standard') {
      const sw = state.wallet.standardWallet;
      const acct = state.wallet.standardAccount;
      const signSend = sw.features['solana:signAndSendTransaction'];
      if (!signSend?.signAndSendTransaction) {
        throw new Error(`${sw.name} does not support direct signAndSendTransaction — use "Buy Directly on Jupiter ↗"`);
      }
      const [out] = await signSend.signAndSendTransaction({
        transaction: rawBytes,
        account: acct,
        chain: 'solana:mainnet'
      });
      sig = typeof out.signature === 'string' ? out.signature : encodeBase58(out.signature);
    } else {
      const web3 = await loadSolanaWeb3();
      const vtx = web3.VersionedTransaction.deserialize(rawBytes);
      const resp = await state.wallet.legacyProvider.signAndSendTransaction(vtx);
      sig = typeof resp === 'string' ? resp : resp.signature;
    }

    btn.textContent = 'Confirming on Solana Mainnet...';
    const conf = await confirmMainnetSwapSignature(sig, data.lastValidBlockHeight);
    const outTokens = formatAtomicBigInt(data.outAmount, asset.decimals, asset.decimals >= 8 ? 5 : 4);
    const statusVerb = conf.confirmed ? 'Swap confirmed' : 'Order submitted';
    box.innerHTML = `<span class="pos">✓ ${statusVerb}: ${fmtUsd(buyAmt)} USDC → ~${escHtml(outTokens)} ${escHtml(asset.symbol)} · <a href="https://solscan.io/tx/${encodeURIComponent(sig)}" target="_blank" rel="noopener noreferrer" style="text-decoration:underline">Solscan ↗</a></span>`;
    box.hidden = false;
    showToast(`Bought ${asset.symbol} on Solana!`);
    fetchConnectedWalletBalances(asset.mint);
  } catch (err) {
    box.innerHTML = `<span class="neg">${escHtml(err.message)}</span>`;
    box.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = `Swap ${fmtUsd(buyAmt, buyAmt % 1 ? 2 : 0)} USDC → ${asset.symbol} in Wallet`;
  }
}

// Built-In Interactive Solana Blink Preview & Live Action Executor
async function executeBlinkPostAction(actionHref, btnEl) {
  if (!state.wallet) {
    document.getElementById('blink-modal').hidden = true;
    openWalletModal();
    showToast('Connect your wallet first to execute this Blink action');
    return;
  }
  const statusEl = document.getElementById('blinkTxStatus');
  const prevLabel = btnEl.textContent;
  btnEl.disabled = true;
  btnEl.textContent = 'Signing...';
  statusEl.hidden = true;
  try {
    const res = await fetch(actionHref, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ account: state.wallet.pubkey })
    });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.message || `HTTP ${res.status}`);

    const txBytes = Uint8Array.from(atob(payload.transaction), (c) => c.charCodeAt(0));
    const sig = await signAndSendDevnetTxBytes(txBytes);

    statusEl.innerHTML = `
      <div class="pos" style="font-weight:700">✓ BLINK ACTION EXECUTED ON SOLANA DEVNET</div>
      <div style="margin-top:4px">${escHtml(payload.message || '')}</div>
      <div style="margin-top:5px"><a href="https://solscan.io/tx/${encodeURIComponent(sig)}?cluster=devnet" target="_blank" rel="noopener noreferrer" style="text-decoration:underline">Verify Blink Tx on Solscan ↗</a></div>`;
    statusEl.hidden = false;
    showToast('Blink receipt signed on Solana!');
  } catch (err) {
    statusEl.innerHTML = `<span class="neg">Blink Error: ${escHtml(err.message)}</span>`;
    statusEl.hidden = false;
  } finally {
    btnEl.disabled = false;
    btnEl.textContent = prevLabel;
  }
}

let blinkAbort = null;
async function loadAndRenderBlinkWidget(actionEndpointUrl) {
  if (blinkAbort) blinkAbort.abort();
  blinkAbort = new AbortController();
  const signal = blinkAbort.signal;

  const host = document.getElementById('blinkWidgetHost');
  const statusEl = document.getElementById('blinkTxStatus');
  statusEl.hidden = true;
  host.innerHTML = '<div class="mono muted tiny">Loading live Solana Action card...</div>';

  try {
    const res = await fetch(actionEndpointUrl, { signal });
    const meta = await res.json();
    if (!res.ok) throw new Error(meta.message || `HTTP ${res.status}`);

    const actions = Array.isArray(meta.links?.actions) ? meta.links.actions : [];
    const quickButtons = actions.filter((a) => !a.parameters || a.parameters.length === 0);
    const paramAction = actions.find((a) => Array.isArray(a.parameters) && a.parameters.length > 0);
    const imgSrc = safeImgUrl(`${meta.icon}${meta.icon.includes('?') ? '&' : '?'}t=${Date.now()}`);

    host.innerHTML = `
      ${imgSrc ? `<img class="blink-card-img" src="${escHtml(imgSrc)}" alt="Solana Blink Card" />` : ''}
      <div class="blink-domain-row mono">
        <span>${escHtml(window.location.host)} · Solana Action v2.1</span>
        <span class="pos">● VERIFIED</span>
      </div>
      <h3 class="blink-title">${escHtml(meta.title)}</h3>
      <p class="blink-desc">${escHtml(meta.description)}</p>
      <button class="btn btn-mint btn-full" id="blinkPrimaryExecBtn" type="button" style="margin-top:4px">${escHtml(meta.label)} (Free Test)</button>
      <div class="blink-btn-grid">
        ${quickButtons
          .map(
            (b, i) =>
              `<button class="btn btn-xs" data-blink-quick="${i}" type="button">${escHtml(b.label)}</button>`
          )
          .join('')}
      </div>
      ${
        paramAction
          ? `<div class="blink-custom-row">
              <input id="blinkCustomInput" type="number" min="1" max="10000000" placeholder="${escHtml(paramAction.parameters[0]?.label || 'Enter USD amount')}" />
              <button class="btn btn-xs btn-primary" id="blinkCustomSubmitBtn" type="button">${escHtml(paramAction.label)}</button>
            </div>`
          : ''
      }
    `;

    document.getElementById('blinkPrimaryExecBtn')?.addEventListener('click', (e) => {
      executeBlinkPostAction(actionEndpointUrl, e.currentTarget);
    });

    host.querySelectorAll('[data-blink-quick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chosen = quickButtons[Number(btn.dataset.blinkQuick)];
        if (chosen?.href) loadAndRenderBlinkWidget(chosen.href);
      });
    });

    if (paramAction) {
      document.getElementById('blinkCustomSubmitBtn')?.addEventListener('click', (e) => {
        const val = Number(document.getElementById('blinkCustomInput')?.value);
        if (!Number.isFinite(val) || val < 1) {
          showToast('Enter a valid USD amount ($1+)');
          return;
        }
        const resolvedHref = paramAction.href.replace('{amount}', encodeURIComponent(String(val)));
        executeBlinkPostAction(resolvedHref, e.currentTarget);
      });
    }
  } catch (err) {
    if (err?.name === 'AbortError') return;
    host.innerHTML = `<div class="neg mono tiny">Failed to load Blink metadata: ${escHtml(err.message)}</div>`;
  }
}

function openBlinkModal() {
  flushPendingAmountInput();
  const modal = document.getElementById('blink-modal');
  const dialLink = document.getElementById('blinkDialExternalLink');
  const localHint = document.getElementById('blinkLocalHint');
  const actionUrl = buildActionApiUrl();

  if (isLocalOrigin()) {
    dialLink.hidden = true;
    localHint.textContent = 'Live local Blink simulator active (deploy to Vercel HTTPS for external dial.to unfurling).';
  } else {
    dialLink.href = `https://dial.to/?action=solana-action:${encodeURIComponent(actionUrl)}`;
    dialLink.hidden = false;
    localHint.textContent = 'Public HTTPS detected — ready for X & dial.to.';
  }

  modal.hidden = false;
  loadAndRenderBlinkWidget(actionUrl);
}

// Share Card PNG Export
function renderPngBlob() {
  return fetch(buildCardUrl())
    .then((r) => r.text())
    .then(
      (svgText) =>
        new Promise((resolve, reject) => {
          const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = 1200;
            canvas.height = 630;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#07080a';
            ctx.fillRect(0, 0, 1200, 630);
            ctx.drawImage(img, 0, 0, 1200, 630);
            URL.revokeObjectURL(url);
            canvas.toBlob((png) => (png ? resolve(png) : reject(new Error('PNG export failed'))), 'image/png');
          };
          img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('SVG load failed'));
          };
          img.src = url;
        })
    );
}

async function downloadPng() {
  const png = await renderPngBlob();
  const url = URL.createObjectURL(png);
  const a = document.createElement('a');
  a.download = `instead-${state.profile}-${state.asset}-${state.amount}.png`;
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Downloaded ${a.download}`);
}

function openShareModal() {
  flushPendingAmountInput();
  if (!state.data) return;
  document.getElementById('modal-img').src = buildCardUrl();
  document.getElementById('modal-title').textContent =
    `${state.data.input.itemLabel} vs. ${state.data.asset.symbol} · ${fmtUsd(state.data.solanaColumn.projectedValueUsd, 2)}`;
  const copyBtn = document.getElementById('modal-copy-png');
  copyBtn.textContent = '1. Copy PNG Image';
  document.getElementById('card-modal').hidden = false;

  if (navigator.clipboard && window.ClipboardItem) {
    navigator.clipboard
      .write([new ClipboardItem({ 'image/png': renderPngBlob() })])
      .then(() => {
        copyBtn.textContent = '✓ PNG Copied — Paste in X!';
        showToast('PNG copied! Click "2. Open X Composer" and press Ctrl+V');
      })
      .catch(() => {});
  }
}

// Pre-Swap Token Check (Builder Kit 4-Card Layout)
let preswapAbort = null;

function render7dSparklineSvg(spark) {
  const host = document.getElementById('psSparklineHost');
  if (!host) return;
  if (!spark || !Array.isArray(spark.prices) || spark.prices.length < 2) {
    host.innerHTML = '<div class="mono muted tiny">7-day pool chart unavailable</div>';
    return;
  }
  const prices = spark.prices;
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const span = Math.max(1e-9, maxP - minP);
  const W = 240;
  const H = 88;
  const padY = 8;

  const pts = prices.map((p, i) => {
    const x = (i / (prices.length - 1)) * W;
    const y = padY + (1 - (p - minP) / span) * (H - padY * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const isPos = spark.change7dPct >= 0;
  const stroke = isPos ? '#22c55e' : '#ef4444';
  const fill = isPos ? 'rgba(34,197,94,0.14)' : 'rgba(239,68,68,0.14)';
  const area = `M 0,${H} L ${pts.join(' L ')} L ${W},${H} Z`;

  host.innerHTML = `
  <svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="7-day price sparkline">
    <path d="${area}" fill="${fill}"/>
    <polyline points="${pts.join(' ')}" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

async function runPreSwapCheck(mint) {
  const clean = String(mint || '').trim();
  if (!clean) return;
  if (preswapAbort) preswapAbort.abort();
  preswapAbort = new AbortController();
  const signal = preswapAbort.signal;

  const errBox = document.getElementById('preswapErrorBox');
  const badge = document.getElementById('preswapVerdictBadge');
  const input = document.getElementById('preswapMintInput');
  if (input) input.value = clean;
  if (errBox) errBox.hidden = true;
  if (badge) {
    badge.textContent = 'LOADING...';
    badge.className = 'bk-gt-badge mono';
  }

  document.querySelectorAll('[data-quick-mint]').forEach((b) => {
    b.classList.toggle('active', b.dataset.quickMint === clean);
  });

  try {
    const res = await fetch(`/api/token-check?mint=${encodeURIComponent(clean)}`, { signal });
    const rawText = await res.text();
    let r;
    try {
      r = JSON.parse(rawText);
    } catch {
      throw new Error(`Server returned HTTP ${res.status}`);
    }
    if (!res.ok) throw new Error(r.error || `HTTP ${res.status}`);

    const icon = document.getElementById('preswapIcon');
    if (icon) {
      const safeIcon = safeImgUrl(r.imageUrl);
      if (safeIcon) {
        icon.src = safeIcon;
        icon.hidden = false;
      } else {
        icon.hidden = true;
      }
    }
    document.getElementById('preswapSymbol').textContent = r.symbol;
    document.getElementById('preswapCategory').textContent = r.categoryBadge;
    document.getElementById('preswapName').textContent = r.name;
    document.getElementById('preswapPrice').textContent = fmtUsd(r.priceUsd, r.priceUsd && r.priceUsd < 1 ? 5 : 2);

    const hasChg24 = r.change24hPct != null && Number.isFinite(Number(r.change24hPct));
    const chg24 = hasChg24 ? Number(r.change24hPct) : 0;
    const chg24El = document.getElementById('preswapChg24');
    chg24El.textContent = hasChg24 ? `${chg24 >= 0 ? '+' : ''}${chg24.toFixed(2)}%` : 'n/a';
    chg24El.className = `num mono ${!hasChg24 ? 'muted' : chg24 >= 0 ? 'pos' : 'neg'}`;

    document.getElementById('preswapLiqTop').textContent = fmtCompactUsd(r.liquidity.totalTopPoolsUsd);

    const flagTxt = r.flagsCount === 1 ? '1 flag' : `${r.flagsCount} flags`;
    const scoreTone = r.gtScore == null ? '' : r.gtScore >= 70 ? '' : r.gtScore >= 50 ? 'warn' : 'neg';
    if (badge) {
      badge.textContent = `GT ${r.gtScore ?? '—'} · ${flagTxt}`;
      badge.className = `bk-gt-badge mono ${scoreTone}`;
    }

    // Card 1: PRICE, LAST 7 DAYS
    render7dSparklineSvg(r.sparkline7d);
    const dec = r.priceUsd && r.priceUsd < 1 ? 5 : 2;
    document.getElementById('psLow7d').textContent = r.sparkline7d ? `Low ${fmtUsd(r.sparkline7d.low, dec)}` : 'Low —';
    document.getElementById('psHigh7d').textContent = r.sparkline7d ? `High ${fmtUsd(r.sparkline7d.high, dec)}` : 'High —';
    const chg7El = document.getElementById('psChg7d');
    if (r.sparkline7d) {
      const c7 = r.sparkline7d.change7dPct;
      chg7El.textContent = `${c7 >= 0 ? '+' : ''}${c7.toFixed(2)}% over 7 days`;
      chg7El.className = c7 >= 0 ? 'pos' : 'neg';
    } else {
      chg7El.textContent = '—';
      chg7El.className = 'muted';
    }

    // Card 2: SAFETY CHECKS
    const gtPill = document.getElementById('psGtScorePill');
    gtPill.textContent = r.gtScore != null ? `${r.gtScore} / 100` : 'n/a';
    gtPill.className = `bk-gt-pill mono ${scoreTone}`;

    const mintEl = document.getElementById('psMintAuth');
    mintEl.textContent = r.authority.mintAuthLabel;
    mintEl.className = `mono ${r.authority.mintAuthority ? (r.isKnownRegulatedRwa ? 'muted' : 'warn') : 'pos'}`;

    const freezeEl = document.getElementById('psFreezeAuth');
    freezeEl.textContent = r.authority.freezeAuthLabel;
    freezeEl.className = `mono ${r.authority.freezeAuthority ? (r.isKnownRegulatedRwa ? 'muted' : 'warn') : 'pos'}`;

    const top10El = document.getElementById('psTop10');
    top10El.textContent = r.holders.top10Pct != null ? `${r.holders.top10Pct.toFixed(1)}%` : 'n/a';
    top10El.className = `mono ${r.holders.top10Pct != null && r.holders.top10Pct >= 50 ? 'neg' : 'pos'}`;

    document.getElementById('psHoldersCount').textContent = fmtCompactCount(r.holders.count);
    const hpEl = document.getElementById('psHoneypot');
    hpEl.textContent = r.authority.honeypotLabel;
    hpEl.className = `mono ${r.authority.isHoneypot ? 'neg' : 'muted'}`;

    // Card 3: RECENT TRADES & SELL PRESSURE
    document.getElementById('psBuyPct').textContent = `${r.sellPressure.buyPct}%`;
    document.getElementById('psSellPct').textContent = `${r.sellPressure.sellPct}%`;
    document.getElementById('psBuySellCount').textContent = `${r.sellPressure.buyCount} / ${r.sellPressure.sellCount}`;
    document.getElementById('psBuyVol').textContent = fmtCompactUsd(r.sellPressure.buyVolUsd);
    document.getElementById('psSellVol').textContent = fmtCompactUsd(r.sellPressure.sellVolUsd);
    document.getElementById('psPoolAge').textContent = r.poolAge.label;
    document.getElementById('psBuyBar').style.width = `${r.sellPressure.buyPct}%`;
    document.getElementById('psSellBar').style.width = `${r.sellPressure.sellPct}%`;

    // Card 4: MARKET & LINKS
    state.lastCheckedReport = r;
    document.getElementById('psLiquidityVal').textContent = fmtCompactUsd(r.liquidity.totalTopPoolsUsd);
    document.getElementById('psVol24h').textContent = fmtCompactUsd(r.liquidity.volume24hUsd);
    document.getElementById('psIssuerNote').textContent = r.issuerNote;
    const solLink = document.getElementById('psSolscanLink');
    if (solLink) solLink.href = r.solscanUrl;
    document.getElementById('psGeckoLink').href = r.geckoTerminalUrl;
    const cgLink = document.getElementById('psCgLink');
    if (r.coingeckoUrl) {
      cgLink.href = r.coingeckoUrl;
      cgLink.hidden = false;
    } else {
      cgLink.hidden = true;
    }

    const jupLink = document.getElementById('directJupLink');
    if (jupLink) {
      jupLink.href = r.jupiterBuyUrl;
      jupLink.textContent = `Buy ${r.symbol} Directly on Jupiter ↗`;
    }
  } catch (err) {
    if (err?.name === 'AbortError') return;
    if (errBox) {
      errBox.textContent = err.message;
      errBox.hidden = false;
    }
    if (badge) {
      badge.textContent = 'CHECK FAILED';
      badge.className = 'bk-gt-badge mono neg';
    }
  }
}

// Event Listeners
document.querySelectorAll('[data-profile]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const pid = btn.dataset.profile;
    const prof = PROFILES[pid];
    if (!prof) return;
    state.profile = pid;
    state.item = prof.items[0].id;
    state.amount = prof.items[0].amount;
    state.freq = prof.items[0].freq;
    state.asset = prof.defaultAsset;
    syncControls();
    runComparison();
  });
});

let inputDebounce = null;
document.getElementById('amountInput')?.addEventListener('input', (e) => {
  const v = Number(e.target.value);
  if (!Number.isFinite(v) || v < 1) {
    e.target.parentElement?.classList.add('is-invalid');
    return;
  }
  e.target.parentElement?.classList.remove('is-invalid');
  state.amount = Number(Math.min(10_000_000, v).toFixed(2));
  state.item = 'custom';
  renderPresets();
  if (inputDebounce) clearTimeout(inputDebounce);
  inputDebounce = setTimeout(runComparison, 300);
});

document.getElementById('amountInput')?.addEventListener('blur', () => {
  flushPendingAmountInput();
});

document.querySelectorAll('[data-freq]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.freq = btn.dataset.freq;
    syncControls();
    runComparison();
  });
});

document.querySelectorAll('[data-horizon]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.horizon = btn.dataset.horizon;
    syncControls();
    runComparison();
  });
});

document.querySelectorAll('[data-broker]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.broker = btn.dataset.broker;
    syncControls();
    runComparison();
  });
});

document.getElementById('preswapCheckBtn')?.addEventListener('click', () => {
  const val = document.getElementById('preswapMintInput')?.value;
  runPreSwapCheck(val);
});
document.getElementById('preswapMintInput')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    runPreSwapCheck(e.target.value);
  }
});
document.querySelectorAll('[data-quick-mint]').forEach((btn) => {
  btn.addEventListener('click', () => runPreSwapCheck(btn.dataset.quickMint));
});

document.getElementById('btn-open-blink')?.addEventListener('click', openBlinkModal);
document.getElementById('stepOpenBlinkBtn')?.addEventListener('click', openBlinkModal);
document.getElementById('blink-modal-close')?.addEventListener('click', () => {
  document.getElementById('blink-modal').hidden = true;
});
document.getElementById('blink-modal')?.addEventListener('click', (e) => {
  if (e.target.id === 'blink-modal') document.getElementById('blink-modal').hidden = true;
});
document.getElementById('blinkCopyActionBtn')?.addEventListener('click', () => {
  const linkToCopy = isLocalOrigin()
    ? window.location.href
    : `https://dial.to/?action=solana-action:${encodeURIComponent(buildActionApiUrl())}`;
  copyTextSafe(linkToCopy, 'Copied shareable Blink link!');
});

document.getElementById('btn-share-x')?.addEventListener('click', openShareModal);
document.getElementById('stepShareXBtn')?.addEventListener('click', openShareModal);
document.getElementById('thumbPreviewBtn')?.addEventListener('click', openShareModal);
document.getElementById('connectWalletBtn')?.addEventListener('click', openWalletModal);
document.getElementById('pfConnectBtn')?.addEventListener('click', openWalletModal);
document.getElementById('pfRefreshBtn')?.addEventListener('click', () => fetchConnectedWalletBalances());
document.getElementById('disconnectWalletBtn')?.addEventListener('click', disconnectWallet);
document.getElementById('walletAddrBtn')?.addEventListener('click', () => {
  if (!state.wallet) return;
  copyTextSafe(state.wallet.pubkey, 'Wallet address copied');
});
document.getElementById('freePrimaryBtn')?.addEventListener('click', signDevnetMemoReceipt);
document.getElementById('airdropDevnetBtn')?.addEventListener('click', requestDevnetAirdrop);
document.getElementById('walletSwapBtn')?.addEventListener('click', executeWalletJupiterSwap);

document.getElementById('wallet-modal-close')?.addEventListener('click', () => {
  document.getElementById('wallet-modal').hidden = true;
});
document.getElementById('wallet-modal')?.addEventListener('click', (e) => {
  if (e.target.id === 'wallet-modal') document.getElementById('wallet-modal').hidden = true;
});
document.getElementById('card-modal')?.addEventListener('click', (e) => {
  if (e.target.id === 'card-modal') document.getElementById('card-modal').hidden = true;
});
document.getElementById('modal-close')?.addEventListener('click', () => {
  document.getElementById('card-modal').hidden = true;
});
document.getElementById('modal-copy-png')?.addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': renderPngBlob() })]);
    btn.textContent = '✓ PNG Copied — Paste in X!';
    showToast('PNG copied! Paste into X Composer');
  } catch {
    downloadPng();
  }
});
document.getElementById('modal-download-png')?.addEventListener('click', downloadPng);
document.getElementById('modal-open-x')?.addEventListener('click', () => {
  if (!state.data) return;
  const d = state.data;
  const retSign = d.solanaColumn.returnPct >= 0 ? '+' : '';
  const adv = d.solanaColumn.solanaAdvantageUsd;
  const savLine = adv > 0 ? ` (saves +${fmtUsd(adv)} vs. traditional broker)` : '';
  const txt = `${d.input.itemLabel} (${fmtUsd(d.spendColumn.totalSpentUsd, 2)}) → $0 left if spent.\n\nOwned in ${d.asset.symbol} on @solana instead: ${fmtUsd(d.solanaColumn.projectedValueUsd, 2)} (${retSign}${d.solanaColumn.returnPct.toFixed(1)}%)${savLine} — 24/7 from $1.\n\nReal data powered by @coingecko_api · @superteam`;
  window.open(
    `https://twitter.com/intent/tweet?text=${encodeURIComponent(txt)}&url=${encodeURIComponent(window.location.href)}`,
    '_blank',
    'noopener,noreferrer'
  );
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    document.getElementById('card-modal').hidden = true;
    document.getElementById('wallet-modal').hidden = true;
    document.getElementById('blink-modal').hidden = true;
  }
});

updateWalletUi();
syncControls();
runComparison();
