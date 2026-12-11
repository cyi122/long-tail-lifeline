'use strict';

const fs = require('fs');
const path = require('path');
const config = require('./config');
const store = require('./store');
const { analyzeAll } = require('./score');
const { generateBriefs } = require('./brief');

/**
 * `npm run report`
 *
 * Reads every observation in data/snapshots.json, scores each token
 * (see src/score.js), then writes:
 *   report/data.json   — the computed table, machine-readable
 *   report/index.html  — a single self-contained page (inline CSS only,
 *                        no external assets) with header stats, a
 *                        Survivors table and a Graveyard table.
 */

function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtUsd(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  const abs = Math.abs(v);
  if (abs >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(v / 1e3).toFixed(1)}k`;
  return `$${v.toFixed(0)}`;
}

function fmtDuration(hours) {
  if (hours === null || hours === undefined) return '–';
  if (hours < 1) return `${Math.round(hours * 60)}m`;
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)}d`;
}

function fmtDate(iso) {
  if (!iso) return '–';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '–' : d.toISOString().slice(0, 10);
}

function fmtTrend(ratio) {
  if (ratio === null || ratio === undefined) return '–';
  const pct = Math.round((ratio - 1) * 100);
  const arrow = pct > 0 ? '▲' : pct < 0 ? '▼' : '■';
  return `${arrow} ${pct > 0 ? '+' : ''}${pct}%`;
}

/** Pure-CSS liquidity sparkline: one bar per observation, height ∝ value. */
function sparkline(token) {
  const series = token.liquiditySeries || [];
  if (!series.length) return '<span class="muted">–</span>';
  const max = Math.max(...series, 1);
  const bars = series
    .map((v) => {
      const h = Math.max(6, Math.round((v / max) * 100));
      return `<span class="bar" style="height:${h}%" title="${esc(fmtUsd(v))}"></span>`;
    })
    .join('');
  return `<span class="spark" aria-hidden="true">${bars}</span>`;
}

function scoreBar(score) {
  return `<span class="scorebar"><span class="scorefill" style="width:${score}%"></span></span>`;
}

function tokenCell(t) {
  const link = `https://solscan.io/token/${encodeURIComponent(t.address)}`;
  return (
    `<a class="sym" href="${esc(link)}" target="_blank" rel="noopener">${esc(t.symbol)}</a>` +
    `<span class="tname">${esc(t.name)}</span>`
  );
}

function survivorRow(t) {
  return `<tr>
    <td>${tokenCell(t)}</td>
    <td><span class="badge st-${t.status.toLowerCase().replace(/ /g, '-')}">${t.status}</span></td>
    <td class="num"><strong>${t.score}</strong> ${scoreBar(t.score)}</td>
    <td class="num">${fmtDuration(t.ageHours)}</td>
    <td class="num">${fmtUsd(t.firstLiquidity)}</td>
    <td class="num">${fmtUsd(t.peakLiquidity)}</td>
    <td class="num">${fmtUsd(t.latestLiquidity)}</td>
    <td class="num">${t.retentionPct}%</td>
    <td class="num">${fmtUsd(t.latestVolume24h)}</td>
    <td class="num">${fmtTrend(t.volumeTrendRatio)}</td>
    <td>${sparkline(t)}</td>
  </tr>`;
}

function graveyardRow(t) {
  return `<tr>
    <td>${tokenCell(t)}</td>
    <td class="num">${fmtDate(t.createdAt || t.firstSeen)}</td>
    <td class="num">${fmtDuration(t.survivalHours)}</td>
    <td class="num">${fmtUsd(t.peakLiquidity)}</td>
    <td class="num">${fmtUsd(t.latestLiquidity)}</td>
    <td class="num down">-${t.dropPct}%</td>
    <td class="num"><strong>${t.score}</strong></td>
    <td>${sparkline(t)}</td>
  </tr>`;
}

