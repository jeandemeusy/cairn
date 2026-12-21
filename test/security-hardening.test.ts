import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

describe('addressBucket', () => {
  it('keeps IPv4 and maps IPv4-in-IPv6 onto it', async () => {
    const { addressBucket } = await import('../lib/auth/session');
    assert.equal(addressBucket('203.0.113.9'), '203.0.113.9');
    assert.equal(addressBucket('::ffff:203.0.113.9'), '203.0.113.9');
    assert.equal(addressBucket('::FFFF:cb00:7109'), '203.0.113.9');
    assert.equal(addressBucket('unknown'), 'unknown');
  });

  it('collapses an IPv6 address to its /64, however it is written', async () => {
    const { addressBucket } = await import('../lib/auth/session');
    const a = addressBucket('2001:db8:1:2:3:4:5:6');
    assert.equal(a, addressBucket('2001:0db8:0001:0002::1'));
    assert.equal(a, addressBucket('2001:DB8:1:2:ffff:ffff:ffff:ffff'));
    assert.notEqual(a, addressBucket('2001:db8:1:3::1'));
    const mapped64 = addressBucket('64:ff9b::1.2.3.4');
    assert.equal(mapped64, addressBucket('64:ff9b::9.9.9.9'));
    assert.equal(mapped64, addressBucket('64:ff9b:0:0:1::1'));
    assert.equal(
      addressBucket('2001:db8::1.2.3.4'),
      addressBucket('2001:db8::7.7.7.7'),
    );
    assert.equal(addressBucket('::1'), addressBucket('0:0:0:0:9::2'));
  });
});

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
    for (let n = 0; n < 20; n += 1) read();
    assert.throws(read, (error: { status?: number }) => error.status === 429);
  });

  it('counts an IPv6 address by its /64', async () => {
    const limits = await import('../lib/api/rate-limit');
    process.env.CAIRN_READ_RATE_LIMIT = '2';
    limits.resetReadLimits();
    const read = (ip: string) =>
      limits.limitReader(
        new Request('https://cairn.test/x', {
          headers: { 'x-forwarded-for': ip },
        }),
      );
    read('2001:db8:5:5::1');
    read('2001:db8:5:5::2');
    assert.throws(
      () => read('2001:db8:5:5:9::3'),
      (error: { status?: number }) => error.status === 429,
    );
    read('2001:db8:5:6::1');
  });
});
