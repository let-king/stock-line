import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_RISK } from '../lib/config.mjs';
import { computeAlerts, computeBuyAlerts, computeSellAlerts } from '../lib/alerts.mjs';
import { computePortfolio } from '../lib/ledger.mjs';

test('跌破回撤线且连跌时生成卖出提示，盘中标记为待收盘确认', () => {
  const position = {
    code: '000001', name: '平安银行', qty: 1000, avgCost: 10, currentPrice: 8.8,
    prevClose: 10, marketValue: 8800, weightPct: 8.8, pnlPct: -12,
    entryDate: '2026-01-02', strategyKey: 'weekly-v1',
    stopPrice: null, trailPct: 10, maxHoldDays: 60, downStopDays: 2,
    priceAsOf: '2026-01-09 14:00:00', priceSource: 'live', isStale: false, isRealtime: true,
  };
  const bars = [
    { date: '2026-01-02', close: 10, high: 10, preClose: 10 },
    { date: '2026-01-05', close: 10.5, high: 11, preClose: 10 },
    { date: '2026-01-06', close: 11, high: 12, preClose: 10.5 },
    { date: '2026-01-07', close: 10.9, high: 11.2, preClose: 11 },
    { date: '2026-01-08', close: 10, high: 11.1, preClose: 11 },
  ];
  const result = computeSellAlerts({ positions: [position], getBars: () => bars, riskSettings: DEFAULT_RISK });
  assert.equal(result.sellAlerts.length, 1);
  const alert = result.sellAlerts[0];
  assert.equal(alert.provisional, true);
  assert.ok(alert.reasons.some((item) => item.code === 'trail'));
  assert.ok(alert.reasons.some((item) => item.code === 'down_days'));
  assert.equal(alert.urgency, 'INTRADAY');
});

test('持仓满最大交易日后给出到期卖出提示', () => {
  const position = {
    code: '000002', name: '万科A', qty: 100, avgCost: 10, currentPrice: 10.5,
    prevClose: 10.4, marketValue: 1050, pnlPct: 5, entryDate: '2026-01-01',
    stopPrice: 8, trailPct: 50, maxHoldDays: 2, downStopDays: 5,
    priceAsOf: '2026-01-03 15:00:00', source: 'history', isRealtime: false,
  };
  const bars = [
    { date: '2026-01-01', close: 10, high: 10, preClose: 10 },
    { date: '2026-01-02', close: 10.2, high: 10.3, preClose: 10 },
    { date: '2026-01-03', close: 10.5, high: 10.6, preClose: 10.2 },
  ];
  const result = computeSellAlerts({ positions: [position], getBars: () => bars, riskSettings: DEFAULT_RISK });
  assert.equal(result.sellAlerts.length, 1);
  assert.ok(result.sellAlerts[0].reasons.some((item) => item.code === 'max_hold'));
});

test('买入提示过滤已持有、涨停与已计划信号', () => {
  const base = {
    id: 1, strategyKey: 'weekly-v1', strategyName: 'v1 每周精选', code: '000721', name: '西安饮食',
    side: 'BUY', channel: '周精选', price: 10, signalDate: '2026-12-11', entryDate: '2026-12-14',
    alertEligible: true, decisionStatus: 'OPEN', metrics: { week2Pct: 61.2, turnover: 35, newHigh: true, pct: 9.9 },
    flags: [],
  };
  assert.equal(computeBuyAlerts({ signals: [base], plans: [], positions: [] }).length, 1);
  assert.equal(computeBuyAlerts({ signals: [base], plans: [], positions: [{ code: '000721' }] }).length, 0);
  assert.equal(computeBuyAlerts({ signals: [{ ...base, flags: ['limitUp'] }], plans: [], positions: [] }).length, 0);
  assert.equal(computeBuyAlerts({ signals: [{ ...base, flags: ['distribution'] }], plans: [], positions: [] }).length, 0);
  assert.equal(computeBuyAlerts({ signals: [{ ...base, flags: ['limitUpBroken'] }], plans: [], positions: [] }).length, 0);
  assert.equal(computeBuyAlerts({ signals: [{ ...base, decisionStatus: 'PLANNED' }], plans: [], positions: [] }).length, 0);
  assert.equal(computeBuyAlerts({ signals: [{ ...base, validationStatus: 'INVALID' }], plans: [], positions: [] }).length, 0);
  assert.equal(computeBuyAlerts({ signals: [{ ...base, validationStatus: 'UNBUYABLE' }], plans: [], positions: [] }).length, 0);
});


