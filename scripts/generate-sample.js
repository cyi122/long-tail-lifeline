'use strict';

/**
 * Generates data/sample-snapshots.json — the fabricated demo dataset.
 *
 * Ten fictional Solana long-tail tokens with hand-designed lifecycles
 * (a steady grower, a rug pull, a boom-and-bust, slow bleeders, a late
 * bloomer...) observed every 8 hours from 2026-12-03 to 2026-12-08.
 * Deterministic: a seeded PRNG makes the output reproducible.
 *
 * Run: node scripts/generate-sample.js
 */

const fs = require('fs');
const path = require('path');

// --- seeded PRNG (mulberry32) ----------------------------------------------
function mulberry32(seed) {
  return function next() {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(20261203);
const noise = (spread) => 1 + (rand() * 2 - 1) * spread;

// --- fake Solana addresses (base58-looking, deterministic) ------------------
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function fakeAddress() {
  let out = '';
  for (let i = 0; i < 43; i++) out += B58[Math.floor(rand() * B58.length)];
  return out;
}

// --- timeline ----------------------------------------------------------------
const START = new Date('2026-12-03T09:00:00.000Z').getTime();
const STEP_MS = 8 * 3600 * 1000;
const SLICES = 16;
const sliceTs = (i) => new Date(START + i * STEP_MS).toISOString();

// --- token lifecycles ----------------------------------------------------------
// curve(n) = liquidity multiplier at the n-th observation since launch.
const TOKENS = [
  { symbol: 'MOONCAT', name: 'MoonCat', launch: 0, start: 42000, turnover: 0.9,
    curve: (n) => Math.pow(1.13, n) },                                    // steady grower → THRIVING
  { symbol: 'SSTK', name: 'SteadyStack', launch: 0, start: 260000, turnover: 0.35,
    curve: (n) => 1 + 0.05 * Math.sin(n * 1.3) - 0.006 * n },             // big & flat → THRIVING/STABLE
  { symbol: 'PUP', name: 'SolPup', launch: 1, start: 85000, turnover: 0.6,
    curve: (n) => Math.pow(0.955, n) },                                   // gentle decay → STABLE
  { symbol: 'WAGMI', name: 'Wagmi Inu', launch: 0, start: 120000, turnover: 1.1,
    curve: (n) => (1 + 0.35 * Math.sin(n * 2.1)) * Math.pow(0.93, n) },   // volatile fade → DYING
  { symbol: 'BLEED', name: 'BleedFi', launch: 2, start: 140000, turnover: 0.5,
    curve: (n) => Math.pow(0.87, n) },                                    // slow bleed → DYING
  { symbol: 'FROGZ', name: 'Frogz', launch: 1, start: 60000, turnover: 1.6,
    curve: (n) => (n <= 5 ? Math.pow(1.55, n) : Math.pow(1.55, 5) * Math.pow(0.55, n - 5)) }, // boom & bust → DEAD
  { symbol: 'RUG', name: 'RugRat', launch: 5, start: 190000, turnover: 2.2,
    curve: (n) => [1, 0.5, 0.0013][Math.min(n, 2)] },                     // rug pull → DEAD in ~16h
  { symbol: 'GHOST', name: 'GhostChain', launch: 3, start: 55000, turnover: 0.4,
    curve: (n) => Math.pow(0.72, n) },                                    // fades to dust → DEAD
  { symbol: 'COMET', name: 'CometCoin', launch: 11, start: 18000, turnover: 1.3,
    curve: (n) => Math.pow(1.28, n) },                                    // young & growing → THRIVING
  { symbol: 'FRESH', name: 'FreshMint', launch: 14, start: 26000, turnover: 0.8,
    curve: (n) => [1, 0.92][Math.min(n, 1)] },                           // newborn → STABLE
];

function buildSlices() {
  const state = TOKENS.map((t) => ({
    ...t,
    address: fakeAddress(),
    poolAddress: fakeAddress(),
    price: 0.0001 + rand() * 0.004,
    prevLiq: null,
  }));

  const slices = [];
  for (let i = 0; i < SLICES; i++) {
    const tokens = [];
    for (const t of state) {
      if (i < t.launch) continue;
      const n = i - t.launch;
      const liquidity = Math.max(0, Math.round(t.start * t.curve(n) * noise(0.05)));
      // Price loosely follows liquidity momentum.
      if (t.prevLiq !== null && t.prevLiq > 0 && liquidity > 0) {
        t.price *= Math.pow(liquidity / t.prevLiq, 0.6) * noise(0.08);
      }
      t.prevLiq = liquidity;
      const decay = t.symbol === 'RUG' || t.symbol === 'GHOST' ? Math.pow(0.8, n) : 1;
      const volume = Math.round(liquidity * t.turnover * decay * noise(0.25));
      const avgTrade = 45 + rand() * 80;
      tokens.push({
        address: t.address,
        symbol: t.symbol,
        name: t.name,
        poolAddress: t.poolAddress,
        createdAt: new Date(START + t.launch * STEP_MS - 17 * 60000).toISOString(),
        liquidityUsd: liquidity,
        volume24hUsd: volume,
        priceUsd: Math.round(t.price * 1e8) / 1e8,
        txns24h: liquidity > 0 ? Math.max(1, Math.round(volume / avgTrade)) : 0,
      });
    }
    slices.push({ ts: sliceTs(i), tokens });
  }
  return slices;
}

const out = {
  note:
    'Fabricated demo dataset for Long-Tail Lifeline (no real tokens). ' +
    'Ten fictional Solana long-tail tokens observed every 8h, 2026-12-03 → 2026-12-08. ' +
    'Regenerate with: node scripts/generate-sample.js',
  slices: buildSlices(),
};

const target = path.join(__dirname, '..', 'data', 'sample-snapshots.json');
fs.writeFileSync(target, JSON.stringify(out, null, 2) + '\n', 'utf8');
const total = out.slices.reduce((sum, s) => sum + s.tokens.length, 0);
console.log(`wrote ${target}: ${out.slices.length} slices, ${total} token observations`);
