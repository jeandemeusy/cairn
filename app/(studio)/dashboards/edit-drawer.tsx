'use client';

import { Globe, Lock, PanelTop, Rows3, X } from 'lucide-react';

import { FIRST_TAB } from '@/lib/viz/dashboard-tabs';

import type { Network } from '../api';
import type { EditSettings } from './edit-history';
import type { EditPanel } from './edit-bar';
import { HelpTip } from '../help-tip';
import { refreshOptions } from '../refresh-options';
import { TileSettings } from './tile-settings';
import { VariablesEditor } from './variables-editor';
import type { DraftWidget } from './widget-data';

/** The panel beside a dashboard being edited: a tile's settings, the variables, or the dashboard's own. */
export function EditDrawer({
  panel,
  settings,
  onSettings,
  selectedWidget,
  slug,
  networks,
  onClose,
  onWidget,
  onRemove,
  onArchive,
}: {
  panel: EditPanel;
  settings: EditSettings;
  onSettings: (settings: EditSettings) => void;
  selectedWidget: DraftWidget | null;
  slug: string;
  networks: Network[];
  onClose: () => void;
  onWidget: (widget: DraftWidget) => void;
  onRemove: (id: string) => void;
  onArchive: () => void;
}) {
  return (
    <aside className="edit-drawer" aria-label="Editor panel">
      <header>
        <h2>
          {panel === 'tile'
            ? 'Tile'
            : panel === 'variables'
              ? 'Variables'
              : 'Dashboard settings'}
        </h2>
        <button
          type="button"
          className="studio-icon-button bare"
          aria-label="Close"
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      {panel === 'tile' && selectedWidget && (
        <TileSettings
          key={selectedWidget.id}
          dashboardSlug={slug}
          widget={selectedWidget}
          variables={settings.variables}
          onChange={onWidget}
          onRemove={() => onRemove(selectedWidget.id)}
        />
      )}
      {panel === 'variables' && (
        <div className="drawer-body">
          <p className="studio-muted">
            What viewers change. Charts read them through their steps: a range
            step reads <code>range</code>, a filter can read any variable. A
            text variable is usually set by clicking a linked chart.{' '}
            <HelpTip topic="dashboards" />
          </p>
          <VariablesEditor
            variables={settings.variables}
            networks={networks}
            onChange={(next) => onSettings({ ...settings, variables: next })}
          />
        </div>
      )}
      {panel === 'settings' && (
        <div className="drawer-body">
          <fieldset className="visibility-choice">
            <legend>Who can see it</legend>
            {(
              [
                ['private', Lock, 'Private', 'Only editors'],
                ['unlisted', Globe, 'Unlisted', 'Anyone with the link'],
                ['public', Globe, 'Public', 'Listed for everyone'],
              ] as const
            ).map(([value, Icon, title, hint]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="visibility"
                  value={value}
                  checked={settings.visibility === value}
                  onChange={() =>
                    onSettings({ ...settings, visibility: value })
                  }
                />
                <Icon size={15} aria-hidden="true" />
                <span>
                  {title}
                  <small>{hint}</small>
                </span>
              </label>
            ))}
          </fieldset>
          <fieldset className="visibility-choice">
            <legend>Sections</legend>
            {(
              [
                [false, Rows3, 'One page', 'Headings between the tiles'],
                [
                  true,
                  PanelTop,
                  'Tabs',
                  'Each heading starts a tab; they share the filters',
                ],
              ] as const
            ).map(([tabs, Icon, title, hint]) => (
              <label key={title}>
                <input
                  type="radio"
                  name="sections"
                  checked={(settings.firstTab !== null) === tabs}
                  onChange={() =>
                    onSettings({
                      ...settings,
                      firstTab: tabs ? FIRST_TAB : null,
                    })
                  }
                />
                <Icon size={15} aria-hidden="true" />
                <span>
                  {title}
                  <small>{hint}</small>
                </span>
              </label>
            ))}
          </fieldset>
          <section className="drawer-schedule">
            <h3>Refresh everything</h3>
            <select
              className="studio-input"
              aria-label="Refresh everything"
              value={settings.refreshSeconds ?? ''}
              onChange={(event) =>
                onSettings({
                  ...settings,
                  refreshSeconds: Number(event.target.value) || null,
                })
              }
            >
              {refreshOptions(settings.refreshSeconds).map((option) => (
                <option key={option.label} value={option.value ?? ''}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="studio-muted">
              {settings.refreshSeconds
                ? 'Every query shown here, and the stored fragments they read, is refreshed at least this often. A query with a shorter schedule keeps it.'
                : 'Each query follows its own schedule.'}
            </p>
          </section>
          <section className="danger-zone">
            <h3>Archive</h3>
            <p className="studio-muted">
              Hides the dashboard from everyone. Its charts and queries are
              kept.
            </p>
            <button
              type="button"
              className="studio-button danger"
              onClick={() => onArchive()}
            >
              Archive dashboard
            </button>
          </section>
        </div>
      )}
    </aside>
  );
}
