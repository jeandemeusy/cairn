'use client';

import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { highlight } from './sql-highlight';
import { caretCell, charsPerRow, rowsPerLine } from './sql-wrap';

/**
 * A SQL editor without an editor dependency.
 *
 * A transparent <textarea> lies exactly over a highlighted <pre>: the browser
 * does the typing, selection, IME and accessibility, and the <pre> only paints
 * colours under it. Both share one font, size, line height and padding, and
 * scroll together. On top of that sit what makes it an editor rather than a
 * text box: line numbers, auto-indent, Tab/Shift+Tab, line comments, its own
 * undo history (so programmatic insertions stay undoable), Cmd/Ctrl+Enter to
 * run, Cmd/Ctrl+S to save, and completion of keywords, tables, columns,
 * fragments and placeholders.
 *
 * Tab indents. Press Escape first to let Tab move focus out instead.
 */

export type Completion = {
  label: string;
  kind:
    | 'keyword'
    | 'function'
    | 'table'
    | 'column'
    | 'fragment'
    | 'placeholder';
  detail?: string;
  /** What to insert, if not the label; `|` marks where the caret lands. */
  insert?: string;
};

export type SqlEditorHandle = {
  /** Inserts text at the caret, replacing any selection, and focuses. */
  insert: (text: string) => void;
  /** The selected text and where it is; empty text when nothing is. */
  selection: () => { start: number; end: number; text: string };
  /** Replaces the whole text, as one step that Cmd/Ctrl+Z undoes. */
  replace: (text: string) => void;
  /** Puts the caret at an offset, in view, and focuses. */
  goTo: (offset: number) => void;
};

type Props = {
  ref?: React.Ref<SqlEditorHandle>;
  value: string;
  onChange: (value: string) => void;
  onRun?: () => void;
  onSave?: () => void;
  /** Shift+Alt+F. */
  onFormat?: () => void;
  /** The selected text as it changes; empty when nothing is selected. */
  onSelectionChange?: (text: string) => void;
  readOnly?: boolean;
  completions?: Completion[];
  /** Columns per table name, for completion after `table.`. */
  columns?: Map<string, string[]>;
  label: string;
  height?: number;
  /** Break long lines at the editor's edge instead of scrolling sideways. */
  wrap?: boolean;
  /** The line an error is on, from 1, marked until it is taken away. */
  errorLine?: number;
};

const LINE_HEIGHT = 20;
const PADDING = 12;

/**
 * A height that fits `value`: every line, a spare one to type on, never less than
 * `min` nor more than `max`. The editor can still be dragged taller.
 */
export function fitEditorHeight(value: string, min: number, max: number): number {
  const lines = value.split('\n').length + 1;
  return Math.min(max, Math.max(min, lines * LINE_HEIGHT + PADDING * 2 + 2));
}
const INDENT = '  ';
const MAX_ITEMS = 12;
const COALESCE_MS = 700;

type Snapshot = { value: string; start: number; end: number };
type Menu = {
  items: Completion[];
  index: number;
  from: number;
  to: number;
  /** The caret's cell, which the menu opens at. */
  row: number;
  column: number;
};

const KIND_ORDER: Record<Completion['kind'], number> = {
  placeholder: 0,
  fragment: 1,
  column: 2,
  table: 3,
  function: 4,
  keyword: 5,
};

function lineStart(text: string, position: number): number {
  return text.lastIndexOf('\n', position - 1) + 1;
}

