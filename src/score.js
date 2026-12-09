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
 */

const DEAD_LIQUIDITY_USD = 500;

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
  let status;
  if (
    latestLiquidity < DEAD_LIQUIDITY_USD ||
    (retentionPct < 5 && ageHours >= 24)
  ) {
    status = 'DEAD';
  } else if (retentionPct > 80 || (latestLiquidity > firstLiquidity * 1.2 && retentionPct >= 50)) {
    status = 'THRIVING';
  } else if (retentionPct < 35) {
    status = 'DYING';
  } else {
    status = 'STABLE';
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

  const alive = tokens.filter((t) => t.status !== 'DEAD');
  const biggestSurvivor = alive.length
    ? alive.reduce((best, t) => (t.latestLiquidity > best.latestLiquidity ? t : best), alive[0])
    : null;
  const collapses = tokens.filter((t) => t.peakLiquidity > 0);
  const biggestCollapse = collapses.length
    ? collapses.reduce((best, t) => (t.dropPct > best.dropPct ? t : best), collapses[0])
    : null;

  const stats = {
    tokensTracked: tokens.length,
    aliveCount: alive.length,
    deadCount: tokens.length - alive.length,
    alivePct: tokens.length ? Math.round((alive.length / tokens.length) * 1000) / 10 : 0,
    medianSurvivalHours: Math.round(median(tokens.map((t) => t.survivalHours)) * 10) / 10,
    biggestSurvivor: biggestSurvivor
      ? { symbol: biggestSurvivor.symbol, address: biggestSurvivor.address, latestLiquidity: biggestSurvivor.latestLiquidity, score: biggestSurvivor.score }
      : null,
    biggestCollapse: biggestCollapse
      ? { symbol: biggestCollapse.symbol, address: biggestCollapse.address, dropPct: biggestCollapse.dropPct, peakLiquidity: biggestCollapse.peakLiquidity, latestLiquidity: biggestCollapse.latestLiquidity }
      : null,
  };

  return { tokens, stats };
}

module.exports = { analyzeAll, analyzeToken, DEAD_LIQUIDITY_USD };
