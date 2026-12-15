# Long-Tail Lifeline — Solana Token Survival Radar

**Live report: https://cyi122.github.io/long-tail-lifeline/report/**
· Repo: https://github.com/cyi122/long-tail-lifeline
· **Demo video (2:03): https://drive.google.com/file/d/1Mez6KOXHAGX_UE-_8pz7L97wUfCATUvN/view**

An autonomous agent that keeps coming back to the same newborn Solana
pools and records who is still alive — then answers other agents, over
MCP, when they ask *"is this token dying?"*

> **As of 2026-12-15:** 1,096 observations · 238 tokens tracked across
> 7 snapshot days (2026-12-08 → 2026-12-15). Of the 201-pool birth
> cohort, 145 can be judged so far — **36 are already dead (24.8%)**,
> median time to death **24.1h**. 19 were stillborn, 37 are too new to call.
> Data by CoinGecko API.

![Report headline](docs/screenshots/report-headline.svg)

![Graveyard](docs/screenshots/graveyard.svg)

![Survival oracle CLI](docs/screenshots/oracle-cli.svg)

## Why

Thousands of long-tail tokens launch on Solana every week, and most of
them die within days. The death is quiet: the pool still exists, the
token still shows a price on a chart, but the liquidity is gone and
there is no way out. Explorers show you a token's *present*; almost
nobody tracks its *survival* systematically — how much of its peak
liquidity is still there, how long it has actually lived, whether
anyone still trades it.

One-shot "risk score" tools answer from a single moment. Long-Tail
Lifeline answers from a **timeline**: it discovers newborn pools,
re-observes every pool it has ever tracked on each run, and builds a
longitudinal record per token. The verdicts — and the death rate —
come from watching the same pools live and die over days.

## How it works

```
CoinGecko Onchain API ──► npm run snapshot ──► data/snapshots.json
                                                      │
                                                      ▼
                              score.js (Survival Score + status)
                                       │                    │
                                       ▼                    ▼
                     npm run report ──► report/    oracle.js ──► MCP server (npm run mcp)
                     (static survival report)                └─► CLI check (npm run check)
```

1. **Snapshot.** Fetch Solana's new and trending pools from CoinGecko and
   append one timestamped observation per token (liquidity, 24h volume,
   price, transactions, pool creation time). Every run also
   **re-observes all previously tracked pools** via the multi-pool
   endpoint, so each token builds a real timeline instead of a single
   sighting. Run it on a schedule (cron, CI, a loop) — the agent works
   unattended and the dataset compounds.
2. **Score.** For every token, compare its latest liquidity to its peak,
   measure its age, activity and trend, and assign a Survival Score and
   a status: `THRIVING` / `STABLE` / `DYING` / `DEAD` — plus `STILLBORN`
   and `INSUFFICIENT DATA` for tokens the data cannot judge yet.
3. **Report + oracle.** A single self-contained HTML report (headline
   cohort stats, Survivors, Graveyard, per-token liquidity sparklines),
   and the same verdicts exposed to other agents via MCP and CLI.
4. **Daily brief.** Every report run also writes a dated brief
   (`report/brief-YYYY-MM-DD.md`): who died since yesterday, who is on the
   DYING watchlist, the biggest liquidity losses, and which newborn pools
   entered tracking — each line carrying its numbers and a Solscan link.
   The growing stack of briefs is the unattended agent's paper trail:
   [2026-12-08](report/brief-2026-12-08.md) ·
   [2026-12-09](report/brief-2026-12-09.md) ·
   [2026-12-10](report/brief-2026-12-10.md) (8 newly dead, cohort death
   rate 30%) · [2026-12-11](report/brief-2026-12-11.md) (5 newly dead,
   cohort death rate 27.4%) · [2026-12-13](report/brief-2026-12-13.md)
   (5 newly dead since 2026-12-11, cohort death rate 25.8%) ·
   [2026-12-14](report/brief-2026-12-14.md)
   (5 newly dead since 2026-12-13, cohort death rate 25.4%) ·
   [2026-12-15](report/brief-2026-12-15.md)
   (6 newly dead since 2026-12-14, cohort death rate 24.8%).

## Cohort methodology — no survivorship bias

Headline statistics describe the **birth cohort only**: pools that were
≤7 days old when first sighted. Older pools picked up from the trending
list ("incumbents" — Fartcoin, ZEC, …) are survivors by construction;
counting them inflates the survival rate, so they are tracked and shown
separately but never enter the headline numbers.

Within the cohort, a token is only **judged** when the data supports a
verdict: peak liquidity ≥ $500 (below that it is `STILLBORN` — it never
had a market to lose) and either ≥3 observations or an observed death.
Everything else is `INSUFFICIENT DATA` — a token sighted once has 100%
retention by construction and must not be labelled THRIVING. The death
rate's denominator is the judged subset, and every count is printed
next to the rate.

## Ask the oracle (MCP + CLI)

The survival oracle is an MCP stdio server (zero dependencies,
hand-rolled JSON-RPC) exposing four tools:

| Tool | Answers |
| --- | --- |
| `survival_check(mint)` | verdict, score, retention, observation count, liquidity curve for one token |
| `graveyard(limit?)` | judged birth-cohort tokens confirmed dead, largest peak first |
| `dying_watchlist()` | judged tokens bleeding out (DYING or <50% retention), worst first |
| `cohort_stats()` | headline cohort numbers, with denominators and methodology |

