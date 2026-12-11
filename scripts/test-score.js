'use strict';

/**
 * Offline test for cohort discipline in src/score.js (`npm test`).
 *
 * Synthetic observations only — no key, no network, and the live store is
 * never touched. Verifies the anti-survivorship-bias rules:
 *   1. A pool >7 days old at first sighting is an incumbent, excluded from
 *      the headline cohort even when it is THRIVING.
 *   2. A token sighted once is INSUFFICIENT DATA, never THRIVING.
 *   3. Peak liquidity < $500 is STILLBORN, not DEAD, and stays out of the
 *      death-rate denominator.
 *   4. An observed death (seen alive, later under $500) is judged even
 *      with only 2 observations.
 *   5. Cohort accounting is closed: judged + stillborn + insufficient
 *      = cohort tracked; death % uses the judged denominator.
 */

const { analyzeAll } = require('../src/score');

function assert(cond, msg) {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
}

function obs(address, symbol, ts, createdAt, liquidityUsd) {
  return {
    ts,
    address,
    symbol,
    name: symbol,
    poolAddress: `POOL_${address}`,
    createdAt,
    liquidityUsd,
    volume24hUsd: liquidityUsd * 0.5,
    priceUsd: 0.001,
    txns24h: 10,
  };
}

const T0 = '2026-12-08T00:00:00.000Z';
const T1 = '2026-12-09T00:00:00.000Z';
const T2 = '2026-12-10T00:00:00.000Z';
const NEWBORN = '2026-12-07T23:00:00.000Z'; // 1h old at first sighting
const VETERAN = '2025-01-01T00:00:00.000Z'; // ~2 years old at first sighting

const observations = [
  // Incumbent veteran, thriving — must not enter the cohort headline.
  obs('VET', 'VET', T0, VETERAN, 1000000),
  obs('VET', 'VET', T1, VETERAN, 1100000),
  obs('VET', 'VET', T2, VETERAN, 1200000),
  // Newborn sighted once — 100% retention by construction, unjudgeable.
  obs('ONCE', 'ONCE', T2, NEWBORN, 50000),
  // Stillborn: never reached $500.
  obs('STILL', 'STILL', T0, NEWBORN, 100),
  obs('STILL', 'STILL', T1, NEWBORN, 50),
  obs('STILL', 'STILL', T2, NEWBORN, 0),
  // Observed death with 2 observations — judged.
  obs('DIED', 'DIED', T0, NEWBORN, 20000),
  obs('DIED', 'DIED', T1, NEWBORN, 0),
  // Healthy judged newborn.
  obs('ALIVE', 'ALIVE', T0, NEWBORN, 10000),
  obs('ALIVE', 'ALIVE', T1, NEWBORN, 12000),
  obs('ALIVE', 'ALIVE', T2, NEWBORN, 11000),
];

const { tokens, stats } = analyzeAll(observations);
const by = Object.fromEntries(tokens.map((t) => [t.address, t]));

assert(by.VET.cohort === 'incumbent', `VET should be incumbent, got ${by.VET.cohort}`);
assert(by.VET.judged === false, 'incumbent must not be judged');
assert(by.ONCE.status === 'INSUFFICIENT DATA', `ONCE should be INSUFFICIENT DATA, got ${by.ONCE.status}`);
assert(by.ONCE.judged === false, 'single-sighting token must not be judged');
assert(by.STILL.status === 'STILLBORN', `STILL should be STILLBORN, got ${by.STILL.status}`);
assert(by.STILL.judged === false, 'stillborn must stay out of the denominator');
assert(by.DIED.status === 'DEAD', `DIED should be DEAD, got ${by.DIED.status}`);
assert(by.DIED.judged === true, 'observed death with 2 obs must be judged');
assert(by.ALIVE.judged === true, 'healthy 3-obs newborn must be judged');
assert(by.ALIVE.status === 'THRIVING' || by.ALIVE.status === 'STABLE', `ALIVE status ${by.ALIVE.status}`);

assert(stats.cohortTracked === 4, `cohort should be 4, got ${stats.cohortTracked}`);
assert(stats.incumbentCount === 1, `incumbents should be 1, got ${stats.incumbentCount}`);
assert(stats.cohortJudged === 2, `judged should be 2, got ${stats.cohortJudged}`);
assert(stats.cohortDead === 1, `cohort dead should be 1, got ${stats.cohortDead}`);
assert(stats.cohortDeathPct === 50, `death pct should be 50 (1/2 judged), got ${stats.cohortDeathPct}`);
assert(stats.stillbornCount === 1, `stillborn should be 1, got ${stats.stillbornCount}`);
assert(stats.insufficientCount === 1, `insufficient should be 1, got ${stats.insufficientCount}`);
assert(
  stats.cohortJudged + stats.stillbornCount + stats.insufficientCount === stats.cohortTracked,
  'cohort accounting must close'
);
assert(
  stats.biggestSurvivor && stats.biggestSurvivor.symbol === 'ALIVE',
  'biggest survivor must come from the judged cohort, not the incumbent'
);

console.log('[test] cohort discipline: PASS (incumbent excluded, 1-obs unjudged, stillborn separate, death rate on judged denominator)');
