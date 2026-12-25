/**
 * 账本与持仓计算（纯函数，不依赖数据库或网络）。
 *
 * 规则：
 * - 买卖采用 FIFO 批次；买入费用计入成本，卖出费用从已实现收益中扣除。
 * - 现金 = 出入金流水 + 所有非作废成交的现金净流量。
 * - 持仓、已实现盈亏都从不可变成交流水推导，不单独存一份“可漂移”的持仓表。
 */

import { datePart, daysBetween, parseJsonSafe, round, shanghaiDate } from './helpers.mjs';

export function normalizeTrade(row) {
  return {
    ...row,
    id: Number(row.id),
    plan_id: row.plan_id == null ? null : Number(row.plan_id),
    price: Number(row.price) || 0,
    qty: Number(row.qty) || 0,
    fees: Number(row.fees) || 0,
    risk: parseJsonSafe(row.risk_json, {}),
    voided: Boolean(row.voided_at),
  };
}

function mergeRules(lots, riskSettings) {
  const rules = lots.map((lot) => lot.rules ?? {}).filter(Boolean);
  const stops = rules.map((r) => Number(r.stopPrice)).filter((v) => Number.isFinite(v) && v > 0);
  const trails = rules.map((r) => Number(r.trailPct)).filter((v) => Number.isFinite(v) && v > 0);
  const holds = rules.map((r) => Number(r.maxHoldDays)).filter((v) => Number.isFinite(v) && v > 0);
  const downs = rules.map((r) => Number(r.downStopDays)).filter((v) => Number.isFinite(v) && v > 0);

  return {
    stopPrice: stops.length ? Math.max(...stops) : null,
    trailPct: trails.length ? Math.min(...trails) : riskSettings.defaultTrailPct,
    maxHoldDays: holds.length ? Math.min(...holds) : riskSettings.defaultMaxHoldDays,
    downStopDays: downs.length ? Math.min(...downs) : riskSettings.defaultDownStopDays,
  };
}

/**
 * @param {object} args
 * @param {object[]} args.trades 数据库成交行（可包含已作废行，本函数会跳过）
 * @param {object[]} args.cashEvents 资金流水
 * @param {(code:string)=>({price:number,preClose?:number,asOf?:string,source?:string,isStale?:boolean,isRealtime?:boolean}|null)} args.priceLookup
 * @param {object} args.riskSettings
 */
