import test from 'node:test';
import assert from 'node:assert/strict';

import { chainReturn, computeMetrics } from '../scripts/lib/metrics.mjs';

const WEEK = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];
const PREV = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];

function bars(map) {
  return (date) => map[date] ?? null;
}

function bar(date, close, preClose, pct) {
  return { date, open: close, high: close, low: close, close, preClose, pct, amount: 1e8, vol: 1 };
}

test('周涨幅按每日涨跌幅连乘，不是简单相加', () => {
  const getBar = bars({
    '2026-11-30': bar('2026-11-30', 102, 100, 2),
    '2026-12-01': bar('2026-12-01', 104.04, 102, 2),
    '2026-12-02': bar('2026-12-02', 106.12, 104.04, 2),
    '2026-12-03': bar('2026-12-03', 108.24, 106.12, 2),
    '2026-12-04': bar('2026-12-04', 110.41, 108.24, 2),
    '2026-12-07': bar('2026-12-07', 112.62, 110.41, 2),
    '2026-12-08': bar('2026-12-08', 114.87, 112.62, 2),
    '2026-12-09': bar('2026-12-09', 117.17, 114.87, 2),
  });

  const m = computeMetrics({ prevWeek: PREV, weekToDate: WEEK.slice(0, 3), asOf: '2026-12-09', getBar, limitPct: 9.8 });

  assert.ok(Math.abs(m.week1Pct - 10.408) < 0.01, `week1 ${m.week1Pct}`);
  assert.ok(Math.abs(m.week2Pct - 6.1208) < 0.01, `week2 ${m.week2Pct}`);
});

test('chainReturn 空数组返回 0', () => {
  assert.equal(chainReturn([]), 0);
});

test('停牌那天没有 K，按 0% 处理且不算阴线', () => {
  const getBar = bars({
    '2026-11-30': bar('2026-11-30', 100, 100, 0),
    '2026-12-01': bar('2026-12-01', 100, 100, 0),
    '2026-12-02': bar('2026-12-02', 100, 100, 0),
    '2026-12-03': bar('2026-12-03', 100, 100, 0),
    '2026-12-04': bar('2026-12-04', 100, 100, 0),
    '2026-12-07': bar('2026-12-07', 103, 100, 3),   // 停牌后复牌
    // 12-08 停牌，无 K
    '2026-12-09': bar('2026-12-09', 104, 103, 0.97),
  });

  const m = computeMetrics({ prevWeek: PREV, weekToDate: WEEK.slice(0, 3), asOf: '2026-12-09', getBar, limitPct: 9.8 });

  assert.equal(m.downDays, 0);
  assert.ok(Math.abs(m.week2Pct - 4) < 0.001, `week2 ${m.week2Pct}`);
});

test('盘中用实时价替换当天，并计入阴线和跌停', () => {
  const getBar = bars({
    '2026-12-04': bar('2026-12-04', 100, 99, 1),
    '2026-12-07': bar('2026-12-07', 105, 100, 5),
    '2026-12-08': bar('2026-12-08', 106, 105, 0.95),
    '2026-12-09': bar('2026-12-09', 107, 106, 0.94),
  });

  const m = computeMetrics({
    prevWeek: PREV,
    weekToDate: WEEK.slice(0, 4),
    asOf: '2026-12-10',
    liveQuote: { price: 110, preClose: 107, pctChg: 2.8 },
    getBar,
    limitPct: 9.8,
  });

  assert.ok(Math.abs(m.week2Pct - 9.994) < 0.01, `week2 ${m.week2Pct}`);
  assert.equal(m.downDays, 0);
});

test('跌停计入 limitDowns，收盘低于昨收计入阴线', () => {
  const getBar = bars({
    '2026-12-04': bar('2026-12-04', 100, 99, 1),
    '2026-12-07': bar('2026-12-07', 100, 100, 0),
    '2026-12-08': bar('2026-12-08', 90, 100, -10),
    '2026-12-09': bar('2026-12-09', 89, 90, -1.11),
  });

  const m = computeMetrics({ prevWeek: PREV, weekToDate: WEEK.slice(0, 3), asOf: '2026-12-09', getBar, limitPct: 9.8 });

  assert.equal(m.limitDowns, 1);
  assert.equal(m.downDays, 2);
});
