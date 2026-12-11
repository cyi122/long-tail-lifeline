'use strict';

/**
 * Offline tests for the daily brief (src/brief.js).
 * Synthetic observations only — no network, no API key.
 */

const assert = require('assert');
const { buildBrief } = require('../src/brief');

function obs(ts, address, symbol, liquidityUsd, createdAt) {
  return {
    ts,
    address,
    symbol,
    name: symbol,
    poolAddress: `pool-${address}`,
    createdAt,
    liquidityUsd,
    volume24hUsd: liquidityUsd / 2,
    priceUsd: 0.001,
    txns24h: 10,
  };
}

// Token A: born 12-08, healthy on 12-08/09, dead on 12-10.
// Token B: born 12-08, bleeds into DYING by 12-10.
// Token C: first sighted 12-10 (newborn, must not be judged).
const observations = [
  obs('2026-12-08T12:00:00Z', 'AAA', 'ALPHA', 20000, '2026-12-08T00:00:00Z'),
  obs('2026-12-09T12:00:00Z', 'AAA', 'ALPHA', 18000, '2026-12-08T00:00:00Z'),
  obs('2026-12-10T12:00:00Z', 'AAA', 'ALPHA', 100, '2026-12-08T00:00:00Z'),
  obs('2026-12-08T12:00:00Z', 'BBB', 'BRAVO', 30000, '2026-12-08T00:00:00Z'),
  obs('2026-12-09T12:00:00Z', 'BBB', 'BRAVO', 20000, '2026-12-08T00:00:00Z'),
  obs('2026-12-10T12:00:00Z', 'BBB', 'BRAVO', 6000, '2026-12-08T00:00:00Z'),
  obs('2026-12-10T12:00:00Z', 'CCC', 'CHARLIE', 50000, '2026-12-10T00:00:00Z'),
];

const day1 = buildBrief('2026-12-08', observations, null);
assert.ok(day1.markdown.includes('first snapshot day'), 'day 1 has no previous day');
assert.strictEqual(day1.newlyDead, 0, 'nothing dead on day 1');

const day3 = buildBrief('2026-12-10', observations, '2026-12-09');
assert.strictEqual(day3.newlyDead, 1, 'ALPHA newly dead on day 3');
assert.ok(day3.markdown.includes('[ALPHA](https://solscan.io/token/AAA)'), 'dead token linked');
assert.strictEqual(day3.dying, 1, 'BRAVO on dying watchlist');
assert.ok(day3.markdown.includes('[BRAVO](https://solscan.io/token/BBB)'), 'dying token linked');
assert.ok(day3.markdown.includes('First sighted today (1)'), 'CHARLIE counted as newborn');
assert.ok(!day3.markdown.includes('CHARLIE]'), 'newborn not judged in brief lists');
assert.ok(day3.markdown.includes('50% cohort death rate'), 'headline uses judged denominator');

// Idempotence: same inputs, byte-identical brief.
const again = buildBrief('2026-12-10', observations, '2026-12-09');
assert.strictEqual(again.markdown, day3.markdown, 'brief generation is deterministic');

console.log('[test-brief] all assertions passed');
