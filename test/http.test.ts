import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { json } from '../lib/http';

describe('json', () => {
  const large = { rows: Array.from({ length: 500 }, (_, i) => ({ i })) };
  const request = new Request('http://localhost/api/v1/queries', {
    headers: { 'accept-encoding': 'gzip, br' },
  });

  // Next compresses what it serves. A response that is already encoded here
  // is stripped of its Content-Encoding on the way out (from Next 16.5) and
  // then compressed again, so the client gets a body it cannot read.
  it('leaves compression to Next, whatever the client accepts', async () => {
    const response = await json(request, large);
    assert.equal(response.headers.get('content-encoding'), null);
    assert.deepEqual(await response.json(), large);
  });

  it('serves JSON with the status and headers it is given', async () => {
    const response = await json(
      request,
      { error: 'Internal error' },
      { status: 500, headers: { 'cache-control': 'no-store' } },
    );
    assert.equal(response.status, 500);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(
      response.headers.get('content-type'),
      'application/json; charset=utf-8',
    );
  });
});
