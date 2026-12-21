import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  addDays,
  addMonths,
  clampDay,
  daysInMonth,
  endOrEmpty,
  formatDay,
  formatMonth,
  isDisabled,
  monthBounds,
  partsOf,
  monthCells,
} from '../lib/viz/calendar';
import { isRealDay } from '../lib/viz/range';

describe('calendar', () => {
  it('knows month lengths and leap days', () => {
    assert.equal(daysInMonth(2026, 0), 31);
    assert.equal(daysInMonth(2026, 11), 31);
    assert.equal(daysInMonth(2026, 1), 28);
    assert.equal(daysInMonth(2028, 1), 29);
    assert.equal(daysInMonth(1900, 1), 28);
    assert.equal(daysInMonth(2000, 1), 29);
  });

  it('moves by days across month and year ends', () => {
    assert.equal(addDays('2026-01-31', 1), '2026-02-01');
    assert.equal(addDays('2026-01-01', -1), '2025-12-31');
    assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  });

  it('moves by months and keeps to the shorter month end', () => {
    assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
    assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
    assert.equal(addMonths('2026-03-31', -1), '2026-02-28');
    assert.equal(addMonths('2026-12-15', 1), '2027-01-15');
    assert.equal(addMonths('2026-01-15', -1), '2025-12-15');
    assert.equal(addMonths('2026-01-15', 13), '2027-02-15');
  });

  it('lays a month out Monday first', () => {
    // 1 Jan 2026 is a Thursday: three days of December come first.
    const cells = monthCells(2026, 0);
    assert.equal(cells.length % 7, 0);
    assert.deepEqual(cells[0], { day: '2025-12-29', inMonth: false });
    assert.deepEqual(cells[3], { day: '2026-01-01', inMonth: true });
    assert.equal(cells.filter((cell) => cell.inMonth).length, 31);
    // 1 Jun 2026 is a Monday: no padding before it.
    assert.equal(monthCells(2026, 5)[0].day, '2026-06-01');
    // February 2021 starts on a Monday and fills exactly four weeks.
    assert.equal(monthCells(2021, 1).length, 28);
  });

  it('disables days outside the allowed span', () => {
    assert.equal(isDisabled('2026-06-01', '2026-06-02', '2026-06-10'), true);
    assert.equal(isDisabled('2026-06-02', '2026-06-02', '2026-06-10'), false);
    assert.equal(isDisabled('2026-06-10', '2026-06-02', '2026-06-10'), false);
    assert.equal(isDisabled('2026-06-11', '2026-06-02', '2026-06-10'), true);
    assert.equal(isDisabled('2026-06-11'), false);
    assert.equal(
      clampDay('2026-07-01', '2026-06-02', '2026-06-10'),
      '2026-06-10',
    );
    assert.equal(
      clampDay('2026-05-01', '2026-06-02', '2026-06-10'),
      '2026-06-02',
    );
  });

  it('stores today as no end day', () => {
    assert.equal(endOrEmpty('2026-12-16', '2026-12-16'), '');
    assert.equal(endOrEmpty('2026-12-17', '2026-12-16'), '');
    assert.equal(endOrEmpty('2026-12-15', '2026-12-16'), '2026-12-15');
  });

  it('formats days and months', () => {
    assert.equal(formatDay('2026-01-05'), '5 Jan 2026');
    assert.equal(formatMonth('2026-09-30'), 'September 2026');
  });
});

describe('bad input', () => {
  it('tells real days from impossible ones', () => {
    for (const day of ['2026-06-15', '2028-02-29', '0001-01-01'])
      assert.equal(isRealDay(day), true, day);
    for (const day of [
      '2026-00-05',
      '2026-13-01',
      '2026-01-32',
      '2026-02-30',
      '2026-02-29',
      '0000-12-31',
      '2026-1-1',
      '',
    ])
      assert.equal(isRealDay(day), false, day);
  });

  it('never throws, whatever the string', () => {
    for (const junk of [
      '',
      'x',
      '2026-13-01',
      '2026-00-05',
      '0000-01-01',
      '2026-02-30',
    ]) {
      assert.doesNotThrow(() => {
        addDays(junk, 1);
        addDays(junk, -1);
        addMonths(junk, 1);
        addMonths(junk, -1);
        formatDay(junk);
        formatMonth(junk);
        const { year, month } = partsOf(junk);
        monthCells(year, month);
      }, junk);
    }
  });

  it('stays within years 1 to 9999', () => {
    assert.equal(addDays('0001-01-01', -1), '0001-01-01');
    assert.equal(addDays('9999-12-31', 1), '9999-12-31');
    assert.equal(addMonths('0001-01-15', -1), '0001-01-15');
    assert.equal(addMonths('9999-12-15', 1), '9999-12-15');
    assert.equal(monthCells(0, 0)[3].day.slice(0, 4), '0001');
  });

  it('bounds the month a day falls in', () => {
    assert.deepEqual(monthBounds('2026-02-15'), {
      first: '2026-02-01',
      last: '2026-02-28',
    });
    assert.deepEqual(monthBounds('2028-02-01'), {
      first: '2028-02-01',
      last: '2028-02-29',
    });
    assert.deepEqual(monthBounds('2026-12-31'), {
      first: '2026-12-01',
      last: '2026-12-31',
    });
  });
});
