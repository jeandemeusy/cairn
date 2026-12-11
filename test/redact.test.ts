import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';

import { route } from '../lib/api/handler';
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
    assert.equal(
      redact('GET /api/v1/queries/cairn_t_short'),
      'GET /api/v1/queries/cairn_t_short',
    );
    const error = new Error('x');
    assert.equal(redact(error), error);
  });
});

describe('redact against log forging', () => {
  it('never decodes what it logs', () => {
    assert.equal(redact('GET /x%0Ay'), 'GET /x%0Ay');
    assert.equal(redact('GET /x%0D%0Ay'), 'GET /x%0D%0Ay');
  });

  it('escapes real control characters', () => {
    assert.equal(
      redact('a\nb\rc\td\u2028e\u0007'),
      'a\\nb\\rc\\td\\u2028e\\u0007',
    );
  });

  it('masks an encoded token even beside an invalid escape', () => {
    const encoded = `cairn%5Ft%5F${TOKEN.slice(8).replace('-', '%2D')}`;
    const text = redact(`GET /100%/${encoded}/x%zz`) as string;
    assert.equal(text, 'GET /100%/cairn_t_[redacted]/x%zz');
  });

  it('masks a Bearer value with an encoded space', () => {
    assert.equal(redact('Bearer%20abc.DEF'), 'Bearer%20[redacted]');
  });
});

describe('route logging', () => {
  const fail = async (error: unknown, path = '/api/v1/x') => {
    const log = mock.method(console, 'error', () => {});
    try {
      const response = await route(async () => {
        throw error;
      })(new Request(`http://localhost${path}`), undefined);
      return {
        status: response.status,
        lines: log.mock.calls.map((c) => c.arguments.join(' ')),
      };
    } finally {
      log.mock.restore();
    }
  };

  it('keeps the pg code and detail, masks a token, stays on one line per field', async () => {
    const error = Object.assign(new Error(`bad ${TOKEN}\nforged line`), {
      code: '23505',
      detail: 'Key (slug)=(a) already exists.',
    });
    const { status, lines } = await fail(error, '/api/v1/x%0Ay');
    assert.equal(status, 500);
    const text = lines.join('\n');
    assert.match(text, /23505/);
    assert.match(text, /already exists/);
    assert.equal(text.includes(TOKEN), false);
    assert.equal(text.includes('/api/v1/x%0Ay'), true);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].includes('\n'), false);
  });
});
