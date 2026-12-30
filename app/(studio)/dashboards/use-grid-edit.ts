'use client';

import { useEffect, useRef, useState } from 'react';

import {
  compactGridBoxes,
  describeMove,
  describeResize,
  gridRows,
  moveGridBox,
  responsiveSpan,
  snapSectionRow,
  type GridBox,
} from '@/lib/viz/dashboard-grid';

import type { DraftWidget } from './widget-data';

/**
 * The layout editor's moving and resizing: dragging a tile by its grip,
 * the arrow keys on a grip (shift resizes, Escape puts the tile back), and
 * the edge handles. Reads where tiles are from the DOM nodes it is given and
 * writes the new layout into the draft.
 */
export function useGridEdit({
  draft,
  setDraft,
  tileNodes,
  gridSize,
  updateWidget,
}: {
  draft: DraftWidget[] | null;
  setDraft: (value: React.SetStateAction<DraftWidget[] | null>) => void;
  tileNodes: React.RefObject<Map<string, HTMLElement>>;
  gridSize: { step: number; gap: number };
  updateWidget: (next: DraftWidget) => void;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const spatialDrag = useRef<{
    id: string;
    grid: HTMLElement;
    boxes: GridBox[];
    offsetX: number;
    offsetY: number;
    startX: number;
    startY: number;
    pointerX: number;
    pointerY: number;
    active: boolean;
  } | null>(null);
  const scrollFrame = useRef<number | null>(null);
  const [placement, setPlacement] = useState<{
    column: number;
    row: number;
    previewRow: number;
    width: number;
    height: number;
    left: number;
    pixelWidth: number;
    gap: number;
  } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const keyOrigin = useRef<{ id: string; draft: DraftWidget[] | null } | null>(
    null,
  );

  useEffect(
    () => () => {
      if (scrollFrame.current !== null)
        cancelAnimationFrame(scrollFrame.current);
    },
    [],
  );

  const moveWidget = (from: number, to: number) => {
    if (!draft) return;
    const next = [...draft];
    const [widget] = next.splice(from, 1);
    next.splice(to, 0, widget);
    setDraft(next);
  };

  const endDrag = () => {
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = null;
    spatialDrag.current = null;
    setDragging(null);
    setPlacement(null);
  };
  const snapshotGrid = (id: string) => {
    if (!draft) return null;
    const node = tileNodes.current.get(id);
    const grid = node?.parentElement;
    if (!node || !grid) return null;
    const gridBox = grid.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
    const columnWidth = (gridBox.width - gap * 11) / 12;
    const boxes = draft.flatMap((widget) => {
      const element = tileNodes.current.get(widget.id);
      if (!element) return [];
      const rect = element.getBoundingClientRect();
      return [
        {
          id: widget.id,
          column: Math.max(
            0,
            Math.round((rect.left - gridBox.left) / (columnWidth + gap)),
          ),
          row: Math.max(0, Math.round(rect.top - gridBox.top)),
          width: Math.max(
            1,
            Math.min(12, Math.round((rect.width + gap) / (columnWidth + gap))),
          ),
          height: gridRows(
            rect.height,
            gridSize.gap,
            widget.kind === 'text' && !widget.options.textStyle
              ? 1
              : gridSize.step,
          ),
        },
      ];
    });
    return { boxes, node };
  };
  const applyGrid = (
    boxes: GridBox[],
    resize?: { id: string; width: number; height: number },
  ) => {
    const compacted = compactGridBoxes(boxes);
    setDraft((current) => placedDraft(current, compacted, resize));
    return compacted;
  };
  const placedDraft = (
    current: DraftWidget[] | null,
    compacted: GridBox[],
    resize?: { id: string; width: number; height: number },
  ): DraftWidget[] | null =>
        current?.map((widget) => {
          const box = compacted.find((entry) => entry.id === widget.id);
          const size =
            resize?.id === widget.id
              ? { width: resize.width, height: resize.height }
              : {};
          return box
            ? {
                ...widget,
                ...size,
                options: {
                  ...widget.options,
                  layout: {
                    column: box.column,
                    row: Math.round(box.row / gridSize.step),
                    unit: 'cells',
                    ...(widget.kind === 'visualization' ||
                    widget.options.textStyle
                      ? {
                          rows: Math.max(
                            1,
                            Math.round(box.height / gridSize.step),
                          ),
                        }
                      : {}),
                  },
                },
              }
            : widget;
        }) ?? current;
  // The draft with every widget placed where it is drawn: a tile just added
  // has no position until something moves, and may fill a hole anywhere.
  const settledDraft = () => {
    if (!draft || draft.every((widget) => widget.options.layout)) return draft;
    const snapshot = snapshotGrid(draft[0].id);
    return snapshot
      ? placedDraft(draft, compactGridBoxes(snapshot.boxes))
      : draft;
  };
  const beginSpatialDrag = (
    id: string,
    event: React.PointerEvent<HTMLButtonElement>,
  ) => {
    if (event.button !== 0) return;
    const snapshot = snapshotGrid(id);
    if (!snapshot) return;
    const grid = snapshot.node.parentElement;
    if (!grid) return;
    const rect = snapshot.node.getBoundingClientRect();
    spatialDrag.current = {
      id,
      grid,
      boxes: snapshot.boxes,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      startX: event.clientX,
      startY: event.clientY,
      pointerX: event.clientX,
      pointerY: event.clientY,
      active: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveSpatial = (
    id: string,
    direction: 'left' | 'right' | 'up' | 'down',
    index: number,
  ) => {
    const snapshot = snapshotGrid(id);
    const box = snapshot?.boxes.find((entry) => entry.id === id);
    if (!snapshot || !box) {
      moveWidget(
        index,
        Math.max(
          0,
          Math.min(
            (draft?.length ?? 1) - 1,
            index + (direction === 'left' || direction === 'up' ? -1 : 1),
          ),
        ),
      );
      return;
    }
    const column =
      box.column + (direction === 'left' ? -1 : direction === 'right' ? 1 : 0);
    const row =
      box.row +
      (direction === 'up'
        ? -gridSize.step
        : direction === 'down'
          ? gridSize.step
          : 0);
    const placed = applyGrid(moveGridBox(snapshot.boxes, id, column, row)).find(
      (entry) => entry.id === id,
    );
    if (placed) setAnnouncement(describeMove(placed, gridSize.step));
  };
  // Keyboard editing from a tile's grip: arrows move, shift+arrows resize,
  // Escape puts the tile back where it was when the first key was pressed.
  const keyboardEdit = (
    widget: DraftWidget,
    direction: 'left' | 'right' | 'up' | 'down',
    index: number,
    resize: boolean,
  ) => {
    if (!keyOrigin.current || keyOrigin.current.id !== widget.id)
      keyOrigin.current = { id: widget.id, draft };
    if (!resize) return moveSpatial(widget.id, direction, index);
    const snapshot = snapshotGrid(widget.id);
    const box = snapshot?.boxes.find((entry) => entry.id === widget.id);
    if (!snapshot || !box) return;
    const dx = direction === 'left' ? -1 : direction === 'right' ? 1 : 0;
    const dy = direction === 'up' ? -1 : direction === 'down' ? 1 : 0;
    const width = Math.min(12, Math.max(1, widget.width + dx));
    const rows = Math.max(1, Math.round(box.height / gridSize.step) + dy);
    box.width = responsiveSpan(width, window.innerWidth);
    box.height = rows * gridSize.step;
    const resized = applyGrid(
      moveGridBox(snapshot.boxes, widget.id, box.column, box.row),
      {
        id: widget.id,
        width,
        height: Math.min(
          1200,
          Math.max(80, widget.height + dy * gridSize.step),
        ),
      },
    ).find((entry) => entry.id === widget.id);
    if (resized) setAnnouncement(describeResize(resized, gridSize.step));
  };
  const cancelKeyboardEdit = () => {
    const origin = keyOrigin.current;
    if (!origin) return;
    keyOrigin.current = null;
    setDraft(origin.draft);
    setAnnouncement('Cancelled, tile back where it was');
  };
  const resizeSpatial = (
    widget: DraftWidget,
    size: { width: number; height: number; rows: number },
  ) => {
    const snapshot = snapshotGrid(widget.id);
    const box = snapshot?.boxes.find((entry) => entry.id === widget.id);
    if (!snapshot || !box) {
      updateWidget({ ...widget, width: size.width, height: size.height });
      return;
    }
    box.width = responsiveSpan(size.width, window.innerWidth);
    box.height = size.rows * gridSize.step;
    applyGrid(moveGridBox(snapshot.boxes, widget.id, box.column, box.row), {
      id: widget.id,
      ...size,
    });
  };
  const spatialPosition = (clientX: number, clientY: number) => {
    const start = spatialDrag.current;
    const moving = start?.boxes.find((box) => box.id === start.id);
    if (!start || !moving) return null;
    const grid = start.grid;
    const rect = grid.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
    const columnWidth = (rect.width - gap * 11) / 12;
    const column = Math.max(
      0,
      Math.min(
        12 - moving.width,
        Math.round((clientX - rect.left - start.offsetX) / (columnWidth + gap)),
      ),
    );
    const rawRow = Math.max(
      0,
      Math.min(100000, Math.round(clientY - rect.top - start.offsetY)),
    );
    // Each full-width heading starts a new tile grid immediately below its
    // natural height. Snap within that section instead of to the page origin.
    const headingIds = new Set(
      draft
        ?.filter(
          (widget) => widget.kind === 'text' && !widget.options.textStyle,
        )
        .map((widget) => widget.id),
    );
    const row = snapSectionRow(
      rawRow,
      gridSize.step,
      start.boxes,
      headingIds,
      start.id,
    );
    const preview = compactGridBoxes(
      moveGridBox(start.boxes, start.id, column, row),
    ).find((box) => box.id === start.id);
    return {
      column,
      row,
      previewRow: preview?.row ?? row,
      width: moving.width,
      height: moving.height,
      left: column * (columnWidth + gap),
      pixelWidth: moving.width * columnWidth + (moving.width - 1) * gap,
      gap: gridSize.gap,
    };
  };
  const updateSpatialDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = spatialDrag.current;
    if (!start) return;
    if (
      !start.active &&
      Math.hypot(event.clientX - start.startX, event.clientY - start.startY) < 5
    )
      return;
    if (!start.active) {
      start.active = true;
      setDragging(start.id);
    }
    event.preventDefault();
    start.pointerX = event.clientX;
    start.pointerY = event.clientY;
    setPlacement(spatialPosition(event.clientX, event.clientY));
    const scroll = () => {
      const current = spatialDrag.current;
      if (!current?.active) {
        scrollFrame.current = null;
        return;
      }
      const edge = 64;
      const direction =
        current.pointerY < edge
          ? -1
          : current.pointerY > window.innerHeight - edge
            ? 1
            : 0;
      if (!direction) {
        scrollFrame.current = null;
        return;
      }
      window.scrollBy({ top: direction * 14, behavior: 'instant' });
      setPlacement(spatialPosition(current.pointerX, current.pointerY));
      scrollFrame.current = requestAnimationFrame(scroll);
    };
    if (
      scrollFrame.current === null &&
      (event.clientY < 64 || event.clientY > window.innerHeight - 64)
    )
      scrollFrame.current = requestAnimationFrame(scroll);
  };
  const finishSpatialDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = spatialDrag.current;
    const position = start?.active
      ? spatialPosition(event.clientX, event.clientY)
      : null;
    if (start && position)
      applyGrid(
        moveGridBox(start.boxes, start.id, position.column, position.row),
      );
    endDrag();
  };

  const endKeyboardEdit = () => {
    keyOrigin.current = null;
  };

  return {
    dragging,
    placement,
    announcement,
    endDrag,
    beginSpatialDrag,
    updateSpatialDrag,
    finishSpatialDrag,
    keyboardEdit,
    cancelKeyboardEdit,
    endKeyboardEdit,
    resizeSpatial,
    settledDraft,
  };
}
