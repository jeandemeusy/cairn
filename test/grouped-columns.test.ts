import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  followSentence,
  groupedColumns,
  splitColumnPatch,
} from '../app/(studio)/queries/grouped-columns';
import type { Builder } from '../lib/viz/builder';
import { finalizeConfig, type Options } from '../lib/viz/config';

/** "Relays served": a count and a sum by relay, and a share of the count. */
const relays: Builder = {
  groups: [{ column: 'relay' }],
  measures: [
    { fn: 'count', as: 'redemptions' },
    { fn: 'sum', columns: ['gigabytes'], as: 'gigabytes', format: 'gigabytes' },
  ],
  share: { of: 'redemptions' },
};
const saved = (options: Options, builder: Builder = relays) =>
  finalizeConfig('table', { steps: [], encoding: {}, options, builder }).options;

describe('the columns of a simple table that groups its rows', () => {
  it('are its groups, measures and share, without the total behind it', () => {
    assert.deepEqual(groupedColumns(relays), [
      'relay',
      'redemptions',
      'gigabytes',
      'share',
    ]);
    assert.equal(groupedColumns({ sort: [{ column: 'relay' }] }), null);
  });

  it('show a measure added later, and keep the hidden ones hidden', () => {
    const more: Builder = {
      ...relays,
      measures: [...relays.measures!, { fn: 'max', columns: ['time'], as: 'last' }],
    };
    // Saved with its columns listed, as every grouped table is.
    const all = followSentence(saved({}), relays, more);
    assert.deepEqual(saved(all, more).columns, groupedColumns(more));
    const some = followSentence(
      { columns: ['share', 'relay', 'gone'] },
      relays,
      more,
    );
    assert.deepEqual(some.columns, ['share', 'relay', 'last']);
  });

  it('keep a measure’s place and settings when it changes its name', () => {
    const renamed: Builder = {
      ...relays,
      measures: [relays.measures![0], { ...relays.measures![1], as: 'traffic' }],
    };
    assert.deepEqual(
      followSentence(
        {
          columns: ['gigabytes', 'relay'],
          tableColumns: {
            gigabytes: { bar: true },
            redemptions: { bar: true, parts: ['gigabytes'] },
          },
        },
        relays,
        renamed,
      ),
      {
        columns: ['traffic', 'relay'],
        tableColumns: {
          traffic: { bar: true },
          redemptions: { bar: true, parts: ['traffic'] },
        },
      },
    );
  });

  it('drop a format the sentence no longer sets, and carry a header along', () => {
    const plain: Builder = {
      ...relays,
      measures: [
        relays.measures![0],
        { fn: 'avg', columns: ['gigabytes'], as: 'average' },
      ],
    };
    const next = followSentence(
      saved({ labels: { gigabytes: 'downstream' } }),
      relays,
      plain,
    );
    assert.deepEqual(next.labels, { average: 'downstream' });
    assert.deepEqual(saved(next, plain).formats, { share: 'percent' });
  });

  it('give another group the place, not the settings, of the one before', () => {
    const payers: Builder = { ...relays, groups: [{ column: 'payer' }] };
    const link = { link: '/x?relay={{relay}}' };
    const next = followSentence(
      { columns: ['redemptions', 'relay'], tableColumns: { relay: link } },
      relays,
      payers,
    );
    assert.deepEqual(next.columns, ['redemptions', 'payer']);
    assert.deepEqual(next.tableColumns, { relay: link });
  });

  it('start over when the table stops or starts grouping', () => {
    const rows: Builder = { sort: [{ column: 'relay' }] };
    assert.deepEqual(followSentence({ columns: ['relay'] }, relays, rows), {});
    assert.deepEqual(followSentence({ columns: ['time'] }, rows, relays), {});
    assert.deepEqual(followSentence({ columns: ['time'] }, rows, rows), {
      columns: ['time'],
    });
  });

  it('take a header and a format from the tab as from the sentence', () => {
    const { builder, options } = splitColumnPatch(relays, {
      labels: { gigabytes: 'downstream', relay: 'Relay' },
    });
    assert.deepEqual(options, { labels: { relay: 'Relay' } });
    assert.deepEqual(saved(options, builder).labels, {
      relay: 'Relay',
      gigabytes: 'downstream',
    });
    const cleared = splitColumnPatch(relays, { formats: undefined });
    assert.equal(cleared.builder.measures![1].format, undefined);
    assert.deepEqual(saved(cleared.options, cleared.builder).formats, {
      share: 'percent',
    });
  });
});
