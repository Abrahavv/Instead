import { ASSETS } from '../lib/catalog.mjs';

const DAY_MS = 86_400_000;
const BASE_TS = Date.UTC(2026, 11, 13);

const SPOT_PRICES = {
  'gold-xstock': { usd: 342.4, usd_24h_change: 0.42 },
  'nvidia-xstock': { usd: 125.1, usd_24h_change: 1.85 },
  'apple-xstock': { usd: 340.6, usd_24h_change: -0.12 },
  'alphabet-xstock': { usd: 289.5, usd_24h_change: 0.64 },
  bitcoin: { usd: 98500.0, usd_24h_change: 2.15 }
};

function buildDailyPrices(refId, days) {
  const endPx = SPOT_PRICES[refId]?.usd || 100;
  // xStocks launched ~535 days ago; bitcoin has full 5y history
  const maxAvailDays = refId === 'bitcoin' ? days : Math.min(days, 535);
  const out = [];
  for (let i = maxAvailDays; i >= 0; i--) {
    const ts = BASE_TS - i * DAY_MS;
    const progress = (maxAvailDays - i) / Math.max(1, maxAvailDays);
    const px = Number((endPx * (0.78 + 0.22 * progress)).toFixed(4));
    out.push([ts, px]);
  }
  return out;
}

