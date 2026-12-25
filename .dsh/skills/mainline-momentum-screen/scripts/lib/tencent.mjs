/**
 * 腾讯批量行情（qt.gtimg.cn）。
 *
 * 用途有两个：
 *  1. 新浪快照缺失/分页失败时兜底，一次请求能带几十个代码；
 *  2. 指数环境条（上证/深证/创业板/科创50）。
 *
 * 响应是 GBK 编码、每行一只票，字段用 `~` 分隔。
 */

import { mapLimit } from './http.mjs';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  Referer: 'https://finance.qq.com/',
};

const KLINE_URL = (symbol, limit) => 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get'
  + `?param=${symbol},day,,,${limit},qfq`;

export const INDEX_CODES = [
  { code: 'sh000001', label: '上证' },
  { code: 'sz399001', label: '深证' },
  { code: 'sz399006', label: '创业板' },
  { code: 'sh000688', label: '科创50' },
];

export function tencentCode(code) {
  if (/^(sh|sz|bj)\d{6}$/.test(code)) return code;
  return `${code.startsWith('6') ? 'sh' : 'sz'}${code}`;
}

function decode(buffer) {
  try {
    return new TextDecoder('gbk').decode(buffer);
  } catch {
    return new TextDecoder('utf-8').decode(buffer);
  }
}

function parseLines(text) {
  const rows = [];
  for (const rawLine of String(text ?? '').split('\n')) {
    const line = rawLine.trim().replace(/;$/, '');
    const match = /^v_([a-z]{2}\d{6})="(.*)"$/.exec(line);
    if (!match) continue;

    const symbol = match[1];
    const fields = match[2].split('~');
    if (fields.length < 40) continue;

    const price = Number(fields[3]) || 0;
    const preClose = Number(fields[4]) || 0;
    const pct = Number(fields[32]);
    const amountWan = Number(fields[37]) || 0;
    const marketCapYi = Number(fields[44]) || 0;
    // 腾讯字段 6 是成交量（手），统一换算成股以和新浪 / 日线对齐。
    const volume = (Number(fields[6]) || 0) * 100;

    rows.push({
      symbol,
      code: symbol.slice(2),
      name: fields[1],
      price,
      preClose,
      open: Number(fields[5]) || 0,
      high: Number(fields[33]) || 0,
      low: Number(fields[34]) || 0,
      pctChg: Number.isFinite(pct) ? pct : (preClose > 0 ? (price / preClose - 1) * 100 : 0),
      volume,
      amount: amountWan * 10000,
      // 腾讯的换手率单位就是百分数。
      turnover: Number(fields[38]) || 0,
      // 流通市值单位是亿元。
      marketCap: marketCapYi * 1e8,
      time: fields[30],
      date: /^\d{8}/.test(fields[30] ?? '')
        ? `${fields[30].slice(0, 4)}-${fields[30].slice(4, 6)}-${fields[30].slice(6, 8)}`
        : '',
    });
  }
  return rows;
}

/** 按 6 位代码索引（只用于个股，指数请用 fetchIndices）。 */
export function parseQuotes(text) {
  const map = new Map();
  for (const quote of parseLines(text)) map.set(quote.code, quote);
  return map;
}

function chunk(items, size) {
  const out = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

export async function fetchQuotes(codes, { fetchImpl = globalThis.fetch, batchSize = 60, concurrency = 6 } = {}) {
  const batches = chunk([...new Set(codes)], batchSize);
  if (batches.length === 0) return new Map();

  const parts = await mapLimit(batches, concurrency, async (batch) => {
    const url = `https://qt.gtimg.cn/q=${batch.map(tencentCode).join(',')}`;
    const response = await fetchImpl(url, { headers: HEADERS });
    if (!response.ok) throw new Error(`腾讯行情 HTTP ${response.status}`);
    return parseLines(decode(await response.arrayBuffer()));
  });

  const map = new Map();
  for (const rows of parts) for (const row of rows) map.set(row.code, row);
  return map;
}

/** @returns {Promise<Array<{code: string, label: string, name: string, price: number, pctChg: number}>>} */
export async function fetchIndices({ fetchImpl = globalThis.fetch, codes = INDEX_CODES } = {}) {
  const url = `https://qt.gtimg.cn/q=${codes.map((item) => item.code).join(',')}`;
  const response = await fetchImpl(url, { headers: HEADERS });
  if (!response.ok) throw new Error(`指数行情 HTTP ${response.status}`);

  const bySymbol = new Map(parseLines(decode(await response.arrayBuffer())).map((row) => [row.symbol, row]));
  return codes
    .map((item) => {
      const row = bySymbol.get(item.code);
      if (!row) return null;
      return { code: item.code, label: item.label, name: row.name, price: row.price, pctChg: row.pctChg, date: row.date };
    })
    .filter(Boolean);
}

/**
 * 腾讯前复权日 K（一次一只，最多几百根）。
 * 返回的字段对齐 AShareHub 的日线：pct / preClose 由前一日收盘推出来，amount 缺省。
 */
export async function fetchDailyKline(code, { limit = 300, fetchImpl = globalThis.fetch } = {}) {
  const symbol = tencentCode(code);
  const response = await fetchImpl(KLINE_URL(symbol, limit), { headers: HEADERS });
  if (!response.ok) throw new Error(`腾讯日 K HTTP ${response.status}`);

  const json = await response.json();
  const data = json?.data?.[symbol];
  const rows = data?.qfqday ?? data?.day;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(`腾讯日 K 无数据 ${code}`);

  const bars = [];
  let preClose = null;
  for (const row of rows) {
    const [date, open, close, high, low, volume] = row;
    const closeNum = Number(close);
    const pct = preClose && preClose > 0 ? (closeNum / preClose - 1) * 100 : 0;
    bars.push({
      date,
      open: Number(open),
      close: closeNum,
      high: Number(high),
      low: Number(low),
      preClose: preClose ?? Number(open),
      pct,
      vol: Number(volume) * 100,
      amount: 0,
      turnover: 0,
    });
    preClose = closeNum;
  }
  return bars;
}
