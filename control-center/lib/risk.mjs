/**
 * 费用估算、仓位计算与风控检查（纯函数）。
 *
 * 硬错误（现金不足、超卖、T+1、非法数量）会阻止写入成交；
 * 仓位集中度等软风险返回警告，由用户确认后记录，保证“可操作但可追溯”。
 */

import { datePart, round } from './helpers.mjs';

function addCheck(checks, level, code, message) {
  checks.push({ level, code, message });
}

export function estimateFees({ side, price, qty, riskSettings }) {
  const notional = (Number(price) || 0) * (Number(qty) || 0);
  if (!(notional > 0)) return 0;
  const commission = Math.max(Number(riskSettings.minCommission) || 0, notional * (Number(riskSettings.commissionRate) || 0));
  const stampDuty = side === 'SELL' ? notional * (Number(riskSettings.stampDutyRate) || 0) : 0;
  const transferFee = notional * (Number(riskSettings.transferFeeRate) || 0);
  return round(commission + stampDuty + transferFee);
}

export function suggestPositionSize({
  equity,
  cash,
  price,
  stopPrice,
  currentPositionValue = 0,
  currentMarketValue = 0,
  riskSettings,
}) {
  const safePrice = Number(price) || 0;
  const safeEquity = Number(equity) || 0;
  const safeCash = Number(cash) || 0;
  if (!(safePrice > 0) || !(safeEquity > 0)) {
    return {
      suggestedQty: 0,
      qtyByRisk: 0,
      qtyBySingleCap: 0,
      qtyByExposureCap: 0,
      qtyByCash: 0,
      effectiveStopPrice: 0,
      riskPerShare: 0,
      riskBudget: 0,
      potentialRisk: 0,
      estimatedCost: 0,
      estimatedFees: 0,
      stopDistancePct: 0,
    };
  }

  const stop = Number(stopPrice) > 0 && Number(stopPrice) < safePrice
    ? Number(stopPrice)
    : safePrice * (1 - (Number(riskSettings.defaultStopPct) || 8) / 100);
  const riskPerShare = Math.max(0.01, safePrice - stop);
  const riskBudget = safeEquity * ((Number(riskSettings.riskPerTradePct) || 0) / 100);

  const singleRoom = Math.max(0, safeEquity * ((Number(riskSettings.maxSinglePositionPct) || 0) / 100) - (Number(currentPositionValue) || 0));
  const exposureRoom = Math.max(0, safeEquity * ((Number(riskSettings.maxTotalExposurePct) || 0) / 100) - (Number(currentMarketValue) || 0));
  const feeBuffer = 1 + (Number(riskSettings.commissionRate) || 0) + (Number(riskSettings.transferFeeRate) || 0);
  const lot = riskSettings.enforceLotSize ? 100 : 1;
  const floorLot = (value) => Math.max(0, Math.floor((value + 1e-9) / lot) * lot);

  const qtyByRisk = floorLot(riskBudget / riskPerShare);
  const qtyBySingleCap = floorLot(singleRoom / safePrice);
  const qtyByExposureCap = floorLot(exposureRoom / safePrice);
  const qtyByCash = floorLot(safeCash / (safePrice * feeBuffer));

  let suggestedQty = Math.max(0, Math.min(qtyByRisk, qtyBySingleCap, qtyByExposureCap, qtyByCash));
  let fees = estimateFees({ side: 'BUY', price: safePrice, qty: suggestedQty, riskSettings });
  while (suggestedQty > 0 && suggestedQty * safePrice + fees > safeCash + 0.01) {
    suggestedQty = Math.max(0, suggestedQty - lot);
    fees = estimateFees({ side: 'BUY', price: safePrice, qty: suggestedQty, riskSettings });
  }

  return {
    suggestedQty,
    qtyByRisk,
    qtyBySingleCap,
    qtyByExposureCap,
    qtyByCash,
    effectiveStopPrice: round(stop, 4),
    riskPerShare: round(riskPerShare, 4),
    riskBudget: round(riskBudget),
    potentialRisk: round(suggestedQty * riskPerShare),
    estimatedCost: round(suggestedQty * safePrice + fees),
    estimatedFees: fees,
    stopDistancePct: round(((safePrice - stop) / safePrice) * 100),
  };
}