export function computePortfolio({ trades = [], cashEvents = [], priceLookup, riskSettings }) {
  const orderedTrades = trades.map(normalizeTrade).filter((t) => !t.voided)
    .sort((a, b) => String(a.executed_at).localeCompare(String(b.executed_at)) || a.id - b.id);

  const lotsByCode = new Map();
  const closedTrades = [];
  const tradePnls = new Map();
  const tradeCashflows = new Map();
  const warnings = [];
  let cashFromTrades = 0;
  let realizedPnl = 0;

  for (const trade of orderedTrades) {
    const notional = trade.price * trade.qty;
    const cashflow = trade.side === 'BUY' ? -(notional + trade.fees) : notional - trade.fees;
    cashFromTrades += cashflow;
    tradeCashflows.set(trade.id, cashflow);

    if (trade.side === 'BUY') {
      if (!lotsByCode.has(trade.code)) lotsByCode.set(trade.code, []);
      const unitCost = trade.qty > 0 ? (notional + trade.fees) / trade.qty : 0;
      lotsByCode.get(trade.code).push({
        qty: trade.qty,
        remaining: trade.qty,
        price: trade.price,
        fees: trade.fees,
        unitCost,
        entryDate: datePart(trade.executed_at),
        entryAt: trade.executed_at,
        strategyKey: trade.strategy_key || '',
        planId: trade.plan_id,
        tradeId: trade.id,
        rules: trade.risk,
        name: trade.name,
      });
      continue;
    }

    // SELL：按 FIFO 消耗批次
    let left = trade.qty;
    let costBasis = 0;
    let sellPnl = 0;
    const lots = lotsByCode.get(trade.code) ?? [];
    while (left > 1e-9) {
      const lot = lots.find((item) => item.remaining > 1e-9);
      if (!lot) {
        warnings.push(`卖出 ${trade.code} 超过持仓数量（成交 #${trade.id}），多出部分未计入已实现盈亏`);
        break;
      }
      const consume = Math.min(left, lot.remaining);
      const lotCost = consume * lot.unitCost;
      const sellFee = trade.qty > 0 ? trade.fees * (consume / trade.qty) : 0;
      const proceeds = consume * trade.price;
      const pnl = proceeds - sellFee - lotCost;

      costBasis += lotCost;
      sellPnl += pnl;
      left -= consume;
      lot.remaining -= consume;

      const holdDays = Math.max(0, daysBetween(lot.entryDate, datePart(trade.executed_at)));
      const pnlPct = lotCost > 0 ? (pnl / lotCost) * 100 : 0;
      closedTrades.push({
        code: trade.code,
        name: trade.name || lot.name || '',
        qty: consume,
        entryDate: lot.entryDate,
        exitDate: datePart(trade.executed_at),
        entryPrice: lot.price,
        exitPrice: trade.price,
        costBasis: round(lotCost),
        proceeds: round(proceeds - sellFee),
        pnl: round(pnl),
        pnlPct: round(pnlPct),
        holdDays,
        strategyKey: lot.strategyKey || trade.strategy_key || '',
        planId: lot.planId,
        entryTradeId: lot.tradeId,
        exitTradeId: trade.id,
        exitReason: trade.reason || '未注明',
        notes: trade.notes || '',
      });
    }
    if (left <= 1e-9) {
      realizedPnl += sellPnl;
      tradePnls.set(trade.id, round(sellPnl));
    }
  }

  let cashFromEvents = 0;
  let netContributions = 0;
  for (const event of cashEvents) {
    const amount = Number(event.amount) || 0;
    cashFromEvents += amount;
    if (event.type === 'DEPOSIT' || event.type === 'WITHDRAW') netContributions += amount;
  }

  const cash = cashFromEvents + cashFromTrades;
  const positions = [];
  let marketValue = 0;
  let unrealizedPnl = 0;
  let dayPnl = 0;

  for (const [code, rawLots] of lotsByCode.entries()) {
    const lots = rawLots.filter((lot) => lot.remaining > 1e-9);
    if (lots.length === 0) continue;

    const qty = lots.reduce((sum, lot) => sum + lot.remaining, 0);
    const costBasis = lots.reduce((sum, lot) => sum + lot.remaining * lot.unitCost, 0);
    const avgCost = qty > 0 ? costBasis / qty : 0;
    const sortedLots = [...lots].sort((a, b) => String(a.entryAt).localeCompare(String(b.entryAt)) || a.tradeId - b.tradeId);
    const firstLot = sortedLots[0];
    const latestLot = sortedLots.at(-1);
    const entryDate = firstLot.entryDate;
    const entryAt = firstLot.entryAt;
    const latestEntryAt = latestLot?.entryAt || entryAt;
    const rules = mergeRules(lots, riskSettings);

    // 关键纪律：行情必须晚于（至少不早于）最近一笔买入时间。
    // 否则新买入的仓位会拿买入前的旧收盘价去对比止损线，产生“刚买就立马卖出”的假信号。
    let quote = priceLookup?.(code) ?? null;
    let priceNotice = '';
    let priceNoticeDetail = '';
    if (quote && quote.asOf && latestEntryAt && String(quote.asOf) < String(latestEntryAt)) {
      priceNotice = '行情早于买入，已暂用成本价；请刷新实时行情';
      priceNoticeDetail = `本机行情 ${String(quote.asOf).slice(0, 16)} 早于买入时间 ${String(latestEntryAt).slice(0, 16)}，暂不计算卖出纪律。`;
      quote = null;
    }
    if (!quote) {
      priceNotice ||= '暂无更新至买入后的行情，已暂用成本价；请刷新实时行情';
      priceNoticeDetail ||= priceNotice;
    }

    const currentPrice = quote && quote.price > 0 ? Number(quote.price) : avgCost;
    const prevClose = quote && quote.preClose > 0 ? Number(quote.preClose) : 0;
    const value = qty * currentPrice;
    const unrealized = value - costBasis;
    const pnlPct = costBasis > 0 ? (unrealized / costBasis) * 100 : 0;
    const positionDayPnl = prevClose > 0 ? qty * (currentPrice - prevClose) : 0;

    marketValue += value;
    unrealizedPnl += unrealized;
    dayPnl += positionDayPnl;

    positions.push({
      code,
      name: firstLot.name || quote?.name || '',
      qty: round(qty, 4),
      avgCost: round(avgCost, 4),
      costBasis: round(costBasis),
      currentPrice: round(currentPrice, 4),
      currentHigh: quote && Number(quote.high) > 0 ? round(quote.high, 4) : null,
      currentLow: quote && Number(quote.low) > 0 ? round(quote.low, 4) : null,
      prevClose: round(prevClose, 4),
      marketValue: round(value),
      unrealizedPnl: round(unrealized),
      pnlPct: round(pnlPct),
      dayPnl: round(positionDayPnl),
      entryDate,
      entryAt,
      latestEntryAt,
      holdingDays: Math.max(0, daysBetween(entryDate, shanghaiDate())),
      strategyKey: firstLot.strategyKey || '',
      planId: firstLot.planId,
      stopPrice: rules.stopPrice,
      trailPct: rules.trailPct,
      maxHoldDays: rules.maxHoldDays,
      downStopDays: rules.downStopDays,
      stopLine: rules.stopPrice == null ? null : round(rules.stopPrice, 4),
      priceAsOf: quote?.asOf ?? null,
      priceSource: quote?.source ?? 'cost',
      isStale: quote ? Boolean(quote.isStale) : true,
      isRealtime: Boolean(quote?.isRealtime),
      priceNotice: quote ? '' : priceNotice,
      priceNoticeDetail: quote ? '' : priceNoticeDetail,
      spark: quote?.spark ?? [],
      lots: lots.map((lot) => ({
        qty: round(lot.remaining, 4),
        price: round(lot.price, 4),
        unitCost: round(lot.unitCost, 4),
        entryDate: lot.entryDate,
        entryAt: lot.entryAt,
        strategyKey: lot.strategyKey || '',
        planId: lot.planId,
        tradeId: lot.tradeId,
      })),
      rules,
    });
  }

  positions.sort((a, b) => b.marketValue - a.marketValue);
  const equity = cash + marketValue;
  for (const position of positions) {
    position.weightPct = equity > 0 ? round((position.marketValue / equity) * 100) : 0;
  }

  const totalPnl = realizedPnl + unrealizedPnl;
  const summary = {
    cash: round(cash),
    marketValue: round(marketValue),
    equity: round(equity),
    exposurePct: equity > 0 ? round((marketValue / equity) * 100) : 0,
    realizedPnl: round(realizedPnl),
    unrealizedPnl: round(unrealizedPnl),
    totalPnl: round(totalPnl),
    totalPnlPct: netContributions > 0 ? round((totalPnl / netContributions) * 100) : 0,
    dayPnl: round(dayPnl),
    netDeposits: round(netContributions),
    positionCount: positions.length,
  };

  return {
    summary,
    positions,
    closedTrades,
    tradePnls,
    tradeCashflows,
    warnings,
  };
}
