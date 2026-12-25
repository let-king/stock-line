/**
 * 按天归档的推荐与次日验证。
 *
 * 规则：
 * - 每个策略在某个“推荐日”只保留最后一次成功运行的最终名单；
 *   同一天多次运行会覆盖当天名单，但每次运行仍保留在 strategy_runs。
 * - 主线动量、本周实时精选按自然交易日归档；v1 每周精选归到确认日，
 *   周二补扫会补出周一确认推荐，但不会把周一推荐重复记成周二推荐。
 * - 下一个交易日分析前一天最终名单：次日收益、当前收益、最大浮盈/回撤、
 *   是否可买、是否仍有效/已失效。
 */

import { datePart, parseJsonSafe, round, shanghaiDate } from './helpers.mjs';
import { STRATEGIES, STRATEGY_BY_KEY, strategyName } from './config.mjs';
import { withTransaction } from './db.mjs';

export const RECOMMENDATION_STATUS = {
  PENDING: '待验证',
  OBSERVING: '观察中',
  VALID: '有效',
  WEAK: '走弱',
  INVALID: '已失效',
  UNBUYABLE: '不可买',
  DATA_MISSING: '数据不足',
};

const INDEX_RANK = { CODE: 0 };

export function latestTradingDateOnOrBefore(tradingDates = [], date) {
  const target = String(date ?? '').slice(0, 10);
  return [...tradingDates].filter((item) => item <= target).sort().at(-1) ?? null;
}

export function nextTradingDateAfter(tradingDates = [], date) {
  const target = String(date ?? '').slice(0, 10);
  return [...tradingDates].filter((item) => item > target).sort()[0] ?? null;
}

export function recommendationRules(strategyKey, riskSettings = {}) {
  const policy = STRATEGY_BY_KEY.get(strategyKey)?.exitPolicy ?? {};
  return {
    trailPct: Number(policy.trailPct ?? riskSettings.defaultTrailPct ?? 10),
    downStopDays: Number(policy.downStopDays ?? riskSettings.defaultDownStopDays ?? 2),
    maxHoldDays: Number(policy.maxHoldDays ?? riskSettings.defaultMaxHoldDays ?? 60),
    stopPrice: null,
  };
}

function normalizeSignalRecord(signal) {
  return {
    code: signal.code,
    name: signal.name,
    channel: signal.channel ?? '',
    signalDate: signal.signalDate ?? signal.signal_date ?? '',
    entryDate: signal.entryDate ?? signal.entry_date ?? '',
    price: Number(signal.price) || 0,
    kind: signal.kind ?? 'confirmed',
    flags: signal.flags ?? parseJsonSafe(signal.flags_json, []),
    metrics: signal.metrics ?? parseJsonSafe(signal.metrics_json, {}),
    alertEligible: signal.alertEligible ?? signal.alert_eligible ?? false,
    score: Number(signal.score) || 0,
  };
}

/**
 * 记录某个策略某一天的最终推荐名单（按调用顺序覆盖，调用方负责在事务内执行）。
 */
