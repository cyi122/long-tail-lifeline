'use strict';

const fs = require('fs');
const path = require('path');
const config = require('./config');
const store = require('./store');
const { analyzeAll } = require('./score');

/**
 * Daily agent brief — `npm run brief`
 *
 * The report answers "who is alive right now?". The brief answers the
 * question an unattended agent should answer every morning: "what changed
 * since yesterday?" For every UTC date present in the observation store it
 * writes report/brief-YYYY-MM-DD.md containing:
 *
 *   - the birth-cohort headline as of that date's last snapshot
 *   - tokens newly judged DEAD since the previous snapshot day
 *   - the DYING watchlist (judged, retention < 35%)
 *   - the biggest liquidity losses since the previous snapshot day
 *   - newborn pools first sighted that day
 *
 * Briefs are pure functions of data/snapshots.json: re-running regenerates
 * every day identically, so backfilling history is free and a brief can
 * never claim a death the data does not show. `npm run report` also calls
 * generateBriefs(), so each new snapshot extends the brief series with no
 * extra step — that growing stack of dated briefs is the evidence that the
 * agent acts on its own.
 */

function fmtUsd(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  const abs = Math.abs(v);
  if (abs >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(v / 1e3).toFixed(1)}k`;
  return `$${Math.round(v)}`;
}

function fmtHours(h) {
  if (h === null || h === undefined) return '–';
  if (h < 48) return `${h}h`;
  return `${(h / 24).toFixed(1)}d`;
}

function solscan(address) {
  return `https://solscan.io/token/${address}`;
}

function tokenLink(t) {
  // Markdown link text must not break on brackets in joke token names.
  const label = String(t.symbol || 'UNKNOWN').replace(/[[\]]/g, '');
  return `[${label}](${solscan(t.address)})`;
}

/** State of the world using only observations up to `cutoffIso` (inclusive). */
function stateAsOf(observations, cutoffIso) {
  const slice = observations.filter((o) => o.ts <= cutoffIso);
  const { tokens, stats } = analyzeAll(slice);
  return { tokens, stats, observationCount: slice.length };
}

