'use strict';

/**
 * Offline test for the MCP stdio server (`npm test`).
 *
 * Spawns src/mcp.js, speaks newline-delimited JSON-RPC 2.0 to it, and
 * verifies initialize / tools/list / tools/call round-trips plus error
 * handling. Read-only against the local store; no key, no network.
 */

const { spawn } = require('child_process');
const path = require('path');

function assert(cond, msg) {
  if (!cond) {
    console.error(`FAIL: ${msg}`);
    process.exit(1);
  }
}

async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'mcp.js')], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  server.stderr.on('data', (d) => (stderr += d));

  const pending = new Map();
  let buffer = '';
  server.stdout.on('data', (d) => {
    buffer += d;
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });

  let nextId = 1;
  function rpc(method, params) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}; stderr: ${stderr}`)), 10000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  try {
    const init = await rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'test', version: '0' },
    });
    assert(init.result && init.result.serverInfo.name === 'long-tail-lifeline', 'initialize returns serverInfo');
    assert(init.result.capabilities.tools, 'initialize advertises tools capability');
    server.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

    const list = await rpc('tools/list', {});
    const names = list.result.tools.map((t) => t.name);
    for (const expected of ['survival_check', 'graveyard', 'dying_watchlist', 'cohort_stats']) {
      assert(names.includes(expected), `tools/list should include ${expected}, got ${names.join(',')}`);
    }
    const check = list.result.tools.find((t) => t.name === 'survival_check');
    assert(check.inputSchema.required.includes('mint'), 'survival_check requires mint');

    const stats = await rpc('tools/call', { name: 'cohort_stats', arguments: {} });
    assert(stats.result.isError === false, 'cohort_stats call should not error');
    const statsBody = JSON.parse(stats.result.content[0].text);
    assert(typeof statsBody.cohortTracked === 'number', 'cohort_stats returns cohortTracked');
    assert(
      statsBody.cohortJudged + statsBody.stillbornCount + statsBody.insufficientCount === statsBody.cohortTracked,
      'cohort accounting closes over MCP too'
    );

    const unknown = await rpc('tools/call', {
      name: 'survival_check',
      arguments: { mint: 'NoSuchMint1111111111111111111111111111111' },
    });
    const unknownBody = JSON.parse(unknown.result.content[0].text);
    assert(unknownBody.found === false, 'unknown mint must return found=false, not an invented score');

    const grave = await rpc('tools/call', { name: 'graveyard', arguments: { limit: 5 } });
    const graveBody = JSON.parse(grave.result.content[0].text);
    assert(Array.isArray(graveBody.dead), 'graveyard returns dead array');
    assert(graveBody.dead.length <= 5, 'graveyard respects limit');

    const badTool = await rpc('tools/call', { name: 'nope', arguments: {} });
    assert(badTool.error && badTool.error.code === -32602, 'unknown tool returns -32602');

    const badMethod = await rpc('resources/list', {});
    assert(badMethod.error && badMethod.error.code === -32601, 'unknown method returns -32601');

    console.log('[test] MCP stdio server: PASS (initialize, tools/list, 3 tool calls, error codes)');
  } finally {
    server.stdin.end();
    server.kill();
  }
}

main().catch((err) => {
  console.error(`FAIL: ${err.message}`);
  process.exit(1);
});