export function recordRecommendationSet(db, {
  strategyKey,
  recommendationDate,
  runId = null,
  runDate,
  runAt,
  signals = [],
  backfill = false,
}) {
  const recDate = String(recommendationDate ?? '').slice(0, 10);
  const dateRun = String(runDate ?? '').slice(0, 10);
  const stamp = runAt ?? new Date().toISOString();
  const existing = db.prepare('SELECT * FROM recommendation_days WHERE strategy_key = ? AND recommendation_date = ?')
    .get(strategyKey, recDate);
  const sameDay = dateRun === recDate;
  const shouldReplace = !existing || sameDay;

  let dayId;
  let replaced = false;
  let isBackfilled = false;

  if (shouldReplace) {
    // 同日最后一次成功运行就是当天最终确认；只有“当天没跑、之后补出来”的日期才标记补扫。
    isBackfilled = !sameDay;
    if (existing) {
      dayId = Number(existing.id);
      db.prepare(`
        UPDATE recommendation_days SET
          confirmed_run_id = ?, confirmed_run_at = ?, confirmed_run_date = ?,
          last_checked_at = ?, last_check_run_id = ?, run_count = run_count + 1,
          backfilled = ?, updated_at = ?
        WHERE id = ?
      `).run(runId, stamp, dateRun, stamp, runId, isBackfilled ? 1 : 0, stamp, dayId);
      db.prepare('DELETE FROM daily_recommendations WHERE day_id = ?').run(dayId);
    } else {
      const result = db.prepare(`
        INSERT INTO recommendation_days(
          strategy_key, recommendation_date, confirmed_run_id, confirmed_run_at, confirmed_run_date,
          last_checked_at, last_check_run_id, run_count, backfilled, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
      `).run(strategyKey, recDate, runId, stamp, dateRun, stamp, runId, isBackfilled ? 1 : 0, stamp, stamp);
      dayId = Number(result.lastInsertRowid);
    }

    const seen = new Set();
    const insert = db.prepare(`
      INSERT INTO daily_recommendations(
        day_id, strategy_key, recommendation_date, code, name, channel, signal_date, entry_date,
        price, kind, flags_json, metrics_json, alert_eligible, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const raw of signals) {
      const item = normalizeSignalRecord(raw);
      if (!item.code) continue;
      const key = `${item.code}:${item.channel}`;
      if (seen.has(key)) continue;
      seen.add(key);
      insert.run(
        dayId,
        strategyKey,
        recDate,
        item.code,
        item.name || item.code,
        item.channel,
        item.signalDate || recDate,
        item.entryDate || recDate,
        item.price,
        item.kind,
        JSON.stringify(item.flags),
        JSON.stringify(item.metrics),
        item.alertEligible ? 1 : 0,
        stamp,
        stamp,
      );
    }
    replaced = true;
  } else {
    dayId = Number(existing.id);
    isBackfilled = Boolean(existing.backfilled);
    // 周二重跑周一确认的每周精选、周末重跑周五主线等：只记录检查，不改已确认名单。
    db.prepare('UPDATE recommendation_days SET last_checked_at = ?, last_check_run_id = ?, updated_at = ? WHERE id = ?')
      .run(stamp, runId, stamp, dayId);
  }

  return { dayId, recommendationDate: recDate, replaced, backfilled: isBackfilled };
}

function rowsAsSignals(rows) {
  return rows.map((row) => ({
    code: row.code,
    name: row.name,
    channel: row.channel,
    signalDate: row.signal_date,
    entryDate: row.entry_date,
    price: row.price,
    kind: row.kind,
    flags: parseJsonSafe(row.flags_json, []),
    metrics: parseJsonSafe(row.metrics_json, {}),
    alertEligible: Boolean(row.alert_eligible),
    score: row.score ?? 0,
  }));
}

/** 从已有 signals 表回填每日最终推荐，避免升级后界面空白。 */
export function backfillRecommendationDays(db) {
  const existing = new Set(
    db.prepare('SELECT strategy_key, recommendation_date FROM recommendation_days').all()
      .map((row) => `${row.strategy_key}:${row.recommendation_date}`),
  );
  const runs = db.prepare(`
    SELECT r.id, r.strategy_key, r.finished_at, r.started_at
    FROM strategy_runs r
    WHERE r.status = 'SUCCESS' AND EXISTS (SELECT 1 FROM signals s WHERE s.run_id = r.id)
    ORDER BY r.id DESC
  `).all();
  const seen = new Set();
  let added = 0;
  withTransaction(db, () => {
    for (const run of runs) {
      const rows = db.prepare('SELECT * FROM signals WHERE run_id = ? ORDER BY id ASC').all(run.id);
      if (!rows.length) continue;
      const first = rows[0];
      const recDate = run.strategy_key === 'weekly-v1'
        ? (first.entry_date || first.signal_date)
        : (first.signal_date || datePart(run.finished_at));
      if (!recDate) continue;
      const key = `${run.strategy_key}:${recDate}`;
      if (existing.has(key) || seen.has(key)) continue;
      seen.add(key);
      recordRecommendationSet(db, {
        strategyKey: run.strategy_key,
        recommendationDate: recDate,
        runId: run.id,
        runDate: shanghaiDate(new Date(run.finished_at || run.started_at)),
        runAt: run.finished_at || run.started_at || new Date().toISOString(),
        signals: rowsAsSignals(rows),
        backfill: true,
      });
      added += 1;
    }
  });
  return added;
}

function seqConsecutiveDowns(seq) {
  let count = 0;
  let result = 0;
  for (const item of seq) {
    if (item.close < item.preClose) count += 1;
    else count = 0;
    result = count;
  }
  return result;
}

function pctText(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

/**
 * 纯函数：评估一条历史推荐在 referenceDate 时点的结果。
 */
export function evaluateRecommendation({ rec, bars = [], quote = null, tradingDates = [], referenceDate, rules }) {
  const recDate = String(rec.recommendation_date ?? rec.recommendationDate ?? '').slice(0, 10);
  const price = Number(rec.price) || 0;
  const flags = rec.flags ?? parseJsonSafe(rec.flags_json, []);
  const flagSet = new Set(flags);
  const alertEligible = Boolean(rec.alertEligible ?? rec.alert_eligible);
  const boardWatch = flagSet.has('limitUp') || flagSet.has('oneWord');
  const recommendationBucket = boardWatch ? 'BOARD_WATCH' : (alertEligible ? 'ACTIONABLE' : 'CANDIDATE');
  const buyable = !boardWatch && rec.kind !== 'blocked';
  const nextDate = nextTradingDateAfter(tradingDates, recDate);
  const refDate = String(referenceDate ?? '').slice(0, 10);
  const relevantBars = [...bars]
    .filter((bar) => bar.date > recDate && bar.date <= refDate)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const latestBar = relevantBars.at(-1) ?? null;
  const quoteDate = datePart(quote?.asOf);
  const quoteValid = Boolean(quote && Number(quote.price) > 0 && quoteDate > recDate && quoteDate <= refDate);

  let latest = null;
  if (quoteValid && (!latestBar || quoteDate >= latestBar.date)) {
    latest = {
      date: quoteDate,
      asOf: quote.asOf,
      price: Number(quote.price),
      preClose: Number(quote.preClose) || 0,
      high: Number(quote.high) || 0,
      low: Number(quote.low) || 0,
      source: quote.source || 'quote',
      isRealtime: Boolean(quote.isRealtime),
    };
  } else if (latestBar) {
    latest = {
      date: latestBar.date,
      asOf: `${latestBar.date} 15:00:00`,
      price: Number(latestBar.close) || 0,
      preClose: Number(latestBar.preClose) || 0,
      high: Number(latestBar.high) || 0,
      low: Number(latestBar.low) || 0,
      source: 'history',
      isRealtime: false,
    };
  }

  let nextDayPrice = null;
  let nextDaySource = '';
  let nextDayStatus = 'PENDING';
  if (!nextDate) {
    nextDayStatus = 'UNKNOWN';
  } else if (nextDate > refDate) {
    nextDayStatus = 'PENDING';
  } else {
    const nextBar = bars.find((bar) => bar.date === nextDate);
    if (nextBar && Number(nextBar.close) > 0) {
      nextDayPrice = Number(nextBar.close);
      nextDaySource = 'history';
      nextDayStatus = 'FINAL';
    } else if (quoteValid && quoteDate === nextDate) {
      nextDayPrice = Number(quote.price);
      nextDaySource = quote.source || 'quote';
      nextDayStatus = quote.isRealtime ? 'INTRADAY' : 'FINAL';
    } else {
      nextDayStatus = 'MISSING';
    }
  }

  const latestPrice = latest && latest.price > 0 ? latest.price : null;
  const latestDate = latest?.date ?? '';
  const nextDayReturnPct = nextDayPrice != null && price > 0 ? ((nextDayPrice / price) - 1) * 100 : null;
  const currentReturnPct = latestPrice != null && price > 0 ? ((latestPrice / price) - 1) * 100 : null;

  const highs = [price];
  const lows = [price];
  for (const bar of relevantBars) {
    if (Number(bar.high) > 0) highs.push(Number(bar.high));
    if (Number(bar.low) > 0) lows.push(Number(bar.low));
  }
  if (latest && (!latestBar || latest.date > latestBar.date)) {
    if (latest.high > 0) highs.push(latest.high);
    if (latest.low > 0) lows.push(latest.low);
  }
  const maxGainPct = price > 0 ? ((Math.max(...highs) / price) - 1) * 100 : 0;
  const maxDrawdownPct = price > 0 ? ((Math.min(...lows) / price) - 1) * 100 : 0;
  const peak = Math.max(...highs, latestPrice || 0);
  const trailingLine = rules?.trailPct > 0 ? peak * (1 - rules.trailPct / 100) : null;

  const seq = relevantBars.map((bar) => ({
    date: bar.date,
    close: Number(bar.close) || 0,
    preClose: Number(bar.preClose) || 0,
  }));
  if (latest && (!latestBar || latest.date > latestBar.date)) {
    const prevClose = latest.preClose || seq.at(-1)?.close || price;
    seq.push({ date: latest.date, close: latest.price, preClose: prevClose });
  }
  const consecutiveDowns = seqConsecutiveDowns(seq);
  const holdDays = latestPrice != null ? tradingDates.filter((date) => date > recDate && date <= latestDate).length : 0;

  const exitReasons = [];
  if (rules?.stopPrice && latestPrice != null && latestPrice <= rules.stopPrice + 1e-9) {
    exitReasons.push({ code: 'stop', label: `跌破止损价 ${Number(rules.stopPrice).toFixed(2)}` });
  }
  if (trailingLine && latestPrice != null && latestPrice <= trailingLine + 1e-9) {
    exitReasons.push({ code: 'trail', label: `跌破 ${rules.trailPct}% 回撤线（${trailingLine.toFixed(2)}）` });
  }
  if (rules?.downStopDays && consecutiveDowns >= rules.downStopDays) {
    exitReasons.push({ code: 'down_days', label: `连续 ${consecutiveDowns} 日收跌` });
  }
  if (rules?.maxHoldDays && holdDays >= rules.maxHoldDays) {
    exitReasons.push({ code: 'max_hold', label: `持有已满 ${rules.maxHoldDays} 个交易日` });
  }

  const distanceToTrailPct = latestPrice && trailingLine ? ((latestPrice - trailingLine) / latestPrice) * 100 : null;
  const reasons = [];
  if (!buyable) reasons.push(flagSet.has('oneWord') ? '信号日一字板，转入打板观察' : '信号日涨停，转入打板观察');
  if (nextDayReturnPct != null) reasons.push(`次日收益 ${pctText(nextDayReturnPct)}`);
  else if (nextDayStatus === 'MISSING') reasons.push(`缺少 ${nextDate} 日线，无法确认次日结果`);
  if (currentReturnPct != null) reasons.push(`当前收益 ${pctText(currentReturnPct)}`);
  for (const item of exitReasons) reasons.push(item.label);

  let status = 'PENDING';
  // 当前跌破退出纪律优先于“当初不可买”：已经走坏的推荐必须消失，而不能继续留在当前推荐里。
  if (latestPrice == null) status = buyable ? 'PENDING' : 'UNBUYABLE';
  else if (exitReasons.length > 0) status = 'INVALID';
  else if (!buyable) status = 'UNBUYABLE';
  else if (nextDayStatus === 'MISSING') status = 'DATA_MISSING';
  else if (nextDayReturnPct != null) {
    if (nextDayReturnPct < 0 || (currentReturnPct != null && currentReturnPct < 0) || (distanceToTrailPct != null && distanceToTrailPct <= 2)) {
      status = 'WEAK';
    } else {
      status = 'VALID';
    }
  } else {
    status = 'OBSERVING';
  }

  const statusLabel = recommendationBucket === 'BOARD_WATCH' && status === 'UNBUYABLE'
    ? '打板观察'
    : (RECOMMENDATION_STATUS[status] ?? status);
  return {
    recommendationId: Number(rec.id) || null,
    dayId: rec.day_id == null ? null : Number(rec.day_id),
    strategyKey: rec.strategy_key ?? rec.strategyKey ?? '',
    strategyName: strategyName(rec.strategy_key ?? rec.strategyKey ?? ''),
    recommendationDate: recDate,
    code: rec.code,
    name: rec.name || rec.code,
    channel: rec.channel || '',
    signalDate: rec.signal_date ?? rec.signalDate ?? recDate,
    entryDate: rec.entry_date ?? rec.entryDate ?? recDate,
    price: round(price, 4),
    kind: rec.kind ?? 'confirmed',
    flags,
    metrics: rec.metrics ?? parseJsonSafe(rec.metrics_json, {}),
    alertEligible,
    recommendationBucket,
    buyable,
    nextDate,
    nextDayPrice: nextDayPrice == null ? null : round(nextDayPrice, 4),
    nextDaySource,
    nextDayStatus,
    nextDayReturnPct: nextDayReturnPct == null ? null : round(nextDayReturnPct),
    latestPrice: latestPrice == null ? null : round(latestPrice, 4),
    latestPriceAsOf: latest?.asOf ?? null,
    latestPriceSource: latest?.source ?? '',
    latestPriceIsRealtime: Boolean(latest?.isRealtime),
    latestPrevClose: latest?.preClose ?? 0,
    latestHigh: latest?.high ?? 0,
    latestLow: latest?.low ?? 0,
    currentReturnPct: currentReturnPct == null ? null : round(currentReturnPct),
    maxGainPct: round(maxGainPct),
    maxDrawdownPct: round(maxDrawdownPct),
    holdDays,
    peak: round(peak, 4),
    trailingLine: trailingLine == null ? null : round(trailingLine, 4),
    consecutiveDowns,
    distanceToTrailPct: distanceToTrailPct == null ? null : round(distanceToTrailPct),
    exitReasons,
    stillValid: exitReasons.length === 0 && latestPrice != null,
    status,
    statusLabel,
    reasons,
  };
}

export function loadRecommendationDays(db, { limit = 40 } = {}) {
  return db.prepare(`
    SELECT d.*,
           rc.message AS confirmed_message, rc.finished_at AS confirmed_finished_at,
           rk.message AS last_check_message, rk.finished_at AS last_check_finished_at
    FROM recommendation_days d
    LEFT JOIN strategy_runs rc ON rc.id = d.confirmed_run_id
    LEFT JOIN strategy_runs rk ON rk.id = d.last_check_run_id
    ORDER BY d.recommendation_date DESC, d.strategy_key ASC
    LIMIT ?
  `).all(limit);
}

export function loadDailyRecommendations(db, dayId) {
  return db.prepare('SELECT * FROM daily_recommendations WHERE day_id = ? ORDER BY id ASC').all(dayId);
}

export function evaluateRecommendationDay({ day, recs, getBars, getQuote, tradingDates, referenceDate, rulesByStrategy }) {
  const items = recs.map((rec) => evaluateRecommendation({
    rec,
    bars: getBars(rec.code) ?? [],
    quote: getQuote(rec.code),
    tradingDates,
    referenceDate,
    rules: rulesByStrategy.get(rec.strategy_key) ?? recommendationRules(rec.strategy_key),
  }));

  const summarize = (list) => {
    const withNext = list.filter((item) => item.nextDayReturnPct != null);
    const up = withNext.filter((item) => item.nextDayReturnPct > 0).length;
    const down = withNext.filter((item) => item.nextDayReturnPct < 0).length;
    const currentWith = list.filter((item) => item.currentReturnPct != null);
    return {
      nextDayCount: withNext.length,
      nextDayUp: up,
      nextDayDown: down,
      nextDayFlat: withNext.length - up - down,
      avgNextDayReturn: withNext.length
        ? round(withNext.reduce((sum, item) => sum + item.nextDayReturnPct, 0) / withNext.length)
        : null,
      avgCurrentReturn: currentWith.length
        ? round(currentWith.reduce((sum, item) => sum + item.currentReturnPct, 0) / currentWith.length)
        : null,
    };
  };
  const buyable = items.filter((item) => item.buyable);
  const actionable = items.filter((item) => item.recommendationBucket === 'ACTIONABLE');
  const boardWatchItems = items.filter((item) => item.recommendationBucket === 'BOARD_WATCH');
  const allStats = summarize(items);
  const actionableStats = summarize(actionable);
  const boardWatchStats = summarize(boardWatchItems);
  const nextDayDate = nextTradingDateAfter(tradingDates, day.recommendation_date);
  const nextDayStatuses = new Set(items.map((item) => item.nextDayStatus));
  let analysisStatus = 'PENDING';
  if (nextDayDate && nextDayDate > referenceDate) analysisStatus = 'PENDING';
  else if (nextDayStatuses.has('INTRADAY')) analysisStatus = 'INTRADAY';
  else if (nextDayStatuses.has('FINAL')) analysisStatus = 'FINAL';
  else if (nextDayDate && nextDayDate <= referenceDate) analysisStatus = 'MISSING';

  return {
    id: Number(day.id),
    strategyKey: day.strategy_key,
    strategyName: strategyName(day.strategy_key),
    recommendationDate: day.recommendation_date,
    confirmedRunId: day.confirmed_run_id == null ? null : Number(day.confirmed_run_id),
    confirmedRunAt: day.confirmed_run_at,
    confirmedRunDate: day.confirmed_run_date,
    confirmedRunMessage: day.confirmed_message || '',
    lastCheckedAt: day.last_checked_at,
    lastCheckRunId: day.last_check_run_id == null ? null : Number(day.last_check_run_id),
    lastCheckMessage: day.last_check_message || '',
    runCount: Number(day.run_count) || 0,
    backfilled: Boolean(day.backfilled),
    nextDayDate,
    analysisStatus,
    stats: {
      total: items.length,
      buyable: buyable.length,
      unbuyable: items.length - buyable.length,
      ...allStats,
      actionable: actionable.length,
      actionableNextDayCount: actionableStats.nextDayCount,
      actionableNextDayUp: actionableStats.nextDayUp,
      actionableNextDayDown: actionableStats.nextDayDown,
      actionableNextDayFlat: actionableStats.nextDayFlat,
      actionableAvgNextDayReturn: actionableStats.avgNextDayReturn,
      actionableAvgCurrentReturn: actionableStats.avgCurrentReturn,
      boardWatch: boardWatchItems.length,
      boardWatchNextDayCount: boardWatchStats.nextDayCount,
      boardWatchNextDayUp: boardWatchStats.nextDayUp,
      boardWatchNextDayDown: boardWatchStats.nextDayDown,
      boardWatchNextDayFlat: boardWatchStats.nextDayFlat,
      boardWatchAvgNextDayReturn: boardWatchStats.avgNextDayReturn,
      boardWatchAvgCurrentReturn: boardWatchStats.avgCurrentReturn,
      valid: items.filter((item) => item.status === 'VALID').length,
      weak: items.filter((item) => item.status === 'WEAK').length,
      invalid: items.filter((item) => item.status === 'INVALID').length,
      observing: items.filter((item) => item.status === 'OBSERVING').length,
      pending: items.filter((item) => item.status === 'PENDING').length,
      dataMissing: items.filter((item) => item.status === 'DATA_MISSING').length,
    },
    items,
  };
}

/** 在每次策略运行或行情刷新后追加验证快照。 */
export function recordValidationObservations({
  db,
  tradingDates,
  riskSettings,
  referenceDate,
  getBars,
  getQuote,
  runId = null,
  nowIso = new Date().toISOString(),
}) {
  const days = loadRecommendationDays(db, { limit: 80 })
    .filter((day) => day.recommendation_date < referenceDate);
  let count = 0;
  for (const day of days) {
    const recs = loadDailyRecommendations(db, day.id);
    for (const rec of recs) {
      const evaluated = evaluateRecommendation({
        rec,
        bars: getBars(rec.code) ?? [],
        quote: getQuote(rec.code),
        tradingDates,
        referenceDate,
        rules: recommendationRules(rec.strategy_key, riskSettings),
      });
      if (evaluated.latestPrice == null) continue;
      db.prepare(`
        INSERT INTO recommendation_observations(
          recommendation_id, run_id, observed_date, observed_at, price, price_source, price_as_of,
          prev_close, high, low, day_pct, return_pct, next_day_return_pct, max_gain_pct, max_drawdown_pct,
          status, verdict, reasons_json, is_next_day, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        rec.id,
        runId,
        evaluated.latestPriceAsOf ? datePart(evaluated.latestPriceAsOf) : referenceDate,
        nowIso,
        evaluated.latestPrice,
        evaluated.latestPriceSource,
        evaluated.latestPriceAsOf,
        evaluated.latestPrevClose,
        evaluated.latestHigh,
        evaluated.latestLow,
        evaluated.latestPrevClose > 0 ? round(((evaluated.latestPrice / evaluated.latestPrevClose) - 1) * 100) : 0,
        evaluated.currentReturnPct ?? 0,
        evaluated.nextDayReturnPct,
        evaluated.maxGainPct,
        evaluated.maxDrawdownPct,
        evaluated.status,
        evaluated.statusLabel,
        JSON.stringify(evaluated.reasons),
        evaluated.latestPriceAsOf && evaluated.nextDate && datePart(evaluated.latestPriceAsOf) === evaluated.nextDate ? 1 : 0,
        nowIso,
      );
      count += 1;
    }
  }
  return count;
}

