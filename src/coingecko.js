'use strict';

const config = require('./config');

/**
 * CoinGecko Onchain API client (Solana only).
 *
 * Endpoints used (Pro API, header: x-cg-pro-api-key):
 *   GET /onchain/networks/solana/new_pools?include=base_token,quote_token
 *   GET /onchain/networks/solana/trending_pools?include=base_token,quote_token
 *
 * Documented response shape (JSON:API style):
 *   {
 *     data: [
 *       {
 *         id: "solana_<poolAddress>",
 *         type: "pool",
 *         attributes: {
 *           address: "<poolAddress>",
 *           name: "TOKEN / SOL",
 *           pool_created_at: "2026-12-01T00:00:00Z",
 *           base_token_price_usd: "0.00123",        // string!
 *           reserve_in_usd: "123456.78",            // string!
 *           volume_usd: { m5: "...", h1: "...", h24: "9876.5" },
 *           transactions: { h24: { buys: 10, sells: 4, ... }, ... }
 *         },
 *         relationships: {
 *           base_token: { data: { id: "solana_<mintAddress>", type: "token" } },
 *           quote_token: { data: { ... } }
 *         }
 *       }
 *     ],
 *     included: [
 *       { id: "solana_<mintAddress>", type: "token",
 *         attributes: { address, name, symbol, decimals } },
 *       ...
 *     ]
 *   }
 *
 * The Onchain API returns most numbers as strings, so every numeric field
 * goes through num(). Everything is parsed defensively: a malformed pool
 * is skipped, never fatal.
 */

function num(value) {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'number' ? value : parseFloat(value);
  return Number.isFinite(n) ? n : null;
}

async function apiGet(pathname) {
  const url = `${config.baseUrl}${pathname}`;
  const res = await fetch(url, {
    headers: {
      accept: 'application/json',
      'x-cg-pro-api-key': config.apiKey,
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`CoinGecko API ${res.status} for ${pathname}: ${body.slice(0, 200)}`);
  }
  return res.json();
}

/** Strip the "solana_" prefix the API puts on resource ids. */
function stripNetworkPrefix(id) {
  if (typeof id !== 'string') return null;
  return id.startsWith('solana_') ? id.slice('solana_'.length) : id;
}

/**
 * Convert one pool resource into our observation shape.
 * `tokenIndex` maps included token ids -> attributes for symbol/name lookup.
 */
function poolToObservation(pool, tokenIndex, ts) {
  try {
    const attrs = pool.attributes || {};
    const baseRel =
      pool.relationships && pool.relationships.base_token && pool.relationships.base_token.data;
    const mint = stripNetworkPrefix(baseRel && baseRel.id) || null;
    if (!mint) return null;

    const included = tokenIndex.get(baseRel.id) || {};
    // Fallback symbol: first half of the pool name ("TOKEN / SOL").
    const nameParts = typeof attrs.name === 'string' ? attrs.name.split('/') : [];
    const symbol = included.symbol || (nameParts[0] ? nameParts[0].trim() : 'UNKNOWN');
    const name = included.name || symbol;

    const tx = (attrs.transactions && attrs.transactions.h24) || {};
    const buys = num(tx.buys);
    const sells = num(tx.sells);
    const txns24h = buys !== null || sells !== null ? (buys || 0) + (sells || 0) : null;

    return {
      ts,
      address: mint,
      symbol,
      name,
      poolAddress: attrs.address || stripNetworkPrefix(pool.id),
      createdAt: attrs.pool_created_at || null,
      liquidityUsd: num(attrs.reserve_in_usd),
      volume24hUsd: num(attrs.volume_usd && attrs.volume_usd.h24),
      priceUsd: num(attrs.base_token_price_usd),
      txns24h,
    };
  } catch {
    return null;
  }
}

function parsePoolsResponse(json, ts) {
  const pools = json && Array.isArray(json.data) ? json.data : [];
  const tokenIndex = new Map();
  const included = json && Array.isArray(json.included) ? json.included : [];
  for (const item of included) {
    if (item && item.type === 'token' && item.id) {
      tokenIndex.set(item.id, item.attributes || {});
    }
  }
  const out = [];
  for (const pool of pools) {
    const obs = poolToObservation(pool, tokenIndex, ts);
    if (obs) out.push(obs);
  }
  return out;
}

/**
 * Re-observe pools we already track, via the multi-pool endpoint:
 *   GET /onchain/networks/solana/pools/multi/{addr1,addr2,...}
 *
 * This is what turns one-off sightings into a survival timeline. Without
 * it, each snapshot only discovers fresh pools (new + trending churn every
 * run) and most tokens end up with a single observation — no curve, no
 * survival story. Addresses are chunked (30 per call) and parsed with the
 * same JSON:API parser as the discovery endpoints. A chunk that fails is
 * skipped, never fatal: partial re-observation still beats none.
 */
const MULTI_CHUNK_SIZE = 30;

async function fetchTrackedPools(poolAddresses, ts) {
  const stamp = ts || new Date().toISOString();
  const addresses = [...new Set((poolAddresses || []).filter(Boolean))];
  const include = 'include=base_token,quote_token';
  const out = [];
  for (let i = 0; i < addresses.length; i += MULTI_CHUNK_SIZE) {
    const chunk = addresses.slice(i, i + MULTI_CHUNK_SIZE);
    try {
      const json = await apiGet(
        `/onchain/networks/${config.network}/pools/multi/${chunk.join(',')}?${include}`
      );
      out.push(...parsePoolsResponse(json, stamp));
    } catch (err) {
      console.error(`[re-observe] chunk ${i / MULTI_CHUNK_SIZE + 1} failed, skipped: ${err.message}`);
    }
  }
  return out;
}

/**
 * Fetch new + trending Solana pools and return one merged observation list.
 * Deduped by pool address (a pool can be both new and trending; the first
 * copy wins). One timestamp is stamped on the whole batch.
 */
async function fetchCurrentPools() {
  const ts = new Date().toISOString();
  const include = 'include=base_token,quote_token';
  const [newJson, trendingJson] = await Promise.all([
    apiGet(`/onchain/networks/${config.network}/new_pools?${include}&page=1`),
    apiGet(`/onchain/networks/${config.network}/trending_pools?${include}&page=1`),
  ]);
  const byPool = new Map();
  for (const obs of [...parsePoolsResponse(newJson, ts), ...parsePoolsResponse(trendingJson, ts)]) {
    const key = obs.poolAddress || obs.address;
    if (!byPool.has(key)) byPool.set(key, obs);
  }
  return [...byPool.values()];
}

module.exports = { fetchCurrentPools, fetchTrackedPools, parsePoolsResponse, poolToObservation };
