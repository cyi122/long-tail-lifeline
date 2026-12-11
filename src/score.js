'use strict';

/**
 * Survival scoring.
 *
 * Long-tail tokens usually die quietly: the pool still exists, the token
 * still has a price, but the liquidity is gone. So survival is measured
 * primarily by LIQUIDITY RETENTION — how much of the pool's peak liquidity
 * is still there — adjusted for how long the token has been alive, whether
 * anyone still trades it, and which way liquidity is trending.
 *
 * Survival Score (0-100), four components:
 *
 *   1. Retention  (40 pts)  latestLiquidity / peakLiquidity, as a %.
 *      A token that kept (or grew) its liquidity scores the full 40.
 *   2. Longevity  (20 pts)  age in hours, capped at 96h (4 days).
 *      Surviving longer is itself evidence of survival.
 *   3. Activity   (20 pts)  24h volume / liquidity ("turnover"), capped
 *      at a turnover of 1.5. A pool nobody trades is a zombie.
 *   4. Trend      (20 pts)  average liquidity of the last 3 observations
 *      vs the first 3, mapped from [-100% .. +100%] onto [0 .. 20].
 *      Rising liquidity earns the second half of the points.
 *
 * Status thresholds (retention = latest / peak liquidity):
 *   DEAD     latest liquidity < $500, or retention < 5% after 24h+ of life
 *   DYING    retention < 35%
 *   STABLE   retention 35-80%
 *   THRIVING retention > 80%, or liquidity grown >= 20% above first sighting
 *            while keeping at least half of peak liquidity
 *
 * Cohort discipline (anti survivorship-bias):
 *   The headline statistics describe the BIRTH COHORT only — pools that
 *   were <= 7 days old when first sighted. Older pools picked up from the
 *   trending list ("incumbents": Fartcoin, ZEC, ...) are already survivors
 *   by construction; counting them inflates the survival rate, so they are
 *   reported separately and never enter the headline numbers.
 *   Within the cohort, a token is only JUDGED when the data can support a
 *   verdict: peak liquidity >= $500 (below that it is STILLBORN — it never
 *   had a market to lose) and either >= 3 observations or an observed
 *   death (a pool seen alive and later seen under $500 is a fact, not an
 *   inference). Everything else is INSUFFICIENT DATA — in particular a
 *   token sighted once has 100% retention by construction and must not be
 *   labelled THRIVING.
 */

