import type { SetStateAction } from 'react';

import type { DashboardVariable, Visibility } from '../api';
import type { DraftWidget } from './widget-data';

/**
 * The editor's undo history: every change to the draft layout or the settings
 * is a step back, up to a hundred of them.
 */

export type EditSettings = {
  title: string;
  description: string;
  visibility: Visibility;
  variables: DashboardVariable[];
  firstTab: string | null;
  refreshSeconds: number | null;
};
export type EditSnapshot = { draft: DraftWidget[] | null; settings: EditSettings | null };
export type EditHistory = { present: EditSnapshot; past: EditSnapshot[]; future: EditSnapshot[] };
export type EditAction =
  | { type: 'draft'; value: SetStateAction<DraftWidget[] | null> }
  | { type: 'settings'; value: SetStateAction<EditSettings | null> }
  | { type: 'undo' }
  | { type: 'redo' };

export function editHistory(state: EditHistory, action: EditAction): EditHistory {
  if (action.type === 'undo') {
    const previous = state.past.at(-1);
    return previous ? { present: previous, past: state.past.slice(0, -1), future: [state.present, ...state.future] } : state;
  }
  if (action.type === 'redo') {
    const next = state.future[0];
    return next ? { present: next, past: [...state.past, state.present], future: state.future.slice(1) } : state;
  }
  const key = action.type;
  const old = state.present[key];
  const value = typeof action.value === 'function'
    ? (action.value as (current: typeof old) => typeof old)(old)
    : action.value;
  if (JSON.stringify(old) === JSON.stringify(value)) return state;
  const present = { ...state.present, [key]: value };
  if (!state.present.draft || !state.present.settings || !present.draft || !present.settings)
    return { present, past: [], future: [] };
  return { present, past: [...state.past.slice(-99), state.present], future: [] };
}
