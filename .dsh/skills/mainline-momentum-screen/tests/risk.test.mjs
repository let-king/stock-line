import test from 'node:test';
import assert from 'node:assert/strict';

import { loadConfig } from '../scripts/lib/config.mjs';
import { evaluateDayRisk, evaluateWeekRisk } from '../scripts/lib/risk.mjs';

const config = loadConfig();

function priorBars() {
  return [
    ['2026-12-09', 6_869_100],
    ['2026-12-10', 6_774_700],
    ['2026-12-11', 7_777_000],
    ['2026-12-14', 5_099_400],
    ['2026-12-15', 11_193_300],
  ].map(([date, vol]) => ({
    date,
    open: 6,
    high: 6.2,
    low: 5.9,
    close: 6.1,
    preClose: 6,
    vol,
    turnover: 0,
  }));
}

function dianreBar(overrides = {}) {
  return {
    date: '2026-12-16',
    open: 8.10,
    high: 8.21,
    low: 7.20,
    close: 7.61,
    preClose: 7.46,
    vol: 105_000_000,
    turnover: 26.03,
    ...overrides,
  };
}

test('12/16 盘中大连热电：巨量 + 高开低走 + 炸板回落，直接剔除', () => {
  const result = evaluateDayRisk({ bar: dianreBar(), priorBars: priorBars(), config });

  assert.ok(result);
  assert.equal(result.distribution, true);
  assert.equal(result.brokeLimitUp, true);
  assert.equal(result.excluded, true);
  assert.ok(result.volumeRatio > 13, `volumeRatio ${result.volumeRatio}`);
  assert.ok(result.reasons.includes('heavy-volume-weak-close'));
  assert.ok(result.reasons.includes('limit-up-broken'));
  assert.match(result.text, /巨量滞涨/);
  assert.match(result.text, /炸板回落/);
});

test('12/16 收盘仍涨 3.75%，同样会被剔除', () => {
  const result = evaluateDayRisk({
    bar: dianreBar({ close: 7.74, vol: 124_298_800, turnover: 30.72 }),
    priorBars: priorBars(),
    config,
  });

  assert.equal(result.distribution, true);
  assert.equal(result.brokeLimitUp, true);
  assert.equal(result.excluded, true);
  assert.match(result.text, /换手30\.7%/);
});

test('放量涨停、收盘贴高的强势票不误杀', () => {
  const result = evaluateDayRisk({
    bar: {
      date: '2026-12-16',
      open: 7.0,
      high: 7.7,
      low: 6.9,
      close: 7.7,
      preClose: 7.0,
      vol: 40_000_000,
      turnover: 26,
    },
    priorBars: priorBars(),
    config,
  });

  assert.equal(result.heavyVolume, true);
  assert.equal(result.weakClose, false);
  assert.equal(result.distribution, false);
  assert.equal(result.excluded, false);
});

test('普通缩量回调不误杀', () => {
  const result = evaluateDayRisk({
    bar: {
      date: '2026-12-16',
      open: 6.2,
      high: 6.25,
      low: 5.9,
      close: 5.95,
      preClose: 6.1,
      vol: 8_000_000,
      turnover: 5,
    },
    priorBars: priorBars(),
    config,
  });

  assert.equal(result.upperShadowPct >= 5, true);
  assert.equal(result.heavyVolume, false);
  assert.equal(result.distribution, false);
  assert.equal(result.excluded, false);
});

test('高换手 + 弱收盘即使缺量数据也会剔除', () => {
  const result = evaluateDayRisk({
    bar: {
      date: '2026-12-16',
      open: 8,
      high: 8.2,
      low: 7,
      close: 7.1,
      preClose: 7.46,
      vol: 0,
      turnover: 26,
    },
    priorBars: [],
    config,
  });

  assert.equal(result.volumeRatio, null);
  assert.equal(result.distribution, true);
  assert.equal(result.excluded, true);
});

test('缺量且换手为 0 时保守不触发', () => {
  const result = evaluateDayRisk({
    bar: {
      date: '2026-12-16',
      open: 8,
      high: 8.2,
      low: 7,
      close: 7.1,
      preClose: 7.46,
      vol: 0,
      turnover: 0,
    },
    priorBars: [],
    config,
  });

  assert.equal(result.heavyVolume, false);
  assert.equal(result.distribution, false);
  assert.equal(result.excluded, false);
});

test('炸板回落但量比不足 3 时不触发', () => {
  const result = evaluateDayRisk({
    bar: {
      date: '2026-12-16',
      open: 10,
      high: 11,
      low: 9.5,
      close: 10.4,
      preClose: 10,
      vol: 8_000_000,
      turnover: 5,
    },
    priorBars: priorBars(),
    config,
  });

  assert.equal(result.touchedLimitUp, true);
  assert.equal(result.retraceFromLimitUpPct >= 5, true);
  assert.equal(result.brokeLimitUp, false);
  assert.equal(result.distribution, false);
  assert.equal(result.excluded, false);
});

test('盘中实时快照可替代 asOf 当天日 K，本周任一日派发即剔除', () => {
  const tradingDates = [
    '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16',
  ];
  const bars = new Map(priorBars().map((bar) => [bar.date, bar]));
  bars.set('2026-12-14', { ...bars.get('2026-12-14'), open: 7.1, high: 7.3, low: 7.0, close: 7.2, preClose: 7.0 });
  bars.set('2026-12-15', { ...bars.get('2026-12-15'), open: 7.2, high: 7.4, low: 7.1, close: 7.3, preClose: 7.2 });

  const liveQuote = {
    price: 7.61,
    preClose: 7.46,
    open: 8.10,
    high: 8.21,
    low: 7.20,
    volume: 105_000_000,
    turnover: 26.03,
  };
  const result = evaluateWeekRisk({
    tradingDates,
    weekDates: ['2026-12-14', '2026-12-15', '2026-12-16'],
    asOf: '2026-12-16',
    getBar: (date) => bars.get(date) ?? null,
    liveQuote,
    config,
  });

  assert.equal(result.excluded, true);
  assert.equal(result.excludedDays.length, 1);
  assert.equal(result.excludedDays[0].date, '2026-12-16');
  assert.ok(result.reasons.includes('heavy-volume-weak-close'));
});

test('evaluateWeekRisk 在收盘/回测模式下使用 asOf 当天日 K', () => {
  const tradingDates = [
    '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16',
  ];
  const bars = new Map(priorBars().map((bar) => [bar.date, bar]));
  bars.set('2026-12-14', { ...bars.get('2026-12-14'), open: 7.1, high: 7.3, low: 7.0, close: 7.2, preClose: 7.0 });
  bars.set('2026-12-15', { ...bars.get('2026-12-15'), open: 7.2, high: 7.4, low: 7.1, close: 7.3, preClose: 7.2 });
  bars.set('2026-12-16', dianreBar({ close: 7.74, vol: 124_298_800, turnover: 30.72 }));

  const result = evaluateWeekRisk({
    tradingDates,
    weekDates: ['2026-12-14', '2026-12-15', '2026-12-16'],
    asOf: '2026-12-16',
    getBar: (date) => bars.get(date) ?? null,
    config,
  });

  assert.equal(result.excluded, true);
  assert.equal(result.excludedDays[0].date, '2026-12-16');
});
