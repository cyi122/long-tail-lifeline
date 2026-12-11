'use strict';

const store = require('./store');
const { analyzeAll } = require('./score');

/**
 * The survival oracle: query layer over the longitudinal observation store.
 *
 * Both agent surfaces — the MCP stdio server (src/mcp.js) and the CLI
 * (src/check.js) — answer from here, so an agent asking "is this token
 * dying?" gets exactly the verdict the published report shows, grounded in
 * the same multi-day timeline. The store is re-read on every query, so a
 * fresh `npm run snapshot` is visible without restarting anything.
 *
 * Answers are deliberately honest about coverage: a token outside the
 * tracked cohort returns found=false rather than a made-up score, and a
 * token with too few observations returns INSUFFICIENT DATA with a
 * provisional score instead of a confident verdict.
 */

function loadAnalysis() {
  const observations = store.loadObservations();
  const { tokens, stats } = analyzeAll(observations);
  const dataAsOf = observations.length
    ? observations.reduce((max, o) => (o.ts > max ? o.ts : max), observations[0].ts)
    : null;
  return { tokens, stats, dataAsOf };
}

function findToken(tokens, query) {
  const q = String(query || '').trim();
  if (!q) return { token: null, matches: [] };
  const byAddress = tokens.find((t) => t.address === q || t.poolAddress === q);
  if (byAddress) return { token: byAddress, matches: [byAddress] };
  const bySymbol = tokens.filter((t) => t.symbol.toLowerCase() === q.toLowerCase());
  if (bySymbol.length === 1) return { token: bySymbol[0], matches: bySymbol };
  return { token: null, matches: bySymbol };
}

function verdictSentence(t) {
  if (t.status === 'DEAD') {
    return `${t.symbol} is DEAD: liquidity fell from a $${t.peakLiquidity.toLocaleString('en-US')} peak to $${t.latestLiquidity.toLocaleString('en-US')} (${t.retentionPct}% retention) over ${t.observations} observations. The pool may still show a price, but there is effectively no exit.`;
  }
  if (t.status === 'STILLBORN') {
    return `${t.symbol} is STILLBORN: peak liquidity was only $${t.peakLiquidity.toLocaleString('en-US')}, under the $500 line — it never had a real market.`;
  }
  if (t.status === 'INSUFFICIENT DATA') {
    return `${t.symbol} cannot be judged yet: only ${t.observations} observation(s) so far. Latest liquidity $${t.latestLiquidity.toLocaleString('en-US')}. Ask again after more snapshots — a single sighting has 100% retention by construction and proves nothing.`;
  }
  if (t.status === 'DYING') {
    return `${t.symbol} is DYING: only ${t.retentionPct}% of peak liquidity remains ($${t.latestLiquidity.toLocaleString('en-US')} of $${t.peakLiquidity.toLocaleString('en-US')}), survival score ${t.score}/100 across ${t.observations} observations.`;
  }
  return `${t.symbol} is ${t.status}: ${t.retentionPct}% of peak liquidity retained ($${t.latestLiquidity.toLocaleString('en-US')} of $${t.peakLiquidity.toLocaleString('en-US')}), survival score ${t.score}/100 across ${t.observations} observations.`;
}

function tokenView(t, dataAsOf) {
  return {
    found: true,
    symbol: t.symbol,
    name: t.name,
    mint: t.address,
    pool: t.poolAddress,
    cohort: t.cohort,
    status: t.status,
    judged: t.judged,
    score: t.score,
    scoreProvisional: !t.judged,
    retentionPct: t.retentionPct,
    peakLiquidityUsd: t.peakLiquidity,
    latestLiquidityUsd: t.latestLiquidity,
    latestVolume24hUsd: t.latestVolume24h,
    observations: t.observations,
    ageHours: t.ageHours,
    firstSeen: t.firstSeen,
    lastSeen: t.lastSeen,
    liquiditySeriesUsd: t.liquiditySeries,
    solscan: `https://solscan.io/token/${t.address}`,
    verdict: verdictSentence(t),
    dataAsOf,
    attribution: 'Data by CoinGecko API (Onchain, Solana)',
  };
}

