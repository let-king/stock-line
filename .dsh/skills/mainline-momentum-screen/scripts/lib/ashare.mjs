/**
 * AShareHub 数据源（v2）。
 *
 * 一次调用拿全市场，所以额度要省着用：所有「某一天」的数据都按日期落盘缓存，
 * 并记录当天已用次数，接近 100 次/天的免费上限时直接拒绝请求而不是把额度耗光。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { getJson } from './http.mjs';

const BASE = 'https://asharehub.com/v2';
const DAILY_LIMIT = 95;
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
};

/** 上海时区的日期，用来给额度计数归档。 */
export function quotaDay(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function loadApiKey({ cwd = process.cwd(), env = process.env } = {}) {
  if (env.ASHAREHUB_API_KEY) return env.ASHAREHUB_API_KEY;
  try {
    const text = readFileSync(join(cwd, '.env.local'), 'utf8');
    const line = text.split('\n').map((item) => item.trim()).find((item) => item.startsWith('ASHAREHUB_API_KEY='));
    return line ? line.slice('ASHAREHUB_API_KEY='.length).trim() : '';
  } catch {
    return '';
  }
}

function quotaPath(dataDir) {
  return join(dataDir, 'ashare', 'quota.json');
}

function readQuota(dataDir) {
  try {
    return JSON.parse(readFileSync(quotaPath(dataDir), 'utf8'));
  } catch {
    return { date: '', used: 0 };
  }
}

export function quotaUsed(dataDir, day = quotaDay()) {
  const quota = readQuota(dataDir);
  return quota.date === day ? quota.used : 0;
}

export function setQuotaForTest(dataDir, quota) {
  mkdirSync(join(dataDir, 'ashare'), { recursive: true });
  writeFileSync(quotaPath(dataDir), JSON.stringify(quota));
}

function bumpQuota(dataDir) {
  const day = quotaDay();
  const quota = readQuota(dataDir);
  const next = { date: day, used: (quota.date === day ? quota.used : 0) + 1 };
  mkdirSync(join(dataDir, 'ashare'), { recursive: true });
  writeFileSync(quotaPath(dataDir), JSON.stringify(next));
  return next.used;
}

function assertQuota(dataDir) {
  const used = quotaUsed(dataDir);
  if (used >= DAILY_LIMIT) {
    throw new Error(`AShareHub 今天的额度已用 ${used}/${DAILY_LIMIT}，为免耗尽额度本轮不再请求`);
  }
}

async function apiGet(path, params, { fetchImpl, dataDir, apiKey }) {
  assertQuota(dataDir);
  const query = new URLSearchParams(params).toString();
  const url = `${BASE}${path}${query ? `?${query}` : ''}`;

  const json = await getJson(url, {
    fetchImpl,
    headers: { ...HEADERS, 'X-API-Key': apiKey },
    retries: 2,
  });
  bumpQuota(dataDir);

  if (Array.isArray(json)) return json;
  if (Array.isArray(json?.data)) return json.data;
  return [];
}

function readCache(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeCache(file, rows) {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, JSON.stringify(rows));
}

function cacheFile(dataDir, kind, key) {
  return join(dataDir, 'ashare', kind, `${key}.json`);
}

function toDate(raw) {
  const text = String(raw ?? '');
  return /^\d{8}$/.test(text) ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}` : text;
}

function toBar(row) {
  return {
    code: String(row.symbol).slice(0, 6),
    date: toDate(row.trade_date),
    open: Number(row.open) || 0,
    high: Number(row.high) || 0,
    low: Number(row.low) || 0,
    close: Number(row.close) || 0,
    preClose: Number(row.pre_close) || 0,
    pct: Number(row.pct_chg) || 0,
    // 接口成交额单位是千元。
    amount: (Number(row.amount) || 0) * 1000,
    vol: (Number(row.vol) || 0) * 100,
  };
}

/** 某个交易日的全市场日线，symbol 去掉后缀作为 key。 */
export async function fetchDaily(date, { fetchImpl, dataDir, apiKey }) {
  const file = cacheFile(dataDir, 'daily', date);
  const cached = readCache(file);
  if (cached) return new Map(cached.map((bar) => [bar.code, bar]));

  const rows = await apiGet('/market/daily', { trade_date: date }, { fetchImpl, dataDir, apiKey });
  const bars = rows.map(toBar);
  // 空结果不落盘：当天还没收盘时接口会返回空，缓存住就再也补不回来了。
  if (bars.length > 0) writeCache(file, bars);
  return new Map(bars.map((bar) => [bar.code, bar]));
}

/** 某个交易日的市值 / 换手 / 量比。 */
export async function fetchFundamentals(date, { fetchImpl, dataDir, apiKey }) {
  const file = cacheFile(dataDir, 'fundamentals', date);
  const cached = readCache(file);
  if (cached) return new Map(cached.map((item) => [item.code, item]));

  const rows = await apiGet('/market/fundamentals', { trade_date: date }, { fetchImpl, dataDir, apiKey });
  const items = rows.map((row) => ({
    code: String(row.symbol).slice(0, 6),
    turnover: Number(row.turnover_rate) || 0,
    volumeRatio: Number(row.volume_ratio) || 0,
    marketCap: (Number(row.circ_mv) || 0) * 10000,
    totalCap: (Number(row.total_mv) || 0) * 10000,
  }));
  if (items.length > 0) writeCache(file, items);
  return new Map(items.map((item) => [item.code, item]));
}

/** 股票基础信息（行业、上市日、板块、状态）。默认一周缓存一次。 */
export async function fetchStocks({ fetchImpl, dataDir, apiKey, maxAgeDays = 7 }) {
  const file = cacheFile(dataDir, 'meta', 'stocks');
  const cached = readCache(file);
  if (cached && Date.now() - cached.fetchedAt < maxAgeDays * 86400000) return cached.rows;

  const rows = await apiGet('/reference/stocks', {}, { fetchImpl, dataDir, apiKey });
  writeCache(file, { fetchedAt: Date.now(), rows });
  return rows;
}

/** 交易日历（YYYY-MM-DD 数组）。 */
export async function fetchTradeCalendar(start, end, { fetchImpl, dataDir, apiKey }) {
  const key = `${start}-${end}`;
  const file = cacheFile(dataDir, 'meta', `calendar-${key}`);
  const cached = readCache(file);
  if (cached) return cached;

  const rows = await apiGet('/reference/trade-calendar', { start_date: start, end_date: end }, { fetchImpl, dataDir, apiKey });
  const dates = rows
    .filter((row) => Number(row.is_open) === 1)
    .map((row) => toDate(row.cal_date))
    .sort();
  writeCache(file, dates);
  return dates;
}
