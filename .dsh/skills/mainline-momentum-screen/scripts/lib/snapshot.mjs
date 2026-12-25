/**
 * 全市场快照（新浪分页接口）。
 *
 * 为什么不用东财 clist：该接口在本机被拒连/限频；新浪稳定，字段也够用
 * （现价、昨收、开高低、成交量、成交额、换手、流通市值、名称）。
 */

import { getJson, mapLimit } from './http.mjs';

const PAGE_URL = (page) => 'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php'
  + `/Market_Center.getHQNodeData?page=${page}&num=100&sort=symbol&asc=1&node=hs_a`;

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
  Referer: 'https://finance.sina.com.cn/',
};

const MAX_PAGES = 80;

function toQuotes(data) {
  if (!Array.isArray(data)) return [];
  return data.map((row) => ({
    code: row.code,
    name: row.name,
    price: Number(row.trade),
    preClose: Number(row.settlement),
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    pctChg: Number(row.changepercent),
    // 新浪成交量单位是股，用于盘中量比。
    volume: Number(row.volume) || 0,
    amount: Number(row.amount),
    turnover: Number(row.turnoverratio),
    // 新浪 nmc / mktcap 单位是万元，统一换成元。
    marketCap: Number(row.nmc) * 10000,
  }));
}

/** @param {string} text 原始响应文本 */
export function parsePage(text) {
  if (!text || text.trim() === 'null') return [];
  return toQuotes(JSON.parse(text));
}

/**
 * @param {object} [opts]
 * @returns {Promise<Map<string, object>>}
 */
export async function fetchSnapshot({ fetchImpl, concurrency = 4 } = {}) {
  const quotes = new Map();
  let failedPages = 0;
  let page = 1;

  while (page <= MAX_PAGES) {
    const pages = [];
    for (let i = 0; i < concurrency && page + i <= MAX_PAGES; i += 1) pages.push(page + i);

    const batch = await mapLimit(pages, concurrency, async (p) => {
      try {
        return await getJson(PAGE_URL(p), { fetchImpl, headers: HEADERS, retries: 2 });
      } catch {
        failedPages += 1;
        return null;
      }
    });

    let added = 0;
    for (const data of batch) {
      for (const quote of toQuotes(data)) {
        quotes.set(quote.code, quote);
        added += 1;
      }
    }

    if (added === 0) break;
    page += pages.length;
  }

  return { quotes, failedPages };
}

export function inUniverse(quote, config) {
  if (!quote || !quote.code) return false;
  if (!config.universe.prefixes.some((prefix) => quote.code.startsWith(prefix))) return false;
  if (config.universe.excludeNameRe.test(quote.name ?? '')) return false;
  if (!(quote.price > 0) || !(quote.amount > 0)) return false;
  return true;
}
