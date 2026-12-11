import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { readBody, readBytes } from '../lib/api/handler';
import { HttpError } from '../lib/api/errors';

/** A POST whose body arrives in chunks, with no Content-Length. */
function chunked(chunks: string[], headers: Record<string, string> = {}) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Request('https://cairn.test/x', {
    method: 'POST',
    headers,
    body: stream,
    duplex: 'half',
  } as RequestInit);
}

const status = async (work: Promise<unknown>) => {
  try {
    await work;
    return 200;
  } catch (error) {
    if (error instanceof HttpError) return error.status;
    throw error;
  }
};

describe('request body limits', () => {
  it('reads a normal JSON body unchanged', async () => {
    const request = new Request('https://cairn.test/x', {
      method: 'POST',
      body: JSON.stringify({ a: 1, b: 'é' }),
    });
    assert.deepEqual(await readBody(request), { a: 1, b: 'é' });
  });

  it('refuses a JSON body over the default cap with 413, chunked or not', async () => {
    const big = JSON.stringify({ filler: 'x'.repeat(1024 * 1024) });
    const declared = new Request('https://cairn.test/x', {
      method: 'POST',
      body: big,
    });
    assert.equal(await status(readBody(declared)), 413);
    const streamed = chunked([big.slice(0, 600_000), big.slice(600_000)]);
    assert.equal(streamed.headers.get('content-length'), null);
    assert.equal(await status(readBody(streamed)), 413);
  });

  it('lets a route raise or lower the cap', async () => {
    const body = JSON.stringify({ filler: 'x'.repeat(2000) });
    assert.equal(await status(readBody(chunked([body]), 100)), 413);
    assert.equal(await status(readBody(chunked([body]), 10_000)), 200);
  });

  it('does not trust a Content-Length that undersells the body', async () => {
    const request = chunked(['x'.repeat(500)], { 'content-length': '5' });
    assert.equal(await status(readBytes(request, 100)), 413);
  });

  it('still answers 400 for a body that is not a JSON object', async () => {
    assert.equal(await status(readBody(chunked(['nope']))), 400);
    assert.equal(await status(readBody(chunked(['[1]']))), 400);
    assert.equal(await status(readBody(chunked([]))), 400);
  });
});
