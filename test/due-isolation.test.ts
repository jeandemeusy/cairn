import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { collectDue } from '../lib/query/due-isolation';

describe('collectDue', () => {
  it('skips an item whose check throws, logs its label, and keeps the others', async () => {
    const logged: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void logged.push(args);
    try {
      const jobs = await collectDue(
        ['good-a', 'broken', 'good-b'],
        (slug) => slug,
        async (slug) => {
          if (slug === 'broken') throw new Error('boom');
          return [`${slug}:jura`, `${slug}:dev`];
        },
      );
      assert.deepEqual(jobs, [
        'good-a:jura',
        'good-a:dev',
        'good-b:jura',
        'good-b:dev',
      ]);
    } finally {
      console.error = original;
    }
    assert.equal(logged.length, 1);
    assert.match(String(logged[0][0]), /broken/);
    assert.equal(logged[0][1], 'boom');
  });

  it('isolates a query/network pair inside a query', async () => {
    const original = console.error;
    console.error = () => undefined;
    try {
      const jobs = await collectDue(
        ['q'],
        (slug) => slug,
        (slug) =>
          collectDue(
            ['jura', 'dev'],
            (network) => `${slug} on ${network}`,
            async (network) => {
              if (network === 'jura') throw new Error('boom');
              return [network];
            },
          ),
      );
      assert.deepEqual(jobs, ['dev']);
    } finally {
      console.error = original;
    }
  });
  it('keeps going when a check throws something that is not an Error', async () => {
    const original = console.error;
    console.error = () => {};
    try {
      const jobs = await collectDue(
        ['bad', 'good'],
        (slug) => slug,
        async (slug) => {
          if (slug === 'bad') throw undefined;
          return [slug];
        },
      );
      assert.deepEqual(jobs, ['good']);
    } finally {
      console.error = original;
    }
  });
});