function buildBrief(date, observations, prevDate) {
  const cutoff = `${date}T23:59:59.999Z`;
  const now = stateAsOf(observations, cutoff);
  const prev = prevDate ? stateAsOf(observations, `${prevDate}T23:59:59.999Z`) : null;
  const prevByAddress = new Map((prev ? prev.tokens : []).map((t) => [t.address, t]));
  const { stats } = now;

  const judgedDead = now.tokens.filter((t) => t.judged && t.status === 'DEAD');
  const newlyDead = judgedDead.filter((t) => {
    const before = prevByAddress.get(t.address);
    return !before || !(before.judged && before.status === 'DEAD');
  });
  const dying = now.tokens
    .filter((t) => t.judged && t.status === 'DYING')
    .sort((a, b) => a.retentionPct - b.retentionPct);

  // Biggest liquidity losses vs the previous snapshot day (absolute USD).
  const losses = [];
  if (prev) {
    for (const t of now.tokens) {
      if (t.cohort !== 'birth') continue; // incumbents would swamp the cohort story
      const before = prevByAddress.get(t.address);
      if (!before) continue;
      const delta = t.latestLiquidity - before.latestLiquidity;
      if (delta < 0) {
        losses.push({
          token: t,
          delta,
          pct: before.latestLiquidity > 0 ? (delta / before.latestLiquidity) * 100 : 0,
          from: before.latestLiquidity,
        });
      }
    }
    losses.sort((a, b) => a.delta - b.delta);
  }

  const newborns = now.tokens.filter((t) => t.firstSeen.slice(0, 10) === date);

  const lines = [];
  lines.push(`# Long-Tail Lifeline — daily brief ${date}`);
  lines.push('');
  lines.push(
    `Birth cohort: **${stats.cohortTracked} tracked, ${stats.cohortJudged} judged, ` +
      `${stats.cohortDead} dead (${stats.cohortDeathPct}% cohort death rate)**, ` +
      `${stats.stillbornCount} stillborn, ${stats.insufficientCount} not yet judged. ` +
      `Median time to death: ${fmtHours(stats.medianTimeToDeathHours)}. ` +
      `Based on ${now.observationCount} observations` +
      (prevDate ? `, changes measured against ${prevDate}.` : ' (first snapshot day).')
  );
  lines.push('');

  lines.push(`## ⚰️ Died since ${prevDate || 'the start'} (${newlyDead.length})`);
  lines.push('');
  if (newlyDead.length) {
    for (const t of newlyDead.sort((a, b) => b.peakLiquidity - a.peakLiquidity)) {
      lines.push(
        `- ${tokenLink(t)} — peak ${fmtUsd(t.peakLiquidity)} → ${fmtUsd(t.latestLiquidity)} ` +
          `(-${t.dropPct}%), survived ${fmtHours(t.survivalHours)}, score ${t.score}`
      );
    }
  } else {
    lines.push('- Nobody new entered the graveyard.');
  }
  lines.push('');

  lines.push(`## 🟠 Dying watchlist (${dying.length})`);
  lines.push('');
  if (dying.length) {
    for (const t of dying.slice(0, 10)) {
      lines.push(
        `- ${tokenLink(t)} — retention ~${Math.round(t.retentionPct)}% ` +
          `(${fmtUsd(t.latestLiquidity)} of ${fmtUsd(t.peakLiquidity)} peak), score ${t.score}`
      );
    }
    if (dying.length > 10) lines.push(`- …and ${dying.length - 10} more in the full report.`);
  } else {
    lines.push('- No judged token is in DYING territory.');
  }
  lines.push('');

  lines.push(`## 📉 Biggest liquidity losses since ${prevDate || 'the start'}`);
  lines.push('');
  if (losses.length) {
    for (const { token: t, delta, pct, from } of losses.slice(0, 5)) {
      lines.push(
        `- ${tokenLink(t)} — ${fmtUsd(from)} → ${fmtUsd(t.latestLiquidity)} ` +
          `(${fmtUsd(delta)}, ${pct.toFixed(1)}%), status ${t.status}`
      );
    }
  } else if (prev) {
    lines.push('- No tracked pool lost liquidity.');
  } else {
    lines.push('- No previous day to compare against yet.');
  }
  lines.push('');

  lines.push(`## 🌱 First sighted today (${newborns.length})`);
  lines.push('');
  if (newborns.length) {
    const cohortNew = newborns.filter((t) => t.cohort === 'birth').length;
    lines.push(
      `${cohortNew} newborn cohort pools and ${newborns.length - cohortNew} incumbents ` +
        `entered tracking. They need ≥3 observations before the agent will judge them — ` +
        `a token sighted once has 100% retention by construction.`
    );
  } else {
    lines.push('- No new pools entered tracking.');
  }
  lines.push('');
  lines.push(
    '---\nData by [CoinGecko API](https://www.coingecko.com/en/api) (Onchain API). ' +
      'Generated unattended by Long-Tail Lifeline from its longitudinal observation store; ' +
      'full report: [report/index.html](index.html).'
  );
  lines.push('');

  return { date, markdown: lines.join('\n'), stats, newlyDead: newlyDead.length, dying: dying.length };
}

function generateBriefs(observations) {
  const obs = observations || store.loadObservations();
  const dates = [...new Set(obs.map((o) => o.ts.slice(0, 10)))].sort();
  fs.mkdirSync(config.reportDir, { recursive: true });
  const written = [];
  dates.forEach((date, i) => {
    const brief = buildBrief(date, obs, i > 0 ? dates[i - 1] : null);
    const file = path.join(config.reportDir, `brief-${date}.md`);
    fs.writeFileSync(file, brief.markdown, 'utf8');
    written.push({ ...brief, file });
  });
  return written;
}

if (require.main === module) {
  const written = generateBriefs();
  for (const b of written) {
    console.log(
      `[brief] ${b.date}: cohort death rate ${b.stats.cohortDeathPct}% ` +
        `(${b.stats.cohortDead}/${b.stats.cohortJudged} judged), ` +
        `${b.newlyDead} newly dead, ${b.dying} dying → report/brief-${b.date}.md`
    );
  }
  if (!written.length) console.log('[brief] no observations yet — run `npm run snapshot` first.');
}

module.exports = { buildBrief, generateBriefs };
