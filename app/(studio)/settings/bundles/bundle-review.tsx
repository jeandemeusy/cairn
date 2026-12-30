'use client';

import Link from 'next/link';
import { Fragment, useId, useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronRight, UnfoldVertical } from 'lucide-react';

import type { DiffLine } from '../../diff';
import {
  changesSql,
  fieldsOf,
  hunksOf,
  isConflict,
  itemKey,
  itemsOf,
  numberedDiff,
  summaryOf,
  wordsOf,
  type Field,
  type Hunk,
  type NumberedLine,
  type Plan,
  type PlanItem,
} from './bundle-plan';

/** Rows of a group shown before the rest fold behind a button. */
const ROWS_SHOWN = 10;
/** Values up to this long are shown whole, before → after. */
const SHORT = 40;

const GROUPS: Array<{
  id: string;
  title: string;
  about?: string;
  has: (item: PlanItem) => boolean;
}> = [
  {
    id: 'conflicts',
    title: 'Conflicts',
    about:
      'Changed both here and in the bundle, or not from this bundle. Importing overwrites yours, unless you keep it.',
    has: isConflict,
  },
  {
    id: 'update',
    title: 'Changed',
    has: (item) => item.action === 'update' && !item.localEdit,
  },
  { id: 'create', title: 'New', has: (item) => item.action === 'create' },
  {
    id: 'restore',
    title: 'Restored',
    about: 'Archived here: importing brings them back.',
    has: (item) => item.action === 'restore',
  },
  {
    id: 'archive',
    title: 'Removed',
    about: 'No longer in the bundle. They are archived, not deleted.',
    has: (item) => item.action === 'archive',
  },
  {
    id: 'here',
    title: 'Edited only here',
    about: 'The bundle has not changed these since. Your edits stay.',
    has: (item) => item.onlyHere === true,
  },
  {
    id: 'keep',
    title: 'Not in this file, kept here',
    has: (item) => item.action === 'keep',
  },
];

const SIGN: Record<DiffLine['kind'], string> = {
  added: '+',
  removed: '−',
  same: ' ',
};

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** Words of a text, those that go and those that come marked as such. */
function Words({ runs }: { runs: DiffLine[] }) {
  return runs.map((run, at) =>
    run.kind === 'added' ? (
      <ins key={at}>{run.text}</ins>
    ) : run.kind === 'removed' ? (
      <del key={at}>{run.text}</del>
    ) : (
      <span key={at}>{run.text}</span>
    ),
  );
}

function CodeLine({ line, isNew }: { line: NumberedLine; isNew: boolean }) {
  return (
    <div className={`code-line ${line.kind}`}>
      {!isNew && <i aria-hidden="true">{line.before}</i>}
      <i aria-hidden="true">{line.after}</i>
      {!isNew && <b>{SIGN[line.kind]}</b>}
      <code>{line.words ? <Words runs={line.words} /> : line.text}</code>
    </div>
  );
}

/**
 * An item's SQL: the lines that change with a few around them, the others
 * folded until asked for, or all of it when it is new. For a conflict, each
 * change says which side is whose.
 */
function Sql({
  sql,
  conflict,
}: {
  sql: { before: string | null; after: string };
  conflict: boolean;
}) {
  const [unfolded, setUnfolded] = useState<ReadonlySet<number>>(new Set());
  const isNew = sql.before === null;
  const hunks: Array<Hunk<NumberedLine>> =
    sql.before === null
      ? [
          {
            kind: 'lines',
            lines: sql.after.split('\n').map((text, at) => ({
              kind: 'same',
              text,
              before: null,
              after: at + 1,
            })),
          },
        ]
      : hunksOf(numberedDiff(sql.before, sql.after));
  return (
    <div className="code-diff">
      <div className="code-head">SQL</div>
      <div className="code-lines">
        {hunks.map((hunk, at) =>
          hunk.kind === 'gap' && !unfolded.has(at) ? (
            <button
              key={at}
              type="button"
              className="code-gap"
              onClick={() => setUnfolded((now) => new Set(now).add(at))}
            >
              <UnfoldVertical size={13} aria-hidden="true" />
              Show {plural(hunk.lines.length, 'unchanged line')}
            </button>
          ) : (
            hunk.lines.map((line, index) => {
              const starts =
                conflict &&
                line.kind !== 'same' &&
                hunk.lines[index - 1]?.kind !== line.kind;
              return (
                <Fragment key={`${at}-${index}`}>
                  {starts && (
                    <div className={`code-side ${line.kind}`}>
                      {line.kind === 'removed' ? 'Yours' : 'The bundle’s'}
                    </div>
                  )}
                  <CodeLine line={line} isNew={isNew} />
                </Fragment>
              );
            })
          ),
        )}
      </div>
    </div>
  );
}

