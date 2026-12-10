/**
 * 板块归属：只用于展示，不参与筛选（用户明确选择「主线」只看个股 K 线纪律）。
 */

import { getJson } from './http.mjs';
import { secid } from './klines.mjs';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  Referer: 'https://quote.eastmoney.com/',
};

/** 地域、指数成分、交易属性这类板块对判断主线没有意义，展示时剔掉。 */
const BLOCKLIST = /股通|MSCI|富时|标准普尔|融资融券|转融券|预盈|预亏|破净|百元|次新|板块$|B股|转债|回购|股权激励|AH股|GDR|基金重仓|机构重仓|QFII|社保|券商|参股|独角兽|昨日|今日|高送转|分红|送转|摘帽|壳资源|注册制|创业板|科创板|北交所|同花顺|东方财富/i;

export function pickMainBoards(names, max = 3) {
  const picked = [];
  for (const name of names ?? []) {
    if (!name || BLOCKLIST.test(name)) continue;
    if (picked.includes(name)) continue;
    picked.push(name);
    if (picked.length >= max) break;
  }
  return picked;
}

/** 拉不到板块不算失败：返回空数组，榜单照常出。 */
export async function fetchBoards(code, { fetchImpl } = {}) {
  const url = 'https://push2.eastmoney.com/api/qt/slist/get'
    + `?spt=3&secid=${secid(code)}&fields=f12,f14,f3&pn=1&pz=60&po=1&np=1`;

  try {
    const json = await getJson(url, { fetchImpl, headers: HEADERS, retries: 1 });
    return (json?.data?.diff ?? []).map((row) => row.f14);
  } catch {
    return [];
  }
}
