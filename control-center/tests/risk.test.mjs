import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_RISK } from '../lib/config.mjs';
import { estimateFees, previewPlan, suggestPositionSize, validateTrade } from '../lib/risk.mjs';
import { computePortfolio } from '../lib/ledger.mjs';

const risk = { ...DEFAULT_RISK };

test('费用估算包含最低佣金与卖出印花税', () => {
  assert.equal(estimateFees({ side: 'BUY', price: 10, qty: 1000, riskSettings: risk }), 5.1);
  assert.equal(estimateFees({ side: 'SELL', price: 10, qty: 1000, riskSettings: risk }), 10.1);
});

test('仓位建议同时受单笔风险、单票上限和现金约束', () => {
  const size = suggestPositionSize({
    equity: 100000,
    cash: 100000,
    price: 10,
    stopPrice: 9,
    riskSettings: risk,
  });
  assert.equal(size.suggestedQty, 1000);
  assert.equal(size.qtyByRisk, 1000);
  assert.equal(size.qtyBySingleCap, 3000);
  assert.ok(size.qtyByCash >= 9900);
  assert.equal(size.potentialRisk, 1000);
});

function samplePortfolio() {
  const trades = [
    { id: 1, account_id: 1, strategy_key: 'weekly-v1', code: '000001', name: '平安银行', side: 'BUY', price: 10, qty: 1000, fees: 5, executed_at: '2026-12-10 14:00:00', risk_json: '{}' },
  ];
  return computePortfolio({
    trades,
    cashEvents: [{ type: 'DEPOSIT', amount: 100000, happened_at: '2026-12-09 09:00:00' }],
    riskSettings: risk,
    priceLookup: () => ({ price: 10, preClose: 10, asOf: '2026-12-10 15:00:00', source: 'history', isStale: false }),
  });
}

test('T+1、超卖和现金不足是硬错误', () => {
  const portfolio = samplePortfolio();
  const sameDaySell = validateTrade({
    portfolio,
    riskSettings: risk,
    trade: { side: 'SELL', code: '000001', price: 10.5, qty: 500, fees: 5, executedAt: '2026-12-10 14:30:00', reason: 'test' },
  });
  assert.ok(sameDaySell.errors.some((item) => item.code === 't_plus_1'));

  const nextDaySell = validateTrade({
    portfolio,
    riskSettings: risk,
    trade: { side: 'SELL', code: '000001', price: 10.5, qty: 500, fees: 5, executedAt: '2026-12-11 14:30:00', reason: 'test' },
  });
  assert.equal(nextDaySell.errors.length, 0);

  const oversell = validateTrade({
    portfolio,
    riskSettings: risk,
    trade: { side: 'SELL', code: '000001', price: 10.5, qty: 1200, fees: 5, executedAt: '2026-12-11 14:30:00', reason: 'test' },
  });
  assert.ok(oversell.errors.some((item) => item.code === 'oversell'));

  const noCash = validateTrade({
    portfolio,
    riskSettings: risk,
    trade: { side: 'BUY', code: '000002', price: 1000, qty: 100, fees: 5, executedAt: '2026-12-11 14:30:00' },
  });
  assert.ok(noCash.errors.some((item) => item.code === 'cash'));
});

test('计划预览对集中度给出软警告而不是静默通过', () => {
  const portfolio = samplePortfolio();
  const result = previewPlan({
    portfolio,
    riskSettings: { ...risk, maxSinglePositionPct: 20 },
    draft: { side: 'BUY', code: '000002', plannedPrice: 10, plannedQty: 9000, stopPrice: 9 },
  });
  assert.equal(result.blocking, true); // 现金不足 90000+ 费用
  const smaller = previewPlan({
    portfolio,
    riskSettings: { ...risk, maxSinglePositionPct: 20 },
    draft: { side: 'BUY', code: '000002', plannedPrice: 10, plannedQty: 2000, stopPrice: 9 },
  });
  assert.equal(smaller.blocking, false);
  assert.ok(smaller.warnings.some((item) => item.code === 'single_position'));
});


test('直接买入填写止损价后不再提示缺少止损', () => {
  const portfolio = samplePortfolio();
  const checked = validateTrade({
    portfolio,
    riskSettings: risk,
    trade: { side: 'BUY', code: '000002', price: 10, qty: 100, fees: 5, executedAt: '2026-12-11 14:30:00', stopPrice: 9 },
  });
  assert.equal(checked.errors.length, 0);
  assert.equal(checked.warnings.some((item) => item.code === 'stop_missing'), false);
});