Tokens outside the tracked cohort return `found: false` — the oracle
only answers from its own longitudinal data and never invents a score.

**Claude Code:**

```bash
claude mcp add long-tail-lifeline -- node /absolute/path/to/long-tail-lifeline/src/mcp.js
# then ask: "use survival_check on <mint> — is this token dying?"
```

**Cursor** (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "long-tail-lifeline": {
      "command": "node",
      "args": ["/absolute/path/to/long-tail-lifeline/src/mcp.js"]
    }
  }
}
```

**CLI** (same oracle, for humans):

```bash
npm run check -- Karabaş          # or a mint address
npm run check -- --graveyard      # who died, biggest peak first
npm run check -- --watchlist      # who is bleeding out
npm run check -- --stats          # cohort headline numbers
npm run check -- --stats --json   # machine-readable
```

## How CoinGecko API is used

All market data comes from the **CoinGecko Onchain API** (network
`solana`). Data by CoinGecko API.

| Endpoint | Used for |
| --- | --- |
| `GET /onchain/networks/solana/new_pools` | discovering freshly launched pools (the birth cohort) |
| `GET /onchain/networks/solana/trending_pools` | discovering pools gaining attention (incumbents) |
| `GET /onchain/networks/solana/pools/multi/{addresses}` | **re-observing every previously tracked pool** (chunked at 30) — this is what turns sightings into survival timelines |

From each pool the agent reads `reserve_in_usd` (liquidity),
`volume_usd.h24`, `base_token_price_usd`, `transactions.h24` and
`pool_created_at`, resolving the base token through the response's
`relationships` / `included` resources. The parser (`src/coingecko.js`)
isolates the response-shape assumptions from the rest of the pipeline.

## How Solana is used

Every tracked asset is a Solana onchain pool/token: discovery is scoped
to the `solana` network, pool and mint addresses are native Solana
base58 addresses throughout, and the report, CLI and MCP answers link
each token to its Solscan page (`https://solscan.io/token/<mint>`).
The survival question itself is Solana-specific — long-tail launchpad
pools whose liquidity can vanish while a price still shows on a chart.

## Setup

```bash
cp .env.example .env   # then paste your CoinGecko Pro API key
```

`.env`:

```
COINGECKO_API_KEY=your-key-here
# optional: COINGECKO_BASE_URL=https://pro-api.coingecko.com/api/v3
```

Requirements: Node.js ≥ 20. **Zero npm dependencies** — the agent uses
only the built-in `fetch`, so there is nothing to install.

## Commands

```bash
npm run snapshot   # fetch current pools (live) and append observations
npm run report     # score all tokens, regenerate report + daily briefs
npm run brief      # regenerate report/brief-YYYY-MM-DD.md for every snapshot day
npm run check -- <mint|symbol>   # ask the survival oracle (see above)
npm run mcp        # start the MCP stdio server
npm run demo       # reset from bundled sample data and run the full pipeline
npm test           # offline tests: cohort re-observation, cohort discipline, MCP server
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
- `npm run check` / `npm run mcp` answer from whatever is in the store,
  sample or live.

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
- **STILLBORN** — peak liquidity never reached $500
- **INSUFFICIENT DATA** — fewer than 3 observations and not observed dead

Median survival time counts birth → death for dead tokens and birth →
latest sighting for the living, over judged cohort tokens only.

## Project structure

```
.
├── data/
│   ├── sample-snapshots.json   # fabricated demo dataset (16 time-slices)
│   └── snapshots.json          # the live/demo observation store (generated)
├── docs/screenshots/           # README panels, rendered from report data
├── report/
│   ├── index.html              # the survival report (generated)
│   └── data.json               # the computed table (generated)
├── scripts/
│   ├── generate-sample.js      # deterministic generator for the demo dataset
│   ├── make-screenshots.py     # render README panels from report/data.json
│   ├── test-cohort.js          # offline test: multi-pool re-observation
│   ├── test-score.js           # offline test: cohort discipline
│   ├── test-mcp.js             # offline test: MCP stdio round-trip
│   └── test-brief.js           # offline test: daily brief generation
├── src/
│   ├── config.js               # .env loading + configuration
│   ├── coingecko.js            # CoinGecko Onchain client + response parsing
│   ├── store.js                # JSON observation store
│   ├── score.js                # Survival Score + status + cohort engine
│   ├── oracle.js               # query layer shared by MCP + CLI
│   ├── mcp.js                  # MCP stdio server (survival oracle)
│   ├── check.js                # `npm run check` CLI
│   ├── snapshot.js             # `npm run snapshot`
│   ├── report.js               # `npm run report` (HTML + JSON report)
│   ├── brief.js                # `npm run brief` (dated daily briefs)
│   └── demo.js                 # `npm run demo`
├── .env.example
├── package.json
└── README.md
```

## Hackathon note

Built from scratch 1–15 Dec 2026 for the **Superteam × CoinGecko
"Long Tail" hackathon**, AI Agents track. The agent is deliberately
boring technology — plain Node.js, a JSON file, a static page, a
hand-rolled MCP server — because the interesting part is the
discipline: keep measuring the long tail, refuse to judge what the
data cannot support, and tell the truth about who survived.

## License

MIT — see [LICENSE](LICENSE).
