'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const REPORT_DIR = path.join(ROOT, 'report');

const SNAPSHOTS_FILE = path.join(DATA_DIR, 'snapshots.json');
const SAMPLE_FILE = path.join(DATA_DIR, 'sample-snapshots.json');
const DEMO_STATE_FILE = path.join(DATA_DIR, '.demo-state.json');

/**
 * Minimal .env loader (KEY=VALUE per line, # comments) so the project
 * needs zero npm dependencies. Real environment variables win over .env.
 */
function loadDotEnv() {
  const envPath = path.join(ROOT, '.env');
  let text;
  try {
    text = fs.readFileSync(envPath, 'utf8');
  } catch {
    return; // no .env file — fine, demo mode will kick in
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv();

const config = {
  root: ROOT,
  dataDir: DATA_DIR,
  reportDir: REPORT_DIR,
  snapshotsFile: SNAPSHOTS_FILE,
  sampleFile: SAMPLE_FILE,
  demoStateFile: DEMO_STATE_FILE,
  network: 'solana',
  apiKey: process.env.COINGECKO_API_KEY || '',
  baseUrl: (process.env.COINGECKO_BASE_URL || 'https://pro-api.coingecko.com/api/v3').replace(/\/+$/, ''),
};

/** Live mode requires a key; without one everything runs on sample data. */
config.liveMode = Boolean(config.apiKey);

module.exports = config;
