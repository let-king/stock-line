/**
 * 重要提示引擎：推荐买入 + 立马卖出。
 *
 * 卖出纪律优先沿用持仓所在的策略参数；没有计划参数的仓位使用账户默认风控参数。
 * 日线规则以收盘确认；盘中刷新得到的实时价标记为“盘中预警”，不伪装成收盘确认。
 */

import { datePart, round } from './helpers.mjs';
import { strategyName } from './config.mjs';
import { normalizeSecurityCode } from './securities.mjs';

const CHANNEL_LABEL = { A: '首轮启动 A', A2: '加速确认 A2', B: '二波接力 B' };

function latestPriceDate(position) {
  return datePart(position.priceAsOf) || '';
}

function syntheticBarForPosition(position, bars) {
  const priceDate = latestPriceDate(position);
  const lastDate = bars.at(-1)?.date ?? '';
  if (!(position.currentPrice > 0) || !priceDate) return null;
  if (priceDate < lastDate) return null;
  if (priceDate === lastDate && !position.isRealtime) return null;
  const priorBar = bars.filter((bar) => bar.date < priceDate).at(-1);
  return {
    date: priceDate,
    close: Number(position.currentPrice),
    high: Math.max(Number(position.currentPrice), Number(position.currentHigh) || 0),
    preClose: Number(position.prevClose) || Number(priorBar?.close) || Number(bars.at(-1)?.preClose) || 0,
    provisional: Boolean(position.isRealtime),
  };
}

function analyzePosition(position, { getBars, riskSettings }) {
  const bars = [...(getBars(position.code) ?? [])];
  const synthetic = syntheticBarForPosition(position, bars);
  if (synthetic) {
    // 刷新近期日线后，历史里可能已经有当天 K；用实时快照替换它，不能把同一天重复算两次。
    const sameDay = bars.findIndex((bar) => bar.date === synthetic.date);
    if (sameDay >= 0) bars[sameDay] = synthetic;
    else bars.push(synthetic);
    bars.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }

  const entryDate = datePart(position.entryDate);
  const barsAfterEntry = bars.filter((bar) => bar.date > entryDate);
  const trailPct = Number(position.trailPct) || riskSettings.defaultTrailPct;
  const downStopDays = Number(position.downStopDays) || riskSettings.defaultDownStopDays;
  const maxHoldDays = Number(position.maxHoldDays) || riskSettings.defaultMaxHoldDays;
  const stopPrice = Number(position.stopPrice) > 0 ? Number(position.stopPrice) : null;
  const currentPrice = Number(position.currentPrice) || 0;

  let peak = Number(position.avgCost) || currentPrice;
  let consecutiveDowns = 0;
  for (const bar of barsAfterEntry) {
    peak = Math.max(peak, Number(bar.high) || 0, Number(bar.close) || 0);
    if ((Number(bar.close) || 0) < (Number(bar.preClose) || 0)) consecutiveDowns += 1;
    else consecutiveDowns = 0;
  }

  const holdDays = barsAfterEntry.length;
  const trailingLine = peak > 0 ? peak * (1 - trailPct / 100) : 0;
  const provisional = Boolean(synthetic?.provisional || position.isRealtime);

  // 没有“买入之后”的有效行情时，不做卖出纪律判断。
  const priceAsOf = position.priceAsOf ? String(position.priceAsOf) : '';
  const latestEntryAtRaw = position.latestEntryAt || position.entryAt || '';
  const latestEntryAt = latestEntryAtRaw ? String(latestEntryAtRaw) : '';
  const priceReady = currentPrice > 0
    && position.priceSource !== 'cost'
    && Boolean(priceAsOf)
    && (!latestEntryAt || priceAsOf >= latestEntryAt);
  if (!priceReady) {
    return {
      reasons: [],
      sellStatus: 'NO_CURRENT_PRICE',
      provisional: false,
      peakPrice: round(peak, 4),
      trailingLine: round(trailingLine, 4),
      stopLine: stopPrice,
      holdDays,
      consecutiveDowns,
      distanceToTrailPct: null,
      distanceToStopPct: null,
      priceNotice: position.priceNoticeDetail || position.priceNotice || '当前行情尚未更新至买入后，卖出纪律暂不计算；请刷新实时行情',
    };
  }

  const reasons = [];

  if (stopPrice && currentPrice > 0 && currentPrice <= stopPrice + 1e-9) {
    reasons.push({ code: 'stop', label: `跌破止损价 ${stopPrice.toFixed(2)}`, confirmed: true });
  }
  if (trailingLine > 0 && currentPrice > 0 && currentPrice <= trailingLine + 1e-9) {
    reasons.push({
      code: 'trail',
      label: `${provisional ? '盘中' : '收盘'}跌破 ${trailPct}% 回撤线（${trailingLine.toFixed(2)}）`,
      confirmed: !provisional,
    });
  }
  if (consecutiveDowns >= downStopDays) {
    reasons.push({
      code: 'down_days',
      label: `${provisional ? '盘中' : '收盘'}已连续 ${consecutiveDowns} 日收跌`,
      confirmed: !provisional,
    });
  }
  if (holdDays >= maxHoldDays) {
    reasons.push({
      code: 'max_hold',
      label: `持有已满 ${holdDays} 个交易日（上限 ${maxHoldDays}）`,
      confirmed: true,
    });
  }

  const distanceToTrailPct = currentPrice > 0 && trailingLine > 0
    ? ((currentPrice - trailingLine) / currentPrice) * 100
    : null;
  const distanceToStopPct = currentPrice > 0 && stopPrice
    ? ((currentPrice - stopPrice) / currentPrice) * 100
    : null;

  const confirmed = reasons.some((item) => item.confirmed);
  const state = reasons.length
    ? (provisional && !confirmed ? 'INTRADAY' : 'ALERT')
    : (currentPrice <= 0 ? 'NO_PRICE' : 'OK');

  return {
    reasons,
    sellStatus: state,
    provisional,
    peakPrice: round(peak, 4),
    trailingLine: round(trailingLine, 4),
    stopLine: stopPrice,
    holdDays,
    consecutiveDowns,
    distanceToTrailPct: distanceToTrailPct == null ? null : round(distanceToTrailPct),
    distanceToStopPct: distanceToStopPct == null ? null : round(distanceToStopPct),
  };
}

