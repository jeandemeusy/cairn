import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ApiError, messageOf } from '../app/(studio)/api';

describe('messageOf', () => {
  it('returns what the server said for an ApiError', () => {
    assert.equal(
      messageOf(new ApiError(403, 'Sign in to edit.', {}), 'Failed'),
      'Sign in to edit.',
    );
  });

  it('keeps the fallback for any other Error, which may name internals', () => {
    assert.equal(messageOf(new TypeError('boom'), 'Failed'), 'Failed');
  });

  it('falls back for anything that is not an Error or has no message', () => {
    assert.equal(messageOf('text', 'Failed'), 'Failed');
    assert.equal(messageOf(undefined, 'Failed'), 'Failed');
    assert.equal(messageOf({ message: 'plain object' }, 'Failed'), 'Failed');
    assert.equal(messageOf(new Error(''), 'Failed'), 'Failed');
  });
});
