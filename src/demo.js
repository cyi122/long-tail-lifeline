'use strict';

const store = require('./store');
const { generateReport } = require('./report');

/**
 * `npm run demo`
 *
 * Reset the store from the bundled sample data (all time-slices), then run
 * the full scoring + report pipeline. Works with no API key and no network.
 */
function main() {
  const slices = store.loadSampleSlices();
  if (!slices.length) {
    console.error('demo failed: data/sample-snapshots.json contains no slices.');
    process.exit(1);
  }
  const observations = [];
  for (const slice of slices) {
    for (const token of slice.tokens || []) {
      observations.push({ ...token, ts: slice.ts });
    }
  }
  store.saveObservations(observations);
  store.saveDemoState({ nextSlice: slices.length });
  console.log(
    `[demo] reset store from sample data: ${slices.length} slices, ${observations.length} observations.`
  );
  generateReport();
}

main();
