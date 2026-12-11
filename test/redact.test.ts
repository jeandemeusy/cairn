import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { redact } from '../lib/api/redact';

const TOKEN = `cairn_t_${'AbC-_123'.repeat(5).slice(0, 43)}`;

describe('redact', () => {
  it('masks an API token typed into a path', () => {
    const line = redact(`GET /api/v1/queries/${TOKEN}`);
    assert.equal(line, 'GET /api/v1/queries/cairn_t_[redacted]');
  });

  it('masks it in an error message and a stack', () => {
    const text = redact(`Error: no query ${TOKEN} at x (a.ts:1)`) as string;
    assert.equal(text.includes(TOKEN), false);
    assert.match(text, /^Error: no query cairn_t_\[redacted\] at x/);
  });

  it('masks a percent-encoded token', () => {
    const encoded = encodeURIComponent(TOKEN).replace('cairn', 'c%61irn');
    assert.equal((redact(`/x/${encoded}`) as string).includes('AbC'), false);
  });

  it('masks a bearer value', () => {
    assert.equal(
      redact('failed with Authorization: Bearer abc.DEF-123_xyz'),
      'failed with Authorization: Bearer [redacted]',
    );
  });

  it('leaves ordinary text and non-strings alone', () => {
    assert.equal(redact('GET /api/v1/queries/cairn_t_short'), 'GET /api/v1/queries/cairn_t_short');
    const error = new Error('x');
    assert.equal(redact(error), error);
  });
});
