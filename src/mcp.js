#!/usr/bin/env node
'use strict';

/**
 * Long-Tail Lifeline MCP server (stdio, zero dependencies).
 *
 * Exposes the survival oracle as Model Context Protocol tools so other
 * agents can ask, mid-task, whether a Solana long-tail token is still
 * alive — and get an answer grounded in this agent's multi-day
 * longitudinal observations, not a one-shot price lookup.
 *
 * Transport: newline-delimited JSON-RPC 2.0 over stdin/stdout, per the
 * MCP stdio transport. Diagnostics go to stderr only; stdout carries
 * protocol messages exclusively.
 *
 * Tools:
 *   survival_check(mint)   verdict + score + liquidity curve for one token
 *   graveyard(limit?)      judged birth-cohort tokens confirmed dead
 *   dying_watchlist()      judged tokens bleeding out but not dead yet
 *   cohort_stats()         headline cohort numbers with denominators
 *
 * Run:  npm run mcp        (or: node src/mcp.js)
 * Claude Code:  claude mcp add long-tail-lifeline -- node /path/to/src/mcp.js
 */

const readline = require('readline');
const oracle = require('./oracle');

const SERVER_INFO = { name: 'long-tail-lifeline', version: '1.0.0' };
const DEFAULT_PROTOCOL = '2024-11-05';

const TOOLS = [
  {
    name: 'survival_check',
    description:
      'Check whether a Solana long-tail token is still alive, from multi-day longitudinal ' +
      'liquidity observations (CoinGecko Onchain data). Returns status ' +
      '(THRIVING/STABLE/DYING/DEAD/STILLBORN/INSUFFICIENT DATA), survival score 0-100, ' +
      'liquidity retention vs peak, observation count and the liquidity curve. ' +
      'Tokens outside the tracked cohort return found=false — the oracle never invents a score.',
    inputSchema: {
      type: 'object',
      properties: {
        mint: {
          type: 'string',
          description: 'Solana token mint address (preferred) or exact symbol',
        },
      },
      required: ['mint'],
    },
  },
  {
    name: 'graveyard',
    description:
      'List birth-cohort tokens confirmed dead (liquidity collapsed under $500), ' +
      'largest peak liquidity first, with collapse % and time survived.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max entries to return (default 20, max 100)' },
      },
    },
  },
  {
    name: 'dying_watchlist',
    description:
      'Judged birth-cohort tokens that are bleeding out (DYING, or under 50% liquidity ' +
      'retention) but not dead yet, worst retention first.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'cohort_stats',
    description:
      'Headline survival statistics for the tracked birth cohort (pools <=7 days old at ' +
      'first sighting): death rate with denominator, stillborn and insufficient-data counts, ' +
      'median time to death, biggest survivor and collapse. Incumbent trending veterans are ' +
      'excluded to avoid survivorship bias.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function callTool(name, args) {
  switch (name) {
    case 'survival_check':
      if (!args || typeof args.mint !== 'string' || !args.mint.trim()) {
        throw new Error('survival_check requires a non-empty "mint" argument');
      }
      return oracle.survivalCheck(args.mint);
    case 'graveyard':
      return oracle.graveyard(args && typeof args.limit === 'number' ? args.limit : 20);
    case 'dying_watchlist':
      return oracle.dyingWatchlist();
    case 'cohort_stats':
      return oracle.cohortStats();
    default:
      return null;
  }
}

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

function handle(message) {
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;

  switch (method) {
    case 'initialize':
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: (params && params.protocolVersion) || DEFAULT_PROTOCOL,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      });
      return;
    case 'ping':
      if (!isNotification) send({ jsonrpc: '2.0', id, result: {} });
      return;
    case 'tools/list':
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return;
    case 'tools/call': {
      const name = params && params.name;
      let result;
      try {
        result = callTool(name, (params && params.arguments) || {});
      } catch (err) {
        send({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: `Error: ${err.message}` }],
            isError: true,
          },
        });
        return;
      }
      if (result === null) {
        send({
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${name}` },
        });
        return;
      }
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          isError: false,
        },
      });
      return;
    }
    default:
      if (!isNotification) {
        send({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        });
      }
  }
}

function main() {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    try {
      handle(message);
    } catch (err) {
      process.stderr.write(`[mcp] handler error: ${err.stack || err.message}\n`);
      if (message.id !== undefined && message.id !== null) {
        send({
          jsonrpc: '2.0',
          id: message.id,
          error: { code: -32603, message: `Internal error: ${err.message}` },
        });
      }
    }
  });
  process.stderr.write('[mcp] long-tail-lifeline survival oracle ready on stdio\n');
}

if (require.main === module) {
  main();
}

module.exports = { TOOLS, callTool, handle };
