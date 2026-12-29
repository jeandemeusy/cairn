/**
 * Fragments every Cairn has: the generic pieces of SQL that queries over an
 * event log keep needing, so no bundle has to bring a copy of its own.
 *
 * They are code, not rows: nothing is seeded, and an upgrade changes them.
 * Each stands in only when the database holds no live fragment of its name,
 * so one saved here under that name wins (store.ts). They are read only; a
 * fork makes a copy to change.
 *
 * A change to one reaches the queries that use it, as a new version of a saved
 * fragment does: its version id carries `version`, which is an input of every
 * stored result (execute.ts). Raise it when the SQL changes.
 *
 * An argument used twice has its default both times: each use reads its own.
 *
 * Numbers are read by casting hex text, which PostgreSQL does from version 16
 * on: many times faster than adding up the bytes.
 */

export type BuiltinFragment = {
  slug: string;
  title: string;
  description: string;
  version: number;
  sql: string;
};

export const BUILTIN_FRAGMENTS: readonly BuiltinFragment[] = [
  {
    slug: 'hex',
    title: 'Hex',
    description:
      'Expression fragment: bytes as a 0x-prefixed hex string. {{> hex(address)}}.',
    version: 1,
    sql: String.raw`-- Bytes, such as an address or a hash, as 0x-prefixed hex text.
--
--   {{> hex(address)}}   →   '0x6b3c…'
'0x' || encode({{$value = '\x00ff'::bytea}}, 'hex')`,
  },
  {
    slug: 'short-hex',
    title: 'Short hex',
    description:
      'Expression fragment: bytes as a short 0x label, their first and last two bytes. {{> short-hex(address)}}.',
    version: 1,
    sql: String.raw`-- Bytes as a short 0x-prefixed label, their first and last two bytes: how an
-- address that has no name is shown.
--
--   {{> short-hex(address)}}   →   '0x6b3c…9f01'
'0x' || LEFT(encode({{$value = '\x00ff'::bytea}}, 'hex'), 4) || '…' || RIGHT(encode({{$value = '\x00ff'::bytea}}, 'hex'), 4)`,
  },
  {
    slug: 'from-hex',
    title: 'Bytes from hex',
    description:
      "Expression fragment: hex text, with or without its 0x prefix, as bytes. {{> from-hex(address_text)}}.",
    version: 1,
    sql: String.raw`-- Hex text, with or without a 0x prefix, as bytes: hex the other way round.
--
--   WHERE address = {{> from-hex('0x6b3c…')}}
decode(regexp_replace({{$text = '0x00ff'}}, '^0[xX]', ''), 'hex')`,
  },
  {
    slug: 'zero-address',
    title: 'Zero address',
    description:
      "Expression fragment: the all-zero address, which mints come from and burns go to. WHERE sender = {{> zero-address}}.",
    version: 1,
    sql: String.raw`-- The all-zero address: the sender of a mint, the recipient of a burn.
--
--   WHERE sender = {{> zero-address}}
'\x0000000000000000000000000000000000000000'::bytea`,
  },
  {
    slug: 'uint56',
    title: 'Unsigned integer, up to 7 bytes',
    description:
      'Expression fragment: a big-endian integer of up to 7 bytes as a bigint. {{> uint56(SUBSTRING(data FROM 1 FOR 4))}}.',
    version: 1,
    sql: String.raw`-- An unsigned big-endian integer of up to 7 bytes as a bigint: a time, an
-- index, a length, an id. Seven bytes is the most a bigint holds unsigned; an
-- amount is wider, and is uint256's.
--
--   {{> uint56(SUBSTRING(data FROM 29 FOR 4))}}   →   17
('0x0' || encode({{$value = '\x0011'::bytea}}, 'hex'))::bigint`,
  },
  {
    slug: 'uint256',
    title: 'Unsigned integer, up to 32 bytes',
    description:
      'Expression fragment: a big-endian integer of up to 32 bytes, such as a token amount, as an exact numeric. {{> uint256(SUBSTRING(data FROM 1 FOR 32))}}.',
    version: 1,
    sql: String.raw`-- An unsigned big-endian integer of up to 32 bytes, such as a token amount, as
-- an exact numeric. PostgreSQL reads hexadecimal numerics from version 16 on.
-- The leading 0 makes no bytes at all read as zero.
--
--   {{> uint256(SUBSTRING(data FROM 1 FOR 32))}}   →   171260453116000000000000
('0x0' || encode({{$value = '\x0de0b6b3a7640000'::bytea}}, 'hex'))::numeric`,
  },
  {
    slug: 'int256',
    title: 'Signed integer, 32 bytes',
    description:
      "Expression fragment: a signed 32-byte integer, as Solidity encodes every int type, as an exact numeric. {{> int256(SUBSTRING(data FROM 1 FOR 32))}}.",
    version: 1,
    sql: String.raw`-- A signed integer as Solidity encodes every int type, a 32-byte two's
-- complement word, as an exact numeric.
--
--   {{> int256(SUBSTRING(data FROM 1 FOR 32))}}   →   -5
('0x0' || encode({{$word = decode(repeat('ff', 32), 'hex')}}, 'hex'))::numeric
  - CASE WHEN SUBSTRING({{$word = decode(repeat('ff', 32), 'hex')}} FROM 1 FOR 1) >= '\x80'::bytea THEN power(2::numeric, 256) ELSE 0 END`,
  },
  {
    slug: 'token-amount',
    title: 'Token amount',
    description:
      "Expression fragment: a big-endian integer as whole tokens, exactly, with 18 decimals unless told otherwise. {{> token-amount(SUBSTRING(data FROM 1 FOR 32), 6)}}.",
    version: 1,
    sql: String.raw`-- An unsigned big-endian integer in a token's smallest unit as whole tokens,
-- exactly. A token has 18 decimals unless told otherwise.
--
--   {{> token-amount(SUBSTRING(data FROM 1 FOR 32))}}      →   171260.453116
--   {{> token-amount(SUBSTRING(data FROM 1 FOR 32), 6)}}   for one with 6
('0x0' || encode({{$value = '\x0de0b6b3a7640000'::bytea}}, 'hex'))::numeric
  * TRIM_SCALE(power(10::numeric, -({{$decimals = 18}})))`,
  },
  {
    slug: 'topic',
    title: 'Topic',
    description:
      "Expression fragment: an indexed argument of an event, all 32 bytes; 1 is the first after the signature. {{> topic(topics, 1)}}.",
    version: 1,
    sql: String.raw`-- An indexed argument of an event, all 32 bytes of it: topic 1 is the first,
-- topic 0 the event's signature.
--
--   {{> topic(topics, 1)}} AS order_id
SUBSTRING({{$topics = decode(repeat('11', 128), 'hex')}} FROM 32 * {{$index = 1}} + 1 FOR 32)`,
  },
  {
    slug: 'topic-address',
    title: 'Address from a topic',
    description:
      "Expression fragment: an indexed address; 1 is the first argument after the signature. {{> topic-address(topics, 1)}}.",
    version: 1,
    sql: String.raw`-- An indexed address, the last 20 bytes of its topic: topic 1 is the first
-- indexed argument.
--
--   {{> topic-address(topics, 1)}} AS sender
SUBSTRING({{$topics = decode(repeat('11', 128), 'hex')}} FROM 32 * {{$index = 1}} + 13 FOR 20)`,
  },
  {
    slug: 'topic-uint',
    title: 'Unsigned integer from a topic',
    description:
      "Expression fragment: an indexed unsigned integer as an exact numeric; 1 is the first argument after the signature. {{> topic-uint(topics, 1)}}.",
    version: 1,
    sql: String.raw`-- An indexed unsigned integer as an exact numeric: topic 1 is the first
-- indexed argument.
--
--   {{> topic-uint(topics, 1)}} AS token_id
('0x0' || encode(SUBSTRING({{$topics = decode(repeat('11', 128), 'hex')}} FROM 32 * {{$index = 1}} + 1 FOR 32), 'hex'))::numeric`,
  },
  {
    slug: 'data-word',
    title: 'Data word',
    description:
      "Expression fragment: a 32-byte word of ABI-encoded data; 0 is the first. {{> data-word(data, 0)}}.",
    version: 1,
    sql: String.raw`-- A 32-byte word of ABI-encoded data, counted from 0: each argument that is
-- not indexed takes one, in order.
--
--   {{> data-word(data, 0)}} AS document_hash
SUBSTRING({{$data = decode(repeat('00', 31) || '20' || repeat('00', 31) || '02' || '6869' || repeat('00', 30), 'hex')}} FROM 32 * {{$index = 0}} + 1 FOR 32)`,
  },
  {
    slug: 'data-address',
    title: 'Address from the data',
    description:
      "Expression fragment: an address in ABI-encoded data; word 0 is the first. {{> data-address(data, 0)}}.",
    version: 1,
    sql: String.raw`-- An address in ABI-encoded data, the last 20 bytes of its word, counted
-- from 0.
--
--   {{> data-address(data, 0)}} AS recipient
SUBSTRING({{$data = decode(repeat('00', 31) || '20' || repeat('00', 31) || '02' || '6869' || repeat('00', 30), 'hex')}} FROM 32 * {{$index = 0}} + 13 FOR 20)`,
  },
  {
    slug: 'data-uint',
    title: 'Unsigned integer from the data',
    description:
      "Expression fragment: an unsigned integer in ABI-encoded data as an exact numeric; word 0 is the first. {{> data-uint(data, 0)}}.",
    version: 1,
    sql: String.raw`-- An unsigned integer in ABI-encoded data as an exact numeric, its word
-- counted from 0.
--
--   {{> data-uint(data, 0)}} AS amount
('0x0' || encode(SUBSTRING({{$data = decode(repeat('00', 31) || '20' || repeat('00', 31) || '02' || '6869' || repeat('00', 30), 'hex')}} FROM 32 * {{$index = 0}} + 1 FOR 32), 'hex'))::numeric`,
  },
  {
    slug: 'data-bool',
    title: 'Boolean from the data',
    description:
      "Expression fragment: a boolean in ABI-encoded data; word 0 is the first. {{> data-bool(data, 0)}}.",
    version: 1,
    sql: String.raw`-- A boolean in ABI-encoded data, its word counted from 0.
--
--   {{> data-bool(data, 0)}} AS enabled
SUBSTRING({{$data = decode(repeat('00', 31) || '20' || repeat('00', 31) || '02' || '6869' || repeat('00', 30), 'hex')}} FROM 32 * {{$index = 0}} + 32 FOR 1) = '\x01'::bytea`,
  },
  {
    slug: 'data-bytes',
    title: 'Bytes or string from the data',
    description:
      "Expression fragment: a bytes or string argument in ABI-encoded data, as bytes; word 0 is the first. encode({{> data-bytes(data, 0)}}, 'escape') gives its text.",
    version: 1,
    sql: String.raw`-- A bytes or string argument in ABI-encoded data, as bytes. Its word, counted
-- from 0, holds where it starts; a length and the bytes themselves are there.
--
--   encode({{> data-bytes(data, 1)}}, 'escape') AS url
--
-- Data cut short gives the bytes there are.
SUBSTRING(
  {{$data = decode(repeat('00', 96), 'hex')}}
  FROM LEAST(('0x0' || encode(SUBSTRING({{$data = decode(repeat('00', 96), 'hex')}} FROM 32 * {{$index = 0}} + 29 FOR 4), 'hex'))::bigint, OCTET_LENGTH({{$data = decode(repeat('00', 96), 'hex')}}))::int + 33
  FOR LEAST(
    ('0x0' || encode(SUBSTRING(
      {{$data = decode(repeat('00', 96), 'hex')}}
      FROM LEAST(('0x0' || encode(SUBSTRING({{$data = decode(repeat('00', 96), 'hex')}} FROM 32 * {{$index = 0}} + 29 FOR 4), 'hex'))::bigint, OCTET_LENGTH({{$data = decode(repeat('00', 96), 'hex')}}))::int + 29
      FOR 4
    ), 'hex'))::bigint,
    OCTET_LENGTH({{$data = decode(repeat('00', 96), 'hex')}})
  )::int
)`,
  },
  {
    slug: 'event-logs',
    title: 'Event logs',
    description:
      "Fragment: every stored log of the given events, by signature hash, with the time of its block, less those a reorg removed. FROM {{> event-logs(ARRAY[event_topic('Transfer(address,address,uint256)')])}} AS e.",
    version: 1,
    sql: String.raw`-- Every stored log of the given events, by signature hash: the raw rows Blokli
-- and blokli-light keep in the log table, less those a reorg removed.
--
--   FROM {{> event-logs(ARRAY[event_topic('Transfer(address,address,uint256)')])}} AS e
--
-- topics is the event's topics concatenated, 32 bytes each, the signature
-- first: read them with topic, topic-address and topic-uint. data is the ABI
-- encoding of the arguments that are not indexed, a 32-byte word each: read it
-- with data-word, data-address, data-uint, data-bool and data-bytes.
--
-- block_time is when the block was mined, from the block table the index
-- fills with the headers of the blocks that hold logs. The headers arrive a
-- little after the logs, so the newest logs can have no time yet: the join is
-- a LEFT JOIN and block_time is NULL until the header is stored.
SELECT l.block_number, l.tx_index, l.log_index, b.timestamp AS block_time, l.transaction_hash, l.address, l.topics, l.data
FROM log AS l
LEFT JOIN block AS b ON b.number = l.block_number
WHERE l.removed = FALSE
  AND SUBSTRING(l.topics FROM 1 FOR 32) = ANY ({{$signatures = ARRAY[event_topic('Transfer(address,address,uint256)')]}})`,
  },
];

const BY_SLUG = new Map(BUILTIN_FRAGMENTS.map((entry) => [entry.slug, entry]));

export function builtinFragment(slug: string): BuiltinFragment | undefined {
  return BY_SLUG.get(slug);
}

/** What stands for its id and its version's: no row has one like it. */
export function builtinId(fragment: BuiltinFragment): string {
  return `builtin:${fragment.slug}@${fragment.version}`;
}
