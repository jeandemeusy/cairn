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
  monthCells,
} from '../lib/viz/calendar';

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
