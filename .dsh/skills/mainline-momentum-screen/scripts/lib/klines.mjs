/**
 * 东财日 K（前复权）+ 本地缓存。
 *
 * 缓存是盘中刷新的前提：一轮 5 分钟只该拉快照，日 K 必须命中缓存。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { getJson } from './http.mjs';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  Referer: 'https://quote.eastmoney.com/',
};

const KLINE_URL = (secid, limit) => 'https://push2his.eastmoney.com/api/qt/stock/kline/get'
  + `?secid=${secid}&klt=101&fqt=1&lmt=${limit}&end=20500101`
  + '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61';

export function secid(code) {
  // 已经带市场前缀的原样返回（指数要显式写 1.000001，避免和深市平安银行混淆）。
  if (code.includes('.')) return code;
  return code.startsWith('6') ? `1.${code}` : `0.${code}`;
}

function parseLine(line) {
  const [date, open, close, high, low, volume, amount, , pct, , turnover] = line.split(',');
  return {
    date,
    open: Number(open),
    close: Number(close),
    high: Number(high),
    low: Number(low),
    // 东财 volume 单位是手；vol 统一换算成股，和 AShareHub / 腾讯历史对齐。
    volume: Number(volume),
    vol: (Number(volume) || 0) * 100,
    amount: Number(amount),
    pct: Number(pct),
    turnover: Number(turnover),
  };
}

/**
 * @returns {Promise<{dktotal: number, bars: object[]}>}
 */
export async function fetchBars(code, { fetchImpl, limit = 40 } = {}) {
  const json = await getJson(KLINE_URL(secid(code), limit), { fetchImpl, headers: HEADERS });
  const data = json?.data;
  if (!data || !Array.isArray(data.klines)) throw new Error(`拉不到 ${code} 的日 K`);

  return {
    dktotal: Number(data.dktotal) || data.klines.length,
    bars: data.klines.map(parseLine),
  };
}

/**
 * 新鲜度：缓存里最后一根 K 线的日期 >= needThrough 就不再请求。
 */
export async function loadBars(code, { asOf, needThrough, cacheDir, fetchImpl, limit = 40, expectedLastClose }) {
  const file = join(cacheDir, `${code}.json`);
  let cached = null;

  if (existsSync(file)) {
    try {
      cached = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      cached = null;
    }
  }

  if (cached?.bars?.length) {
    // 旧缓存只有 volume（手），读取时补齐 vol（股），保证量比在新旧缓存上口径一致。
    cached = {
      ...cached,
      bars: cached.bars.map((bar) => (
        bar.vol == null && bar.volume != null ? { ...bar, vol: (Number(bar.volume) || 0) * 100 } : bar
      )),
    };
    // 自愈：盘中拉到的当日 K 还没收盘，缓存里不该留，否则第二天会被当成收盘价。
    const trimmed = cached.bars.filter((bar) => bar.date <= needThrough);
    if (trimmed.length !== cached.bars.length) {
      cached = {
        ...cached,
        lastBarDate: trimmed.at(-1)?.date ?? '',
        bars: trimmed,
      };
      writeFileSync(file, JSON.stringify(cached));
    }
    // 除权除息日：交易所的昨收已经换到新基准，缓存里还是旧基准的收盘价。
    // 两者对不上就说明复权基准变了，必须重拉（fqt=1 会把历史价一起重算）。
    const basisChanged = Number.isFinite(expectedLastClose)
      && Math.abs(cached.bars.at(-1).close - expectedLastClose) > 0.01;

    if (!basisChanged && cached.lastBarDate >= needThrough) {
      return { dktotal: cached.dktotal, bars: cached.bars };
    }
  }

  const fresh = await fetchBars(code, { fetchImpl, limit });
  const bars = fresh.bars.filter((bar) => bar.date <= needThrough);

  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(file, JSON.stringify({
    asOf,
    lastBarDate: bars.at(-1)?.date ?? '',
    dktotal: fresh.dktotal,
    bars,
  }));

  return { dktotal: fresh.dktotal, bars };
}

/**
 * 精确取某日的 K 线；该日停牌就向前找，但超过窗口（约 5 个交易日）就算拿不到。
 */
export function getBarWithFallback(bars, date, maxCalendarDays = 10) {
  if (!Array.isArray(bars) || bars.length === 0) return null;

  const exact = bars.find((bar) => bar.date === date);
  if (exact) return exact;

  const previous = bars.filter((bar) => bar.date < date).at(-1);
  if (!previous) return null;

  const gapDays = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${previous.date}T00:00:00Z`)) / 86400000;
  return gapDays <= maxCalendarDays ? previous : null;
}