/** survival_check(mintOrSymbol) — the oracle's main question. */
function survivalCheck(query) {
  const { tokens, stats, dataAsOf } = loadAnalysis();
  const { token, matches } = findToken(tokens, query);
  if (!token) {
    return {
      found: false,
      query: String(query || ''),
      matches: matches.map((t) => ({ symbol: t.symbol, mint: t.address, status: t.status })),
      verdict:
        matches.length > 1
          ? `Multiple tracked tokens share that symbol — re-ask with the mint address.`
          : `Not in the tracked cohort (${stats.cohortTracked} birth-cohort + ${stats.incumbentCount} incumbent pools, ${stats.observations} observations). The oracle only answers from its own longitudinal data and will not invent a score for a token it has not been watching.`,
      dataAsOf,
      attribution: 'Data by CoinGecko API (Onchain, Solana)',
    };
  }
  return tokenView(token, dataAsOf);
}

/** graveyard(limit) — judged birth-cohort tokens confirmed dead. */
function graveyard(limit = 20) {
  const { tokens, stats, dataAsOf } = loadAnalysis();
  const dead = tokens
    .filter((t) => t.judged && t.status === 'DEAD')
    .sort((a, b) => b.peakLiquidity - a.peakLiquidity)
    .slice(0, Math.max(1, Math.min(100, limit || 20)));
  return {
    cohortDeathPct: stats.cohortDeathPct,
    cohortDead: stats.cohortDead,
    cohortJudged: stats.cohortJudged,
    medianTimeToDeathHours: stats.medianTimeToDeathHours,
    dead: dead.map((t) => ({
      symbol: t.symbol,
      mint: t.address,
      peakLiquidityUsd: t.peakLiquidity,
      finalLiquidityUsd: t.latestLiquidity,
      collapsePct: t.dropPct,
      survivedHours: t.survivalHours,
      observations: t.observations,
      solscan: `https://solscan.io/token/${t.address}`,
    })),
    dataAsOf,
    attribution: 'Data by CoinGecko API (Onchain, Solana)',
  };
}

/** dying_watchlist() — judged cohort tokens bleeding out but not dead yet. */
function dyingWatchlist() {
  const { tokens, dataAsOf } = loadAnalysis();
  const watch = tokens
    .filter((t) => t.judged && t.status !== 'DEAD' && (t.status === 'DYING' || t.retentionPct < 50))
    .sort((a, b) => a.retentionPct - b.retentionPct)
    .slice(0, 20);
  return {
    watchlist: watch.map((t) => ({
      symbol: t.symbol,
      mint: t.address,
      status: t.status,
      score: t.score,
      retentionPct: t.retentionPct,
      peakLiquidityUsd: t.peakLiquidity,
      latestLiquidityUsd: t.latestLiquidity,
      observations: t.observations,
      solscan: `https://solscan.io/token/${t.address}`,
    })),
    dataAsOf,
    attribution: 'Data by CoinGecko API (Onchain, Solana)',
  };
}

/** cohort_stats() — the headline numbers, with denominators. */
function cohortStats() {
  const { stats, dataAsOf } = loadAnalysis();
  return {
    ...stats,
    methodology:
      'Headline covers the birth cohort only (pool <=7 days old at first sighting); ' +
      'death rate denominator is judged tokens (peak liquidity >= $500 and >=3 observations, ' +
      'or an observed death). Stillborn and insufficient-data tokens are counted but excluded ' +
      'from the denominator; trending incumbents are excluded entirely to avoid survivorship bias.',
    dataAsOf,
    attribution: 'Data by CoinGecko API (Onchain, Solana)',
  };
}

module.exports = { survivalCheck, graveyard, dyingWatchlist, cohortStats, loadAnalysis };
