'use client';

import type { ReactNode } from 'react';

import { ResizeHandles } from './resize-handles';
import { ImageTile } from './image-tile';
import { TextTile } from './text-tile';
import type { DraftWidget } from './widget-data';

/**
 * The cells of a dashboard grid that are not charts: a picture, a block of
 * text, a section heading. Each one reports its DOM node to `tileNodes`, which
 * the layout measures, and takes its place on the grid from `box`.
 */

type Box = { column: number; row: number; width: number } | undefined;

type CellProps = {
  widget: DraftWidget;
  /** The classes the editor adds: selected, being dragged, just added. */
  classes: string;
  toolbar: ReactNode;
  tileNodes: React.RefObject<Map<string, HTMLElement>>;
  rows: number | undefined;
  box: Box;
  /** Whether the editor may change the widget. */
  editing: boolean;
  onWidget: (widget: DraftWidget) => void;
};

type SizedCellProps = CellProps & {
  renderedHeight: number;
  gridSize: { step: number; gap: number };
  /** The edge handles are drawn: the layout editor is open on a draft. */
  resizable: boolean;
  onResize: (size: { width: number; height: number; rows: number }) => void;
};

export function ImageCell({
  widget,
  classes,
  toolbar,
  tileNodes,
  rows,
  box,
  editing,
  onWidget,
  renderedHeight,
  gridSize,
  resizable,
  onResize,
}: SizedCellProps) {
  return (
    <div
      data-widget={widget.id}
      className={`dashboard-cell span-${widget.width}${widget.options.layout ? ' has-layout' : ''}${classes}`}
      ref={(node) => {
        if (node) tileNodes.current.set(widget.id, node);
        else tileNodes.current.delete(widget.id);
      }}
      style={
        {
          '--cell-rows': rows,
          '--layout-column': (box?.column ?? 0) + 1,
          '--layout-row': (box?.row ?? 0) + 1,
          '--layout-width': box?.width ?? widget.width,
          '--tile-height': `${renderedHeight}px`,
        } as React.CSSProperties
      }
    >
      {toolbar}
      {resizable && (
        <ResizeHandles
          width={widget.width}
          height={widget.height}
          rows={Math.round((renderedHeight + gridSize.gap) / gridSize.step)}
          gridStep={gridSize.step}
          onResize={(size) => onResize(size)}
        />
      )}
      <ImageTile
        image={widget.text}
        alt={widget.options.alt ?? ''}
        fit={widget.options.fit ?? 'contain'}
        editing={editing}
        onImage={(text) => onWidget({ ...widget, text })}
        onAlt={(alt) =>
          onWidget({
            ...widget,
            options: { ...widget.options, alt: alt || undefined },
          })
        }
        onFit={(fit) =>
          onWidget({
            ...widget,
            options: { ...widget.options, fit },
          })
        }
      />
    </div>
  );
}

export function TextCell({
  widget,
  classes,
  toolbar,
  tileNodes,
  rows,
  box,
  editing,
  onWidget,
  renderedHeight,
  gridSize,
  resizable,
  onResize,
  textStyle,
}: SizedCellProps & { textStyle: 'card' | 'plain' }) {
  return (
    <div
      data-widget={widget.id}
      className={`dashboard-cell span-${widget.width}${widget.options.layout ? ' has-layout' : ''}${classes}`}
      ref={(node) => {
        if (node) tileNodes.current.set(widget.id, node);
        else tileNodes.current.delete(widget.id);
      }}
      style={
        {
          '--cell-rows': rows,
          '--layout-column': (box?.column ?? 0) + 1,
          '--layout-row': (box?.row ?? 0) + 1,
          '--layout-width': box?.width ?? widget.width,
          '--tile-height': `${renderedHeight}px`,
        } as React.CSSProperties
      }
    >
      {toolbar}
      {resizable && (
        <ResizeHandles
          width={widget.width}
          height={widget.height}
          rows={Math.round((renderedHeight + gridSize.gap) / gridSize.step)}
          gridStep={gridSize.step}
          onResize={(size) => onResize(size)}
        />
      )}
      <TextTile
        text={widget.text}
        style={textStyle}
        editing={editing}
        onChange={(text) => onWidget({ ...widget, text })}
        onStyle={(textStyle) =>
          onWidget({
            ...widget,
            options: { ...widget.options, textStyle },
          })
        }
      />
    </div>
  );
}

export function HeadingCell({
  widget,
  anchor,
  classes,
  toolbar,
  tileNodes,
  rows,
  box,
  onWidget,
  editable,
  tab = false,
}: Omit<CellProps, 'editing'> & {
  /** The section's id, which the sidebar links to. */
  anchor: string | undefined;
  /** The heading's text can be edited: the layout editor is open on a draft. */
  editable: boolean;
  /** It starts a tab: marked so while editing; read, only its note shows. */
  tab?: boolean;
}) {
  return (
    <section
      id={anchor}
      data-widget={widget.id}
      className={`dashboard-heading span-12${tab ? ' starts-tab' : ''}${widget.options.layout ? ' has-layout' : ''}${classes}`}
      ref={(node) => {
        if (node) tileNodes.current.set(widget.id, node);
        else tileNodes.current.delete(widget.id);
      }}
      style={
        {
          '--cell-rows': rows,
          '--layout-column': (box?.column ?? 0) + 1,
          '--layout-row': (box?.row ?? 0) + 1,
          '--layout-width': 12,
        } as React.CSSProperties
      }
    >
      {toolbar}
      {editable ? (
        <>
          {tab && <span className="tab-mark">Tab</span>}
          <input
            className="heading-edit"
            aria-label={tab ? 'Tab name' : 'Heading'}
            value={widget.text}
            placeholder="Section title"
            onChange={(event) =>
              onWidget({ ...widget, text: event.target.value })
            }
          />
          <textarea
            className="inline-edit heading-note-edit"
            aria-label="Text under the heading"
            placeholder="Add a sentence about this section (optional)"
            rows={1}
            value={widget.options.note ?? ''}
            onChange={(event) => {
              const { note: _note, ...rest } = widget.options;
              onWidget({
                ...widget,
                options: event.target.value
                  ? { ...rest, note: event.target.value }
                  : rest,
              });
            }}
          />
        </>
      ) : (
        <>
          {!tab && <h2>{widget.text}</h2>}
          {widget.options.note && (
            <p className="studio-muted">{widget.options.note}</p>
          )}
        </>
      )}
    </section>
  );
}