export function resolveOfflineCoinGeckoFixture(apiPath) {
  if (apiPath.startsWith('/simple/price')) {
    return SPOT_PRICES;
  }

  if (apiPath.startsWith('/onchain/networks/solana/tokens/multi/')) {
    const included = ASSETS.map((a, idx) => ({
      id: `solana_pool_${a.id}`,
      type: 'pool',
      attributes: {
        name: `${a.symbol} / USDC`,
        address: `PoolAddr${idx}1111111111111111111111111111111`,
        reserve_in_usd: a.id === 'NVDAx' ? '2375000' : '620000',
        volume_usd: { h24: '540000' },
        price_change_percentage: { h24: String(SPOT_PRICES[a.refId]?.usd_24h_change ?? 0.2) }
      }
    }));
    const data = ASSETS.map((a) => {
      const sp = SPOT_PRICES[a.refId]?.usd || 100;
      return {
        id: `solana_${a.mint}`,
        type: 'token',
        attributes: {
          address: a.mint,
          symbol: a.symbol,
          name: a.name,
          coingecko_coin_id: a.cgId,
          image_url: a.fallbackIcon,
          price_usd: String(Number((sp * 1.0015).toFixed(4))),
          total_reserve_in_usd: a.id === 'NVDAx' ? '4048000' : '950000',
          volume_usd: { h24: '540000' },
          fdv_usd: '25000000'
        },
        relationships: {
          top_pools: { data: [{ id: `solana_pool_${a.id}`, type: 'pool' }] }
        }
      };
    });
    return { data, included };
  }

  const histMatch = apiPath.match(/^\/coins\/([^/]+)\/market_chart\?.*days=(\d+)/);
  if (histMatch) {
    const refId = decodeURIComponent(histMatch[1]);
    const days = Number(histMatch[2] || 365);
    return { prices: buildDailyPrices(refId, days) };
  }

  // Unindexed System Program address (exact path segment) -> 404 / empty
  if (/\/tokens\/1{32}(\/|$)/.test(apiPath)) {
    return { data: {} };
  }

  // WSOL quote_token pool fixture
  const wsolMint = 'So11111111111111111111111111111111111111112';
  if (apiPath.includes(wsolMint)) {
    if (apiPath.endsWith('/info')) {
      return {
        data: {
          attributes: {
            symbol: 'SOL',
            name: 'Wrapped SOL',
            gt_score: 94,
            mint_authority: 'no',
            freeze_authority: 'no',
            is_honeypot: 'no',
            holders: { count: 1250000, distribution_percentage: { top_10: 18.4 } }
          }
        }
      };
    }
    if (apiPath.includes('/pools')) {
      return {
        data: [
          {
            id: 'solana_WsolQuotePool111111111111111111111111111111',
            attributes: {
              name: 'PAIR / SOL',
              address: 'WsolQuotePool111111111111111111111111111111',
              reserve_in_usd: '18500000',
              volume_usd: { h24: '9400000' },
              quote_token_price_usd: '142.50',
              base_token_price_usd: '0.0042',
              price_change_percentage: { h24: '-12.5' },
              pool_created_at: '2025-01-10T00:00:00Z'
            },
            relationships: {
              base_token: { data: { id: 'solana_OtherBaseMint11111111111111111111111' } },
              quote_token: { data: { id: `solana_${wsolMint}` } }
            }
          },
          {
            id: 'solana_WsolBasePool2222222222222222222222222222222',
            attributes: {
              name: 'SOL / USDC',
              address: 'WsolBasePool2222222222222222222222222222222',
              reserve_in_usd: '12000000',
              volume_usd: { h24: '6100000' },
              base_token_price_usd: '142.50',
              quote_token_price_usd: '1.00',
              price_change_percentage: { h24: '1.4' },
              pool_created_at: '2024-06-01T00:00:00Z'
            },
            relationships: {
              base_token: { data: { id: `solana_${wsolMint}` } },
              quote_token: { data: { id: 'solana_EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' } }
            }
          }
        ]
      };
    }
    if (apiPath.endsWith('/top_holders')) return { data: { attributes: { holders: [] } } };
    if (apiPath.endsWith('/trades')) {
      return {
        data: [
          {
            attributes: { kind: 'sell', volume_in_usd: '4200' },
            relationships: { pool: { data: { id: 'solana_WsolQuotePool111111111111111111111111111111' } } }
          },
          {
            attributes: { kind: 'buy', volume_in_usd: '1800' },
            relationships: { pool: { data: { id: 'solana_WsolBasePool2222222222222222222222222222222' } } }
          },
          {
            attributes: {
              kind: 'buy',
              volume_in_usd: '2000',
              from_token_address: wsolMint,
              to_token_address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
            }
          }
        ]
      };
    }
  }

  // OHLCV sparkline (42 candles)
  if (apiPath.includes('/ohlcv/hour')) {
    const isQuote = apiPath.includes('token=quote');
    const base = isQuote ? 142.5 : 340.6;
    const ohlcv_list = [];
    for (let i = 0; i < 42; i++) {
      const ts = Math.floor((BASE_TS - i * 4 * 3600_000) / 1000);
      const c = Number((base * (1 - i * 0.0008)).toFixed(4));
      ohlcv_list.push([ts, c, c * 1.004, c * 0.996, c, 12000]);
    }
    return { data: { attributes: { ohlcv_list } } };
  }

  // Catalog token Pre-Swap info / pools / holders / trades
  const cat = ASSETS.find((a) => apiPath.includes(a.mint));
  if (cat) {
    const sp = SPOT_PRICES[cat.refId]?.usd || 100;
    if (apiPath.endsWith('/info')) {
      return {
        data: {
          attributes: {
            symbol: cat.symbol,
            name: cat.name,
            image_url: cat.fallbackIcon,
            gt_score: 78,
            mint_authority: 'yes',
            freeze_authority: 'yes',
            is_honeypot: 'no',
            holders: { count: 55200, distribution_percentage: { top_10: 42.0 } }
          }
        }
      };
    }
    if (apiPath.includes('/pools')) {
      return {
        data: [
          {
            attributes: {
              name: `${cat.symbol} / USDC`,
              address: `PoolAddr_${cat.id}_1111111111111111111111111`,
              reserve_in_usd: cat.id === 'NVDAx' ? '4048000' : '950000',
              volume_usd: { h24: '540000' },
              base_token_price_usd: String(Number((sp * 1.0015).toFixed(4))),
              price_change_percentage: { h24: String(SPOT_PRICES[cat.refId]?.usd_24h_change ?? 0) },
              pool_created_at: '2025-06-27T00:00:00Z'
            },
            relationships: {
              base_token: { data: { id: `solana_${cat.mint}` } },
              quote_token: { data: { id: 'solana_EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' } }
            }
          }
        ]
      };
    }
    if (apiPath.endsWith('/top_holders')) return { data: { attributes: { holders: [] } } };
    if (apiPath.endsWith('/trades')) {
      return {
        data: [
          { attributes: { kind: 'buy', volume_in_usd: '6200' } },
          { attributes: { kind: 'sell', volume_in_usd: '4100' } }
        ]
      };
    }
  }

  return { data: {} };
}