export function computeSellAlerts({ positions = [], getBars, riskSettings }) {
  const sellAlerts = [];
  const riskWatches = [];
  const enriched = [];

  for (const original of positions) {
    const analysis = analyzePosition(original, { getBars, riskSettings });
    const position = { ...original, ...analysis };
    enriched.push(position);

    if (analysis.reasons.length > 0) {
      const primary = analysis.reasons[0];
      const urgent = analysis.reasons.some((item) => item.confirmed);
      sellAlerts.push({
        key: `${position.code}:${analysis.reasons.map((item) => item.code).join('+')}`,
        code: position.code,
        name: position.name,
        strategyKey: position.strategyKey,
        strategyName: strategyName(position.strategyKey),
        qty: position.qty,
        currentPrice: position.currentPrice,
        avgCost: position.avgCost,
        pnlPct: position.pnlPct,
        marketValue: position.marketValue,
        weightPct: position.weightPct,
        reasons: analysis.reasons,
        primaryReason: primary.label,
        provisional: analysis.provisional,
        urgency: urgent ? 'CRITICAL' : 'INTRADAY',
        actionLabel: urgent ? '立马卖出' : '收盘确认卖出',
        asOf: position.priceAsOf,
        priceSource: position.priceSource,
        isStale: position.isStale,
        trailingLine: position.trailingLine,
        stopLine: position.stopLine,
      });
      continue;
    }

    const nearTrail = analysis.distanceToTrailPct != null && analysis.distanceToTrailPct <= 2;
    const nearStop = analysis.distanceToStopPct != null && analysis.distanceToStopPct <= 2;
    if (analysis.sellStatus === 'OK' && (nearTrail || nearStop)) {
      riskWatches.push({
        key: `${position.code}:watch`,
        code: position.code,
        name: position.name,
        currentPrice: position.currentPrice,
        distanceToTrailPct: analysis.distanceToTrailPct,
        distanceToStopPct: analysis.distanceToStopPct,
        trailingLine: position.trailingLine,
        stopLine: position.stopLine,
        message: nearTrail ? '接近回撤卖出线' : '接近止损线',
      });
    }
  }

  sellAlerts.sort((a, b) => {
    const rank = { CRITICAL: 0, INTRADAY: 1 };
    return (rank[a.urgency] ?? 9) - (rank[b.urgency] ?? 9) || b.marketValue - a.marketValue;
  });
  riskWatches.sort((a, b) => b.currentPrice - a.currentPrice);

  return { positions: enriched, sellAlerts, riskWatches };
}

function shortMetric(value) {
  return Number.isFinite(Number(value)) ? Number(value).toFixed(2) : '0.00';
}

