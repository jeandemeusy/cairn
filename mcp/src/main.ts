#!/usr/bin/env node
/**
 * A read-only MCP server for a Cairn instance, over stdio.
 *
 *   CAIRN_URL=https://cairn.example.org node mcp/src/main.ts
 *
 * It reads the instance's public API and nothing else: no credentials are sent,
 * so private queries, charts and dashboards are not visible to it.
 */
import { createInterface } from 'node:readline';

import { createClient } from './api.ts';
import { handleLine } from './protocol.ts';
import { tools } from './tools.ts';

const url = process.env.CAIRN_URL;
if (!url) {
  process.stderr.write('Set CAIRN_URL to the address of the Cairn instance, e.g. https://cairn.example.org\n');
  process.exit(1);
}
try {
  new URL(url);
} catch {
  process.stderr.write(`CAIRN_URL is not a valid address: ${url}\n`);
  process.exit(1);
}

const server = { name: 'cairn', version: '0.1.0', tools, client: createClient(url) };

const lines = createInterface({ input: process.stdin });
let pending = 0;
let closed = false;

lines.on('line', (line) => {
  if (!line.trim()) return;
  pending += 1;
  void handleLine(line, server)
    .then((answer) => {
      // stdout carries the protocol and nothing else: logs go to stderr.
      if (answer) process.stdout.write(`${JSON.stringify(answer)}\n`);
    })
    .catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    })
    .finally(() => {
      pending -= 1;
      if (closed && pending === 0) process.exit(0);
    });
});

lines.on('close', () => {
  closed = true;
  if (pending === 0) process.exit(0);
});
