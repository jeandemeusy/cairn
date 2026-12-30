/**
 * A made-up bundle, and the made-up data its queries read: a shop's sales. The
 * tests of what Cairn does with a bundle use this one, so that they do not
 * depend on what the bundles under examples/ hold.
 */

import { Client } from 'pg';

import { adminUrl } from './support';

/** The sales there are, one every 37 minutes and 100 blocks. */
export const SALES = 400;
/** The block of the last one. */
export const LAST_BLOCK = 1_000_000 + SALES * 100;

/**
 * Creates the shop's tables in a data source and lets its reader read them.
 * Answers with superuser access to that database, to change its data.
 */
export async function createShop(sourceUrl: string): Promise<string> {
  const source = new URL(sourceUrl);
  const url = new URL(adminUrl as string);
  url.pathname = source.pathname;
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query(`
      CREATE TABLE item (name text PRIMARY KEY, price numeric NOT NULL, stock integer NOT NULL);
      INSERT INTO item VALUES ('apple', 0.5, 120), ('pear', 0.75, 80), ('plum', 0.25, 0);
      CREATE TABLE sale (
        id serial PRIMARY KEY,
        block_number bigint NOT NULL,
        sold_at timestamptz NOT NULL,
        customer bytea NOT NULL,
        item text NOT NULL,
        quantity integer NOT NULL,
        removed boolean NOT NULL DEFAULT FALSE
      );
      INSERT INTO sale (block_number, sold_at, customer, item, quantity)
      SELECT 1000000 + n * 100,
             timestamptz '2026-03-02 00:00Z' + n * interval '37 minutes',
             decode(lpad(to_hex(n % 7 + 1), 40, '0'), 'hex'),
             (ARRAY['apple', 'pear', 'plum'])[n % 3 + 1],
             n % 11 + 1
        FROM generate_series(1, ${SALES}) AS n;
      GRANT SELECT ON item, sale TO ${source.username};
    `);
  } finally {
    await client.end();
  }
  return url.toString();
}

/** The customer of the shop numbered `n`, 1 to 7, as the charts show them. */
export const customer = (n: number): string =>
  `0x${n.toString(16).padStart(40, '0')}`;

const range = {
  name: 'range',
  type: 'range',
  label: 'Window',
  default: '7d',
  options: ['1d', '7d', '30d'],
};

/**
 * Three dashboards, each of which links to the next in its own way; stored
 * fragments, one of them read from a block on; a list; charts in the simple
 * form and as SQL.
 */