export function SqlEditor({
  ref,
  value,
  onChange,
  onRun,
  onSave,
  onFormat,
  onSelectionChange,
  readOnly = false,
  completions = [],
  columns,
  label,
  height = 320,
  wrap = false,
  errorLine,
}: Props) {
  const status = useId();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const painted = useRef<HTMLPreElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const history = useRef<{ entries: Snapshot[]; index: number; at: number }>({
    entries: [],
    index: -1,
    at: 0,
  });
  const pendingSelection = useRef<[number, number] | null>(null);
  const escaped = useRef(false);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [charWidth, setCharWidth] = useState(8);
  // The room a row has for text, the width of the textarea's own scrollbar (the
  // painted copy has none and must wrap in the same room), and whether there is
  // more to see to the right of a row that does not wrap.
  const [textWidth, setTextWidth] = useState<number | null>(null);
  const [scrollbar, setScrollbar] = useState(0);
  const [more, setMore] = useState(false);

  const tokens = useMemo(() => highlight(value), [value]);
  const perRow = charsPerRow(wrap, textWidth, charWidth);
  const rows = useMemo(() => rowsPerLine(value, perRow), [value, perRow]);
  const perRowRef = useRef(perRow);
  useEffect(() => {
    perRowRef.current = perRow;
  }, [perRow]);

  useLayoutEffect(() => {
    if (probe.current) {
      setCharWidth(probe.current.getBoundingClientRect().width / 20 || 8);
    }
  }, []);

  const measure = useCallback(() => {
    const field = textarea.current;
    if (!field) return;
    setTextWidth(field.clientWidth - 2 * PADDING);
    setScrollbar(field.offsetWidth - field.clientWidth);
    setMore(!wrap && field.scrollWidth > field.clientWidth + field.scrollLeft + 1);
  }, [wrap]);

  // The room changes with the editor's width, and the scrollbar comes and goes
  // as the text grows past the editor's height.
  useLayoutEffect(measure, [measure, value, height]);
  useEffect(() => {
    const field = textarea.current;
    if (!field || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(field);
    return () => observer.disconnect();
  }, [measure]);

  // Changes made from outside (loading a version, inserting from the sidebar)
  // join the history, so Cmd+Z can take them back.
  useEffect(() => {
    const record = history.current;
    if (record.entries[record.index]?.value === value) return;
    const field = textarea.current;
    record.entries = record.entries.slice(0, record.index + 1);
    record.entries.push({
      value,
      start: field?.selectionStart ?? value.length,
      end: field?.selectionEnd ?? value.length,
    });
    record.index = record.entries.length - 1;
    record.at = 0;
  }, [value]);

  useLayoutEffect(() => {
    const selection = pendingSelection.current;
    const field = textarea.current;
    if (!selection || !field) return;
    pendingSelection.current = null;
    field.setSelectionRange(selection[0], selection[1]);
  });

  const syncScroll = useCallback(() => {
    const field = textarea.current;
    if (!field) return;
    if (painted.current) {
      painted.current.scrollTop = field.scrollTop;
      painted.current.scrollLeft = field.scrollLeft;
    }
    if (gutter.current) {
      gutter.current.style.transform = `translateY(${-field.scrollTop}px)`;
    }
    setMore(!wrap && field.scrollWidth > field.clientWidth + field.scrollLeft + 1);
  }, [wrap]);

  /** Every edit goes through here: it records history and moves the caret. */
  const edit = useCallback(
    (next: string, start: number, end: number, typing: boolean) => {
      const record = history.current;
      const now = Date.now();
      const coalesce =
        typing &&
        now - record.at < COALESCE_MS &&
        record.index === record.entries.length - 1 &&
        record.index > 0;
      record.entries = record.entries.slice(0, record.index + 1);
      if (coalesce) record.entries[record.index] = { value: next, start, end };
      else record.entries.push({ value: next, start, end });
      record.index = record.entries.length - 1;
      record.at = typing ? now : 0;
      pendingSelection.current = [start, end];
      onChange(next);
    },
    [onChange],
  );

  const travel = useCallback(
    (step: -1 | 1) => {
      const record = history.current;
      const target = record.index + step;
      if (target < 0 || target >= record.entries.length) return;
      // Undo restores the state before the edit, caret included.
      record.index = target;
      record.at = 0;
      const snapshot = record.entries[target];
      pendingSelection.current = [snapshot.start, snapshot.end];
      onChange(snapshot.value);
    },
    [onChange],
  );

  const suggest = useCallback(
    (text: string, caret: number) => {
      const field = textarea.current;
      if (!field || readOnly) return setMenu(null);
      let from = caret;
      const before = text.slice(lineStart(text, caret), caret);
      const open = before.lastIndexOf('{{');
      const insidePlaceholder = open >= 0 && before.indexOf('}}', open) < 0;
      let items: Completion[];
      if (insidePlaceholder) {
        from = lineStart(text, caret) + open + 2;
        const prefix = text.slice(from, caret).trim().toLowerCase();
        items = completions.filter(
          (item) =>
            (item.kind === 'placeholder' || item.kind === 'fragment') &&
            item.label.toLowerCase().includes(prefix),
        );
      } else {
        from = caret;
        while (from > 0 && /[A-Za-z0-9_]/.test(text[from - 1])) from -= 1;
        const prefix = text.slice(from, caret).toLowerCase();
        if (text[from - 1] === '.') {
          let qualifierStart = from - 1;
          while (
            qualifierStart > 0 &&
            /[A-Za-z0-9_]/.test(text[qualifierStart - 1])
          ) {
            qualifierStart -= 1;
          }
          const qualifier = text.slice(qualifierStart, from - 1);
          const own = columns?.get(qualifier);
          const pool = own ?? [
            ...new Set([...(columns?.values() ?? [])].flat()),
          ];
          items = pool
            .filter((name) => name.toLowerCase().startsWith(prefix))
            .map((name) => ({ label: name, kind: 'column' as const }));
        } else if (prefix.length >= 1) {
          items = completions.filter(
            (item) =>
              item.kind !== 'placeholder' &&
              item.kind !== 'fragment' &&
              item.label.toLowerCase().startsWith(prefix) &&
              item.label.toLowerCase() !== prefix,
          );
        } else {
          items = [];
        }
      }
      items = [...items]
        .sort(
          (a, b) =>
            KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
            a.label.localeCompare(b.label),
        )
        .slice(0, MAX_ITEMS);
      if (!items.length) return setMenu(null);
      const { row, column } = caretCell(text, caret, perRowRef.current);
      setMenu({ items, index: 0, from, to: caret, row, column });
    },
    [columns, completions, readOnly],
  );

  // In the top layer, since the editor clips what it holds: under the caret's
  // line, or over it where the window has no room below. It follows the caret
  // when the page moves, as it does when a chart above redraws while typing.
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (!menu) return;
    const place = () => {
      const field = textarea.current;
      const shown = list.current;
      if (!field || !shown) return;
      if (!shown.matches(':popover-open')) shown.showPopover();
      const box = field.getBoundingClientRect();
      const line = box.top + PADDING + menu.row * LINE_HEIGHT - field.scrollTop;
      const caret =
        box.left + PADDING + menu.column * charWidth - field.scrollLeft;
      const below = line + LINE_HEIGHT + 2;
      const fits = below + shown.offsetHeight <= window.innerHeight;
      const top = fits ? below : Math.max(8, line - shown.offsetHeight - 2);
      const room = document.documentElement.clientWidth - shown.offsetWidth - 8;
      shown.style.top = `${top}px`;
      shown.style.left = `${Math.max(8, Math.min(caret - 8, room))}px`;
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [menu, charWidth]);

  const accept = useCallback(
    (item: Completion) => {
      if (!menu) return;
      const raw = item.insert ?? item.label;
      const caretAt = raw.indexOf('|');
      const insert = raw.replace('|', '');
      let to = menu.to;
      // Completing inside {{…}}: replace up to and including an existing }}.
      if (item.kind === 'placeholder' || item.kind === 'fragment') {
        const close = value.indexOf('}}', menu.to);
        const lineEnd = value.indexOf('\n', menu.to);
        if (close >= 0 && (lineEnd < 0 || close < lineEnd)) to = close + 2;
      }
      const next = value.slice(0, menu.from) + insert + value.slice(to);
      const caret = menu.from + (caretAt >= 0 ? caretAt : insert.length);
      setMenu(null);
      edit(next, caret, caret, false);
    },
    [edit, menu, value],
  );

  useImperativeHandle(
    ref,
    () => ({
      insert(text: string) {
        const field = textarea.current;
        if (!field || readOnly) return;
        const start = field.selectionStart;
        const end = field.selectionEnd;
        field.focus();
        edit(
          value.slice(0, start) + text + value.slice(end),
          start + text.length,
          start + text.length,
          false,
        );
      },
      selection() {
        const field = textarea.current;
        if (!field) return { start: 0, end: 0, text: '' };
        const { selectionStart: start, selectionEnd: end } = field;
        return { start, end, text: value.slice(start, end) };
      },
      replace(text: string) {
        if (readOnly || text === value) return;
        const field = textarea.current;
        const caret = Math.min(field?.selectionStart ?? 0, text.length);
        edit(text, caret, caret, false);
      },
      goTo(offset: number) {
        const field = textarea.current;
        if (!field) return;
        field.focus({ preventScroll: true });
        field.setSelectionRange(offset, offset);
        const { row } = caretCell(value, offset, perRowRef.current);
        field.scrollTop = Math.max(
          0,
          PADDING + row * LINE_HEIGHT - field.clientHeight / 3,
        );
        field.scrollLeft = 0;
        field.scrollIntoView({ block: 'nearest' });
      },
    }),
    [edit, readOnly, value],
  );

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const field = event.currentTarget;
    const mod = event.metaKey || event.ctrlKey;
    const { selectionStart: start, selectionEnd: end } = field;

    if (menu) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setMenu({
          ...menu,
          index: (menu.index + step + menu.items.length) % menu.items.length,
        });
        return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !mod) {
        event.preventDefault();
        accept(menu.items[menu.index]);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenu(null);
        return;
      }
    }

    if (mod && event.key === 'Enter') {
      event.preventDefault();
      onRun?.();
      return;
    }
    if (mod && event.key.toLowerCase() === 's') {
      event.preventDefault();
      onSave?.();
      return;
    }
    if (event.shiftKey && event.altKey && event.code === 'KeyF') {
      event.preventDefault();
      if (!readOnly) onFormat?.();
      return;
    }
    if (readOnly) return;
    if (mod && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      travel(event.shiftKey ? 1 : -1);
      return;
    }
    if (mod && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      travel(1);
      return;
    }
    if (event.key === 'Escape') {
      escaped.current = true;
      return;
    }
    if (event.key === 'Tab') {
      if (escaped.current) {
        escaped.current = false;
        return;
      }
      event.preventDefault();
      const first = lineStart(value, start);
      const multiline = value.slice(start, end).includes('\n');
      if (!event.shiftKey && !multiline) {
        edit(
          value.slice(0, start) + INDENT + value.slice(end),
          start + INDENT.length,
          start + INDENT.length,
          false,
        );
        return;
      }
      const block = value.slice(first, end);
      const changed = block
        .split('\n')
        .map((line) =>
          event.shiftKey
            ? line.startsWith(INDENT)
              ? line.slice(INDENT.length)
              : line.replace(/^ /, '')
            : INDENT + line,
        )
        .join('\n');
      const delta = changed.length - block.length;
      const firstDelta = event.shiftKey
        ? -Math.min(INDENT.length, block.match(/^ */)?.[0].length ?? 0)
        : INDENT.length;
      edit(
        value.slice(0, first) + changed + value.slice(end),
        Math.max(first, start + firstDelta),
        end + delta,
        false,
      );
      return;
    }
    escaped.current = false;
    if (mod && event.key === '/') {
      event.preventDefault();
      const first = lineStart(value, start);
      const block = value.slice(first, end);
      const all = block.split('\n');
      const commented = all.every(
        (line) => /^\s*--/.test(line) || !line.trim(),
      );
      const changed = all
        .map((line) =>
          commented
            ? line.replace(/^(\s*)-- ?/, '$1')
            : line.trim()
              ? `-- ${line}`
              : line,
        )
        .join('\n');
      edit(
        value.slice(0, first) + changed + value.slice(end),
        first,
        first + changed.length,
        false,
      );
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      const indent =
        value.slice(lineStart(value, start), start).match(/^\s*/)?.[0] ?? '';
      const insert = `\n${indent}`;
      edit(
        value.slice(0, start) + insert + value.slice(end),
        start + insert.length,
        start + insert.length,
        false,
      );
    }
  };

  const onInput = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const field = event.currentTarget;
    edit(field.value, field.selectionStart, field.selectionEnd, true);
    suggest(field.value, field.selectionStart);
  };

  const editorStyle = {
    '--sql-line-height': `${LINE_HEIGHT}px`,
    '--sql-padding': `${PADDING}px`,
    '--sql-scrollbar': `${scrollbar}px`,
    height,
  } as React.CSSProperties;

  return (
    <div
      className={`sql-editor${wrap ? ' wraps' : ''}${more ? ' has-more' : ''}`}
      style={editorStyle}
    >
      <span ref={probe} className="sql-probe" aria-hidden="true">
        {'M'.repeat(20)}
      </span>
      <div className="sql-gutter" aria-hidden="true">
        <div ref={gutter}>
          {rows.map((count, index) => (
            <span
              key={index}
              className={index + 1 === errorLine ? 'sql-error-line' : undefined}
              style={count > 1 ? { height: count * LINE_HEIGHT } : undefined}
            >
              {index + 1}
            </span>
          ))}
        </div>
      </div>
      <div className="sql-surface">
        <pre ref={painted} className="sql-paint" aria-hidden="true">
          {errorLine !== undefined && errorLine <= rows.length && (
            <i
              className="sql-error-band"
              style={{
                top:
                  PADDING +
                  rows
                    .slice(0, errorLine - 1)
                    .reduce((sum, count) => sum + count, 0) *
                    LINE_HEIGHT,
                height: rows[errorLine - 1] * LINE_HEIGHT,
              }}
            />
          )}
          <code>
            {tokens.map((token, index) =>
              token.kind === 'plain' ? (
                token.text
              ) : (
                <span key={index} className={`sql-${token.kind}`}>
                  {token.text}
                </span>
              ),
            )}
            {'\n'}
          </code>
        </pre>
        <textarea
          ref={textarea}
          className="sql-input"
          aria-label={label}
          value={value}
          onChange={onInput}
          onKeyDown={onKeyDown}
          onScroll={() => {
            syncScroll();
            if (menu) setMenu(null);
          }}
          onBlur={() => setMenu(null)}
          onClick={() => setMenu(null)}
          onSelect={(event) => {
            const field = event.currentTarget;
            onSelectionChange?.(
              field.value.slice(field.selectionStart, field.selectionEnd),
            );
          }}
          readOnly={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap={wrap ? 'soft' : 'off'}
          aria-autocomplete="list"
          aria-describedby={status}
        />
        {/* The menu is drawn for the eye; the highlighted suggestion is
            announced here, and chosen with Enter or Tab from the textarea. */}
        <output
          id={status}
          className="sr-only"
          aria-live="polite"
        >
          {menu
            ? `${menu.items[menu.index].label}, ${menu.items[menu.index].detail ?? menu.items[menu.index].kind}. ${menu.index + 1} of ${menu.items.length}.`
            : ''}
        </output>
        {menu && (
          <ul ref={list} popover="manual" className="sql-menu">
            {menu.items.map((item, index) => (
              <li key={`${item.kind}:${item.label}`}>
                <button
                  type="button"
                  tabIndex={-1}
                  className={index === menu.index ? 'active' : undefined}
                  // mousedown, not click: a click would blur the textarea
                  // first and close the menu before the choice registered.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    accept(item);
                  }}
                >
                  <span>{item.label}</span>
                  <small>{item.detail ?? item.kind}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
