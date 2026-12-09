import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { adviseOnPlan, parsePlan } from '../lib/query/plan-advice';

// Shaped like EXPLAIN (FORMAT JSON), trimmed to the fields that are read.
const scan = (
  relation: string,
  rows: number,
  cost: number,
  extra: Record<string, unknown> = {},
) => ({
  'Node Type': 'Seq Scan',
  'Relation Name': relation,
  Alias: relation,
  'Startup Cost': 0,
  'Total Cost': cost,
  'Plan Rows': rows,
  'Plan Width': 40,
  ...extra,
});

const explained = (plan: Record<string, unknown>) => [{ Plan: plan }];

const kinds = (input: unknown) =>
  adviseOnPlan(input)?.findings.map((finding) => finding.kind) ?? [];
const kindsOf = (advice: ReturnType<typeof adviseOnPlan>) =>
  advice?.findings.map((finding) => finding.kind) ?? [];

describe('plan advice', () => {
  it('rejects what is not a plan', () => {
    assert.equal(adviseOnPlan(null), null);
    assert.equal(adviseOnPlan('nope'), null);
    assert.equal(adviseOnPlan([{}]), null);
    assert.equal(
      parsePlan('[{"Plan":{"Node Type":"Result"}}]')?.type,
      'Result',
    );
  });

  it('has nothing to say about a small indexed lookup', () => {
    const advice = adviseOnPlan(
      explained({
        'Node Type': 'Limit',
        'Total Cost': 8.3,
        'Plan Rows': 10,
        'Plan Width': 40,
        Plans: [
          {
            'Node Type': 'Index Scan',
            'Relation Name': 'account',
            'Total Cost': 8.3,
            'Plan Rows': 10,
            'Plan Width': 40,
            'Index Cond': "(address = '\\x01'::bytea)",
          },
        ],
      }),
    );
    assert.deepEqual(advice?.findings, []);
    assert.equal(advice?.totalCost, 8.3);
    assert.equal(advice?.rows, 10);
  });

  it('ranks the three nodes that cost the most on their own', () => {
    const advice = adviseOnPlan(
      explained({
        'Node Type': 'Hash Join',
        'Total Cost': 5000,
        'Plan Rows': 50,
        'Plan Width': 8,
        Plans: [
          scan('log', 50, 4000),
          {
            'Node Type': 'Hash',
            'Total Cost': 600,
            'Plan Rows': 10,
            'Plan Width': 8,
            Plans: [scan('account', 10, 500)],
          },
        ],
      }),
    );
    assert.deepEqual(
      advice?.expensive.map((node) => [node.type, node.relation, node.ownCost]),
      [
        ['Seq Scan', 'log', 4000],
        ['Seq Scan', 'account', 500],
        ['Hash Join', null, 400],
      ],
    );
  });

  it('flags a sequential scan of a large table with a filter', () => {
    const advice = adviseOnPlan(
      explained(
        scan('log', 2_400_000, 91_000, { Filter: '(block_number > 100)' }),
      ),
    );
    assert.ok(kindsOf(advice).includes('seq-scan'));
    assert.match(advice?.findings[0].problem ?? '', /log/);
    assert.match(advice?.findings[0].fix ?? '', /block range/);
    // Without a filter it is a plain read, not a missing predicate.
    assert.ok(
      !kinds(explained(scan('log', 2_400_000, 91_000))).includes('seq-scan'),
    );
    assert.ok(
      !kinds(explained(scan('log', 900, 40, { Filter: '(a = 1)' }))).includes(
        'seq-scan',
      ),
    );
  });

  it('flags a selective filter over a table too big to read', () => {
    assert.ok(
      kinds(
        explained(scan('log', 12, 450_000, { Filter: '(topic = 1)' })),
      ).includes('seq-scan'),
    );
  });

  it('flags a nested loop over a large estimate', () => {
    const plan = {
      'Node Type': 'Nested Loop',
      'Total Cost': 900_000,
      'Plan Rows': 300_000,
      'Plan Width': 16,
      Plans: [
        scan('log', 300_000, 20_000),
        {
          'Node Type': 'Index Scan',
          'Relation Name': 'account',
          'Total Cost': 2,
          'Plan Rows': 1,
          'Plan Width': 8,
        },
      ],
    };
    assert.ok(kinds(explained(plan)).includes('nested-loop'));
    assert.ok(
      !kinds(
        explained({
          ...plan,
          'Plan Rows': 20,
          Plans: [scan('log', 20, 40), plan.Plans[1]],
        }),
      ).includes('nested-loop'),
    );
  });

  it('flags a sort too large for memory', () => {
    const advice = adviseOnPlan(
      explained({
        'Node Type': 'Limit',
        'Total Cost': 10,
        'Plan Rows': 5,
        'Plan Width': 200,
        Plans: [
          {
            'Node Type': 'Sort',
            'Total Cost': 400_000,
            'Plan Rows': 1_000_000,
            'Plan Width': 200,
            Plans: [scan('log', 1_000_000, 50_000)],
          },
        ],
      }),
    );
    assert.deepEqual(kindsOf(advice), ['spill']);
    assert.match(advice?.findings[0].problem ?? '', /191 MB/);
  });

  it('flags a large result without a LIMIT, and not with one', () => {
    assert.ok(
      kinds(explained(scan('log', 500_000, 30_000))).includes('no-limit'),
    );
    assert.ok(
      !kinds(
        explained({
          'Node Type': 'Limit',
          'Total Cost': 30_000,
          'Plan Rows': 500_000,
          'Plan Width': 8,
          Plans: [scan('log', 500_000, 30_000)],
        }),
      ).includes('no-limit'),
    );
  });

  it('flags a relation scanned twice', () => {
    const advice = adviseOnPlan(
      explained({
        'Node Type': 'Append',
        'Total Cost': 6000,
        'Plan Rows': 20,
        'Plan Width': 8,
        Plans: [scan('log', 10, 3000), scan('log', 10, 3000)],
      }),
    );
    assert.deepEqual(kindsOf(advice), ['repeated-scan']);
    assert.match(advice?.findings[0].fix ?? '', /MATERIALIZED/);
  });

  it('flags a function over a column in a filter', () => {
    const advice = adviseOnPlan(
      explained(
        scan('account', 50, 8_000, {
          Filter: "(lower((label)::text) = 'exit'::text)",
        }),
      ),
    );
    assert.deepEqual(kindsOf(advice), ['non-sargable']);
    assert.match(advice?.findings[0].problem ?? '', /lower\(\)/);
    // A plain comparison, or an IN list, is not a function.
    assert.deepEqual(
      kinds(
        explained(
          scan('account', 50, 8_000, { Filter: "(id = ANY ('{1,2}'::int[]))" }),
        ),
      ),
      [],
    );
  });
});