const DEAD_LIQUIDITY_USD = 500;
const COHORT_MAX_POOL_AGE_DAYS = 7;
const MIN_OBSERVATIONS_TO_JUDGE = 3;

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function avg(values) {
  if (!values.length) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function hoursBetween(a, b) {
  return (new Date(b).getTime() - new Date(a).getTime()) / 3600000;
}

function analyzeToken(address, observations) {
  const obs = [...observations].sort((a, b) => new Date(a.ts) - new Date(b.ts));
  const first = obs[0];
  const last = obs[obs.length - 1];

  const liqSeries = obs.map((o) => (typeof o.liquidityUsd === 'number' ? o.liquidityUsd : 0));
  const firstLiquidity = liqSeries[0];
  const latestLiquidity = liqSeries[liqSeries.length - 1];
  const peakLiquidity = Math.max(...liqSeries);
  const retentionPct = peakLiquidity > 0 ? (latestLiquidity / peakLiquidity) * 100 : 0;
  const dropPct = peakLiquidity > 0 ? ((peakLiquidity - latestLiquidity) / peakLiquidity) * 100 : 0;

  // Birth = pool creation time when the API gave us one, else first sighting.
  const birth = first.createdAt || first.ts;
  const ageHours = Math.max(0, hoursBetween(birth, last.ts));

  // --- status -------------------------------------------------------------
  let rawStatus;
  if (
    latestLiquidity < DEAD_LIQUIDITY_USD ||
    (retentionPct < 5 && ageHours >= 24)
  ) {
    rawStatus = 'DEAD';
  } else if (retentionPct > 80 || (latestLiquidity > firstLiquidity * 1.2 && retentionPct >= 50)) {
    rawStatus = 'THRIVING';
  } else if (retentionPct < 35) {
    rawStatus = 'DYING';
  } else {
    rawStatus = 'STABLE';
  }

  // --- cohort discipline ----------------------------------------------------
  // Pool age when we first sighted it decides cohort membership. Without a
  // creation time we cannot prove the pool is young, so it is treated as an
  // incumbent and kept out of the headline cohort.
  const poolAgeAtFirstSeenDays = first.createdAt
    ? Math.max(0, hoursBetween(first.createdAt, first.ts) / 24)
    : null;
  const cohort =
    poolAgeAtFirstSeenDays !== null && poolAgeAtFirstSeenDays <= COHORT_MAX_POOL_AGE_DAYS
      ? 'birth'
      : 'incumbent';
  const stillborn = peakLiquidity < DEAD_LIQUIDITY_USD;
  const judged =
    cohort === 'birth' &&
    !stillborn &&
    (obs.length >= MIN_OBSERVATIONS_TO_JUDGE || rawStatus === 'DEAD');

  let status = rawStatus;
  if (stillborn) {
    status = 'STILLBORN';
  } else if (obs.length < MIN_OBSERVATIONS_TO_JUDGE && rawStatus !== 'DEAD') {
    status = 'INSUFFICIENT DATA';
  }

  // --- survival time --------------------------------------------------------
  // For dead tokens: time from birth until liquidity first fell under the
  // death line (or, if it died by the retention rule, until last sighting).
  let deathTs = null;
  if (status === 'DEAD') {
    const deathObs = obs.find((o) => (o.liquidityUsd || 0) < DEAD_LIQUIDITY_USD);
    deathTs = deathObs ? deathObs.ts : last.ts;
  }
  const survivalHours = Math.max(0, hoursBetween(birth, deathTs || last.ts));

  // --- score components -----------------------------------------------------
  const retentionScore = (Math.min(retentionPct, 100) / 100) * 40;
  const longevityScore = (Math.min(ageHours, 96) / 96) * 20;

  const latestVolume = typeof last.volume24hUsd === 'number' ? last.volume24hUsd : 0;
  const turnover = latestLiquidity > 0 ? latestVolume / latestLiquidity : 0;
  const activityScore = Math.min(turnover / 1.5, 1) * 20;

  let trendScore = 10; // neutral for a single observation
  if (obs.length >= 2) {
    const head = avg(liqSeries.slice(0, 3));
    const tail = avg(liqSeries.slice(-3));
    const ratio = head > 0 ? (tail - head) / head : 0;
    const clamped = Math.max(-1, Math.min(1, ratio));
    trendScore = ((clamped + 1) / 2) * 20;
  }

  const score = Math.round(retentionScore + longevityScore + activityScore + trendScore);

  // --- volume trend (2nd half vs 1st half of observations) ------------------
  let volumeTrendRatio = null;
  if (obs.length >= 2) {
    const vols = obs.map((o) => (typeof o.volume24hUsd === 'number' ? o.volume24hUsd : 0));
    const mid = Math.floor(vols.length / 2);
    const firstHalf = avg(vols.slice(0, mid || 1));
    const secondHalf = avg(vols.slice(mid || 1));
    volumeTrendRatio = firstHalf > 0 ? secondHalf / firstHalf : null;
  }

  return {
    address,
    symbol: last.symbol || first.symbol || 'UNKNOWN',
    name: last.name || first.name || '',
    poolAddress: last.poolAddress || first.poolAddress || null,
    createdAt: first.createdAt || null,
    firstSeen: first.ts,
    lastSeen: last.ts,
    observations: obs.length,
    ageHours: Math.round(ageHours * 10) / 10,
    firstLiquidity: Math.round(firstLiquidity),
    peakLiquidity: Math.round(peakLiquidity),
    latestLiquidity: Math.round(latestLiquidity),
    retentionPct: Math.round(retentionPct * 10) / 10,
    dropPct: Math.round(dropPct * 10) / 10,
    latestVolume24h: Math.round(latestVolume),
    latestPriceUsd: typeof last.priceUsd === 'number' ? last.priceUsd : null,
    volumeTrendRatio: volumeTrendRatio === null ? null : Math.round(volumeTrendRatio * 100) / 100,
    score,
    status,
    rawStatus,
    cohort,
    poolAgeAtFirstSeenDays:
      poolAgeAtFirstSeenDays === null ? null : Math.round(poolAgeAtFirstSeenDays * 10) / 10,
    stillborn,
    judged,
    survivalHours: Math.round(survivalHours * 10) / 10,
    deathTs,
    liquiditySeries: liqSeries.map((v) => Math.round(v)),
  };
}

function analyzeAll(observations) {
  const byAddress = new Map();
  for (const obs of observations) {
    if (!obs || !obs.address) continue;
    if (!byAddress.has(obs.address)) byAddress.set(obs.address, []);
    byAddress.get(obs.address).push(obs);
  }
  const tokens = [...byAddress.entries()].map(([address, obs]) => analyzeToken(address, obs));
  tokens.sort((a, b) => b.score - a.score);

  // Headline statistics describe the birth cohort only (see header). The
  // denominator for the death rate is the JUDGED subset — stillborn pools
  // and tokens with too few observations are counted and reported, but
  // they neither inflate nor deflate the rate.
  const cohortTokens = tokens.filter((t) => t.cohort === 'birth');
  const incumbents = tokens.filter((t) => t.cohort === 'incumbent');
  const judged = cohortTokens.filter((t) => t.judged);
  const judgedDead = judged.filter((t) => t.status === 'DEAD');
  const judgedAlive = judged.filter((t) => t.status !== 'DEAD');
  const stillborn = cohortTokens.filter((t) => t.stillborn);
  const insufficient = cohortTokens.filter((t) => !t.judged && !t.stillborn);

  const biggestSurvivor = judgedAlive.length
    ? judgedAlive.reduce((best, t) => (t.latestLiquidity > best.latestLiquidity ? t : best), judgedAlive[0])
    : null;
  const collapses = judged.filter((t) => t.peakLiquidity > 0);
  const biggestCollapse = collapses.length
    ? collapses.reduce((best, t) => (t.dropPct > best.dropPct ? t : best), collapses[0])
    : null;

  const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);
  const stats = {
    tokensTracked: tokens.length,
    observations: observations.length,
    // Birth-cohort headline (the numbers the report leads with).
    cohortTracked: cohortTokens.length,
    cohortJudged: judged.length,
    cohortDead: judgedDead.length,
    cohortAlive: judgedAlive.length,
    cohortDeathPct: pct(judgedDead.length, judged.length),
    cohortAlivePct: pct(judgedAlive.length, judged.length),
    stillbornCount: stillborn.length,
    insufficientCount: insufficient.length,
    incumbentCount: incumbents.length,
    medianSurvivalHours: judged.length
      ? Math.round(median(judged.map((t) => t.survivalHours)) * 10) / 10
      : 0,
    medianTimeToDeathHours: judgedDead.length
      ? Math.round(median(judgedDead.map((t) => t.survivalHours)) * 10) / 10
      : null,
    biggestSurvivor: biggestSurvivor
      ? { symbol: biggestSurvivor.symbol, address: biggestSurvivor.address, latestLiquidity: biggestSurvivor.latestLiquidity, score: biggestSurvivor.score }
      : null,
    biggestCollapse: biggestCollapse
      ? { symbol: biggestCollapse.symbol, address: biggestCollapse.address, dropPct: biggestCollapse.dropPct, peakLiquidity: biggestCollapse.peakLiquidity, latestLiquidity: biggestCollapse.latestLiquidity }
      : null,
    // Kept for continuity with earlier reports; NOT the headline — these
    // mix incumbents and unjudged tokens and overstate survival.
    aliveCount: tokens.filter((t) => t.status !== 'DEAD' && t.status !== 'STILLBORN').length,
    deadCount: tokens.filter((t) => t.status === 'DEAD').length,
  };

  return { tokens, stats };
}

module.exports = {
  analyzeAll,
  analyzeToken,
  DEAD_LIQUIDITY_USD,
  COHORT_MAX_POOL_AGE_DAYS,
  MIN_OBSERVATIONS_TO_JUDGE,
};
