'use strict';

/**
 * Offline test for cohort re-observation (`npm test`).
 *
 * Stubs global fetch with a canned CoinGecko Onchain JSON:API payload, so
 * no API key and no network are needed. Verifies:
 *   1. fetchTrackedPools hits the multi-pool endpoint, chunked at 30.
 *   2. String numbers in the response are parsed to real numbers.
 *   3. A failed chunk is skipped, not fatal.
 *
 * Run: npm test
 * Exit code 0 = pass, 1 = fail.
 */

const calls = [];
let failSecondChunk = false;

function poolResource(i) {
  return {
    id: `solana_POOL${i}`,
    type: 'pool',
    attributes: {
      address: `POOL${i}`,
      name: `TOK${i} / SOL`,
      pool_created_at: '2026-12-08T00:00:00Z',
      base_token_price_usd: '0.001',
      reserve_in_usd: `${1000 + Number(i)}`,
      volume_usd: { h24: '500' },
      transactions: { h24: { buys: 3, sells: 2 } },
    },
    relationships: { base_token: { data: { id: `solana_MINT${i}`, type: 'token' } } },
  };
}

function fixture(addresses) {
  const pools = addresses.map((a) => poolResource(a.replace('POOL', '')));
  const included = addresses.map((a) => ({
    id: `solana_MINT${a.replace('POOL', '')}`,
    type: 'token',
    attributes: { address: `MINT${a.replace('POOL', '')}`, name: `Token ${a}`, symbol: `TOK${a.replace('POOL', '')}` },
  }));
  return { data: pools, included };
}

global.fetch = async (url) => {
  calls.push(url);
  const chunkIndex = calls.length - 1;
  if (failSecondChunk && chunkIndex === 1) {
    return { ok: false, status: 429, text: async () => 'rate limited' };
  }
  const match = String(url).match(/pools\/multi\/([^?]+)/);
  const addresses = match ? match[1].split(',') : [];
  return { ok: true, json: async () => fixture(addresses) };
};

const { fetchTrackedPools } = require('../src/coingecko');

function assert(cond, msg) {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
}

async function main() {
  // 35 addresses -> 2 calls (30 + 5).
  const addrs = Array.from({ length: 35 }, (_, i) => `POOL${i}`);
  const obs = await fetchTrackedPools(addrs, '2026-12-09T00:00:00.000Z');
  assert(calls.length === 2, `expected 2 chunked calls, got ${calls.length}`);
  assert(calls[0].includes('/pools/multi/'), `first call should hit multi endpoint: ${calls[0]}`);
  assert(obs.length === 35, `expected 35 observations, got ${obs.length}`);
  assert(obs[0].symbol === 'TOK0', `symbol parsed, got ${obs[0].symbol}`);
  assert(obs[0].liquidityUsd === 1000, `string reserve parsed to number, got ${obs[0].liquidityUsd}`);
  assert(obs[0].txns24h === 5, `txns summed, got ${obs[0].txns24h}`);
  assert(obs.every((o) => o.ts === '2026-12-09T00:00:00.000Z'), 'timestamp stamped on batch');

  // A failed chunk is skipped, the good chunk still returns.
  calls.length = 0;
  failSecondChunk = true;
  const partial = await fetchTrackedPools(addrs, '2026-12-09T01:00:00.000Z');
  assert(partial.length === 30, `expected 30 observations after one chunk failed, got ${partial.length}`);

  console.log('[test] cohort re-observation: PASS (35 addrs -> 2 chunks, parse OK, failed chunk skipped)');
}

main().catch((err) => {
  console.error(`FAIL: ${err.message}`);
  process.exit(1);
});
