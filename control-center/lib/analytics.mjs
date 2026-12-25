/**
 * 复盘分析：从流水与本地历史行情重建净值、回撤和已平仓交易归因。
 */

import { datePart, round } from './helpers.mjs';
import { strategyName } from './config.mjs';

function replayLots(trades, cutoffDate) {
  const lots = new Map();
  for (const trade of trades) {
    if (trade.voided_at) continue;
    if (datePart(trade.executed_at) > cutoffDate) break;
    const side = trade.side;
    const qty = Number(trade.qty) || 0;
    const price = Number(trade.price) || 0;
    const fees = Number(trade.fees) || 0;
    if (side === 'BUY') {
      const unitCost = qty > 0 ? (price * qty + fees) / qty : 0;
      if (!lots.has(trade.code)) lots.set(trade.code, []);
      lots.get(trade.code).push({ qty, remaining: qty, unitCost });
    } else {
      let left = qty;
      for (const lot of lots.get(trade.code) ?? []) {
        if (left <= 0) break;
        if (lot.remaining <= 0) continue;
        const consume = Math.min(left, lot.remaining);
        lot.remaining -= consume;
        left -= consume;
      }
    }
  }
  return lots;
}

function priceOnOrBefore(barMap, date, fallback) {
  if (!barMap) return fallback;
  let last = null;
  for (const bar of barMap.bars) {
    if (bar.date > date) break;
    if (Number(bar.close) > 0) last = Number(bar.close);
  }
  return last ?? fallback ?? 0;
}

/** 重建交易日净值序列。只基于已经记录的成交/出入金，不含未来预测。 */
export function reconstructEquityCurve({ trades = [], cashEvents = [], getBars, today }) {
  const validTrades = trades.filter((trade) => !trade.voided_at)
    .sort((a, b) => String(a.executed_at).localeCompare(String(b.executed_at)) || Number(a.id) - Number(b.id));
  const codes = [...new Set(validTrades.map((trade) => trade.code))];
  const eventDates = [];
  for (const event of cashEvents) {
    const date = datePart(event.happened_at);
    if (date) eventDates.push(date);
  }
  for (const trade of validTrades) {
    const date = datePart(trade.executed_at);
    if (date) eventDates.push(date);
  }
  const start = eventDates.filter(Boolean).sort()[0];
  if (!start) {
    return { curve: [], maxDrawdown: 0, maxDrawdownPct: 0 };
  }

  const barMaps = new Map();
  const dates = new Set(eventDates);
  for (const code of codes) {
    const bars = getBars(code) ?? [];
    barMaps.set(code, { bars });
    // 只从第一笔真实资金/成交事件开始绘制，避免把账户开通前的 0 值拉成一条长线。
    for (const bar of bars) if (bar.date >= start) dates.add(bar.date);
  }
  const endCandidates = [today, ...dates].filter(Boolean).sort();
  const end = endCandidates.at(-1);
  const sortedDates = [...dates].filter((date) => date >= start && date <= end).sort();
  const curve = [];

  for (const date of sortedDates) {
    let cash = 0;
    for (const event of cashEvents) {
      if (datePart(event.happened_at) <= date) cash += Number(event.amount) || 0;
    }
    for (const trade of validTrades) {
      if (datePart(trade.executed_at) > date) break;
      const notional = (Number(trade.price) || 0) * (Number(trade.qty) || 0);
      const fees = Number(trade.fees) || 0;
      cash += trade.side === 'BUY' ? -(notional + fees) : notional - fees;
    }

    const lots = replayLots(validTrades, date);
    let marketValue = 0;
    for (const [code, codeLots] of lots.entries()) {
      const qty = codeLots.reduce((sum, lot) => sum + lot.remaining, 0);
      if (!(qty > 0)) continue;
      const avgCost = codeLots.reduce((sum, lot) => sum + lot.remaining * lot.unitCost, 0) / qty;
      const price = priceOnOrBefore(barMaps.get(code), date, avgCost);
      marketValue += qty * price;
    }
    const equity = cash + marketValue;
    curve.push({
      date,
      equity: round(equity),
      cash: round(cash),
      marketValue: round(marketValue),
      exposurePct: equity > 0 ? round((marketValue / equity) * 100) : 0,
    });
  }

  let peak = 0;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;
  for (const point of curve) {
    if (point.equity > peak) peak = point.equity;
    if (peak > 0) {
      const dd = peak - point.equity;
      const ddPct = (dd / peak) * 100;
      if (ddPct > maxDrawdownPct) {
        maxDrawdownPct = ddPct;
        maxDrawdown = dd;
      }
    }
  }
  return {
    curve,
    maxDrawdown: round(maxDrawdown),
    maxDrawdownPct: round(maxDrawdownPct),
  };
}