/**
 * 读取按天分组的推荐与最新验证结果；页面不依赖观察表也能展示，观察表用于审计与后续统计。
 */
export function getValidationPayload({
  db,
  getBars,
  getQuote,
  tradingDates = [],
  riskSettings = {},
  today = shanghaiDate(),
  limitDays = 40,
}) {
  const referenceDate = latestTradingDateOnOrBefore(tradingDates, today) || today;
  const todayIsTradingDay = tradingDates.includes(today);
  const todayIndex = tradingDates.indexOf(today);
  const previousTradingDate = todayIsTradingDay && todayIndex > 0 ? tradingDates[todayIndex - 1] : null;
  const days = loadRecommendationDays(db, { limit: limitDays });
  const rulesByStrategy = new Map();
  for (const strategy of STRATEGIES) {
    rulesByStrategy.set(strategy.key, recommendationRules(strategy.key, riskSettings));
  }

  const groups = days.map((day) => {
    const group = evaluateRecommendationDay({
      day,
      recs: loadDailyRecommendations(db, day.id),
      getBars,
      getQuote,
      tradingDates,
      referenceDate,
      rulesByStrategy,
    });
    group.isToday = day.recommendation_date === referenceDate && todayIsTradingDay;
    group.isYesterday = Boolean(previousTradingDate && day.recommendation_date === previousTradingDate);
    return group;
  });

  const todayGroups = groups.filter((group) => group.isToday);
  const yesterdayGroups = groups.filter((group) => group.isYesterday);
  const todayGroup = todayGroups[0] ?? null;
  const yesterdayGroup = yesterdayGroups[0] ?? null;
  const invalidItems = groups
    .slice(0, 10)
    .flatMap((group) => group.items.filter((item) => item.status === 'INVALID').map((item) => ({
      ...item,
      groupRecommendationDate: group.recommendationDate,
    })));
  const activeCount = groups.slice(0, 10).flatMap((group) => group.items)
    .filter((item) => item.status === 'VALID' || item.status === 'WEAK' || item.status === 'OBSERVING' || item.status === 'PENDING')
    .length;

  const yesterdayItems = yesterdayGroups.flatMap((group) => group.items);
  const yesterdayWithNext = yesterdayItems.filter((item) => item.nextDayReturnPct != null);
  const yesterdayUp = yesterdayWithNext.filter((item) => item.nextDayReturnPct > 0).length;
  const yesterdayDown = yesterdayWithNext.filter((item) => item.nextDayReturnPct < 0).length;
  const yesterdayAvgReturn = yesterdayWithNext.length
    ? round(yesterdayWithNext.reduce((sum, item) => sum + item.nextDayReturnPct, 0) / yesterdayWithNext.length)
    : null;
  const yesterdayActionable = yesterdayItems.filter((item) => item.recommendationBucket === 'ACTIONABLE');
  const yesterdayBoardWatch = yesterdayItems.filter((item) => item.recommendationBucket === 'BOARD_WATCH');
  const actionableWithNext = yesterdayActionable.filter((item) => item.nextDayReturnPct != null);
  const boardWatchWithNext = yesterdayBoardWatch.filter((item) => item.nextDayReturnPct != null);

  return {
    generatedAt: new Date().toISOString(),
    today,
    referenceDate,
    todayIsTradingDay,
    previousTradingDate,
    yesterday: yesterdayGroup,
    yesterdayGroups,
    todayGroup,
    todayGroups,
    days: groups,
    summary: {
      invalidCount: invalidItems.length,
      activeCount,
      yesterdayDate: previousTradingDate,
      yesterdayTotal: yesterdayItems.length,
      yesterdayBuyable: yesterdayItems.filter((item) => item.buyable).length,
      yesterdayUnbuyable: yesterdayItems.filter((item) => !item.buyable).length,
      yesterdayUp,
      yesterdayDown,
      yesterdayAvgReturn,
      yesterdayActionable: yesterdayActionable.length,
      yesterdayBoardWatch: yesterdayBoardWatch.length,
      yesterdayActionableNextDayCount: actionableWithNext.length,
      yesterdayActionableNextDayUp: actionableWithNext.filter((item) => item.nextDayReturnPct > 0).length,
      yesterdayActionableNextDayDown: actionableWithNext.filter((item) => item.nextDayReturnPct < 0).length,
      yesterdayActionableAvgReturn: actionableWithNext.length
        ? round(actionableWithNext.reduce((sum, item) => sum + item.nextDayReturnPct, 0) / actionableWithNext.length)
        : null,
      yesterdayBoardWatchNextDayCount: boardWatchWithNext.length,
      yesterdayBoardWatchNextDayUp: boardWatchWithNext.filter((item) => item.nextDayReturnPct > 0).length,
      yesterdayBoardWatchNextDayDown: boardWatchWithNext.filter((item) => item.nextDayReturnPct < 0).length,
      yesterdayBoardWatchAvgReturn: boardWatchWithNext.length
        ? round(boardWatchWithNext.reduce((sum, item) => sum + item.nextDayReturnPct, 0) / boardWatchWithNext.length)
        : null,
    },
    invalidItems: invalidItems.slice(0, 10),
  };
}
