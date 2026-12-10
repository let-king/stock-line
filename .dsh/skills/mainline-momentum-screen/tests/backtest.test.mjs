import test from 'node:test';
import assert from 'node:assert/strict';

import { forwardStats, summarize } from '../scripts/lib/backtest.mjs';

const DATES = ['2026-11-27', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'];
const BARS = {
  '2026-11-30': { date: '2026-11-30', open: 10, high: 10.5, low: 9.9, close: 10.4, preClose: 10, pct: 4 },
  '2026-12-01': { date: '2026-12-01', open: 10.4, high: 11, low: 10.2, close: 10.9, preClose: 10.4, pct: 4.8 },
  '2026-12-02': { date: '2026-12-02', open: 10.9, high: 11.2, low: 10.5, close: 11, preClose: 10.9, pct: 0.9 },
  '2026-12-03': { date: '2026-12-03', open: 11, high: 11.1, low: 10.4, close: 10.6, preClose: 11, pct: -3.6 },
  '2026-12-04': { date: '2026-12-04', open: 10.6, high: 10.8, low: 10.1, close: 10.5, preClose: 10.6, pct: -0.9 },
};

test('次日开盘买入、第五日收盘卖出', () => {
  const stats = forwardStats({
    tradingDates: DATES,
    asOf: '2026-11-27',
    holdDays: 5,
    getBar: (date) => BARS[date] ?? null,
  });

  assert.equal(stats.entryDate, '2026-11-30');
  assert.equal(stats.exitDate, '2026-12-04');
  assert.equal(stats.buyPrice, 10);
  assert.equal(stats.sellPrice, 10.5);
  assert.ok(Math.abs(stats.ret - 5) < 1e-9);
  assert.ok(Math.abs(stats.maxGain - 12) < 1e-9);
  assert.ok(Math.abs(stats.maxDrawdown + 1) < 1e-9);
  assert.equal(stats.blocked, false);
});

test('次日一字涨停标记买不进', () => {
  const stats = forwardStats({
    tradingDates: DATES,
    asOf: '2026-11-27',
    holdDays: 5,
    getBar: (date) => (date === '2026-11-30'
      ? { ...BARS[date], open: 11, high: 11, low: 11, close: 11, preClose: 10 }
      : BARS[date] ?? null),
  });

  assert.equal(stats.blocked, true);
});

test('未来交易日不足时返回 null', () => {
  const stats = forwardStats({
    tradingDates: DATES,
    asOf: '2026-12-01',
    holdDays: 5,
    getBar: (date) => BARS[date] ?? null,
  });
  assert.equal(stats, null);
});

test('summarize 把买不进的排除在主收益外', () => {
  const summary = summarize([
    { ret: 10, maxGain: 15, maxDrawdown: -3, blocked: false },
    { ret: -5, maxGain: 2, maxDrawdown: -8, blocked: false },
    { ret: 30, maxGain: 40, maxDrawdown: 0, blocked: true },
  ]);

  assert.equal(summary.count, 3);
  assert.equal(summary.blocked, 1);
  assert.equal(summary.tradable, 2);
  assert.equal(summary.winRate, 50);
  assert.equal(summary.avg, 2.5);
  assert.equal(summary.median, 2.5);
  assert.equal(summary.best, 10);
  assert.equal(summary.worst, -5);
});
