import assert from 'node:assert/strict';
import { test } from 'node:test';

import { shadowedVariables } from '@/lib/env-shadow';

const file = [
  '# comment',
  'APP_DATABASE_URL=postgresql://a@h/db',
  "DATA_SOURCES='[{\"id\":\"x\"}]'",
  'APP_CHARTS_DATABASE_URL=postgresql://c:pa$$@h/db',
].join('\n');

test('names variables whose process value differs from .env.local', () => {
  const env = {
    APP_DATABASE_URL: 'postgresql://other@h/db',
    DATA_SOURCES: '[{"id":"x"}]',
  };
  assert.deepEqual(shadowedVariables(file, env), ['APP_DATABASE_URL']);
});

test('is quiet when the process matches the file or the file lacks the name', () => {
  const env = { APP_DATABASE_URL: 'postgresql://a@h/db' };
  assert.deepEqual(shadowedVariables(file, env), ['DATA_SOURCES']);
  assert.deepEqual(shadowedVariables('', { APP_DATABASE_URL: 'x' }), []);
});

test('skips values Next would expand', () => {
  assert.deepEqual(
    shadowedVariables(file, { APP_CHARTS_DATABASE_URL: 'different' }),
    ['APP_DATABASE_URL', 'DATA_SOURCES'],
  );
});
