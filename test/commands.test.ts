/** The commands the studio offers to copy. */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { it } from 'node:test';

import { highlightCode } from '../app/(studio)/code-highlight';
import {
  SETTINGS_PAGES,
  settingsPagesFor,
} from '../app/(studio)/settings/settings-pages';
import {
  chartAddress,
  curlCommand,
  mcpCommand,
  mcpConfig,
  resultAddress,
  shellQuote,
  TOKEN_PLACEHOLDER,
} from '../lib/commands';
import { enabled } from '../lib/mcp/enabled';

const ORIGIN = 'https://cairn.example.org';

/** What a shell passes on, one argument a line, with `name` standing in for a program. */
const args = (command: string, name: string) =>
  execFileSync(
    'sh',
    ['-c', `${name}() { printf '%s\\n' "$@"; }\n${command}`],
    { encoding: 'utf8' },
  )
    .trimEnd()
    .split('\n');

it('writes curl commands a shell reads as meant', () => {
  const url = `${ORIGIN}/api/v1/queries/a/results?network=all&p.name=x`;
  assert.deepEqual(args(curlCommand(url), 'curl'), [url]);
  assert.deepEqual(args(curlCommand(url, TOKEN_PLACEHOLDER), 'curl'), [
    '-H',
    `Authorization: Bearer ${TOKEN_PLACEHOLDER}`,
    url,
  ]);
  const hostile = `it's $(echo no) \`echo no\` "x" & ; *`;
  assert.deepEqual(args(`curl ${shellQuote(hostile)}`, 'curl'), [hostile]);
});

it('addresses a result and a chart with the filters that are set', () => {
  assert.equal(
    resultAddress(ORIGIN, 'daily', 'jura', { day: '2026-01-01', none: '' }),
    `${ORIGIN}/api/v1/queries/daily/results?network=jura&p.day=2026-01-01&limit=10000`,
  );
  const chart = new URL(
    chartAddress(ORIGIN, 'an-id', 'all', {
      network: 'jura',
      range: '7d',
      client: "0x1&v.range=1d'",
      off: undefined,
    }, ['jura', 'dev']),
  );
  assert.equal(chart.pathname, '/api/v1/visualizations/an-id/data');
  assert.deepEqual(
    [...chart.searchParams],
    [
      ['network', 'all'],
      ['v.network', 'jura'],
      ['v.range', '7d'],
      ['v.client', "0x1&v.range=1d'"],
      ['source', 'jura'],
      ['source', 'dev'],
    ],
  );
});

it('connects an assistant, with a header only when there is a token', () => {
  const base = ['mcp', 'add', '--transport', 'http', 'cairn', `${ORIGIN}/mcp`];
  assert.deepEqual(args(mcpCommand(ORIGIN), 'claude'), base);
  assert.deepEqual(args(mcpCommand(ORIGIN, TOKEN_PLACEHOLDER), 'claude'), [
    ...base,
    '--header',
    `Authorization: Bearer ${TOKEN_PLACEHOLDER}`,
  ]);
  assert.deepEqual(JSON.parse(mcpConfig(ORIGIN)).mcpServers.cairn, {
    type: 'http',
    url: `${ORIGIN}/mcp`,
  });
  assert.equal(
    JSON.parse(mcpConfig(ORIGIN, TOKEN_PLACEHOLDER)).mcpServers.cairn.headers
      .Authorization,
    `Bearer ${TOKEN_PLACEHOLDER}`,
  );
});

it('reads the MCP switch each time', () => {
  const before = process.env.CAIRN_MCP;
  try {
    for (const value of ['off', ' False ', '0', 'no']) {
      process.env.CAIRN_MCP = value;
      assert.equal(enabled(), false, value);
    }
    process.env.CAIRN_MCP = 'on';
    assert.equal(enabled(), true);
    delete process.env.CAIRN_MCP;
    assert.equal(enabled(), true);
  } finally {
    if (before === undefined) delete process.env.CAIRN_MCP;
    else process.env.CAIRN_MCP = before;
  }
});

it('offers each role the pages it may open', () => {
  const titles = (role?: 'viewer' | 'editor' | 'admin') =>
    settingsPagesFor(role).map((page) => page.title);
  assert.deepEqual(titles(), ['Lineage']);
  assert.deepEqual(titles('viewer'), ['Lineage']);
  assert.ok(titles('editor').includes('Bundles'));
  assert.ok(!titles('editor').includes('Users'));
  assert.deepEqual(
    titles('admin'),
    SETTINGS_PAGES.map((page) => page.title),
  );
});

it('colours commands and JSON without changing a character', () => {
  const url = "https://cairn.test/a?v.client=it's";
  const command = mcpCommand('https://cairn.test', TOKEN_PLACEHOLDER);
  const config = mcpConfig('https://cairn.test', TOKEN_PLACEHOLDER);
  for (const [text, language] of [
    [curlCommand(url), 'shell'],
    [command, 'shell'],
    [config, 'json'],
    ['{"n": -1.5e3, "off": null, "bad', 'json'],
    [url, undefined],
  ] as const)
    assert.equal(
      highlightCode(text, language)
        .map((token) => token.text)
        .join(''),
      text,
    );
  const kinds = (text: string, language: 'shell' | 'json') =>
    new Map(
      highlightCode(text, language).map((token) => [token.text, token.kind]),
    );
  assert.equal(kinds(command, 'shell').get('claude'), 'keyword');
  assert.equal(kinds(command, 'shell').get('--transport'), 'function');
  assert.equal(kinds(config, 'json').get('"url"'), 'function');
  assert.equal(kinds(config, 'json').get('"http"'), 'string');
});
