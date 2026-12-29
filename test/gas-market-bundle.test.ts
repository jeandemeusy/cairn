import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import pg from 'pg';
import { builtinSource } from './builtin-source';
import { adminUrl } from './support';
import { parseBundle } from '../lib/bundles/format';
import { compile } from '../lib/query/compile';
import type { ColumnType } from '../lib/query/columns';
import { parseConfig, parseType } from '../lib/viz/config';
import { buildSql, parseSteps } from '../lib/viz/transform';
import { parseVariables } from '../lib/viz/variables';
import { parseWidgetOptions } from '../lib/viz/widgets';

type Chart = {
  key: string;
  query: string;
  type: string;
  config: { sql?: string; steps?: unknown[] };
};
type Query = { slug: string; sql: string };

const load = async () =>
  JSON.parse(await readFile('examples/bundles/gas-market.json', 'utf8'));

describe('gas market bundle', () => {
  it('passes the checks an import makes', async () => {
    const raw = await load();
    const bundle = parseBundle(raw);
    assert.equal(bundle.name, 'gas-market');
    for (const chart of raw.charts as Chart[]) {
      parseType(chart.type);
      parseConfig(chart.config);
      parseSteps(chart.config.steps ?? []);
    }
    for (const dashboard of raw.dashboards) {
      parseVariables(dashboard.variables);
      for (const [index, widget] of dashboard.widgets.entries()) {
        parseWidgetOptions(widget.options, `widgets[${index}]`);
        if (widget.chart)
          assert.ok(
            raw.charts.some((chart: Chart) => chart.key === widget.chart),
            widget.chart,
          );
      }
    }
  });

  // Runs every query on block_fee-shaped rows, then every chart on its stored result.
  it(
    'computes the figures from block_fee rows',
    { skip: !adminUrl && 'TEST_ADMIN_DATABASE_URL not set' },
    async () => {
      const raw = await load();
      const client = new pg.Client({ connectionString: adminUrl ?? undefined });
      await client.connect();
      try {
        // Same layout as blokli-light's migration 0004_block_fee.sql.
        await client.query(`CREATE TEMP TABLE block_fee (
        number bigint PRIMARY KEY, hash bytea NOT NULL, timestamp timestamptz NOT NULL,
        base_fee_per_gas numeric NOT NULL, gas_used bigint NOT NULL, gas_limit bigint NOT NULL,
        tx_count integer NOT NULL, blob_gas_used bigint, excess_blob_gas bigint,
        priority_fee_p10 numeric, priority_fee_p25 numeric, priority_fee_p50 numeric,
        priority_fee_p75 numeric, priority_fee_p90 numeric
      )`);
        const gwei = 1_000_000_000;
        // number, time, base fee, gas used, tx count, p50 tip (null: no transactions)
        const blocks: [
          number,
          string,
          number,
          number,
          number,
          number | null,
        ][] = [
          [100, '2026-12-20T10:00:05Z', 10, 10, 1, 1 * gwei],
          [101, '2026-12-20T10:20:00Z', 12, 20, 2, 2 * gwei],
          [102, '2026-12-20T10:40:00Z', 14, 30, 3, 3 * gwei],
          [103, '2026-12-20T11:00:00Z', 20, 50, 5, 4 * gwei],
          [104, '2026-12-20T11:20:00Z', 22, 50, 5, 6 * gwei],
          [105, '2026-12-20T11:40:00Z', 24, 0, 0, null],
        ];
        for (const [number, time, baseFee, gasUsed, txs, p50] of blocks) {
          await client.query(
            `INSERT INTO block_fee VALUES ($1, decode(repeat('ab', 32), 'hex'), $2, $3, $4, 100, $5, NULL, NULL,
             $6::numeric / 10, $6::numeric / 2, $6, $6::numeric * 2, $6::numeric * 10)`,
            [number, time, baseFee, gasUsed, txs, p50],
          );
        }

        const results = new Map<
          string,
          { table: string; columns: { name: string; type: ColumnType }[] }
        >();
        const types: Record<number, ColumnType> = {
          20: 'bigint',
          23: 'integer',
          25: 'text',
          701: 'float',
          1700: 'numeric',
          1184: 'timestamptz',
        };
        for (const query of raw.queries as Query[]) {
          const table = `result_${query.slug.replaceAll('-', '_')}`;
          const { text } = await compile(query.sql, [], async (slug) =>
            builtinSource(slug),
          );
          await client.query(`CREATE TEMP TABLE ${table} AS ${text}`);
          const fields = (await client.query(`SELECT * FROM ${table} LIMIT 0`))
            .fields;
          results.set(query.slug, {
            table,
            columns: fields.map((field) => ({
              name: field.name,
              type: types[field.dataTypeID] ?? 'text',
            })),
          });
        }
        const rows = async (slug: string) =>
          (await client.query(`SELECT * FROM ${results.get(slug)!.table}`))
            .rows;

        const hourly = await rows('gas-market-hourly');
        assert.deepEqual(
          hourly.map((row) => [
            Number(row.blocks),
            Number(row.empty_blocks),
            Number(row.transactions),
            Number(row.base_fee_wei),
            Number(row.base_fee_min_wei),
            Number(row.base_fee_max_wei),
            Number(row.tip_p50_wei) / gwei,
            Number(row.utilization).toFixed(4),
          ]),
          [
            [3, 0, 6, 12, 10, 14, 2, '0.2000'],
            // The empty block counts for use and base fee, not for the tip median.
            [3, 1, 10, 22, 20, 24, 5, '0.3333'],
          ],
        );
        assert.equal(
          Number(hourly[1].base_fees_xdai),
          (20 * 50 + 22 * 50) / 1e18,
        );
        assert.equal(Number(hourly[0].tip_p90_wei), 20 * gwei);

        const recent = await rows('gas-market-recent-blocks');
        assert.deepEqual(
          recent.map((row) => Number(row.block)),
          [100, 101, 102, 103, 104, 105],
        );

        const charts = new Map<string, Record<string, unknown>[]>();
        for (const chart of raw.charts as Chart[]) {
          const result = results.get(chart.query)!;
          const steps = parseSteps(chart.config.steps ?? []);
          const built = buildSql(
            { sql: `SELECT * FROM ${result.table}`, columns: result.columns },
            steps,
            { range: 'all', network: 'gnosis' },
          );
          let sql = built.sql + built.orderBy;
          if (chart.config.sql)
            sql = chart.config.sql.replaceAll('{{result}}', `(${sql})`);
          charts.set(chart.key, (await client.query(sql, built.values)).rows);
        }
        const one = (key: string, column: string) =>
          Number(charts.get(key)![0][column]);
        assert.equal(one('gas-market/tip-now', 'tip'), 3 * gwei);
        assert.equal(charts.get('gas-market/tip-now')![0].gwei, '3 gwei');
        assert.equal(one('gas-market/base-fee-now', 'base_fee_wei'), 24);
        assert.equal(
          one('gas-market/utilization-now', 'utilization'),
          160 / 600,
        );
        assert.equal(one('gas-market/transactions-now', 'transactions'), 16);
        assert.equal(charts.get('gas-market/tips')!.length, 2);
        assert.equal(charts.get('gas-market/recent-tips')!.length, 6);

        const coverage = async () =>
          (
            await client.query(
              raw.queries.find(
                (query: Query) => query.slug === 'gas-market-coverage',
              ).sql,
            )
          ).rows[0];
        assert.deepEqual(
          [
            Number((await coverage()).blocks),
            Number((await coverage()).missing_blocks),
          ],
          [6, 0],
        );
        await client.query(
          `INSERT INTO block_fee SELECT 107, hash, timestamp + interval '10 seconds', 24, 0, 100, 0 FROM block_fee WHERE number = 105`,
        );
        assert.equal(Number((await coverage()).missing_blocks), 1);
      } finally {
        await client.end();
      }
    },
  );
});
