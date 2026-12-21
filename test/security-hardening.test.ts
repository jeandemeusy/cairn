import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

describe('limitReader', () => {
  afterEach(async () => {
    const limits = await import('../lib/api/rate-limit');
    delete process.env.CAIRN_READ_RATE_LIMIT;
    delete process.env.CAIRN_TRUSTED_PROXIES;
    limits.resetReadLimits();
  });

  it('counts callers whose address is unknown in one shared bucket', async () => {
    const limits = await import('../lib/api/rate-limit');
    process.env.CAIRN_READ_RATE_LIMIT = '2';
    process.env.CAIRN_TRUSTED_PROXIES = '0';
    limits.resetReadLimits();
    const read = () => limits.limitReader(new Request('https://cairn.test/x'));
    read();
    read();
    assert.throws(read, (error: { status?: number }) => error.status === 429);
  });
});