test('买入前的旧收盘价不会触发立马卖出；刷新后的实时价才参与纪律判断', () => {
  const trades = [{
    id: 1, account_id: 1, code: '600719', name: '大连热电', side: 'BUY', price: 7.61, qty: 500,
    fees: 5.04, executed_at: '2026-12-16 12:01:00',
    risk_json: JSON.stringify({ stopPrice: 7, trailPct: 10, maxHoldDays: 5, downStopDays: 2 }),
  }];
  const cashEvents = [{ type: 'DEPOSIT', amount: 50000, happened_at: '2026-12-15 09:00:00' }];
  const bars = [{ date: '2026-12-14', close: 6.78, high: 6.8, low: 6.1, preClose: 6.16 }];

  const stalePortfolio = computePortfolio({
    trades, cashEvents, riskSettings: DEFAULT_RISK,
    priceLookup: () => ({ price: 6.78, preClose: 6.16, high: 6.8, low: 6.1, asOf: '2026-12-14 15:00:00', source: 'history', isStale: false }),
  });
  assert.equal(stalePortfolio.positions[0].priceSource, 'cost');
  assert.match(stalePortfolio.positions[0].priceNotice, /行情早于买入/);
  const staleResult = computeSellAlerts({ positions: stalePortfolio.positions, getBars: () => bars, riskSettings: DEFAULT_RISK });
  assert.equal(staleResult.sellAlerts.length, 0);
  assert.equal(staleResult.positions[0].sellStatus, 'NO_CURRENT_PRICE');

  const livePortfolio = computePortfolio({
    trades, cashEvents, riskSettings: DEFAULT_RISK,
    priceLookup: () => ({ price: 7.61, preClose: 7.46, high: 8.21, low: 7.2, asOf: '2026-12-16 12:05:17', source: 'live', isStale: false, isRealtime: true }),
  });
  const liveResult = computeSellAlerts({ positions: livePortfolio.positions, getBars: () => bars, riskSettings: DEFAULT_RISK });
  assert.equal(liveResult.sellAlerts.length, 0);
  assert.equal(liveResult.positions[0].sellStatus, 'OK');
  assert.equal(liveResult.positions[0].currentPrice, 7.61);
});


test('刷新近期日线后历史已有当天 K，实时快照替换同日 K 不重复计算', () => {
  const position = {
    code: '000721', name: '西安饮食', qty: 100, avgCost: 10.05, currentPrice: 8.97,
    prevClose: 9.97, currentHigh: 9.93, marketValue: 897, weightPct: 8.9, pnlPct: -10.75,
    entryDate: '2026-12-14', strategyKey: 'weekly-v1', stopPrice: null, trailPct: 10,
    maxHoldDays: 60, downStopDays: 2, priceAsOf: '2026-12-16 13:33:00', priceSource: 'live',
    isStale: false, isRealtime: true,
  };
  const bars = [
    { date: '2026-12-15', close: 9.97, high: 10.75, low: 9.82, preClose: 10.05 },
    { date: '2026-12-16', close: 8.97, high: 9.93, low: 8.97, preClose: 9.97 },
  ];
  const result = computeSellAlerts({ positions: [position], getBars: () => bars, riskSettings: DEFAULT_RISK });
  const alert = result.sellAlerts[0];
  assert.equal(result.positions[0].holdDays, 2);
  assert.equal(result.positions[0].consecutiveDowns, 2);
  assert.ok(alert.reasons.some((item) => item.code === 'down_days' && item.label.includes('连续 2 日收跌')));
});

