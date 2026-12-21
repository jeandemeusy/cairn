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