function FieldChange({ field }: { field: Field }) {
  const short =
    field.before.length <= SHORT &&
    field.after.length <= SHORT;
  return (
    <div>
      <dt>{field.label}</dt>
      <dd>
        {short ? (
          <>
            <del>{field.before}</del> <span aria-hidden="true">→</span>{' '}
            <ins>{field.after}</ins>
          </>
        ) : (
          <Words runs={wordsOf(field.before, field.after)} />
        )}
      </dd>
    </div>
  );
}

/** One item: a line that says what changes, opening on the change itself. */
function ReviewItem({
  item,
  open,
  onToggle,
  mine,
  onChoose,
}: {
  item: PlanItem;
  open: boolean;
  onToggle: () => void;
  /** For an item edited here: whether that edit is kept. */
  mine: boolean;
  onChoose: (mine: boolean) => void;
}) {
  const fields = item.action === 'create' ? [] : fieldsOf(item);
  const sql =
    item.sql && changesSql(item) && item.action !== 'archive' ? item.sql : null;
  const { lines, text } = summaryOf(item);
  const detail =
    item.action !== 'archive' &&
    item.action !== 'keep' &&
    (fields.length > 0 || sql !== null);
  const line = (
    <>
      {detail ? (
        <ChevronRight size={14} aria-hidden="true" />
      ) : (
        <i aria-hidden="true" />
      )}
      <span className="review-title" title={item.name}>
        {item.title}
      </span>
      <span className="review-kind">{item.kind}</span>
      <span className="review-summary">
        {lines && (
          <>
            <ins>+{lines.added}</ins> <del>−{lines.removed}</del>
            {text && ' · '}
          </>
        )}
        {text}
      </span>
    </>
  );
  return (
    <li className={open && detail ? 'open' : undefined}>
      {detail ? (
        <button
          type="button"
          className="review-row"
          aria-expanded={open}
          onClick={onToggle}
        >
          {line}
        </button>
      ) : (
        <div className="review-row">{line}</div>
      )}
      {item.localEdit && (
        <div className="review-edit">
          <span>
            {item.onlyHere
              ? 'Your version stays.'
              : 'You edited this here. Which one do you want?'}
          </span>
          <fieldset className="segmented">
            <legend className="sr-only">Which {item.title} to keep</legend>
            <button
              type="button"
              aria-pressed={!mine}
              onClick={() => onChoose(false)}
            >
              Take the bundle&apos;s
            </button>
            <button
              type="button"
              aria-pressed={mine}
              onClick={() => onChoose(true)}
            >
              Keep mine
            </button>
          </fieldset>
        </div>
      )}
      {open && detail && (
        <div className="review-detail">
          {fields.length > 0 && (
            <dl>
              {fields.map((field) => (
                <FieldChange key={field.label} field={field} />
              ))}
            </dl>
          )}
          {sql && <Sql sql={sql} conflict={isConflict(item)} />}
        </div>
      )}
    </li>
  );
}

function Option({
  label,
  checked,
  onChange,
  children,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="review-option">
      <input
        id={id}
        type="checkbox"
        aria-describedby={`${id}-about`}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <div>
        <label htmlFor={id}>{label}</label>
        <small id={`${id}-about`}>{children}</small>
      </div>
    </div>
  );
}

/**
 * What an import would do, for a person to read before it does it: grouped by
 * what happens to each item, a line each, opening on the change itself.
 */