test('本周实时精选确认信号进入推荐买入并显示实时理由', () => {
  const signal = {
    id: 2, strategyKey: 'weekly-live', strategyName: '本周实时精选', code: '000001', name: '平安银行',
    side: 'BUY', channel: '实时精选', price: 10.6, signalDate: '2026-12-14', entryDate: '2026-12-14',
    alertEligible: true, decisionStatus: 'OPEN',
    metrics: { elapsedDays: 1, week2Pct: 6, turnover: 1, newHigh: true, pct: 6 },
    flags: [],
  };
  const alerts = computeBuyAlerts({ signals: [signal], plans: [], positions: [] });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].label, '推荐买入');
  assert.equal(alerts[0].priority, 190);
  assert.ok(alerts[0].reasons.includes('本周第 1 日'));
  assert.ok(alerts[0].reasons.includes('实时换手 1.00%'));
});

test('推荐买入只保留当前交易日信号，并排除走弱和数据不足', () => {
  const current = {
    id: 30, strategyKey: 'mainline-momentum', strategyName: '主线动量筛选', code: '000001', name: '平安银行',
    side: 'BUY', channel: 'B', price: 10, signalDate: '2026-12-17', entryDate: '2026-12-17',
    alertEligible: true, decisionStatus: 'OPEN', validationStatus: 'PENDING', metrics: {}, flags: [],
  };
  const stale = {
    ...current, id: 29, code: '000002', name: '万科A', entryDate: '2026-12-16', validationStatus: 'VALID',
  };
  assert.equal(computeBuyAlerts({
    signals: [current], plans: [], positions: [], currentDate: '2026-12-17',
  }).length, 1);
  assert.equal(computeBuyAlerts({
    signals: [stale], plans: [], positions: [], currentDate: '2026-12-17',
  }).length, 0);
  for (const status of ['WEAK', 'INVALID', 'UNBUYABLE', 'DATA_MISSING']) {
    assert.equal(computeBuyAlerts({
      signals: [{ ...current, validationStatus: status }], plans: [], positions: [], currentDate: '2026-12-17',
    }).length, 0, `${status} 不应进入买入提示`);
  }
  const combined = computeAlerts({
    positions: [], signals: [stale, current], plans: [], getBars: () => [], riskSettings: DEFAULT_RISK,
    currentDate: '2026-12-17',
  });
  assert.deepEqual(combined.buyAlerts.map((item) => item.code), ['000001']);
});

test('涨停票只作打板观察，顺延补位的正式推荐进入买入提示', () => {
  const base = {
    strategyKey: 'mainline-momentum', strategyName: '主线动量筛选', side: 'BUY', channel: 'A',
    signalDate: '2026-12-22', entryDate: '2026-12-22', decisionStatus: 'OPEN', validationStatus: 'PENDING',
    metrics: {},
  };
  const boardWatch = {
    ...base, id: 101, code: '603712', name: '七一二', price: 13.82,
    alertEligible: false, recommendationBucket: 'BOARD_WATCH', flags: ['limitUp'],
  };
  const replacement = {
    ...base, id: 102, code: '000888', name: '峨眉山Ａ', price: 17.03,
    alertEligible: true, recommendationBucket: 'ACTIONABLE', flags: [],
  };
  const alerts = computeBuyAlerts({
    signals: [boardWatch, replacement], plans: [], positions: [], currentDate: '2026-12-22',
  });
  assert.deepEqual(alerts.map((item) => item.code), ['000888']);
});

test('周五筛选正式推荐可进入买入提示并展示周度理由', () => {
  const signal = {
    id: 301, strategyKey: 'weekly-friday', strategyName: '周五筛选', code: '000001', name: '周五票',
    side: 'BUY', channel: '周五筛选', price: 12.3, signalDate: '2026-12-25', entryDate: '2026-12-25',
    alertEligible: true, decisionStatus: 'OPEN',
    metrics: { week1Pct: 5.2, week2Pct: 17.1, turnover: 5, newHigh: true, pct: 2.5, mcap: 12.3 },
    flags: [],
  };
  const alerts = computeBuyAlerts({ signals: [signal], plans: [], positions: [], currentDate: '2026-12-25' });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].label, '推荐买入');
  assert.equal(alerts[0].priority, 195);
  assert.ok(alerts[0].reasons.includes('上周 +5.20%'));
  assert.ok(alerts[0].reasons.includes('本周 +17.10%'));
  assert.ok(alerts[0].reasons.includes('周换手 5.00%'));
});