function findPosition(portfolio, code) {
  return portfolio.positions.find((item) => item.code === code) ?? null;
}

function checksForBuy({ portfolio, riskSettings, code, price, qty, currentPriceValue = 0 }) {
  const checks = [];
  const summary = portfolio.summary;
  const notional = price * qty;
  const currentPosition = findPosition(portfolio, code);
  const afterValue = (currentPosition?.marketValue ?? 0) + notional;
  const afterMarketValue = summary.marketValue + notional;
  const afterEquity = summary.cash + summary.marketValue;
  const afterExposure = afterEquity > 0 ? (afterMarketValue / afterEquity) * 100 : 0;
  const afterSingle = afterEquity > 0 ? (afterValue / afterEquity) * 100 : 0;

  if (afterSingle > riskSettings.maxSinglePositionPct + 0.001) {
    addCheck(checks, 'warning', 'single_position', `买入后单票仓位 ${afterSingle.toFixed(1)}%，超过上限 ${riskSettings.maxSinglePositionPct}%`);
  }
  if (afterExposure > riskSettings.maxTotalExposurePct + 0.001) {
    addCheck(checks, 'warning', 'total_exposure', `买入后总仓位 ${afterExposure.toFixed(1)}%，超过上限 ${riskSettings.maxTotalExposurePct}%`);
  }
  if (!currentPosition && portfolio.positions.length >= riskSettings.maxPositions) {
    addCheck(checks, 'warning', 'max_positions', `当前已持有 ${portfolio.positions.length} 只，达到持仓数量上限 ${riskSettings.maxPositions}`);
  }
  if (!(currentPriceValue > 0) && !(price > 0)) {
    addCheck(checks, 'error', 'price', '买入价格必须大于 0');
  }
  return checks;
}

