#!/usr/bin/env node
'use strict';

/**
 * `npm run check -- <mint|symbol>` — ask the survival oracle from a terminal.
 *
 *   npm run check -- 9K5py2QD1UjL99wW84RKRSGRLUgQ4nr8ZgCdgo6Wqpfn
 *   npm run check -- Karabaş
 *   npm run check -- --graveyard [limit]
 *   npm run check -- --watchlist
 *   npm run check -- --stats
 *   add --json to any of the above for machine-readable output
 *
 * Exit codes: 0 = answered, 2 = token not in the tracked cohort, 1 = usage.
 */

const oracle = require('./oracle');

function usd(v) {
  return `$${Number(v || 0).toLocaleString('en-US')}`;
}

function printCheck(r) {
  if (!r.found) {
    console.log(`❔ ${r.verdict}`);
    if (r.matches && r.matches.length) {
      for (const m of r.matches) console.log(`   ${m.symbol}  ${m.mint}  [${m.status}]`);
    }
    return;
  }
  const icon = { DEAD: '⚰️', DYING: '🩸', STABLE: '🟡', THRIVING: '🟢', STILLBORN: '👻' }[r.status] || '❔';
  console.log(`${icon} ${r.symbol} — ${r.status}${r.scoreProvisional ? ' (score provisional)' : ''}`);
  console.log(`   ${r.verdict}`);
  console.log(
    `   score ${r.score}/100 · retention ${r.retentionPct}% · peak ${usd(r.peakLiquidityUsd)} → latest ${usd(r.latestLiquidityUsd)}`
  );
  console.log(
    `   ${r.observations} observations · cohort: ${r.cohort} · first seen ${r.firstSeen} · last seen ${r.lastSeen}`
  );
  console.log(`   liquidity curve (USD): ${r.liquiditySeriesUsd.map((v) => usd(v)).join(' → ')}`);
  console.log(`   ${r.solscan}`);
  console.log(`   Data as of ${r.dataAsOf} · ${r.attribution}`);
}

function printGraveyard(r) {
  console.log(
    `⚰️ Graveyard — ${r.cohortDead} of ${r.cohortJudged} judged birth-cohort tokens dead ` +
      `(${r.cohortDeathPct}%), median time to death ${r.medianTimeToDeathHours}h`
  );
  for (const d of r.dead) {
    console.log(
      `   ${d.symbol.padEnd(14)} peak ${usd(d.peakLiquidityUsd).padStart(10)} → ${usd(d.finalLiquidityUsd).padStart(8)}  ` +
        `-${d.collapsePct}%  survived ${d.survivedHours}h  (${d.observations} obs)`
    );
  }
  console.log(`   Data as of ${r.dataAsOf} · ${r.attribution}`);
}

function printWatchlist(r) {
  if (!r.watchlist.length) {
    console.log('🟢 Dying watchlist is empty — no judged cohort token is under 50% retention.');
    return;
  }
  console.log('🩸 Dying watchlist — judged cohort tokens bleeding out, worst retention first');
  for (const w of r.watchlist) {
    console.log(
      `   ${w.symbol.padEnd(14)} ${w.status.padEnd(8)} retention ${String(w.retentionPct).padStart(5)}%  ` +
        `peak ${usd(w.peakLiquidityUsd).padStart(10)} → ${usd(w.latestLiquidityUsd).padStart(8)}  score ${w.score}`
    );
  }
  console.log(`   Data as of ${r.dataAsOf} · ${r.attribution}`);
}

function printStats(r) {
  console.log('📊 Birth-cohort survival statistics');
  console.log(`   tracked: ${r.cohortTracked} newborn pools (+${r.incumbentCount} incumbents excluded)`);
  console.log(
    `   judged: ${r.cohortJudged} → ${r.cohortDead} dead (${r.cohortDeathPct}%), ${r.cohortAlive} alive`
  );
  console.log(`   stillborn: ${r.stillbornCount} · insufficient data: ${r.insufficientCount}`);
  console.log(
    `   median survival ${r.medianSurvivalHours}h · median time to death ${r.medianTimeToDeathHours}h`
  );
  if (r.biggestSurvivor) {
    console.log(
      `   biggest survivor: ${r.biggestSurvivor.symbol} (${usd(r.biggestSurvivor.latestLiquidity)}, score ${r.biggestSurvivor.score})`
    );
  }
  if (r.biggestCollapse) {
    console.log(
      `   biggest collapse: ${r.biggestCollapse.symbol} (-${r.biggestCollapse.dropPct}% from ${usd(r.biggestCollapse.peakLiquidity)} peak)`
    );
  }
  console.log(`   ${r.observations} observations · data as of ${r.dataAsOf} · ${r.attribution}`);
}

function main(argv) {
  const json = argv.includes('--json');
  const args = argv.filter((a) => a !== '--json');

  if (args[0] === '--graveyard') {
    const limit = args[1] ? parseInt(args[1], 10) : 20;
    const r = oracle.graveyard(Number.isNaN(limit) ? 20 : limit);
    if (json) console.log(JSON.stringify(r, null, 2));
    else printGraveyard(r);
    return 0;
  }
  if (args[0] === '--watchlist') {
    const r = oracle.dyingWatchlist();
    if (json) console.log(JSON.stringify(r, null, 2));
    else printWatchlist(r);
    return 0;
  }
  if (args[0] === '--stats') {
    const r = oracle.cohortStats();
    if (json) console.log(JSON.stringify(r, null, 2));
    else printStats(r);
    return 0;
  }
  if (!args.length || args[0].startsWith('--')) {
    console.error('Usage: npm run check -- <mint|symbol> | --graveyard [limit] | --watchlist | --stats [--json]');
    return 1;
  }
  const r = oracle.survivalCheck(args.join(' '));
  if (json) console.log(JSON.stringify(r, null, 2));
  else printCheck(r);
  return r.found ? 0 : 2;
}

if (require.main === module) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = { main };
