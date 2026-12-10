/**
 * 交易日历与「本周 / 上周」窗口解析。
 *
 * 日历本身不硬编码：由指数日 K 的日期序列推导，节假日自动跟随数据源。
 * 这里是全项目唯一处理「今天是星期几、几点、算不算本周」的地方。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { getJson } from './http.mjs';

const TZ = 'Asia/Shanghai';
const DAY_MS = 86400000;

const EM_INDEX_URL = 'https://push2his.eastmoney.com/api/qt/stock/kline/get'
  + '?secid=1.000001&klt=101&fqt=1&lmt=400&end=20500101&fields1=f1,f2,f3&fields2=f51,f53';
const SINA_INDEX_URL = 'https://money.finance.sina.com.cn/quotes_service/api/json_v2.php'
  + '/CN_MarketData.getKLineData?symbol=sh000001&scale=240&ma=no&datalen=400';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  Referer: 'https://quote.eastmoney.com/',
};

/** 上海时区的日期（YYYY-MM-DD）。 */
export function shanghaiDate(now = new Date()) {
  return shanghaiParts(now).date;
}

/** 交易所日历盘中可能还没有今天这一根，用实时行情确认后补进来。 */
export function ensureTradingDay(tradingDates, date) {
  if (!date || tradingDates.includes(date)) return tradingDates;
  return [...tradingDates, date].sort();
}

function shanghaiParts(now) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const pick = (type) => parts.find((part) => part.type === type).value;
  return {
    date: `${pick('year')}-${pick('month')}-${pick('day')}`,
    time: `${pick('hour')}:${pick('minute')}`,
  };
}

function shiftDays(dateStr, days) {
  return new Date(new Date(`${dateStr}T00:00:00Z`).getTime() + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

export function saveCalendar(dataDir, dates) {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, 'calendar.json'), JSON.stringify({ savedAt: new Date().toISOString(), dates }));
}

export function loadCalendar(dataDir) {
  const file = join(dataDir, 'calendar.json');
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(parsed.dates) && parsed.dates.length > 0 ? parsed.dates : null;
  } catch {
    return null;
  }
}

/**
 * 交易日历：东财指数日 K 优先，失败换新浪，两个都不行才抛错（调用方可以退回缓存）。
 */
export async function fetchCalendarDates({ fetchImpl } = {}) {
  let firstError;
  try {
    const json = await getJson(EM_INDEX_URL, { fetchImpl, headers: HEADERS, retries: 2 });
    const dates = (json?.data?.klines ?? []).map((line) => String(line).slice(0, 10));
    if (dates.length > 0) return dates;
    throw new Error('东财指数日 K 为空');
  } catch (error) {
    firstError = error;
  }

  const json = await getJson(SINA_INDEX_URL, { fetchImpl, headers: HEADERS, retries: 2 });
  const dates = (Array.isArray(json) ? json : []).map((row) => row.day);
  if (dates.length === 0) throw new Error(`交易日历不可用：${firstError?.message ?? '两个源都失败'}`);
  return dates;
}

/** 该日期所在自然周的周一。 */
export function weekStart(dateStr) {
  const date = new Date(`${dateStr}T00:00:00Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  return shiftDays(dateStr, -offset);
}

/**
 * @param {object} args
 * @param {Date} [args.now]
 * @param {string[]} args.tradingDates 升序的交易日（YYYY-MM-DD）
 * @param {string} [args.openTime]
 * @param {string} [args.closeTime]
 * @returns {{asOf: string, mode: 'pre'|'live'|'post', n: number, week: string[],
 *   weekToDate: string[], prevWeek: string[], prevPrevWeek: string[]}}
 */
export function resolveWindow({ now = new Date(), tradingDates, openTime = '09:25', closeTime = '15:00' }) {
  const dates = [...tradingDates].sort();
  if (dates.length === 0) throw new Error('交易日历为空');

  const { date: today, time } = shanghaiParts(now);
  const before = dates.filter((date) => date < today);
  const notAfter = dates.filter((date) => date <= today);

  let asOf;
  let mode;
  if (dates.includes(today)) {
    if (time < openTime) {
      // 盘前：集合竞价还没撮合，一切以昨天收盘为准。09:25 之后拍卖价已出，算盘中。
      asOf = before.at(-1);
      mode = 'pre';
    } else if (time <= closeTime) {
      asOf = today;
      mode = 'live';
    } else {
      asOf = today;
      mode = 'post';
    }
  } else {
    asOf = notAfter.at(-1);
    mode = 'post';
  }

  if (!asOf) throw new Error(`交易日历不覆盖 ${today}`);

  const start = weekStart(asOf);
  const prevStart = shiftDays(start, -7);
  const prevPrevStart = shiftDays(start, -14);

  const week = dates.filter((date) => weekStart(date) === start);
  const weekToDate = week.filter((date) => date <= asOf);

  return {
    asOf,
    mode,
    n: weekToDate.length,
    week,
    weekToDate,
    prevWeek: dates.filter((date) => weekStart(date) === prevStart),
    prevPrevWeek: dates.filter((date) => weekStart(date) === prevPrevStart),
  };
}
