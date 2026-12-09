# Long-Tail Lifeline — Solana Token Survival Radar

An autonomous agent that discovers newly launched and trending long-tail
token pools on **Solana**, snapshots their liquidity, volume and price over
time, computes a **Survival Score** for every token, and publishes a static
**survival report**: who is thriving, who is quietly bleeding out, and who
is already in the graveyard.

## Why

Thousands of long-tail tokens launch on Solana every week, and most of them
die within days. The death is quiet: the pool still exists, the token still
shows a price on a chart, but the liquidity is gone and there is no way out.
Explorers show you a token's *present*; almost nobody tracks its *survival*
systematically — how much of its peak liquidity is still there, how long it
has actually lived, whether anyone still trades it.

Long-Tail Lifeline is the missing instrument panel: it keeps coming back,
takes the same measurements, and turns them into a survival verdict.

## How it works

```
CoinGecko Onchain API ──► npm run snapshot ──► data/snapshots.json
                                                      │
                                                      ▼
                              score.js (Survival Score + status)
                                                      │
                                                      ▼
                     npm run report ──► report/index.html + report/data.json
```

1. **Snapshot.** Fetch Solana's new and trending pools from CoinGecko and
   append one timestamped observation per token (liquidity, 24h volume,
   price, transactions, pool creation time). Every run also **re-observes
   all previously tracked pools** via the multi-pool endpoint
   (`/onchain/networks/solana/pools/multi/{addresses}`, chunked at 30),
   so each token builds a real timeline instead of a single sighting —
   without this, new/trending churn leaves most tokens with one data
   point and there is no survival curve to score. Run it on a schedule
   (cron, CI, a loop) to build the timeline.
2. **Score.** For every token, compare its latest liquidity to its peak,
   measure its age, activity and trend, and assign a Survival Score and a
   status: `THRIVING` / `STABLE` / `DYING` / `DEAD`.
3. **Report.** A single self-contained HTML page (no external assets) with
   headline stats — tokens tracked, % still alive, median survival time,
   biggest survivor, biggest collapse — a Survivors table, a Graveyard
   table, and per-token liquidity sparklines.

## CoinGecko API is the core data source

All market data comes from the **CoinGecko Onchain API** (network `solana`):

| Endpoint | Used for |
| --- | --- |
| `GET /onchain/networks/solana/new_pools` | discovering freshly launched pools |
| `GET /onchain/networks/solana/trending_pools` | discovering pools gaining attention |

From each pool the agent reads `reserve_in_usd` (liquidity),
`volume_usd.h24`, `base_token_price_usd`, `transactions.h24` and
`pool_created_at`, resolving the base token through the response's
`relationships` / `included` resources. Per-pool detail endpoints
(`/onchain/networks/solana/pools/{address}`) can be added without changing
the pipeline — the parser (`src/coingecko.js`) already isolates the
response-shape assumptions.

**Solana usage:** every tracked asset is a Solana onchain pool/token. The
report links each token to its Solscan page
(`https://solscan.io/token/<mint>`), and pool/token addresses are native
Solana base58 addresses throughout.

## Setup

```bash
cp .env.example .env   # then paste your CoinGecko Pro API key
```

`.env`:

```
COINGECKO_API_KEY=your-key-here
# optional: COINGECKO_BASE_URL=https://pro-api.coingecko.com/api/v3
```

Requirements: Node.js ≥ 20. **Zero npm dependencies** — the agent uses only
the built-in `fetch`, so there is nothing to install.

## Commands

```bash
npm run snapshot   # fetch current pools (live) and append observations
npm run report     # score all tokens, regenerate report/index.html + data.json
npm run demo       # reset from bundled sample data and run the full pipeline
npm test           # offline test of cohort re-observation (no key, no network)
```

> ⚠️ Never run `npm run demo` on a store holding live snapshots: it resets
> `data/snapshots.json` from the bundled sample data. Live data is
> collected only by `npm run snapshot` with a key set.

### Demo mode (no key needed)

Without `COINGECKO_API_KEY`, the CLI runs entirely on the bundled sample
dataset (`data/sample-snapshots.json`): ten fictional long-tail tokens with
hand-designed lifecycles — a steady grower, a rug pull, a boom-and-bust, slow
bleeders, a late bloomer — observed every 8 hours across five days in
December 2026.

- `npm run demo` loads the whole timeline and generates the report at once.
- `npm run snapshot` in demo mode replays one 8-hour slice at a time, so
  you can watch the radar fill up (and the graveyard claim its victims)
  step by step.

## Survival Score

Each token scores **0–100** from four components:

| Component | Points | Definition |
| --- | --- | --- |
| Retention | 40 | latest liquidity ÷ peak liquidity |
| Longevity | 20 | age in hours, capped at 96h (4 days) |
| Activity | 20 | 24h volume ÷ liquidity (turnover), capped at 1.5 |
| Trend | 20 | mean liquidity of last 3 observations vs first 3, mapped from −100%…+100% |

Status thresholds (retention = latest ÷ peak liquidity):

- **DEAD** — latest liquidity < $500, or retention < 5% after 24h+ of life
- **DYING** — retention < 35%
- **STABLE** — retention 35–80%
- **THRIVING** — retention > 80%, or liquidity grown ≥ 20% above first
  sighting while keeping at least half of peak liquidity

Median survival time counts birth → death for dead tokens and birth →
latest sighting for the living.

## Project structure

```
.
├── data/
│   ├── sample-snapshots.json   # fabricated demo dataset (16 time-slices)
│   └── snapshots.json          # the live/demo observation store (generated)
├── report/
│   ├── index.html              # the survival report (generated)
│   └── data.json               # the computed table (generated)
├── scripts/
│   └── generate-sample.js      # deterministic generator for the demo dataset
├── src/
│   ├── config.js               # .env loading + configuration
│   ├── coingecko.js            # CoinGecko Onchain client + response parsing
│   ├── store.js                # JSON observation store
│   ├── score.js                # Survival Score + status engine
│   ├── snapshot.js             # `npm run snapshot`
│   ├── report.js               # `npm run report` (HTML + JSON report)
│   └── demo.js                 # `npm run demo`
├── .env.example
├── package.json
└── README.md
```

## Hackathon note

Built in December 2026 for the **Superteam × CoinGecko "Long Tail"
hackathon**, AI Agents track. The agent is deliberately boring technology —
plain Node.js, a JSON file, a static page — because the interesting part is
the discipline: keep measuring the long tail, and tell the truth about who
survived.

## License

MIT — see [LICENSE](LICENSE).
