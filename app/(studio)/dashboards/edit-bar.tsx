'use client';

import { useRef } from 'react';
import {
  ClipboardPaste,
  FileText,
  ImagePlus,
  Plus,
  Redo2,
  Save,
  Settings2,
  SlidersHorizontal,
  Type,
  Undo2,
} from 'lucide-react';

import type { SavedVisualization } from '../api';
import { ChartPicker } from './chart-picker';
import { IMAGE_ACCEPT } from './image-tile';

export type EditPanel = 'tile' | 'variables' | 'settings';

/** The toolbar over a dashboard being edited: undo, add a tile, panels, cancel and save. */
export function EditBar({
  dirty,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  canPaste,
  onPaste,
  picking,
  onPicking,
  catalog,
  onChart,
  onHeading,
  tabbed,
  onText,
  onImage,
  imageError,
  panel,
  onPanel,
  variableCount,
  confirmLeave,
  onConfirmLeave,
  onLeave,
  saving,
  onSave,
}: {
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canPaste: boolean;
  onPaste: () => void;
  picking: boolean;
  onPicking: (picking: boolean) => void;
  catalog: SavedVisualization[];
  onChart: (visualization: SavedVisualization) => void;
  onHeading: () => void;
  /** The dashboard is read in tabs, so a heading starts one. */
  tabbed: boolean;
  onText: () => void;
  onImage: (file: File | undefined) => Promise<void>;
  imageError: string;
  panel: EditPanel | null;
  /** Opens a panel, or closes it when it is the open one. */
  onPanel: (panel: 'variables' | 'settings') => void;
  variableCount: number;
  confirmLeave: boolean;
  onConfirmLeave: (confirm: boolean) => void;
  onLeave: () => void;
  saving: boolean;
  onSave: () => void;
}) {
  const imageInput = useRef<HTMLInputElement>(null);
  return (
    <div className="edit-bar" role="toolbar" aria-label="Dashboard editor">
      <span className="edit-state">
        <i className={dirty ? 'dirty' : ''} aria-hidden="true" />
        {dirty ? 'Unsaved changes' : 'Editing'}
      </span>
      <span className="edit-bar-sep" />
      <button
        type="button"
        className="edit-bar-button"
        title="Undo"
        aria-label="Undo dashboard change"
        disabled={!canUndo}
        onClick={onUndo}
      >
        <Undo2 size={15} aria-hidden="true" />
        <span className="edit-label">Undo</span>
      </button>
      <button
        type="button"
        className="edit-bar-button"
        title="Redo"
        aria-label="Redo dashboard change"
        disabled={!canRedo}
        onClick={onRedo}
      >
        <Redo2 size={15} aria-hidden="true" />
        <span className="edit-label">Redo</span>
      </button>
      <button
        type="button"
        className="edit-bar-button"
        disabled={!canPaste}
        title="Paste copied tile"
        onClick={onPaste}
      >
        <ClipboardPaste size={15} aria-hidden="true" />
        <span className="edit-label">Paste tile</span>
      </button>
      <div className="edit-bar-group menu-anchor">
        <button
          type="button"
          className="edit-bar-button"
          aria-expanded={picking}
          title="Add a chart"
          onClick={() => onPicking(!picking)}
        >
          <Plus size={15} aria-hidden="true" />
          <span className="edit-label">Add chart</span>
        </button>
        {picking && (
          <ChartPicker
            catalog={catalog}
            onPick={onChart}
            onClose={() => onPicking(false)}
          />
        )}
      </div>
      <button
        type="button"
        className="edit-bar-button"
        title={tabbed ? 'Add a tab' : 'Add a heading'}
        onClick={onHeading}
      >
        <Type size={15} aria-hidden="true" />
        <span className="edit-label">{tabbed ? 'Tab' : 'Heading'}</span>
      </button>
      <button
        type="button"
        className="edit-bar-button"
        title="Add a text tile"
        onClick={onText}
      >
        <FileText size={15} aria-hidden="true" />
        <span className="edit-label">Text</span>
      </button>
      <button
        type="button"
        className="edit-bar-button"
        title="Add an image tile"
        onClick={() => imageInput.current?.click()}
      >
        <ImagePlus size={15} aria-hidden="true" />
        <span className="edit-label">Image</span>
      </button>
      <input
        ref={imageInput}
        type="file"
        accept={IMAGE_ACCEPT}
        hidden
        onChange={(event) => {
          void onImage(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      {imageError && (
        <span className="edit-error" role="alert">
          {imageError}
        </span>
      )}
      <button
        type="button"
        className="edit-bar-button"
        aria-pressed={panel === 'variables'}
        title="Variables"
        onClick={() => onPanel('variables')}
      >
        <SlidersHorizontal size={15} aria-hidden="true" />
        <span className="edit-label">Variables</span>
        <span className="edit-count">{variableCount}</span>
      </button>
      <button
        type="button"
        className="edit-bar-button"
        aria-pressed={panel === 'settings'}
        title="Dashboard settings"
        onClick={() => onPanel('settings')}
      >
        <Settings2 size={15} aria-hidden="true" />
        <span className="edit-label">Settings</span>
      </button>
      <span className="results-spacer" />
      {confirmLeave ? (
        <>
          <span className="edit-bar-note">Discard your changes?</span>
          <button type="button" className="edit-bar-button" onClick={onLeave}>
            Discard
          </button>
          <button
            type="button"
            className="edit-bar-button"
            onClick={() => onConfirmLeave(false)}
          >
            Keep editing
          </button>
        </>
      ) : (
        <button
          type="button"
          className="edit-bar-button"
          onClick={() => (dirty ? onConfirmLeave(true) : onLeave())}
        >
          Cancel
        </button>
      )}
      <button
        type="button"
        className="edit-bar-save"
        disabled={saving || !dirty}
        onClick={() => onSave()}
      >
        <Save size={14} aria-hidden="true" />
        {saving ? 'Saving…' : 'Save'}
      </button>
    </div>
  );
}
