'use strict';

const fs = require('fs');
const config = require('./config');

/**
 * The store is a single flat JSON array of observations in
 * data/snapshots.json. One observation = one token seen at one moment:
 *
 *   {
 *     ts:           ISO timestamp of the snapshot,
 *     address:      base token mint address (Solana),
 *     symbol, name: token metadata,
 *     poolAddress:  the DEX pool this observation came from,
 *     createdAt:    pool creation time (ISO) if the API provided it,
 *     liquidityUsd: reserve_in_usd of the pool,
 *     volume24hUsd: trailing 24h volume of the pool,
 *     priceUsd:     base token price in USD,
 *     txns24h:      buys + sells in the trailing 24h (null if unknown)
 *   }
 */

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function loadObservations() {
  const data = readJson(config.snapshotsFile, []);
  return Array.isArray(data) ? data : [];
}

function saveObservations(observations) {
  writeJson(config.snapshotsFile, observations);
}

function appendObservations(newOnes) {
  const all = loadObservations();
  all.push(...newOnes);
  saveObservations(all);
  return all.length;
}

/** Sample data is stored as time "slices": [{ ts, tokens: [...] }, ...]. */
function loadSampleSlices() {
  const data = readJson(config.sampleFile, { slices: [] });
  return Array.isArray(data.slices) ? data.slices : [];
}

function loadDemoState() {
  return readJson(config.demoStateFile, { nextSlice: 0 });
}

function saveDemoState(state) {
  writeJson(config.demoStateFile, state);
}

module.exports = {
  readJson,
  writeJson,
  loadObservations,
  saveObservations,
  appendObservations,
  loadSampleSlices,
  loadDemoState,
  saveDemoState,
};