export function previewPlan({ portfolio, riskSettings, draft = {} }) {
  const checks = [];
  const side = draft.side === 'SELL' ? 'SELL' : 'BUY';
  const code = String(draft.code ?? '').trim();
  const price = Number(draft.plannedPrice ?? draft.price) || 0;
  const stopPrice = Number(draft.stopPrice) > 0 ? Number(draft.stopPrice) : null;
  const position = findPosition(portfolio, code);
  const currentPrice = position?.currentPrice || price || 0;

  if (!/^\d{6}$/.test(code)) addCheck(checks, 'error', 'code', '请输入 6 位股票代码');
  if (!(price > 0)) addCheck(checks, 'error', 'price', '计划价格必须大于 0');

  let suggestedQty = 0;
  let sizing = {
    suggestedQty: 0,
    qtyByRisk: 0,
    qtyBySingleCap: 0,
    qtyByExposureCap: 0,
    qtyByCash: 0,
    riskBudget: 0,
    potentialRisk: 0,
    estimatedCost: 0,
    estimatedFees: 0,
    stopDistancePct: 0,
  };

  if (side === 'BUY') {
    sizing = suggestPositionSize({
      equity: portfolio.summary.equity,
      cash: portfolio.summary.cash,
      price: price || currentPrice,
      stopPrice,
      currentPositionValue: position?.marketValue ?? 0,
      currentMarketValue: portfolio.summary.marketValue,
      riskSettings,
    });
    suggestedQty = sizing.suggestedQty;
    if (draft.plannedQty == null || draft.plannedQty === '') sizing.suggestedQty = suggestedQty;
  } else {
    suggestedQty = position ? Math.floor(Number(position.qty) || 0) : 0;
  }

  if (draft.plannedQty != null && draft.plannedQty !== '') {
    const qty = Number(draft.plannedQty) || 0;
    if (!(qty > 0)) addCheck(checks, 'error', 'qty', '计划数量必须大于 0');
    if (side === 'BUY' && riskSettings.enforceLotSize && qty % 100 !== 0) {
      addCheck(checks, 'error', 'lot_size', 'A 股买入数量需为 100 股整数倍');
    }
  } else if (side === 'BUY' && suggestedQty <= 0) {
    addCheck(checks, 'warning', 'sizing', '按当前资金和风控参数，建议买入数量为 0，请先检查资金或阈值');
  }

  if (side === 'BUY') {
    if (!stopPrice) {
      addCheck(checks, 'warning', 'stop_missing', `未设置止损价，将按默认 ${riskSettings.defaultStopPct}% 估算风险`);
    } else if (stopPrice >= price) {
      addCheck(checks, 'warning', 'stop_above', '止损价不低于买入价，请重新设置');
    }
  } else if (!position) {
    addCheck(checks, 'error', 'no_position', '当前没有该股票的持仓，无法创建卖出计划');
  }

  const qty = Number(draft.plannedQty ?? suggestedQty) || 0;
  if (side === 'BUY' && qty > 0 && price > 0) {
    const notional = price * qty;
    const fees = estimateFees({ side: 'BUY', price, qty, riskSettings });
    if (notional + fees > portfolio.summary.cash + 0.01) {
      addCheck(checks, 'error', 'cash', `现金不足：预计需要 ${notional + fees > 0 ? (notional + fees).toFixed(2) : '0.00'} 元`);
    }
    checks.push(...checksForBuy({ portfolio, riskSettings, code, price, qty }));
  }

  if (side === 'SELL' && position && qty > position.qty) {
    addCheck(checks, 'error', 'oversell', `卖出数量超过持仓（可卖 ${position.qty} 股）`);
  }

  const errors = checks.filter((item) => item.level === 'error');
  const warnings = checks.filter((item) => item.level === 'warning');
  const estimatedFees = price > 0 && qty > 0 ? estimateFees({ side, price, qty, riskSettings }) : sizing.estimatedFees || 0;
  const estimatedCost = price > 0 && qty > 0 ? round(price * qty + (side === 'BUY' ? estimatedFees : 0)) : sizing.estimatedCost || 0;
  const cashAfter = side === 'BUY'
    ? round(portfolio.summary.cash - price * qty - estimatedFees)
    : round(portfolio.summary.cash + price * qty - estimatedFees);

  return {
    side,
    code,
    qty,
    price,
    stopPrice,
    suggestedQty: round(suggestedQty, 4),
    sizing,
    estimatedFees,
    estimatedCost,
    cashAfter,
    checks,
    errors,
    warnings,
    blocking: errors.length > 0,
  };
}

