import test from 'node:test';
import assert from 'node:assert/strict';

import { computePortfolio } from '../lib/ledger.mjs';
import { DEFAULT_RISK } from '../lib/config.mjs';

const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 0.02, `${message}: ${actual} != ${expected}`);

test('FIFO 成本、部分成交、费用、现金和未实现盈亏', () => {
  const trades = [
    { id: 1, account_id: 1, strategy_key: 'weekly-v1', code: '000001', name: '平安银行', side: 'BUY', price: 10, qty: 1000, fees: 5, executed_at: '2026-12-01 10:00:00', risk_json: JSON.stringify({ stopPrice: 9, trailPct: 10, maxHoldDays: 60, downStopDays: 2 }) },
    { id: 2, account_id: 1, strategy_key: 'weekly-v1', code: '000001', name: '平安银行', side: 'BUY', price: 12, qty: 500, fees: 5, executed_at: '2026-12-02 10:00:00', risk_json: JSON.stringify({ stopPrice: 9, trailPct: 10, maxHoldDays: 60, downStopDays: 2 }) },
    { id: 3, account_id: 1, strategy_key: 'weekly-v1', code: '000001', name: '平安银行', side: 'SELL', price: 13, qty: 1200, fees: 10, executed_at: '2026-12-05 14:00:00', risk_json: '{}' },
  ];
  const cashEvents = [
    { type: 'DEPOSIT', amount: 50000, happened_at: '2026-11-30 09:00:00' },
  ];
  const portfolio = computePortfolio({
    trades,
    cashEvents,
    riskSettings: DEFAULT_RISK,
    priceLookup: () => ({ price: 14, preClose: 13.5, asOf: '2026-12-16 15:00:00', source: 'history', isStale: false, spark: [13, 14] }),
  });

  assert.equal(portfolio.positions.length, 1);
  const pos = portfolio.positions[0];
  assert.equal(pos.qty, 300);
  close(pos.avgCost, (6005 / 500), '剩余批次成本');
  close(pos.costBasis, 3603, '持仓成本');
  close(pos.marketValue, 4200, '持仓市值');
  close(pos.unrealizedPnl, 597, '未实现盈亏');
  close(pos.entryDate === '2026-12-02' ? 0 : 1, 0, 'FIFO 最早未平仓批次');
  close(portfolio.tradePnls.get(3), 3183, '已实现盈亏');
  close(portfolio.summary.cash, 49580, '现金');
  close(portfolio.summary.realizedPnl, 3183, '已实现汇总');
  close(portfolio.summary.unrealizedPnl, 597, '未实现汇总');
  close(portfolio.summary.totalPnl, 3780, '总盈亏');
  assert.equal(portfolio.closedTrades.length, 2);
  assert.deepEqual(portfolio.warnings, []);
});

test('作废成交不进入现金、持仓和盈亏', () => {
  const trades = [
    { id: 1, account_id: 1, code: '000002', name: '万科A', side: 'BUY', price: 8, qty: 1000, fees: 5, executed_at: '2026-12-01 10:00:00', risk_json: '{}' },
    { id: 2, account_id: 1, code: '000002', name: '万科A', side: 'BUY', price: 9, qty: 1000, fees: 5, executed_at: '2026-12-02 10:00:00', risk_json: '{}', voided_at: '2026-12-02 11:00:00' },
  ];
  const portfolio = computePortfolio({
    trades,
    cashEvents: [{ type: 'DEPOSIT', amount: 20000, happened_at: '2026-12-01 09:00:00' }],
    riskSettings: DEFAULT_RISK,
    priceLookup: () => ({ price: 8, preClose: 8, asOf: '2026-12-16', source: 'cost', isStale: false }),
  });
  assert.equal(portfolio.positions[0].qty, 1000);
  close(portfolio.summary.cash, 11995, '作废后现金');
  close(portfolio.positions[0].avgCost, 8.005, '作废后成本');
});
