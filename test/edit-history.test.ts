import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  editHistory,
  type EditHistory,
  type EditSettings,
} from '../app/(studio)/dashboards/edit-history';

const settings = (title: string): EditSettings => ({
  title,
  description: '',
  visibility: 'private',
  variables: [],
  firstTab: null,
  refreshSeconds: null,
});
const widget = (id: string) =>
  ({ id, kind: 'text', text: id }) as unknown as NonNullable<
    EditHistory['present']['draft']
  >[number];

const empty: EditHistory = {
  present: { draft: null, settings: null },
  past: [],
  future: [],
};
const loaded = (): EditHistory => {
  let state = editHistory(empty, { type: 'draft', value: [widget('a')] });
  state = editHistory(state, { type: 'settings', value: settings('One') });
  return state;
};

describe('edit history', () => {
  it('records nothing until both the draft and the settings are loaded', () => {
    const afterDraft = editHistory(empty, {
      type: 'draft',
      value: [widget('a')],
    });
    assert.equal(afterDraft.past.length, 0);
    assert.deepEqual(afterDraft.present.draft, [widget('a')]);
    assert.equal(loaded().past.length, 0);
  });

  it('records each change and undoes it', () => {
    let state = loaded();
    state = editHistory(state, {
      type: 'draft',
      value: [widget('a'), widget('b')],
    });
    state = editHistory(state, { type: 'settings', value: settings('Two') });
    assert.equal(state.past.length, 2);
    state = editHistory(state, { type: 'undo' });
    assert.equal(state.present.settings?.title, 'One');
    assert.equal(state.present.draft?.length, 2);
    state = editHistory(state, { type: 'undo' });
    assert.equal(state.present.draft?.length, 1);
    assert.equal(state.past.length, 0);
    assert.equal(state.future.length, 2);
  });

  it('redoes what was undone and drops the redo steps after a new change', () => {
    let state = loaded();
    state = editHistory(state, { type: 'settings', value: settings('Two') });
    state = editHistory(state, { type: 'undo' });
    state = editHistory(state, { type: 'redo' });
    assert.equal(state.present.settings?.title, 'Two');
    assert.equal(state.future.length, 0);
    state = editHistory(state, { type: 'undo' });
    state = editHistory(state, { type: 'settings', value: settings('Three') });
    assert.equal(state.future.length, 0);
    assert.equal(editHistory(state, { type: 'redo' }), state);
  });

  it('leaves the state alone when there is nothing to undo or redo', () => {
    const state = loaded();
    assert.equal(editHistory(state, { type: 'undo' }), state);
    assert.equal(editHistory(state, { type: 'redo' }), state);
  });

  it('ignores a change that leaves the value as it was', () => {
    const state = loaded();
    assert.equal(
      editHistory(state, { type: 'settings', value: settings('One') }),
      state,
    );
  });

  it('applies an updater function to the current value', () => {
    const state = editHistory(loaded(), {
      type: 'draft',
      value: (current) => [...(current ?? []), widget('b')],
    });
    assert.deepEqual(
      state.present.draft?.map((w) => w.id),
      ['a', 'b'],
    );
  });

  it('keeps at most a hundred steps', () => {
    let state = loaded();
    for (let index = 0; index < 150; index += 1) {
      state = editHistory(state, {
        type: 'settings',
        value: settings(`T${index}`),
      });
    }
    assert.equal(state.past.length, 100);
  });
});