export function validateTrade({ portfolio, riskSettings, trade = {}, plan = null }) {
  const checks = [];
  const side = trade.side === 'SELL' ? 'SELL' : trade.side === 'BUY' ? 'BUY' : '';
  const code = String(trade.code ?? '').trim();
  const price = Number(trade.price) || 0;
  const qty = Number(trade.qty) || 0;
  const executedAt = String(trade.executedAt ?? '');
  const tradeDate = datePart(executedAt);

  if (!side) addCheck(checks, 'error', 'side', '方向必须是买入或卖出');
  if (!/^\d{6}$/.test(code)) addCheck(checks, 'error', 'code', '请输入 6 位股票代码');
  if (!(price > 0)) addCheck(checks, 'error', 'price', '成交价格必须大于 0');
  if (!(qty > 0)) addCheck(checks, 'error', 'qty', '成交数量必须大于 0');
  if (!/^\d{4}-\d{2}-\d{2}/.test(executedAt)) addCheck(checks, 'error', 'executed_at', '请填写有效成交时间');

  if (side === 'BUY' && riskSettings.enforceLotSize && qty > 0 && qty % 100 !== 0) {
    addCheck(checks, 'error', 'lot_size', 'A 股买入数量需为 100 股整数倍');
  }

  let fees = trade.fees == null || trade.fees === '' ? null : Number(trade.fees);
  if (fees != null && (!Number.isFinite(fees) || fees < 0)) {
    addCheck(checks, 'error', 'fees', '费用不能为负数');
    fees = 0;
  }
  if (fees == null) fees = estimateFees({ side, price, qty, riskSettings });

  const position = findPosition(portfolio, code);
  let cashAfter = portfolio.summary.cash;
  let positionAfterQty = position?.qty ?? 0;
  let positionAfterAvgCost = position?.avgCost ?? 0;

  if (side === 'BUY' && price > 0 && qty > 0) {
    const cost = price * qty + fees;
    cashAfter = round(portfolio.summary.cash - cost);
    positionAfterQty = (position?.qty ?? 0) + qty;
    const oldCost = position?.costBasis ?? 0;
    positionAfterAvgCost = positionAfterQty > 0 ? (oldCost + cost) / positionAfterQty : 0;
    if (cost > portfolio.summary.cash + 0.01) {
      addCheck(checks, 'error', 'cash', `可用现金不足：需要 ${round(cost).toFixed(2)} 元，当前 ${portfolio.summary.cash.toFixed(2)} 元`);
    }
    if (!(Number(plan?.stop_price) > 0) && !(Number(trade.stopPrice) > 0)) {
      addCheck(checks, 'warning', 'stop_missing', '该笔买入没有止损价，将使用默认回撤/连跌纪律');
    }
    checks.push(...checksForBuy({ portfolio, riskSettings, code, price, qty }));
  }

  if (side === 'SELL' && qty > 0) {
    const notional = price * qty;
    cashAfter = round(portfolio.summary.cash + notional - fees);
    positionAfterQty = (position?.qty ?? 0) - qty;
    positionAfterAvgCost = position?.avgCost ?? 0;
    if (!position) {
      addCheck(checks, 'error', 'no_position', '没有该股票持仓，无法记录卖出');
    } else if (qty > position.qty + 1e-6) {
      addCheck(checks, 'error', 'oversell', `卖出数量超过持仓：可卖 ${position.qty} 股`);
    } else if (riskSettings.tPlus1) {
      const sellable = position.lots
        .filter((lot) => lot.entryDate < tradeDate)
        .reduce((sum, lot) => sum + lot.qty, 0);
      if (qty > sellable + 1e-6) {
        addCheck(checks, 'error', 't_plus_1', `T+1 限制：当日买入股份不可卖出，当前可卖 ${sellable} 股`);
      }
    }
    if (!String(trade.reason ?? '').trim()) {
      addCheck(checks, 'warning', 'sell_reason', '建议填写卖出原因，便于复盘归因');
    }
  }

  if (plan && plan.status !== 'CANCELLED' && plan.status !== 'EXPIRED') {
    const remaining = Number(plan.filled_qty) < 0 ? 0 : Number(plan.planned_qty) - Number(plan.filled_qty);
    if (qty > remaining + 1e-6) {
      addCheck(checks, 'error', 'plan_remaining', `成交数量超过计划剩余数量 ${remaining} 股`);
    }
    if (plan.code !== code) addCheck(checks, 'error', 'plan_code', '成交代码与计划不一致');
    if (plan.side !== side) addCheck(checks, 'error', 'plan_side', '成交方向与计划不一致');
    if (Number(plan.planned_price) > 0 && price > 0) {
      const deviation = ((price / Number(plan.planned_price)) - 1) * 100;
      if (Math.abs(deviation) > 3) {
        addCheck(checks, 'warning', 'plan_price_deviation', `成交价偏离计划价 ${deviation >= 0 ? '+' : ''}${deviation.toFixed(2)}%`);
      }
    }
  }

  const errors = checks.filter((item) => item.level === 'error');
  const warnings = checks.filter((item) => item.level === 'warning');
  const currentPrice = position?.currentPrice ?? price;
  const marketValueAfter = positionAfterQty * currentPrice;
  const equityAfter = cashAfter + (portfolio.summary.marketValue - (position?.marketValue ?? 0) + marketValueAfter);
  const positionWeightAfter = equityAfter > 0 ? (marketValueAfter / equityAfter) * 100 : 0;

  return {
    side,
    code,
    price,
    qty,
    fees: round(fees),
    notional: round(price * qty),
    cashAfter,
    positionAfterQty: round(positionAfterQty, 4),
    positionAfterAvgCost: round(positionAfterAvgCost, 4),
    positionWeightAfter: round(positionWeightAfter),
    checks,
    errors,
    warnings,
    blocking: errors.length > 0,
  };
}
