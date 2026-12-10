import test from 'node:test';
import assert from 'node:assert/strict';

import { ensureTradingDay, resolveWindow, weekStart } from '../scripts/lib/calendar.mjs';

// 2026-11-30 是周一；这里给出 11/16–12/09 的连续交易日，覆盖三个完整周。
const TRADING_DATES = [
  '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20',
  '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27',
  '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04',
  '2026-12-07', '2026-12-08', '2026-12-09',
];

test('weekStart 取自然周的周一', () => {
  assert.equal(weekStart('2026-12-10'), '2026-12-07');
  assert.equal(weekStart('2026-12-07'), '2026-12-07');
  assert.equal(weekStart('2026-12-13'), '2026-12-07');
});

test('周一盘前回落到上周五：asOf=12-04、n=5', () => {
  const w = resolveWindow({ now: new Date('2026-12-07T08:00:00+08:00'), tradingDates: TRADING_DATES });

  assert.equal(w.asOf, '2026-12-04');
  assert.equal(w.mode, 'pre');
  assert.equal(w.n, 5);
  assert.deepEqual(w.week, ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
  assert.deepEqual(w.prevWeek, ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']);
  assert.deepEqual(w.prevPrevWeek.at(-1), '2026-11-20');
});

test('周一开盘后：asOf=今天、n=1', () => {
  const w = resolveWindow({ now: new Date('2026-12-07T09:31:00+08:00'), tradingDates: TRADING_DATES });

  assert.equal(w.asOf, '2026-12-07');
  assert.equal(w.mode, 'live');
  assert.equal(w.n, 1);
  assert.deepEqual(w.weekToDate, ['2026-12-07']);
});

test('周三盘中：n=3，本周含未来两天但 weekToDate 不含', () => {
  const w = resolveWindow({ now: new Date('2026-12-09T10:00:00+08:00'), tradingDates: TRADING_DATES });

  assert.equal(w.asOf, '2026-12-09');
  assert.equal(w.n, 3);
  assert.deepEqual(w.weekToDate, ['2026-12-07', '2026-12-08', '2026-12-09']);
  assert.equal(w.week.length, 3);
});

test('周六用最后一个交易日、收盘口径', () => {
  const w = resolveWindow({ now: new Date('2026-12-05T10:00:00+08:00'), tradingDates: TRADING_DATES });

  assert.equal(w.asOf, '2026-12-04');
  assert.equal(w.mode, 'post');
  assert.equal(w.n, 5);
});

test('收盘后计入当天', () => {
  const w = resolveWindow({ now: new Date('2026-12-09T16:00:00+08:00'), tradingDates: TRADING_DATES });

  assert.equal(w.asOf, '2026-12-09');
  assert.equal(w.mode, 'post');
  assert.equal(w.n, 3);
});

test('09:26 集合竞价已撮合，按盘中口径（不落回昨天）', () => {
  const w = resolveWindow({ now: new Date('2026-12-10T09:26:00+08:00'), tradingDates: [...TRADING_DATES, '2026-12-10'] });

  assert.equal(w.asOf, '2026-12-10');
  assert.equal(w.mode, 'live');
  assert.equal(w.n, 4);
});

test('日历缓存可落盘读回，且拉取失败时退回缓存', async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { saveCalendar, loadCalendar, fetchCalendarDates } = await import('../scripts/lib/calendar.mjs');

  const dir = mkdtempSync(join(tmpdir(), 'cal-'));
  saveCalendar(dir, ['2026-12-08', '2026-12-09']);
  assert.deepEqual(loadCalendar(dir), ['2026-12-08', '2026-12-09']);

  const failing = async () => { throw new Error('eastmoney down'); };
  assert.deepEqual(loadCalendar(mkdtempSync(join(tmpdir(), 'cal-empty-'))), null);
  await assert.rejects(() => fetchCalendarDates({ fetchImpl: failing }));
});

test('ensureTradingDay 把今天补进日历，且不重复', () => {
  const base = ['2026-12-08', '2026-12-09'];
  assert.deepEqual(ensureTradingDay(base, '2026-12-10'), ['2026-12-08', '2026-12-09', '2026-12-10']);
  assert.deepEqual(ensureTradingDay(base, '2026-12-09'), base);
  assert.deepEqual(ensureTradingDay(base, ''), base);
  assert.deepEqual(base, ['2026-12-08', '2026-12-09'], '不能改动入参');
});