export const shopBundle = (): Record<string, unknown> => ({
  format: 'cairn-bundle',
  version: 1,
  name: 'shop',
  title: 'Shop',
  description: 'What a made-up shop sells.',
  lists: [
    { name: 'regulars', type: 'text', description: 'Customers who come back' },
  ],
  queries: [
    {
      slug: 'items',
      title: 'Items',
      kind: 'fragment',
      refreshSeconds: 3600,
      sql: 'SELECT name, price FROM item',
    },
    {
      slug: 'sales',
      title: 'Sales',
      kind: 'fragment',
      refreshSeconds: 3600,
      sql: `SELECT s.id, s.block_number, s.sold_at, s.customer, s.item, s.quantity,
       s.quantity * i.price AS amount
FROM sale AS s
JOIN {{> items}} AS i ON i.name = s.item
WHERE NOT s.removed AND s.block_number >= {{since_block}}`,
    },
    {
      slug: 'sales-by-customer',
      title: 'Sales by customer',
      kind: 'query',
      refreshSeconds: 3600,
      sql: `SELECT sold_at AS time, {{> hex(customer)}} AS customer, item, amount
FROM {{> sales}} AS s`,
    },
    {
      slug: 'latest-sales',
      title: 'Latest sales',
      kind: 'query',
      refreshSeconds: 3600,
      sql: `SELECT sold_at AS time, {{> hex(customer)}} AS customer, item, quantity
FROM {{> sales}} AS s
ORDER BY block_number DESC
LIMIT 50`,
    },
    {
      slug: 'customer-options',
      title: 'Customers',
      kind: 'query',
      refreshSeconds: 3600,
      sql: `SELECT DISTINCT {{> hex(customer)}} AS customer FROM {{> sales}} AS s`,
    },
    {
      slug: 'regular-customers',
      title: 'Regular customers',
      kind: 'query',
      refreshSeconds: 3600,
      sql: `SELECT {{> hex(customer)}} AS customer, COUNT(*) AS sales
FROM {{> sales}} AS s
WHERE {{> hex(customer)}} = ANY({{list:regulars}})
GROUP BY 1`,
    },
    {
      slug: 'stock',
      title: 'Stock',
      kind: 'query',
      refreshSeconds: 3600,
      sql: `SELECT i.name, i.price, t.stock
FROM {{> items}} AS i
JOIN item AS t ON t.name = i.name`,
    },
  ],
  charts: [
    {
      key: 'sales-count',
      query: 'sales-by-customer',
      title: 'Sales',
      type: 'number',
      config: { builder: { measures: [{ fn: 'count', as: 'value' }] } },
    },
    {
      key: 'over-time',
      query: 'sales-by-customer',
      title: 'Sold over time',
      type: 'bar',
      config: {
        builder: {
          groups: [{ column: 'time', unit: 'auto' }],
          measures: [{ fn: 'sum', columns: ['amount'], as: 'amount' }],
          window: { column: 'time' },
        },
      },
    },
    {
      key: 'latest',
      query: 'latest-sales',
      title: 'Latest sales',
      type: 'table',
      config: {},
    },
    {
      key: 'spent',
      query: 'sales-by-customer',
      title: 'Spent',
      type: 'number',
      config: {
        sql: `SELECT SUM(amount) AS spent FROM {{result}}
WHERE customer = {{customer}} AND time >= {{range.start}} AND time < {{range.end}}`,
        encoding: { y: ['spent'] },
      },
    },
    {
      key: 'regulars',
      query: 'regular-customers',
      title: 'Regulars',
      type: 'table',
      config: {},
    },
    {
      key: 'stock',
      query: 'stock',
      title: 'Stock',
      type: 'table',
      config: {
        options: {
          tableColumns: { name: { link: '/dashboards/shop-stock?item={{name}}' } },
        },
      },
    },
  ],
  dashboards: [
    {
      slug: 'shop',
      title: 'Shop',
      firstTab: 'Overview',
      variables: [range],
      widgets: [
        { kind: 'text', text: 'Sales', width: 12, height: 80 },
        { kind: 'visualization', chart: 'sales-count', width: 4, height: 120 },
        { kind: 'visualization', chart: 'over-time', width: 8, height: 240 },
        {
          kind: 'visualization',
          chart: 'latest',
          width: 12,
          height: 240,
          options: {
            link: { column: 'customer', var: 'customer', dashboard: 'shop-customer' },
          },
        },
      ],
    },
    {
      slug: 'shop-customer',
      title: 'Customer',
      variables: [
        range,
        {
          name: 'customer',
          type: 'text',
          label: 'Customer',
          source: { query: 'customer-options', value: 'customer' },
        },
      ],
      widgets: [
        { kind: 'visualization', chart: 'spent', width: 4, height: 120 },
        { kind: 'visualization', chart: 'regulars', width: 8, height: 240 },
        { kind: 'visualization', chart: 'stock', width: 12, height: 240 },
      ],
    },
    {
      slug: 'shop-stock',
      title: 'Stock',
      variables: [{ name: 'item', type: 'text', label: 'Item' }],
      widgets: [
        { kind: 'text', text: 'What is left', width: 12, height: 80 },
        { kind: 'visualization', chart: 'stock', width: 12, height: 240 },
      ],
    },
  ],
});
