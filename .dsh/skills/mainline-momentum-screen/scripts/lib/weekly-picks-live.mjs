/**
 * 每周精选共享参数 + 实时扫描。
 *
 * 两套口径：
 * - weekly-v1：以上一个完整交易周为信号周，运行当天用实时/最新行情确认。
 * - weekly-live：以本周已走过的交易日为实时信号窗口，用实时快照捕捉本周启动；
 *   涨幅门槛按 3% × 已过交易日、换手上限按 45% × 已过交易日 / 5 折算。
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const WEEKLY_PICK_DEFAULTS = {
  entryMin: 5,
  entryShadow: 1,
  maxTurnover: 45,
  maxWeekGain: 999,
  perWeek: 2,
  secondMaxTurnover: 30,
  trail: 10,
  maxHold: 60,
  downStop: 2,
  maxMcap: 200,
  minPrice: 4,
  maxPrice: 80,
  tp: null,
  tpPart: 0.5,
};

/** 本周实时精选：其余参数与 v1 共用，只多一个按交易日折算的涨幅因子。 */
export const WEEKLY_REALTIME_DEFAULTS = {
  ...WEEKLY_PICK_DEFAULTS,
  weekReturnFactor: 3,
};

/** 周五筛选：信号周固定为本周一至周五，不再等待下一交易日确认。 */
export const WEEKLY_FRIDAY_DEFAULTS = {
  ...WEEKLY_PICK_DEFAULTS,
  weekReturnFactor: 3,
};

/** 涨停/一字板只进入打板观察，不占正式可买推荐名额。 */
export function isLimitUpPick(pick) {
  const flags = pick?.flags ?? [];
  return Boolean(pick?.limitUp || pick?.oneWord || flags.includes('limitUp') || flags.includes('oneWord'));
}

/**
 * 周度策略的正式推荐名额自动顺延：
 * - picks 保持原策略的前 1-2 只，用于复盘和打板观察；
 * - recommendationPicks 从已确认候选中跳过涨停，取前 perWeek 只非涨停票；
 * - boardWatchPicks 保留所有已确认的涨停票，排名变化不会把旧涨停票挤掉。
 */
export function selectWeeklyPicks({
  confirmedPool = [],
  perWeek = 2,
  secondMaxTurnover = 30,
} = {}) {
  const picks = [];
  if (confirmedPool[0]) picks.push(confirmedPool[0]);
  if (Number(perWeek) > 1 && confirmedPool[1] && Number(confirmedPool[1].turnover) <= Number(secondMaxTurnover)) {
    picks.push(confirmedPool[1]);
  }
  const recommendationPicks = confirmedPool
    .filter((item) => !isLimitUpPick(item))
    .slice(0, Math.max(1, Number(perWeek) || 2));
  const boardWatchPicks = confirmedPool.filter(isLimitUpPick);
  return { picks, recommendationPicks, boardWatchPicks };
}

