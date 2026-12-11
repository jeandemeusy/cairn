'use client';

import {
  History,
  PanelLeft,
  Puzzle,
  WandSparkles,
  WrapText,
} from 'lucide-react';

import { HelpTip } from '../help-tip';
import { setPreference } from '../preference';

/** The tools in the query editor's header. */
export function EditorTools({
  editor,
  readOnly,
  creating,
  schemaOpen,
  wrapLines,
  hasSelection,
  onFormat,
  onExtract,
  onVersions,
}: {
  editor: boolean;
  readOnly: boolean;
  creating: boolean;
  schemaOpen: boolean;
  wrapLines: boolean;
  hasSelection: boolean;
  onFormat: () => void;
  onExtract: () => void;
  onVersions: () => void;
}) {
  return (
    <div className="card-tools">
      <a className="tool labelled" href="#query-results">
        Results &amp; charts ↓
      </a>
      {editor && (
        <button
          type="button"
          className="tool labelled"
          aria-pressed={schemaOpen}
          title={schemaOpen ? 'Hide the schema' : 'Show the schema'}
          aria-label="Schema"
          onClick={() => setPreference('cairn.workbench.schema', !schemaOpen)}
        >
          <PanelLeft size={15} aria-hidden="true" />
          Schema
        </button>
      )}
      {editor && (
        <button
          type="button"
          className="tool"
          aria-pressed={wrapLines}
          title={wrapLines ? 'Scroll long lines sideways' : 'Wrap long lines'}
          aria-label="Wrap long lines"
          onClick={() => setPreference('cairn.workbench.wrap', !wrapLines)}
        >
          <WrapText size={15} aria-hidden="true" />
        </button>
      )}
      {editor && !readOnly && (
        <button
          type="button"
          className="tool"
          onClick={onFormat}
          title="Format SQL (Shift+Alt+F)"
          aria-label="Format SQL"
        >
          <WandSparkles size={15} aria-hidden="true" />
        </button>
      )}
      {editor && !readOnly && (
        <button
          type="button"
          className="tool labelled"
          onClick={onExtract}
          disabled={!hasSelection}
          title={
            hasSelection
              ? 'Save the selected SQL as a reusable fragment'
              : 'Select some SQL to save it as a reusable fragment'
          }
        >
          <Puzzle size={14} aria-hidden="true" />
          Selection to fragment
        </button>
      )}
      {editor && !readOnly && <HelpTip topic="fragments" />}
      {!creating && (
        <button
          type="button"
          className="tool"
          title="Versions"
          aria-label="Versions"
          onClick={onVersions}
        >
          <History size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
