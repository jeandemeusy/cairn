import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { initialsOf } from '../app/(studio)/initials';

describe('initialsOf', () => {
  it('takes the first letters of the first two words', () => {
    assert.equal(initialsOf('super-admin'), 'SA');
    assert.equal(initialsOf('Jean Demeusy'), 'JD');
    assert.equal(initialsOf('ada_lovelace.byron'), 'AL');
  });

  it('reads an address up to its @', () => {
    assert.equal(initialsOf('jean.demeusy@hoprnet.org'), 'JD');
    assert.equal(initialsOf('viewer@example.org'), 'VI');
  });

  it('takes two characters of a single word, and survives odd input', () => {
    assert.equal(initialsOf('alice'), 'AL');
    assert.equal(initialsOf('x'), 'X');
    assert.equal(initialsOf(''), '');
    assert.equal(initialsOf('--@@'), '');
  });
});
