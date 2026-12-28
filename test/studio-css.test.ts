import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const studio = readFileSync(
  new URL('../app/(studio)/studio.css', import.meta.url),
  'utf8',
);

function rule(selector: string): string {
  const start = studio.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, `no ${selector} rule`);
  return studio.slice(
    studio.indexOf('{', start) + 1,
    studio.indexOf('}', start),
  );
}

describe('studio.css chart frames', () => {
  it('a compact tile clips its chart card instead of scrolling it', () => {
    const body = rule('.dashboard-cell.is-compact > .chart-card');
    assert.match(body, /overflow:\s*hidden/);
    assert.doesNotMatch(body, /overflow:\s*(auto|scroll)/);
  });
});

describe('studio.css dashboard bar', () => {
  it('leaves the calendar buttons to their own layout', () => {
    const body = rule('.dashboard-vars .network-switch button:not(.date-pop *)');
    assert.match(body, /display:\s*inline-flex/);
    assert.ok(!studio.includes('\n.dashboard-vars .network-switch button {'));
  });
});

describe('studio.css state colours', () => {
  const globals = readFileSync(
    new URL('../app/globals.css', import.meta.url),
    'utf8',
  );

  it('uses the --ok and --danger tokens, not --good, --bad or raw hex', () => {
    for (const css of [studio, globals])
      assert.doesNotMatch(css, /var\(--(good|bad)(-ink)?\b/);
    assert.doesNotMatch(globals, /--(good|bad)(-ink)?:/);
    for (const hex of ['#2e8b57', '#c0392b', '#1f6b41', '#2e9b63', '#b03a2e'])
      assert.ok(!studio.includes(hex), `${hex} in studio.css`);
    assert.ok(!studio.includes('rgb(46 155 99'), 'raw green in studio.css');
  });
});