function reasonLines(signal) {
  const m = signal.metrics ?? {};
  const previousWeekLine = m.week1Pct != null ? `上周 +${shortMetric(m.week1Pct)}%` : '';
  if (signal.strategyKey === 'weekly-v1') {
    const lines = previousWeekLine ? [previousWeekLine] : [];
    if (m.week2Pct != null) lines.push(`周涨 +${shortMetric(m.week2Pct)}%`);
    if (m.turnover != null) lines.push(`换手 ${shortMetric(m.turnover)}%`);
    if (m.newHigh) lines.push('60 日新高');
    if (m.pct != null) lines.push(`确认日 +${shortMetric(m.pct)}%`);
    return lines;
  }
  if (signal.strategyKey === 'weekly-live') {
    const lines = previousWeekLine ? [previousWeekLine] : [];
    if (m.elapsedDays != null) lines.push(`本周第 ${m.elapsedDays} 日`);
    if (m.week2Pct != null) lines.push(`本周 +${shortMetric(m.week2Pct)}%`);
    if (m.turnover != null) lines.push(`实时换手 ${shortMetric(m.turnover)}%`);
    if (m.newHigh) lines.push('60 日新高');
    if (m.pct != null) lines.push(`今日 +${shortMetric(m.pct)}%`);
    return lines;
  }
  if (signal.strategyKey === 'weekly-friday') {
    const lines = previousWeekLine ? [previousWeekLine] : [];
    if (m.week2Pct != null) lines.push(`本周 +${shortMetric(m.week2Pct)}%`);
    if (m.turnover != null) lines.push(`周换手 ${shortMetric(m.turnover)}%`);
    if (m.newHigh) lines.push('60 日新高');
    if (m.pct != null) lines.push(`周五 +${shortMetric(m.pct)}%`);
    return lines;
  }
  const lines = [CHANNEL_LABEL[signal.channel] ?? signal.channel];
  if (previousWeekLine) lines.push(previousWeekLine);
  if (m.week2Pct != null) lines.push(`本周 +${shortMetric(m.week2Pct)}%`);
  if (m.downDays != null) lines.push(`阴线 ${m.downDays}`);
  if (m.turnover != null) lines.push(`换手 ${shortMetric(m.turnover)}%`);
  if (m.board) lines.push(m.board);
  return lines.filter(Boolean);
}

/**
 * @param {object} args
 * @param {object[]} args.signals 最新一轮信号（含 decisionStatus）
 * @param {object[]} args.plans
 * @param {object[]} args.positions
 * @param {string|null} [args.currentDate] 当前交易日；传入后只允许当日信号进入买入提示
 */
export function computeBuyAlerts({ signals = [], plans = [], positions = [], limit = 8, currentDate = null, excludeCodes = new Set() }) {
  const heldCodes = new Set(positions.map((p) => p.code));
  const excluded = excludeCodes instanceof Set ? excludeCodes : new Set(excludeCodes ?? []);
  const expectedDate = currentDate ? datePart(currentDate) : '';
  const allowedStatuses = new Set(['PENDING', 'OBSERVING', 'VALID']);
  const activePlanCodes = new Set(
    plans
      .filter((p) => p.status === 'PLANNED' || p.status === 'PARTIAL')
      .map((p) => `${p.strategyKey ?? p.strategy_key}:${p.code}:${p.side}`),
  );

  const alerts = [];
  for (const signal of signals) {
    if (!(signal.alertEligible ?? signal.alert_eligible) || signal.side !== 'BUY') continue;
    if (excluded.has(normalizeSecurityCode(signal.code) || signal.code)) continue;
    if (expectedDate && datePart(signal.entryDate || signal.entry_date) !== expectedDate) continue;
    if (signal.validationStatus && !allowedStatuses.has(signal.validationStatus)) continue;
    if (signal.decisionStatus === 'IGNORED' || signal.decisionStatus === 'PLANNED') continue;
    if (activePlanCodes.has(`${signal.strategyKey}:${signal.code}:BUY`)) continue;
    if (heldCodes.has(signal.code)) continue;
    const flags = signal.flags ?? [];
    if (flags.includes('oneWord') || flags.includes('limitUp')
      || flags.includes('distribution') || flags.includes('limitUpBroken')) continue;

    const weekly = signal.strategyKey === 'weekly-v1' || signal.strategyKey === 'weekly-live' || signal.strategyKey === 'weekly-friday';
    alerts.push({
      key: `buy:${signal.id}`,
      signalId: signal.id,
      code: signal.code,
      name: signal.name,
      strategyKey: signal.strategyKey,
      strategyName: signal.strategyName || strategyName(signal.strategyKey),
      channel: signal.channel,
      label: weekly ? '推荐买入' : '候选买入',
      priority: signal.strategyKey === 'weekly-v1' ? 200 : signal.strategyKey === 'weekly-live' ? 190 : signal.strategyKey === 'weekly-friday' ? 195 : 60 + Number(signal.score || 0),
      price: signal.price,
      signalDate: signal.signalDate,
      entryDate: signal.entryDate,
      reasons: reasonLines(signal),
      metrics: signal.metrics ?? {},
      flags,
      decisionStatus: signal.decisionStatus,
    });
  }

  alerts.sort((a, b) => b.priority - a.priority || a.code.localeCompare(b.code));
  return alerts.slice(0, limit);
}

export function computeAlerts({ positions, signals, plans, getBars, riskSettings, currentDate = null, excludeCodes = new Set() }) {
  const sellResult = computeSellAlerts({ positions, getBars, riskSettings });
  const buyAlerts = computeBuyAlerts({ signals, plans, positions: sellResult.positions, currentDate, excludeCodes });
  return {
    positions: sellResult.positions,
    buyAlerts,
    sellAlerts: sellResult.sellAlerts,
    riskWatches: sellResult.riskWatches,
  };
}