export function BundleReview({
  plan,
  source,
  busy,
  onImport,
  onCancel,
}: {
  plan: Plan;
  source: string | null;
  busy: boolean;
  onImport: (options: {
    replace: boolean;
    publish: boolean;
    keep: string[];
    archiveDashboards: boolean;
  }) => void;
  onCancel: () => void;
}) {
  const [archiveDashboards, setArchiveDashboards] = useState(false);
  const shown = itemsOf(plan, archiveDashboards).filter(
    (item) => item.action !== 'unchanged',
  );
  const same = plan.items.filter((item) => item.action === 'unchanged');
  const [replace, setReplace] = useState(false);
  const [publish, setPublish] = useState(false);
  /** Local edits the editor keeps instead of taking the bundle's version. */
  const [keep, setKeep] = useState<ReadonlySet<string>>(
    () => new Set(shown.filter((item) => item.onlyHere).map(itemKey)),
  );
  // What needs a decision starts open, and so does an item on its own.
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        (shown.length === 1
          ? shown
          : shown.filter((item) => item.localEdit && isConflict(item))
        ).map(itemKey),
      ),
  );
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());

  const toggled = (
    set: ReadonlySet<string>,
    key: string,
    on = !set.has(key),
  ): ReadonlySet<string> => {
    const next = new Set(set);
    if (on) next.add(key);
    else next.delete(key);
    return next;
  };

  const edits = shown.filter((item) => item.localEdit);
  const kept = edits.filter((item) => keep.has(itemKey(item))).length;
  const overwritten = edits.length - kept;
  // What the import writes: everything that is not unchanged or kept.
  const writes = shown.filter((item) => item.action !== 'keep').length - kept;
  const created = shown.filter((item) => item.action === 'create');
  const first = same.length === 0 && created.length === shown.length;
  const publishable = created.some(
    (item) => item.kind === 'query' || item.kind === 'dashboard',
  );
  const sql = shown.filter(
    (item) =>
      changesSql(item) &&
      item.action !== 'archive' &&
      !keep.has(itemKey(item)),
  ).length;
  const confirm =
    writes === 0
      ? plan.sourceChanged
        ? 'Use this source'
        : 'Nothing to import'
      : `${first ? 'Import' : 'Update'} ${plural(writes, 'item')}`;
  const allOpen = shown.every((item) => open.has(itemKey(item)));

  return (
    <div className="bundle-review">
      <header>
        <div>
          <h2>
            {first ? 'Import' : 'Update'} {plan.title}
          </h2>
          {first && plan.description && <p>{plan.description}</p>}
          {source && <p className="review-source">{source}</p>}
        </div>
        {shown.length > 1 && (
          <button
            type="button"
            className="review-link"
            onClick={() =>
              setOpen(new Set(allOpen ? [] : shown.map(itemKey)))
            }
          >
            {allOpen ? 'Close all' : 'Open all'}
          </button>
        )}
      </header>

      {sql > 0 && (
        <p className="review-note">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>
            {plural(sql, 'item brings', 'items bring')} SQL that will run on
            your data. Read it if you don&apos;t trust where it comes from.
          </span>
        </p>
      )}

      {shown.length === 0 && (
        <p className="review-empty">Everything here is already up to date.</p>
      )}
      {GROUPS.map(({ id, title, about, has }) => {
        const items = shown.filter(has);
        if (items.length === 0) return null;
        const all = whole.has(id) || items.length <= ROWS_SHOWN + 2;
        return (
          <section key={id}>
            <h3>
              {title} <span>{items.length}</span>
            </h3>
            {about && <p>{about}</p>}
            <ul>
              {(all ? items : items.slice(0, ROWS_SHOWN)).map((item) => {
                const key = itemKey(item);
                return (
                  <ReviewItem
                    key={key}
                    item={item}
                    open={open.has(key)}
                    onToggle={() => setOpen((now) => toggled(now, key))}
                    mine={keep.has(key)}
                    onChoose={(mine) =>
                      setKeep((now) => toggled(now, key, mine))
                    }
                  />
                );
              })}
            </ul>
            {!all && (
              <button
                type="button"
                className="review-link"
                onClick={() => setWhole((now) => toggled(now, id, true))}
              >
                Show all {items.length}
              </button>
            )}
            {id === 'create' && items.some((item) => item.kind === 'list') && (
              <p>
                Lists start empty: fill them in under{' '}
                <Link href="/settings/lists">Lists</Link>.
              </p>
            )}
          </section>
        );
      })}
      {same.length > 0 && (
        <details className="review-same">
          <summary>{plural(same.length, 'item')} unchanged</summary>
          <p>{same.map((item) => item.title).join(', ')}</p>
        </details>
      )}

      {plan.conflicts > 0 && (
        <Option
          label={
            plan.sourceChanged
              ? 'Import it from this source from now on'
              : `Replace or restore ${plural(plan.conflicts, 'item')}`
          }
          checked={replace}
          onChange={setReplace}
        >
          {plan.sourceChanged
            ? `It came from ${plan.sourceChanged.before === 'inline' ? 'a file' : plan.sourceChanged.before} before.${plan.conflicts > 1 ? ' This also replaces or restores the items listed above as such.' : ''}`
            : 'They are not from this bundle, or were archived here. A replaced query keeps its history.'}
        </Option>
      )}
      {plan.otherDashboards && (
        <Option
          label={`Archive ${plural(plan.otherDashboards.count, 'dashboard')} this file does not have`}
          checked={archiveDashboards}
          onChange={setArchiveDashboards}
        >
          Otherwise they stay, with their charts and queries. A file can lack one
          only because it was exported from another dashboard.
        </Option>
      )}
      {publishable && (
        <Option
          label="Publish the new items"
          checked={publish}
          onChange={setPublish}
        >
          Otherwise only editors see them. Nothing changes for what is already
          here.
        </Option>
      )}

      <footer>
        <span>
          {[
            overwritten > 0 &&
              `Overwrites ${plural(overwritten, 'edit')} made here`,
            kept > 0 && `Keeps ${plural(kept, 'edit')} made here`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        <button
          type="button"
          className="studio-button"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="studio-button primary"
          disabled={
            busy ||
            (plan.conflicts > 0 && !replace) ||
            // The source alone is worth recording: updates are read from it.
            (writes === 0 && !plan.sourceChanged)
          }
          onClick={() => 
            onImport({ replace, publish, keep: [...keep], archiveDashboards })
          }
        >
          {busy ? 'Importing…' : confirm}
        </button>
      </footer>
    </div>
  );
}
