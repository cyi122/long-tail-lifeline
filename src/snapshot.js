'use strict';

const config = require('./config');
const store = require('./store');
const { fetchCurrentPools, fetchTrackedPools } = require('./coingecko');

/**
 * `npm run snapshot`
 *
 * Live mode (COINGECKO_API_KEY set): fetch Solana new + trending pools from
 * the CoinGecko Onchain API and append one observation per pool.
 *
 * Demo mode (no key): replay the next time-slice of the bundled sample
 * data, so the full pipeline can be exercised offline. Run it repeatedly
 * to advance through the sample timeline.
 */
async function main() {
  if (config.liveMode) {
    const discovered = await fetchCurrentPools();
    // Re-observe everything already tracked, so each token builds a
    // timeline instead of a single sighting. A failed re-observation
    // must never lose the fresh discovery batch, so it is guarded.
    let reobserved = [];
    try {
      const trackedPools = [
        ...new Set(
          store
            .loadObservations()
            .map((o) => o.poolAddress || o.address)
            .filter(Boolean)
        ),
      ];
      if (trackedPools.length) reobserved = await fetchTrackedPools(trackedPools);
    } catch (err) {
      console.error(`[live] re-observation failed, continuing with discoveries only: ${err.message}`);
    }
    const byPool = new Map();
    for (const obs of [...reobserved, ...discovered]) {
      const key = obs.poolAddress || obs.address;
      if (!byPool.has(key)) byPool.set(key, obs);
    }
    const observations = [...byPool.values()];
    const total = store.appendObservations(observations);
    console.log(
      `[live] ${discovered.length} discovered (new + trending) + ${reobserved.length} re-observed ` +
        `= ${observations.length} pools from CoinGecko Onchain; store now holds ${total} observations.`
    );
    return;
  }

  const slices = store.loadSampleSlices();
  const state = store.loadDemoState();
  if (state.nextSlice >= slices.length) {
    console.log(
      `[demo] sample timeline exhausted (${slices.length} slices already replayed). ` +
        'Run `npm run demo` to reset and regenerate the full report.'
    );
    return;
  }
  const slice = slices[state.nextSlice];
  const observations = (slice.tokens || []).map((t) => ({ ...t, ts: slice.ts }));
  const total = store.appendObservations(observations);
  store.saveDemoState({ nextSlice: state.nextSlice + 1 });
  console.log(
    `[demo] replayed slice ${state.nextSlice + 1}/${slices.length} @ ${slice.ts}: ` +
      `${observations.length} tokens; store now holds ${total} observations.`
  );
}

main().catch((err) => {
  console.error(`snapshot failed: ${err.message}`);
  process.exit(1);
});
