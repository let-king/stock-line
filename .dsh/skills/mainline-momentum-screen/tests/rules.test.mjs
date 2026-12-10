import test from 'node:test';
import assert from 'node:assert/strict';

import { loadConfig } from '../scripts/lib/config.mjs';
import { evaluateStock, rankRows } from '../scripts/lib/rules.mjs';

const config = loadConfig();

function bar(date, close, pct = 0) {
  return { date, open: close, close, high: close, low: close, volume: 1, amount: 1e8, pct, turnover: 1 };
}

function ctx({ weekBars = [], baseline = 100, prevBaseline = 100, n = 2 } = {}) {
  return {
    weekBars,
    baseline: baseline === null ? null : { date: '2026-12-04', close: baseline },
    prevBaseline: prevBaseline === null ? null : { date: '2026-11-27', close: prevBaseline },
    n,
    config,
  };
}

function quote(overrides = {}) {
  return {
    code: '600000',
    name: '测试股',
    price: 110,
    preClose: 108,
    open: 109,
    high: 111,
    low: 108,
    pctChg: 1.85,
    amount: 1e8,
    turnover: 3,
    marketCap: 1e10,
    ...overrides,
  };
}

test('上周 +5%、本周 +10%、n=2 → 通道 A', () => {
  const row = evaluateStock(quote(), ctx({ weekBars: [bar('2026-12-07', 105), bar('2026-12-08', 108)], baseline: 100, prevBaseline: 95, n: 2 }));

  assert.ok(row);
  assert.equal(row.channel, 'A');
  assert.ok(Math.abs(row.week1Pct - 100 / 95 * 100 + 100) < 1e-9);
  assert.ok(Math.abs(row.week2Pct - 10) < 1e-9);
  assert.equal(row.downDays, 0);
});

test('上周正好 10.0% 仍算 A，10.01% 落到 A2', () => {
  const edge = evaluateStock(quote({ price: 121 }), ctx({ baseline: 110, n: 2 }));
  assert.equal(edge.channel, 'A');

  const justOver = evaluateStock(quote({ price: 121.01 }), ctx({ baseline: 110.01, n: 2 }));
  assert.equal(justOver.channel, 'A2');
});

test('上周 20.0% 算 A2，20.01% 且本周 +6% 算 B', () => {
  const edge = evaluateStock(quote({ price: 132 }), ctx({ baseline: 120, n: 2 }));
  assert.equal(edge.channel, 'A2');

  // 120.01 × 1.0607 ≈ 127.30，本周 = 6.07% ≥ 3%×2，刚好过线
  const second = evaluateStock(quote({ price: 127.3 }), ctx({ baseline: 120.01, n: 2 }));
  assert.equal(second.channel, 'B');
});

test('上周 >20% 但本周只有 +4.9% → 不进任何通道', () => {
  assert.equal(evaluateStock(quote({ price: 126 }), ctx({ baseline: 120, n: 2 })), null);
});

test('上周 0% 或下跌 → 淘汰', () => {
  assert.equal(evaluateStock(quote({ price: 110 }), ctx({ baseline: 100, prevBaseline: 100, n: 2 })), null);
  assert.equal(evaluateStock(quote({ price: 110 }), ctx({ baseline: 97, prevBaseline: 100, n: 2 })), null);
});

test('本周涨幅差一点不到 3%×n → 淘汰', () => {
  assert.equal(evaluateStock(quote({ price: 114 }), ctx({ baseline: 105, n: 3 })), null);
});

test('本周 3 根阴线 → 淘汰，即使通道达标', () => {
  const weekBars = [bar('2026-12-07', 104), bar('2026-12-08', 103), bar('2026-12-09', 102)];
  const row = evaluateStock(quote({ price: 115 }), ctx({ weekBars, baseline: 105, n: 3 }));

  assert.equal(row, null);
});

test('本周出现 1 次跌停 → 淘汰', () => {
  const weekBars = [bar('2026-12-07', 104, -0.95), bar('2026-12-08', 93.6, -10), bar('2026-12-09', 95, 1.5)];
  const row = evaluateStock(quote({ price: 115, pctChg: 21 }), ctx({ weekBars, baseline: 105, n: 3 }));

  assert.equal(row, null);
});

test('现价为 0（停牌）或缺少基准价 → 淘汰', () => {
  assert.equal(evaluateStock(quote({ price: 0 }), ctx()), null);
  assert.equal(evaluateStock(quote(), ctx({ baseline: null })), null);
  assert.equal(evaluateStock(quote(), ctx({ prevBaseline: null })), null);
});

test('涨停 / 一字板打标记但不淘汰', () => {
  const limitUp = evaluateStock(quote({ price: 110, preClose: 100, open: 105, high: 110, low: 104 }), ctx({ baseline: 100.5, n: 2 }));
  assert.ok(limitUp);
  assert.ok(limitUp.flags.includes('limitUp'));
  assert.ok(!limitUp.flags.includes('oneWord'));

  const oneWord = evaluateStock(quote({ price: 110, preClose: 100, open: 110, high: 110, low: 110 }), ctx({ baseline: 100.5, n: 2 }));
  assert.ok(oneWord.flags.includes('oneWord'));
});

test('排序：通道 A 优先于通道 B，同通道按本周涨幅降序', () => {
  const a = { code: '600001', name: 'A', channel: 'A', week2Pct: 9, amount: 1 };
  const b = { code: '600002', name: 'B', channel: 'B', week2Pct: 30, amount: 1 };
  const a2 = { code: '600003', name: 'A2', channel: 'A2', week2Pct: 12, amount: 1 };
  const a2big = { code: '600004', name: 'A2b', channel: 'A2', week2Pct: 18, amount: 1 };

  const ranked = rankRows([b, a, a2, a2big], config);
  assert.deepEqual(ranked.map((row) => row.code), ['600001', '600004', '600003', '600002']);
});

test('rankRows 丢弃 channel 为 null 的票', () => {
  const ranked = rankRows([{ code: '600001', channel: null }, { code: '600002', channel: 'A', week2Pct: 9, amount: 1 }], config);
  assert.equal(ranked.length, 1);
});

test('涨停价按整数分四舍五入（1.15 → 1.27，不是 1.26）', () => {
  const row = evaluateStock(
    quote({ price: 1.27, preClose: 1.15, open: 1.25, high: 1.27, low: 1.24 }),
    ctx({ baseline: 1.12, prevBaseline: 1.10, n: 2 }),
  );

  assert.ok(row);
  assert.ok(row.flags.includes('limitUp'), `flags=${row.flags}`);
});

test('B 通道的门槛也跟 N 走：n=5 时本周 6% 不够，16% 才算', () => {
  const slow = evaluateStock(quote({ price: 128.26 }), ctx({ baseline: 121, n: 5 }));
  assert.equal(slow, null, '周五只涨 6% 不算二波');

  const fast = evaluateStock(quote({ price: 140.36 }), ctx({ baseline: 121, n: 5 }));
  assert.equal(fast.channel, 'B');
});