export function weekStart(date) {
  const x = new Date(`${date}T00:00:00Z`);
  return new Date(x.getTime() - ((x.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
}

function shanghaiToday(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const pick = (type) => parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

function loadStocks(cwd) {
  const file = join(cwd, 'data/ashare/meta/stocks.json');
  if (!existsSync(file)) return [];
  try {
    return JSON.parse(readFileSync(file, 'utf8')).rows ?? [];
  } catch {
    return [];
  }
}

function loadLatestFundamentals(cwd) {
  const dir = join(cwd, 'data/ashare/fundamentals');
  if (!existsSync(dir)) return { date: '', byCode: new Map() };
  const files = readdirSync(dir).filter((name) => name.endsWith('.json')).sort();
  if (!files.length) return { date: '', byCode: new Map() };
  const file = files.at(-1);
  const date = file.replace(/\.json$/, '');
  try {
    const rows = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    return { date, byCode: new Map(rows.map((row) => [String(row.code).padStart(6, '0'), row])) };
  } catch {
    return { date: '', byCode: new Map() };
  }
}

export function loadTradingDates(cwd) {
  const dates = new Set();
  const calendarFile = join(cwd, 'data/calendar.json');
  if (existsSync(calendarFile)) {
    try {
      const json = JSON.parse(readFileSync(calendarFile, 'utf8'));
      for (const date of json.dates ?? []) dates.add(date);
    } catch {}
  }
  const metaDir = join(cwd, 'data/ashare/meta');
  if (existsSync(metaDir)) {
    for (const name of readdirSync(metaDir).filter((item) => item.startsWith('calendar-') && item.endsWith('.json')).sort()) {
      try {
        const json = JSON.parse(readFileSync(join(metaDir, name), 'utf8'));
        if (Array.isArray(json)) for (const date of json) dates.add(date);
      } catch {}
    }
  }
  return [...dates].filter(Boolean).sort();
}

export function latestHistoryDate(cwd) {
  const dir = join(cwd, 'data/history');
  if (!existsSync(dir)) return '';
  let max = '';
  const files = readdirSync(dir).filter((name) => /^\d{6}\.json$/.test(name)).slice(0, 40);
  for (const file of files) {
    try {
      const json = JSON.parse(readFileSync(join(dir, file), 'utf8'));
      const date = json?.bars?.at(-1)?.date;
      if (date && date > max) max = date;
    } catch {}
  }
  return max;
}

/**
 * 根据运行日定位：上一个完整信号周、前两周，方便测试和页面说明。
 *
 * @param {{tradingDates:string[], asOfDate?:string}} args
 */
export function resolveWeeklyWindows({ tradingDates = [], asOfDate = shanghaiToday() } = {}) {
  const dates = [...new Set(tradingDates)].filter(Boolean).sort();
  const asOf = String(asOfDate || '').slice(0, 10);
  const runDate = dates.filter((date) => date <= asOf).at(-1) || null;
  if (!runDate) return { asOfDate: asOf, runDate: null, signalWeekEnd: null, prevWeekEnd: null, prev2WeekEnd: null };
  const signalWeekEnd = dates.filter((date) => date < weekStart(runDate)).at(-1) || null;
  const prevWeekEnd = signalWeekEnd ? dates.filter((date) => date < weekStart(signalWeekEnd)).at(-1) : null;
  const prev2WeekEnd = prevWeekEnd ? dates.filter((date) => date < weekStart(prevWeekEnd)).at(-1) : null;
  return { asOfDate: asOf, runDate, signalWeekEnd, prevWeekEnd, prev2WeekEnd };
}

/**
 * 本周实时窗口：本周一至最近交易日，并定位前两周基准日。
 *
 * @param {{tradingDates:string[], asOfDate?:string}} args
 */
export function resolveWeeklyRealtimeWindow({ tradingDates = [], asOfDate = shanghaiToday() } = {}) {
  const dates = [...new Set(tradingDates)].filter(Boolean).sort();
  const asOf = String(asOfDate || '').slice(0, 10);
  const runDate = dates.filter((date) => date <= asOf).at(-1) || null;
  if (!runDate) {
    return {
      asOfDate: asOf,
      runDate: null,
      weekStartDate: null,
      currentWeekDates: [],
      elapsedDays: 0,
      prevWeekEnd: null,
      prev2WeekEnd: null,
    };
  }
  const weekStartDate = weekStart(runDate);
  const currentWeekDates = dates.filter((date) => date >= weekStartDate && date <= runDate);
  const prevWeekEnd = dates.filter((date) => date < weekStartDate).at(-1) || null;
  const prev2WeekEnd = prevWeekEnd ? dates.filter((date) => date < weekStart(prevWeekEnd)).at(-1) : null;
  return {
    asOfDate: asOf,
    runDate,
    weekStartDate,
    currentWeekDates,
    elapsedDays: currentWeekDates.length,
    prevWeekEnd,
    prev2WeekEnd,
  };
}

function quoteBar(entry, quote, fallbackPreClose = 0) {
  const price = Number(quote?.price) || 0;
  if (!(price > 0)) return null;
  const preClose = Number(quote?.preClose) || Number(fallbackPreClose) || 0;
  const pct = preClose > 0 ? (price / preClose - 1) * 100 : Number(quote?.pctChg) || 0;
  return {
    date: entry,
    open: Number(quote?.open) || 0,
    high: Math.max(Number(quote?.high) || 0, price),
    low: Math.min(Number(quote?.low) || price, price),
    close: price,
    preClose,
    pct,
    // 全市场快照的 volume 单位是股；腾讯兜底可能用 vol。
    vol: Number(quote?.volume ?? quote?.vol) || 0,
  };
}

function dailyBarAt(dailyBars, date, code) {
  if (!dailyBars) return null;
  if (dailyBars instanceof Map) {
    const byCode = dailyBars.get(date);
    if (!byCode) return null;
    return byCode instanceof Map ? (byCode.get(code) ?? null) : (byCode[code] ?? null);
  }
  const byCode = dailyBars[date];
  if (!byCode) return null;
  return byCode instanceof Map ? (byCode.get(code) ?? null) : (byCode[code] ?? null);
}

function barsThroughEntryForCode(history, dailyBars, entry, entryBar, code) {
  const byDate = new Map();
  for (const bar of history) {
    if (bar?.date && bar.date <= entry) byDate.set(bar.date, bar);
  }
  if (dailyBars instanceof Map) {
    for (const date of dailyBars.keys()) {
      if (date > entry) continue;
      const bar = dailyBarAt(dailyBars, date, code);
      if (bar) byDate.set(date, bar);
    }
  } else if (dailyBars && typeof dailyBars === 'object') {
    for (const date of Object.keys(dailyBars)) {
      if (date > entry) continue;
      const bar = dailyBarAt(dailyBars, date, code);
      if (bar) byDate.set(date, bar);
    }
  }
  if (entryBar) byDate.set(entry, { ...entryBar, code });
  return [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

/**
 * 扫描当前交易日的 v1 每周精选命中。
 *
 * 规则保持不变：以上一个完整交易周为信号周（周涨幅与前一周涨幅、换手、60 日新高），
 * 但确认日不再限定周一：用户在哪一天运行，就用当天实时/最新行情做确认；
 * 当天命中即生成当天的推荐，每天最后一次成功运行作为当天最终名单。
 *
 * @param {{cwd?:string, opts?:object, entryDate?:string, today?:string, liveQuotes?:Map|object}} [args]
 */
export function scanWeeklyLive({ cwd = process.cwd(), opts = {}, entryDate, today, liveQuotes } = {}) {
  const cfg = { ...WEEKLY_PICK_DEFAULTS, ...opts };
  const stocks = loadStocks(cwd);
  const fundamentals = loadLatestFundamentals(cwd);
  const tradingDates = loadTradingDates(cwd);
  const asOfDate = String(today || shanghaiToday()).slice(0, 10);
  const quoteMap = liveQuotes instanceof Map ? liveQuotes : new Map(Object.entries(liveQuotes ?? {}));
  const latestSession = tradingDates.filter((date) => date <= asOfDate).at(-1) || null;
  const entry = entryDate || latestSession || latestHistoryDate(cwd) || asOfDate;
  const useLiveForEntry = quoteMap.size > 0 && entry === latestSession;

  if (!entry) {
    return {
      strategyKey: 'weekly-v1', entryDate: '', signalDate: '', today: asOfDate,
      liveQuoteCount: 0, usedLiveSnapshot: false, entryDataCount: 0,
      picks: [], recommendationPicks: [], boardWatchPicks: [], watchPool: [], options: cfg, universeCount: 0, poolCount: 0,
      message: '缺少交易日历与历史行情',
    };
  }

  const entryWeekStart = weekStart(entry);
  const weekEnd = tradingDates.filter((date) => date < entryWeekStart).at(-1);
  const prevWeekEnd = weekEnd ? tradingDates.filter((date) => date < weekStart(weekEnd)).at(-1) : null;
  const prev2WeekEnd = prevWeekEnd ? tradingDates.filter((date) => date < weekStart(prevWeekEnd)).at(-1) : null;
  if (!weekEnd || !prevWeekEnd || !prev2WeekEnd) {
    return {
      strategyKey: 'weekly-v1', entryDate: entry, signalDate: weekEnd ?? '', today: asOfDate,
      liveQuoteCount: useLiveForEntry ? quoteMap.size : 0, usedLiveSnapshot: useLiveForEntry, entryDataCount: 0,
      picks: [], recommendationPicks: [], boardWatchPicks: [], watchPool: [], options: cfg, universeCount: 0, poolCount: 0,
      message: '交易日历不足，无法定位前两周',
    };
  }

  const universe = [];
  for (const stock of stocks) {
    const code = String(stock.symbol).slice(0, 6);
    if (stock.list_status !== 'L' || stock.exchange === 'BSE') continue;
    if (!/^(600|601|603|605|000|001|002|003)/.test(code)) continue;
    if (/ST|退/.test(stock.name ?? '')) continue;
    universe.push({ code, name: stock.name, industry: stock.industry ?? '' });
  }

  let entryDataCount = 0;
  const pool = [];
  const funnel = {
    universe: universe.length, withHistory: 0, hasWeekBars: 0, entryData: 0,
    priceRange: 0, marketCap: 0, weekReturn: 0, newHigh: 0, turnover: 0, confirmed: 0,
  };

  for (const item of universe) {
    const f = fundamentals.byCode.get(item.code);
    if (!f) continue;
    const file = join(cwd, 'data/history', `${item.code}.json`);
    if (!existsSync(file)) continue;

    let history;
    try {
      history = JSON.parse(readFileSync(file, 'utf8')).bars ?? [];
    } catch {
      continue;
    }
    if (history.length < 60) continue;
    funnel.withHistory += 1;

    const index = new Map(history.map((bar, i) => [bar.date, i]));
    const wi = index.get(weekEnd);
    const pi = index.get(prevWeekEnd);
    const ppi = index.get(prev2WeekEnd);
    if (wi === undefined || pi === undefined || ppi === undefined) continue;
    funnel.hasWeekBars += 1;

    const historyToEntry = history.filter((bar) => bar.date <= entry);
    let d1 = null;
    // 当天实时快照优先；没有实时快照时才用本地日线里的当天 K。
    if (useLiveForEntry) {
      d1 = quoteBar(entry, quoteMap.get(item.code), historyToEntry.at(-1)?.close);
    }
    if (!d1 && historyToEntry.length && historyToEntry.at(-1).date === entry) {
      d1 = historyToEntry.at(-1);
    }
    if (!d1) continue;

    let barsForCalc = historyToEntry;
    if (historyToEntry.at(-1)?.date !== entry) {
      barsForCalc = [...historyToEntry, d1].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    }
    if (barsForCalc.length < 80) continue;
    entryDataCount += 1;
    funnel.entryData += 1;

    const di = barsForCalc.findIndex((bar) => bar.date === entry);
    const close = Number(d1.close) || 0;
    if (!(close > 0) || close <= cfg.minPrice || close > cfg.maxPrice) continue;
    funnel.priceRange += 1;

    const refBar = fundamentals.date ? history.find((bar) => bar.date === fundamentals.date) : null;
    const refClose = refBar?.close ?? historyToEntry.at(-1)?.close;
    if (!(refClose > 0)) continue;
    const floatShares = (Number(f.marketCap) || 0) / refClose;
    if (!(floatShares > 0)) continue;
    const mcap = (floatShares * close) / 1e8;
    if (mcap >= cfg.maxMcap) continue;
    funnel.marketCap += 1;

    // 信号周 = 最近一个完整交易周；周涨幅仍要求 ≥15%，前一周 >0。
    const weekRet = (Number(history[wi].close) / Number(history[pi].close) - 1) * 100;
    const prevRet = (Number(history[pi].close) / Number(history[ppi].close) - 1) * 100;
    if (!(prevRet > 0) || weekRet < 15) continue;
    funnel.weekReturn += 1;

    // 60 日新高：用确认日（今天）收盘对近 60 根 K 线最高价。
    const hi60 = Math.max(...barsForCalc.slice(Math.max(0, di - 59), di + 1).map((bar) => Number(bar.high) || 0));
    const newHigh = close >= hi60 * 0.999;
    if (!newHigh) continue;
    funnel.newHigh += 1;

    // 换手率仍使用信号周（上一个完整周）的成交量。
    const turnover = (history.slice(Math.max(0, wi - 4), wi + 1)
      .reduce((sum, bar) => sum + (Number(bar.vol) || 0), 0) / floatShares) * 100;
    if (!(turnover <= cfg.maxTurnover)) continue;
    funnel.turnover += 1;

    const high = Math.max(Number(d1.high) || 0, close);
    const shadow = ((high - close) / close) * 100;
    const confirmed = Number(d1.pct) > cfg.entryMin && shadow < cfg.entryShadow;
    if (confirmed) funnel.confirmed += 1;
    if (cfg.maxWeekGain && weekRet > cfg.maxWeekGain) continue;

    const limitUpPrice = Number(d1.preClose) > 0 ? Math.round(Math.round(Number(d1.preClose) * 100) * 1.1) / 100 : 0;
    const limitUp = limitUpPrice > 0 && close >= limitUpPrice - 0.005;
    const oneWord = limitUp && Number(d1.open) >= limitUpPrice - 0.005;
    const flags = [];
    if (limitUp) flags.push('limitUp');
    if (oneWord) flags.push('oneWord');

    pool.push({
      code: item.code,
      name: item.name,
      industry: item.industry,
      signalDate: weekEnd,
      entryDate: entry,
      price: close,
      pct: Number(Number(d1.pct).toFixed(2)),
      shadow: Number(shadow.toFixed(2)),
      week1Pct: Number(prevRet.toFixed(2)),
      week2Pct: Number(weekRet.toFixed(2)),
      turnover: Number(turnover.toFixed(2)),
      mcap: Number(mcap.toFixed(2)),
      hi60: Number(hi60.toFixed(2)),
      newHigh,
      confirmed,
      limitUp,
      oneWord,
      flags,
      quoteSource: useLiveForEntry && quoteMap.has(item.code) ? 'live' : 'history',
      floatShares,
    });
  }

  pool.sort((a, b) => a.turnover - b.turnover);
  const confirmedPool = pool.filter((item) => item.confirmed);
  const { picks, recommendationPicks, boardWatchPicks } = selectWeeklyPicks({
    confirmedPool,
    perWeek: cfg.perWeek,
    secondMaxTurnover: cfg.secondMaxTurnover,
  });

  let message;
  if (entryDataCount === 0) {
    message = `缺少 ${entry} 行情数据（实时快照和本地日线均不可用），无法完成确认`;
  } else {
    const blockedCount = boardWatchPicks.length;
    const hitCount = recommendationPicks.length + blockedCount;
    message = hitCount
      ? `${entry} 命中 ${hitCount} 只（正式推荐 ${recommendationPicks.length} 只，打板观察 ${blockedCount} 只；周度池 ${pool.length} 只，基于 ${weekEnd} 收盘）`
      : `${entry} 暂无命中（有效行情 ${entryDataCount} 只，周度池 ${pool.length} 只；基于 ${weekEnd} 收盘）`;
  }

  return {
    strategyKey: 'weekly-v1',
    entryDate: entry,
    signalDate: weekEnd,
    today: asOfDate,
    liveQuoteCount: useLiveForEntry ? quoteMap.size : 0,
    usedLiveSnapshot: useLiveForEntry,
    entryDataCount,
    funnel,
    prevWeekEnd,
    prev2WeekEnd,
    options: cfg,
    universeCount: universe.length,
    poolCount: pool.length,
    watchPool: pool.filter((item) => !item.confirmed).slice(0, 12),
    picks,
    recommendationPicks,
    boardWatchPicks,
    generatedAt: new Date().toISOString(),
    message,
  };
}

/**
 * 扫描本周实时精选。
 *
 * - 本周已过 N 个交易日（周一=1）。
 * - 本周涨幅 ≥ 3% × N；本周累计换手 ≤ 45% × N / 5。
 * - 当前价创 60 日新高；当日涨幅 > 5% 且上影 < 1% 才进入确认推荐。
 * - 本周条件命中但当日未确认的股票进入 watchPool，只观察、不提示买入。
 * - 本周任一已完成交易日缺量时，不把该票作为确认推荐，避免低估换手造成误选。
 *
 * @param {{cwd?:string, opts?:object, entryDate?:string, today?:string, liveQuotes?:Map|object, dailyBars?:Map|object}} [args]
 */
export function scanWeeklyRealtime({
  cwd = process.cwd(),
  opts = {},
  entryDate,
  today,
  liveQuotes,
  dailyBars,
} = {}) {
  const cfg = { ...WEEKLY_REALTIME_DEFAULTS, ...opts };
  const stocks = loadStocks(cwd);
  const fundamentals = loadLatestFundamentals(cwd);
  const tradingDates = loadTradingDates(cwd);
  const asOfDate = String(today || shanghaiToday()).slice(0, 10);
  const quoteMap = liveQuotes instanceof Map ? liveQuotes : new Map(Object.entries(liveQuotes ?? {}));
  const latestSession = tradingDates.filter((date) => date <= asOfDate).at(-1) || null;
  const resolved = resolveWeeklyRealtimeWindow({ tradingDates, asOfDate });
  const entry = entryDate || resolved.runDate || latestHistoryDate(cwd) || asOfDate;
  const useLiveForEntry = quoteMap.size > 0 && entry === latestSession;
  const base = {
    strategyKey: 'weekly-live',
    entryDate: entry,
    signalDate: entry,
    today: asOfDate,
    liveQuoteCount: useLiveForEntry ? quoteMap.size : 0,
    usedLiveSnapshot: useLiveForEntry,
    entryDataCount: 0,
    picks: [],
    recommendationPicks: [],
    boardWatchPicks: [],
    watchPool: [],
    options: cfg,
    universeCount: 0,
    poolCount: 0,
    realtime: true,
  };

  if (!entry || !resolved.runDate || !resolved.weekStartDate || !resolved.prevWeekEnd || !resolved.prev2WeekEnd || !resolved.elapsedDays) {
    return { ...base, funnel: {}, message: '交易日历不足，无法定位本周实时窗口' };
  }

  const elapsedDays = resolved.elapsedDays;
  const minWeekReturn = cfg.weekReturnFactor * elapsedDays;
  const turnoverCap = (cfg.maxTurnover * elapsedDays) / 5;
  const secondTurnoverCap = (cfg.secondMaxTurnover * elapsedDays) / 5;
  const completedWeekDates = resolved.currentWeekDates.filter((date) => date < entry);

  const universe = [];
  for (const stock of stocks) {
    const code = String(stock.symbol).slice(0, 6);
    if (stock.list_status !== 'L' || stock.exchange === 'BSE') continue;
    if (!/^(600|601|603|605|000|001|002|003)/.test(code)) continue;
    if (/ST|退/.test(stock.name ?? '')) continue;
    universe.push({ code, name: stock.name, industry: stock.industry ?? '' });
  }

  let entryDataCount = 0;
  const pool = [];
  const funnel = {
    universe: universe.length,
    withHistory: 0,
    hasBaseline: 0,
    entryData: 0,
    priceRange: 0,
    marketCap: 0,
    previousWeek: 0,
    weekReturn: 0,
    newHigh: 0,
    turnover: 0,
    dailyConfirmed: 0,
    volumeIncomplete: 0,
    confirmed: 0,
  };

  for (const item of universe) {
    const f = fundamentals.byCode.get(item.code);
    if (!f) continue;
    const file = join(cwd, 'data/history', `${item.code}.json`);
    if (!existsSync(file)) continue;

    let history;
    try {
      history = JSON.parse(readFileSync(file, 'utf8')).bars ?? [];
    } catch {
      continue;
    }
    if (history.length < 80) continue;
    funnel.withHistory += 1;

    const historyByDate = new Map(history.map((bar) => [bar.date, bar]));
    const prevBar = dailyBarAt(dailyBars, resolved.prevWeekEnd, item.code) ?? historyByDate.get(resolved.prevWeekEnd);
    const prev2Bar = dailyBarAt(dailyBars, resolved.prev2WeekEnd, item.code) ?? historyByDate.get(resolved.prev2WeekEnd);
    if (!prevBar || !prev2Bar) continue;
    const prevClose = Number(prevBar.close) || 0;
    const prev2Close = Number(prev2Bar.close) || 0;
    if (!(prevClose > 0) || !(prev2Close > 0)) continue;
    funnel.hasBaseline += 1;

    const historyBeforeEntry = history.filter((bar) => bar.date < entry);
    const historyLast = historyBeforeEntry.at(-1) ?? null;
    const latestCompletedDate = completedWeekDates.at(-1);
    const latestCompletedClose = Number(dailyBarAt(dailyBars, latestCompletedDate, item.code)?.close) || 0;
    const fallbackPreClose = latestCompletedClose > 0
      && (!historyLast || latestCompletedDate > historyLast.date)
      ? latestCompletedClose
      : (Number(historyLast?.close) || prevClose);
    let entryBar = null;
    if (useLiveForEntry) {
      entryBar = quoteBar(entry, quoteMap.get(item.code), fallbackPreClose);
    }
    if (!entryBar) {
      entryBar = dailyBarAt(dailyBars, entry, item.code) ?? historyByDate.get(entry) ?? null;
    }
    if (!entryBar) continue;

    const barsForCalc = barsThroughEntryForCode(history, dailyBars, entry, entryBar, item.code);
    if (barsForCalc.length < 80) continue;
    const di = barsForCalc.findIndex((bar) => bar.date === entry);
    const close = Number(entryBar.close) || 0;
    if (!(close > 0)) continue;
    entryDataCount += 1;
    funnel.entryData += 1;
    if (close <= cfg.minPrice || close > cfg.maxPrice) continue;
    funnel.priceRange += 1;

    const refBar = fundamentals.date
      ? (historyByDate.get(fundamentals.date) ?? dailyBarAt(dailyBars, fundamentals.date, item.code))
      : null;
    const refClose = Number(refBar?.close) || fallbackPreClose;
    if (!(refClose > 0)) continue;
    const floatShares = (Number(f.marketCap) || 0) / refClose;
    if (!(floatShares > 0)) continue;
    const mcap = (floatShares * close) / 1e8;
    if (mcap >= cfg.maxMcap) continue;
    funnel.marketCap += 1;

    const week1Pct = (prevClose / prev2Close - 1) * 100;
    if (!(week1Pct > 0)) continue;
    funnel.previousWeek += 1;

    const week2Pct = (close / prevClose - 1) * 100;
    if (week2Pct < minWeekReturn) continue;
    funnel.weekReturn += 1;

    const hi60 = Math.max(...barsForCalc.slice(Math.max(0, di - 59), di + 1).map((bar) => Number(bar.high) || 0));
    const newHigh = close >= hi60 * 0.999;
    if (!newHigh) continue;
    funnel.newHigh += 1;

    const completedBars = completedWeekDates.map((date) => (
      dailyBarAt(dailyBars, date, item.code) ?? historyByDate.get(date) ?? null
    ));
    const volumeComplete = completedBars.every((bar) => bar && Number.isFinite(Number(bar.vol)))
      && Number(entryBar.vol) > 0;
    if (!volumeComplete) funnel.volumeIncomplete += 1;
    const weekVolume = [...completedBars.filter(Boolean), entryBar]
      .reduce((sum, bar) => sum + (Number(bar.vol) || 0), 0);
    const turnover = (weekVolume / floatShares) * 100;
    if (volumeComplete && turnover <= turnoverCap) funnel.turnover += 1;
    // 成交量不完整时不能证明换手达标，但仍保留为观察项；已确认超换手上限的直接剔除。
    if (volumeComplete && turnover > turnoverCap) continue;

    const high = Math.max(Number(entryBar.high) || 0, close);
    const shadow = ((high - close) / close) * 100;
    const dailyConfirmed = Number(entryBar.pct) > cfg.entryMin && shadow < cfg.entryShadow;
    if (dailyConfirmed) funnel.dailyConfirmed += 1;
    if (cfg.maxWeekGain && week2Pct > cfg.maxWeekGain) continue;

    const limitUpPrice = Number(entryBar.preClose) > 0
      ? Math.round(Math.round(Number(entryBar.preClose) * 100) * 1.1) / 100
      : 0;
    const limitUp = limitUpPrice > 0 && close >= limitUpPrice - 0.005;
    const oneWord = limitUp && Number(entryBar.open) >= limitUpPrice - 0.005;
    const flags = [];
    if (limitUp) flags.push('limitUp');
    if (oneWord) flags.push('oneWord');
    if (!volumeComplete) flags.push('dataIncomplete');

    const confirmed = dailyConfirmed && volumeComplete;
    if (confirmed) funnel.confirmed += 1;

    pool.push({
      code: item.code,
      name: item.name,
      industry: item.industry,
      signalDate: entry,
      entryDate: entry,
      weekStartDate: resolved.weekStartDate,
      elapsedDays,
      price: close,
      pct: Number(Number(entryBar.pct).toFixed(2)),
      shadow: Number(shadow.toFixed(2)),
      week1Pct: Number(week1Pct.toFixed(2)),
      week2Pct: Number(week2Pct.toFixed(2)),
      minWeekReturnPct: Number(minWeekReturn.toFixed(2)),
      turnover: Number(turnover.toFixed(2)),
      turnoverCapPct: Number(turnoverCap.toFixed(2)),
      secondTurnoverCapPct: Number(secondTurnoverCap.toFixed(2)),
      mcap: Number(mcap.toFixed(2)),
      hi60: Number(hi60.toFixed(2)),
      newHigh,
      volumeComplete,
      confirmed,
      limitUp,
      oneWord,
      flags,
      quoteSource: useLiveForEntry && quoteMap.has(item.code) ? 'live' : 'history',
      floatShares,
    });
  }

  pool.sort((a, b) => a.turnover - b.turnover);
  const confirmedPool = pool.filter((item) => item.confirmed);
  const { picks, recommendationPicks, boardWatchPicks } = selectWeeklyPicks({
    confirmedPool,
    perWeek: cfg.perWeek,
    secondMaxTurnover: cfg.secondMaxTurnover,
  });

  const watchPool = pool
    .filter((item) => !item.confirmed)
    .sort((a, b) => Number(b.volumeComplete) - Number(a.volumeComplete)
      || b.week2Pct - a.week2Pct
      || a.turnover - b.turnover)
    .slice(0, 12);

  let message;
  if (entryDataCount === 0) {
    message = `缺少 ${entry} 行情数据（实时快照和本周日线均不可用），无法完成本周实时确认`;
  } else {
    const blockedCount = boardWatchPicks.length;
    const hitCount = recommendationPicks.length + blockedCount;
    const weekNote = `本周第 ${elapsedDays} 个交易日，周度池 ${pool.length} 只，观察池 ${watchPool.length} 只`;
    message = hitCount
      ? `${entry} 本周实时命中 ${hitCount} 只（正式推荐 ${recommendationPicks.length} 只，打板观察 ${blockedCount} 只；${weekNote}，本周实时口径）`
      : `${entry} 本周实时暂无确认（有效行情 ${entryDataCount} 只，${weekNote}，本周实时口径）`;
  }

  return {
    ...base,
    signalDate: entry,
    weekStartDate: resolved.weekStartDate,
    currentWeekDates: resolved.currentWeekDates,
    elapsedDays,
    minWeekReturnPct: Number(minWeekReturn.toFixed(2)),
    turnoverCapPct: Number(turnoverCap.toFixed(2)),
    secondTurnoverCapPct: Number(secondTurnoverCap.toFixed(2)),
    prevWeekEnd: resolved.prevWeekEnd,
    prev2WeekEnd: resolved.prev2WeekEnd,
    entryDataCount,
    funnel,
    universeCount: universe.length,
    poolCount: pool.length,
    watchPool,
    picks,
    recommendationPicks,
    boardWatchPicks,
    generatedAt: new Date().toISOString(),
    message,
  };
}

/**
 * 周五筛选。
 *
 * - 信号周 = 本周一至周五，周五收盘价（盘中运行时用实时价）作为周线收盘。
 * - 沿用 weekly-v1 的周度条件：前一周 > 0，本周涨幅 ≥ 15%，本周换手 ≤ 45%，
 *   当前价创 60 日新高，流通市值 < 200 亿，股价 4–80 元。
 * - 不做下一交易日确认；周五直接输出周度预筛结果。
 * - 涨停/一字票只进入打板观察，非涨停票按换手从低到高取前 perWeek 只作为正式推荐。
 *
 * @param {{cwd?:string, opts?:object, entryDate?:string, today?:string, liveQuotes?:Map|object, dailyBars?:Map|object}} [args]
 */
export function scanWeeklyFriday({
  cwd = process.cwd(),
  opts = {},
  entryDate,
  today,
  liveQuotes,
  dailyBars,
} = {}) {
  const cfg = { ...WEEKLY_FRIDAY_DEFAULTS, ...opts };
  const stocks = loadStocks(cwd);
  const fundamentals = loadLatestFundamentals(cwd);
  const tradingDates = loadTradingDates(cwd);
  const asOfDate = String(today || shanghaiToday()).slice(0, 10);
  const quoteMap = liveQuotes instanceof Map ? liveQuotes : new Map(Object.entries(liveQuotes ?? {}));
  const latestSession = tradingDates.filter((date) => date <= asOfDate).at(-1) || null;
  const entry = entryDate || latestSession || latestHistoryDate(cwd) || asOfDate;
  const useLiveForEntry = quoteMap.size > 0 && entry === latestSession;
  const base = {
    strategyKey: 'weekly-friday',
    entryDate: entry,
    signalDate: entry,
    today: asOfDate,
    liveQuoteCount: useLiveForEntry ? quoteMap.size : 0,
    usedLiveSnapshot: useLiveForEntry,
    entryDataCount: 0,
    picks: [],
    recommendationPicks: [],
    boardWatchPicks: [],
    watchPool: [],
    options: cfg,
    universeCount: 0,
    poolCount: 0,
    friday: true,
  };

  if (!entry) {
    return { ...base, funnel: {}, message: '缺少交易日历与历史行情' };
  }
  const entryWeekStart = weekStart(entry);
  const weekday = new Date(`${entry}T00:00:00Z`).getUTCDay();
  if (weekday !== 5) {
    return {
      ...base,
      entryDate: entry,
      signalDate: entry,
      funnel: {},
      message: `最近交易日 ${entry} 不是周五，周五筛选只在周五或周末回看时运行`,
    };
  }
  const currentWeekDates = tradingDates.filter((date) => date >= entryWeekStart && date <= entry);
  const prevWeekEnd = tradingDates.filter((date) => date < entryWeekStart).at(-1) || null;
  const prev2WeekEnd = prevWeekEnd ? tradingDates.filter((date) => date < weekStart(prevWeekEnd)).at(-1) : null;
  if (!currentWeekDates.length || !prevWeekEnd || !prev2WeekEnd) {
    return { ...base, funnel: {}, message: '交易日历不足，无法定位本周及前两周' };
  }

  const completedWeekDates = currentWeekDates.filter((date) => date < entry);
  const minWeekReturn = Number(cfg.weekReturnFactor ?? 3) * 5;
  const turnoverCap = Number(cfg.maxTurnover);
  const secondTurnoverCap = Number(cfg.secondMaxTurnover);

  const universe = [];
  for (const stock of stocks) {
    const code = String(stock.symbol).slice(0, 6);
    if (stock.list_status !== 'L' || stock.exchange === 'BSE') continue;
    if (!/^(600|601|603|605|000|001|002|003)/.test(code)) continue;
    if (/ST|退/.test(stock.name ?? '')) continue;
    universe.push({ code, name: stock.name, industry: stock.industry ?? '' });
  }

  let entryDataCount = 0;
  const pool = [];
  const funnel = {
    universe: universe.length,
    withHistory: 0,
    hasBaseline: 0,
    entryData: 0,
    priceRange: 0,
    marketCap: 0,
    previousWeek: 0,
    weekReturn: 0,
    newHigh: 0,
    turnover: 0,
    volumeIncomplete: 0,
    confirmed: 0,
  };

  for (const item of universe) {
    const f = fundamentals.byCode.get(item.code);
    if (!f) continue;
    const file = join(cwd, 'data/history', `${item.code}.json`);
    if (!existsSync(file)) continue;

    let history;
    try {
      history = JSON.parse(readFileSync(file, 'utf8')).bars ?? [];
    } catch {
      continue;
    }
    if (history.length < 80) continue;
    funnel.withHistory += 1;

    const historyByDate = new Map(history.map((bar) => [bar.date, bar]));
    const prevBar = dailyBarAt(dailyBars, prevWeekEnd, item.code) ?? historyByDate.get(prevWeekEnd);
    const prev2Bar = dailyBarAt(dailyBars, prev2WeekEnd, item.code) ?? historyByDate.get(prev2WeekEnd);
    if (!prevBar || !prev2Bar) continue;
    const prevClose = Number(prevBar.close) || 0;
    const prev2Close = Number(prev2Bar.close) || 0;
    if (!(prevClose > 0) || !(prev2Close > 0)) continue;
    funnel.hasBaseline += 1;

    const historyBeforeEntry = history.filter((bar) => bar.date < entry);
    const historyLast = historyBeforeEntry.at(-1) ?? null;
    const latestCompletedDate = completedWeekDates.at(-1);
    const latestCompletedClose = Number(dailyBarAt(dailyBars, latestCompletedDate, item.code)?.close) || 0;
    const fallbackPreClose = latestCompletedClose > 0
      && (!historyLast || latestCompletedDate > historyLast.date)
      ? latestCompletedClose
      : (Number(historyLast?.close) || prevClose);

    let entryBar = null;
    if (useLiveForEntry) entryBar = quoteBar(entry, quoteMap.get(item.code), fallbackPreClose);
    if (!entryBar) entryBar = dailyBarAt(dailyBars, entry, item.code) ?? historyByDate.get(entry) ?? null;
    if (!entryBar) continue;

    const barsForCalc = barsThroughEntryForCode(history, dailyBars, entry, entryBar, item.code);
    if (barsForCalc.length < 80) continue;
    const di = barsForCalc.findIndex((bar) => bar.date === entry);
    const close = Number(entryBar.close) || 0;
    if (!(close > 0)) continue;
    entryDataCount += 1;
    funnel.entryData += 1;
    if (close <= cfg.minPrice || close > cfg.maxPrice) continue;
    funnel.priceRange += 1;

    const refBar = fundamentals.date
      ? (historyByDate.get(fundamentals.date) ?? dailyBarAt(dailyBars, fundamentals.date, item.code))
      : null;
    const refClose = Number(refBar?.close) || fallbackPreClose;
    if (!(refClose > 0)) continue;
    const floatShares = (Number(f.marketCap) || 0) / refClose;
    if (!(floatShares > 0)) continue;
    const mcap = (floatShares * close) / 1e8;
    if (mcap >= cfg.maxMcap) continue;
    funnel.marketCap += 1;

    const week1Pct = (prevClose / prev2Close - 1) * 100;
    if (!(week1Pct > 0)) continue;
    funnel.previousWeek += 1;

    const week2Pct = (close / prevClose - 1) * 100;
    if (week2Pct < minWeekReturn) continue;
    funnel.weekReturn += 1;

    const hi60 = Math.max(...barsForCalc.slice(Math.max(0, di - 59), di + 1).map((bar) => Number(bar.high) || 0));
    const newHigh = close >= hi60 * 0.999;
    if (!newHigh) continue;
    funnel.newHigh += 1;

    const completedBars = completedWeekDates.map((date) => (
      dailyBarAt(dailyBars, date, item.code) ?? historyByDate.get(date) ?? null
    ));
    const volumeComplete = completedBars.every((bar) => bar && Number.isFinite(Number(bar.vol)))
      && Number(entryBar.vol) > 0;
    if (!volumeComplete) funnel.volumeIncomplete += 1;
    const weekVolume = [...completedBars.filter(Boolean), entryBar]
      .reduce((sum, bar) => sum + (Number(bar.vol) || 0), 0);
    const turnover = volumeComplete ? (weekVolume / floatShares) * 100 : null;
    if (volumeComplete && turnover <= turnoverCap) funnel.turnover += 1;
    if (volumeComplete && turnover > turnoverCap) continue;
    if (cfg.maxWeekGain && week2Pct > cfg.maxWeekGain) continue;

    const high = Math.max(Number(entryBar.high) || 0, close);
    const shadow = ((high - close) / close) * 100;
    const limitUpPrice = Number(entryBar.preClose) > 0
      ? Math.round(Math.round(Number(entryBar.preClose) * 100) * 1.1) / 100
      : 0;
    const limitUp = limitUpPrice > 0 && close >= limitUpPrice - 0.005;
    const oneWord = limitUp && Number(entryBar.open) >= limitUpPrice - 0.005;
    const flags = [];
    if (limitUp) flags.push('limitUp');
    if (oneWord) flags.push('oneWord');
    if (!volumeComplete) flags.push('dataIncomplete');

    const confirmed = volumeComplete;
    if (confirmed) funnel.confirmed += 1;

    pool.push({
      code: item.code,
      name: item.name,
      industry: item.industry,
      signalDate: entry,
      entryDate: entry,
      weekStartDate: entryWeekStart,
      elapsedDays: 5,
      price: close,
      pct: Number(Number(entryBar.pct).toFixed(2)),
      shadow: Number(shadow.toFixed(2)),
      week1Pct: Number(week1Pct.toFixed(2)),
      week2Pct: Number(week2Pct.toFixed(2)),
      minWeekReturnPct: Number(minWeekReturn.toFixed(2)),
      turnover: turnover == null ? null : Number(turnover.toFixed(2)),
      turnoverCapPct: Number(turnoverCap.toFixed(2)),
      secondTurnoverCapPct: Number(secondTurnoverCap.toFixed(2)),
      mcap: Number(mcap.toFixed(2)),
      hi60: Number(hi60.toFixed(2)),
      newHigh,
      volumeComplete,
      confirmed,
      limitUp,
      oneWord,
      flags,
      quoteSource: useLiveForEntry && quoteMap.has(item.code) ? 'live' : 'history',
      floatShares,
    });
  }

  pool.sort((a, b) => Number(a.turnover ?? 1e9) - Number(b.turnover ?? 1e9));
  const confirmedPool = pool.filter((item) => item.confirmed);
  const { picks, recommendationPicks, boardWatchPicks } = selectWeeklyPicks({
    confirmedPool,
    perWeek: cfg.perWeek,
    secondMaxTurnover: cfg.secondMaxTurnover,
  });

  const watchPool = pool
    .filter((item) => !item.confirmed)
    .sort((a, b) => Number(b.volumeComplete) - Number(a.volumeComplete)
      || b.week2Pct - a.week2Pct
      || Number(a.turnover ?? 1e9) - Number(b.turnover ?? 1e9))
    .slice(0, 12);

  let message;
  if (entryDataCount === 0) {
    message = `缺少 ${entry} 周五行情数据，无法完成周五筛选`;
  } else {
    const hitCount = recommendationPicks.length + boardWatchPicks.length;
    message = hitCount
      ? `${entry} 周五筛选命中 ${hitCount} 只（正式推荐 ${recommendationPicks.length} 只，打板观察 ${boardWatchPicks.length} 只；信号周 ${entryWeekStart} 至 ${entry}，周度池 ${pool.length} 只）`
      : `${entry} 周五筛选暂无命中（有效行情 ${entryDataCount} 只，信号周 ${entryWeekStart} 至 ${entry}，周度池 ${pool.length} 只）`;
  }

  return {
    ...base,
    signalDate: entry,
    weekStartDate: entryWeekStart,
    currentWeekDates,
    elapsedDays: 5,
    minWeekReturnPct: Number(minWeekReturn.toFixed(2)),
    weekReturnThresholdPct: Number(minWeekReturn.toFixed(2)),
    turnoverCapPct: Number(turnoverCap.toFixed(2)),
    secondTurnoverCapPct: Number(secondTurnoverCap.toFixed(2)),
    prevWeekEnd,
    prev2WeekEnd,
    entryDataCount,
    funnel,
    universeCount: universe.length,
    poolCount: pool.length,
    watchPool,
    picks,
    recommendationPicks,
    boardWatchPicks,
    generatedAt: new Date().toISOString(),
    message,
  };
}