export function computeAnalytics({ portfolio, trades = [], cashEvents = [], getBars, today }) {
  const closed = portfolio.closedTrades.map((trade) => {
    const bars = getBars(trade.code) ?? [];
    let peak = trade.entryPrice;
    for (const bar of bars) {
      if (bar.date < trade.entryDate) continue;
      if (bar.date > trade.exitDate) break;
      peak = Math.max(peak, Number(bar.high) || 0, Number(bar.close) || 0);
    }
    const peakPct = trade.entryPrice > 0 ? ((peak / trade.entryPrice) - 1) * 100 : 0;
    return {
      ...trade,
      strategyName: strategyName(trade.strategyKey),
      peakPct: round(peakPct),
      gaveBackPp: round(Math.max(0, peakPct - trade.pnlPct)),
    };
  }).sort((a, b) => String(b.exitDate).localeCompare(String(a.exitDate)));

  const wins = closed.filter((trade) => trade.pnl > 0);
  const losses = closed.filter((trade) => trade.pnl < 0);
  const grossProfit = wins.reduce((sum, trade) => sum + trade.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.pnl, 0));
  const avgWin = wins.length ? grossProfit / wins.length : 0;
  const avgLoss = losses.length ? -grossLoss / losses.length : 0;

  const equity = reconstructEquityCurve({ trades, cashEvents, getBars, today });

  const byStrategyMap = new Map();
  for (const trade of closed) {
    const key = trade.strategyKey || 'manual';
    const item = byStrategyMap.get(key) ?? { strategyKey: key, strategyName: strategyName(key), pnl: 0, trades: 0, wins: 0 };
    item.pnl += trade.pnl;
    item.trades += 1;
    if (trade.pnl > 0) item.wins += 1;
    byStrategyMap.set(key, item);
  }
  const byStrategy = [...byStrategyMap.values()]
    .map((item) => ({ ...item, pnl: round(item.pnl), winRate: item.trades ? round((item.wins / item.trades) * 100) : 0 }))
    .sort((a, b) => b.pnl - a.pnl);

  const monthlyMap = new Map();
  for (const trade of closed) {
    const month = String(trade.exitDate).slice(0, 7);
    monthlyMap.set(month, (monthlyMap.get(month) ?? 0) + trade.pnl);
  }
  const monthly = [...monthlyMap.entries()].map(([month, pnl]) => ({ month, pnl: round(pnl) })).sort((a, b) => a.month.localeCompare(b.month));

  const bestTrade = closed.length ? closed.reduce((best, item) => (item.pnl > best.pnl ? item : best), closed[0]) : null;
  const worstTrade = closed.length ? closed.reduce((worst, item) => (item.pnl < worst.pnl ? item : worst), closed[0]) : null;

  return {
    summary: {
      realizedPnl: portfolio.summary.realizedPnl,
      unrealizedPnl: portfolio.summary.unrealizedPnl,
      totalPnl: portfolio.summary.totalPnl,
      closedCount: closed.length,
      winRate: closed.length ? round((wins.length / closed.length) * 100) : 0,
      profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss) : (grossProfit > 0 ? null : 0),
      avgWin: round(avgWin),
      avgLoss: round(avgLoss),
      maxDrawdown: equity.maxDrawdown,
      maxDrawdownPct: equity.maxDrawdownPct,
      bestTradePnl: bestTrade ? bestTrade.pnl : 0,
      worstTradePnl: worstTrade ? worstTrade.pnl : 0,
    },
    equityCurve: equity.curve.length ? equity.curve : [{
      date: today,
      equity: portfolio.summary.equity,
      cash: portfolio.summary.cash,
      marketValue: portfolio.summary.marketValue,
      exposurePct: portfolio.summary.exposurePct,
    }],
    byStrategy,
    monthly,
    closedTrades: closed,
  };
}
