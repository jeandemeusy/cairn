#!/usr/bin/env node
/**
 * A read-only MCP server for a Cairn instance, over stdio.
 *
 *   CAIRN_URL=https://cairn.example.org node mcp/src/main.ts
 *
 * It reads the instance's JSON API with GET requests and nothing else. Without
 * CAIRN_TOKEN it sends no credentials and sees what an anonymous visitor sees.
 * With a read-only API token (cairn_t_...) it sees what the token's account
 * sees, private items included. The token is never printed.
 */
import { createInterface } from 'node:readline';

import { createClient, parseToken } from './api.ts';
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

let token: string | undefined;
try {
  token = parseToken(process.env.CAIRN_TOKEN, url);
} catch (error) {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exit(1);
}

const server = { name: 'cairn', version: '0.1.0', tools, client: createClient(url, fetch, token) };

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