function unjudgedRow(t) {
  return `<tr>
    <td>${tokenCell(t)}</td>
    <td><span class="badge st-${t.status.toLowerCase().replace(/ /g, '-')}">${t.status}</span></td>
    <td class="num">${t.observations}</td>
    <td class="num">${fmtDuration(t.ageHours)}</td>
    <td class="num">${fmtUsd(t.peakLiquidity)}</td>
    <td class="num">${fmtUsd(t.latestLiquidity)}</td>
    <td>${sparkline(t)}</td>
  </tr>`;
}

function buildHtml(tokens, stats, generatedAt) {
  const survivors = tokens.filter((t) => t.judged && t.status !== 'DEAD');
  const graveyard = tokens
    .filter((t) => t.judged && t.status === 'DEAD')
    .sort((a, b) => a.survivalHours - b.survivalHours);
  const incumbents = tokens.filter((t) => t.cohort === 'incumbent');
  const unjudged = tokens.filter((t) => t.cohort === 'birth' && !t.judged);

  const survivorRows = survivors.map(survivorRow).join('\n');
  const graveyardRows = graveyard.map(graveyardRow).join('\n');
  const incumbentRows = incumbents.map(survivorRow).join('\n');
  const unjudgedRows = unjudged.map(unjudgedRow).join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Long-Tail Lifeline — Solana Token Survival Radar</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
         background: #0b0e14; color: #e6e9f0; }
  .wrap { max-width: 1180px; margin: 0 auto; padding: 32px 20px 56px; }
  header h1 { margin: 0 0 4px; font-size: 30px; letter-spacing: .2px; }
  header h1 .accent { color: #9945ff; }
  header p.sub { margin: 0 0 24px; color: #9aa3b8; font-size: 14px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 28px; }
  .card { background: #141926; border: 1px solid #232b3f; border-radius: 12px; padding: 14px 16px; }
  .card .label { font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: #8b94a9; }
  .card .value { font-size: 24px; font-weight: 700; margin-top: 4px; }
  .card .detail { font-size: 12px; color: #9aa3b8; margin-top: 2px; }
  h2 { font-size: 19px; margin: 30px 0 10px; }
  table { width: 100%; border-collapse: collapse; background: #11151f; border: 1px solid #232b3f;
          border-radius: 12px; overflow: hidden; font-size: 13px; }
  th, td { padding: 9px 10px; text-align: left; border-bottom: 1px solid #1d2436; vertical-align: middle; }
  th { background: #171d2e; color: #aab3c8; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; }
  tr:last-child td { border-bottom: none; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  td.down { color: #ff6b6b; }
  a.sym { color: #14f195; font-weight: 700; text-decoration: none; }
  a.sym:hover { text-decoration: underline; }
  .tname { display: block; color: #8b94a9; font-size: 11px; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
  .st-thriving { background: #0d3b2a; color: #14f195; }
  .st-stable { background: #12314f; color: #5eb1ff; }
  .st-dying { background: #4a3408; color: #ffb84d; }
  .st-dead { background: #4a1216; color: #ff6b6b; }
  .st-stillborn { background: #2a2f3d; color: #9aa3b8; }
  .st-insufficient-data { background: #2a2f3d; color: #c9d2e4; }
  .note { color: #9aa3b8; font-size: 13px; margin: -4px 0 12px; line-height: 1.55; }
  .scorebar { display: inline-block; width: 56px; height: 6px; background: #232b3f; border-radius: 3px;
              vertical-align: middle; margin-left: 6px; overflow: hidden; }
  .scorefill { display: block; height: 100%; background: linear-gradient(90deg, #9945ff, #14f195); }
  .spark { display: inline-flex; align-items: flex-end; gap: 2px; height: 26px; min-width: 60px; }
  .spark .bar { display: inline-block; width: 5px; background: #5eb1ff; border-radius: 1px 1px 0 0; }
  .muted { color: #8b94a9; }
  footer { margin-top: 36px; color: #8b94a9; font-size: 12px; line-height: 1.6; }
  footer code { color: #c9d2e4; }
  .empty { padding: 18px; color: #9aa3b8; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>Long-Tail <span class="accent">Lifeline</span></h1>
    <p class="sub">Solana Token Survival Radar — an autonomous agent that keeps coming back to the same
    newborn pools and records who is still alive, using CoinGecko Onchain data. Generated ${esc(generatedAt)}.</p>
  </header>

  <section class="cards">
    <div class="card"><div class="label">Birth cohort tracked</div><div class="value">${stats.cohortTracked}</div>
      <div class="detail">pools ≤7 days old at first sighting · ${stats.observations} observations</div></div>
    <div class="card"><div class="label">Cohort death rate</div><div class="value">${stats.cohortDeathPct}%</div>
      <div class="detail">${stats.cohortDead} of ${stats.cohortJudged} judged tokens already dead</div></div>
    <div class="card"><div class="label">Median time to death</div><div class="value">${stats.medianTimeToDeathHours === null ? '–' : fmtDuration(stats.medianTimeToDeathHours)}</div>
      <div class="detail">birth → liquidity under $500 (upper bound at snapshot cadence)</div></div>
    <div class="card"><div class="label">Stillborn / unjudged</div><div class="value">${stats.stillbornCount} / ${stats.insufficientCount}</div>
      <div class="detail">never reached $500 liquidity / too few observations to call</div></div>
    <div class="card"><div class="label">Biggest cohort survivor</div>
      <div class="value">${stats.biggestSurvivor ? esc(stats.biggestSurvivor.symbol) : '–'}</div>
      <div class="detail">${stats.biggestSurvivor ? `${fmtUsd(stats.biggestSurvivor.latestLiquidity)} liquidity · score ${stats.biggestSurvivor.score}` : 'no survivors'}</div></div>
    <div class="card"><div class="label">Biggest collapse</div>
      <div class="value">${stats.biggestCollapse ? esc(stats.biggestCollapse.symbol) : '–'}</div>
      <div class="detail">${stats.biggestCollapse ? `-${stats.biggestCollapse.dropPct}% from ${fmtUsd(stats.biggestCollapse.peakLiquidity)} peak` : 'no collapses'}</div></div>
  </section>

  <h2 id="survivors">🟢 Survivors — birth cohort, judged</h2>
  <p class="note">Newborn pools (≤7 days old when first sighted) with enough observations to judge.
  Headline rates above use only this cohort; trending veterans are listed separately below so they
  cannot inflate the survival rate.</p>
  ${survivors.length ? `<table>
    <thead><tr><th>Token</th><th>Status</th><th class="num">Score</th><th class="num">Age</th>
    <th class="num">First liq.</th><th class="num">Peak liq.</th><th class="num">Latest liq.</th>
    <th class="num">Retention</th><th class="num">Vol 24h</th><th class="num">Vol trend</th><th>Liquidity history</th></tr></thead>
    <tbody>${survivorRows}</tbody></table>` : '<div class="empty">No survivors. The long tail is a harsh place.</div>'}

  <h2 id="graveyard">⚰️ Graveyard — birth cohort, judged dead</h2>
  ${graveyard.length ? `<table>
    <thead><tr><th>Token</th><th class="num">Born</th><th class="num">Survived</th>
    <th class="num">Peak liq.</th><th class="num">Final liq.</th><th class="num">Collapse</th>
    <th class="num">Score</th><th>Liquidity history</th></tr></thead>
    <tbody>${graveyardRows}</tbody></table>` : '<div class="empty">No casualties yet.</div>'}

  <h2 id="unjudged">❔ Not yet judged — stillborn &amp; insufficient data</h2>
  <p class="note">Cohort pools we refuse to call: <em>STILLBORN</em> never reached $500 of liquidity;
  <em>INSUFFICIENT DATA</em> have fewer than 3 observations (a token sighted once has 100% retention
  by construction — labelling it THRIVING would be fiction). They are counted above but excluded
  from the death-rate denominator.</p>
  ${unjudged.length ? `<table>
    <thead><tr><th>Token</th><th>Status</th><th class="num">Obs.</th><th class="num">Age</th>
    <th class="num">Peak liq.</th><th class="num">Latest liq.</th><th>Liquidity history</th></tr></thead>
    <tbody>${unjudgedRows}</tbody></table>` : '<div class="empty">Every cohort token has a verdict.</div>'}

  <h2 id="incumbents">🏛️ Incumbents — trending veterans (excluded from headline)</h2>
  <p class="note">${stats.incumbentCount} older pools picked up from the trending list. They are survivors
  by construction — a months-old pool still trending has already beaten the odds the cohort is facing —
  so they are tracked for context but never counted in the cohort death rate.</p>
  ${incumbents.length ? `<table>
    <thead><tr><th>Token</th><th>Status</th><th class="num">Score</th><th class="num">Age</th>
    <th class="num">First liq.</th><th class="num">Peak liq.</th><th class="num">Latest liq.</th>
    <th class="num">Retention</th><th class="num">Vol 24h</th><th class="num">Vol trend</th><th>Liquidity history</th></tr></thead>
    <tbody>${incumbentRows}</tbody></table>` : '<div class="empty">No incumbents tracked.</div>'}

  <footer>
    <p><strong>How survival is scored (0–100):</strong> liquidity retention vs peak (40) +
    longevity up to 4 days (20) + trading activity / turnover (20) + liquidity trend (20).
    A token is <em>DEAD</em> when liquidity falls under $500 or retention drops below 5% after 24h+;
    <em>DYING</em> under 35% retention; <em>STABLE</em> at 35–80%; <em>THRIVING</em> above 80% or still growing.</p>
    <p><strong>Methodology:</strong> the agent snapshots Solana new &amp; trending pools and re-observes every
    pool it has ever tracked, building a longitudinal timeline per token. Headline statistics cover the
    birth cohort only (pool ≤7 days old at first sighting) and, within it, only judged tokens
    (peak liquidity ≥ $500 and ≥3 observations, or an observed death). Stillborn and
    insufficient-data tokens are reported but excluded from the denominator; incumbents are excluded entirely.</p>
    <p>Data by <a class="sym" href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">CoinGecko API</a>
    (Onchain API, Solana new / trending / multi-pool endpoints). Token names link to Solscan.
    This report is generated locally from <code>data/snapshots.json</code>; run <code>npm run snapshot</code> to extend the timeline,
    or query the same data through the MCP server (<code>npm run mcp</code>) / <code>npm run check -- &lt;mint&gt;</code>.</p>
  </footer>
</div>
</body>
</html>
`;
}

function generateReport() {
  const observations = store.loadObservations();
  const { tokens, stats } = analyzeAll(observations);
  const generatedAt = new Date().toISOString();

  fs.mkdirSync(config.reportDir, { recursive: true });
  const dataPath = path.join(config.reportDir, 'data.json');
  const htmlPath = path.join(config.reportDir, 'index.html');
  store.writeJson(dataPath, { generatedAt, stats, tokens });
  fs.writeFileSync(htmlPath, buildHtml(tokens, stats, generatedAt), 'utf8');
  // Each report run also extends the dated daily-brief series
  // (report/brief-YYYY-MM-DD.md) — see src/brief.js.
  const briefs = generateBriefs(observations);

  console.log(
    `[report] birth cohort ${stats.cohortTracked} (judged ${stats.cohortJudged}: ` +
      `${stats.cohortDead} dead = ${stats.cohortDeathPct}%, ${stats.cohortAlive} alive; ` +
      `stillborn ${stats.stillbornCount}, insufficient ${stats.insufficientCount}) ` +
      `+ ${stats.incumbentCount} incumbents, from ${observations.length} observations ` +
      `→ report/index.html + report/data.json + ${briefs.length} daily brief(s)`
  );
  return { tokens, stats };
}

if (require.main === module) {
  generateReport();
}

module.exports = { generateReport, buildHtml };
