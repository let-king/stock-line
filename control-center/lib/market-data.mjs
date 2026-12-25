/**
 * 行情适配层。
 *
 * 优先使用用户主动刷新的腾讯实时快照；没有快照时回退到本机 data/history 日线缓存。
 * 每一份价格都带 asOf / source / isStale，界面不把旧收盘价伪装成实时价。
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { fetchSnapshot } from '../../.dsh/skills/mainline-momentum-screen/scripts/lib/snapshot.mjs';
import { fetchDailyKline, fetchIndices, fetchQuotes } from '../../.dsh/skills/mainline-momentum-screen/scripts/lib/tencent.mjs';
import { mapLimit } from '../../.dsh/skills/mainline-momentum-screen/scripts/lib/http.mjs';
import { datePart, daysBetween, shanghaiDate, shanghaiDateTime } from './helpers.mjs';

function formatTencentTime(raw, fallbackDate = '') {
  const text = String(raw ?? '').trim();
  if (/^\d{14}$/.test(text)) {
    return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)} ${text.slice(8, 10)}:${text.slice(10, 12)}:${text.slice(12, 14)}`;
  }
  if (/^\d{8}$/.test(text)) return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)} 15:00:00`;
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.length <= 10 ? `${text} 15:00:00` : text;
  return fallbackDate ? `${fallbackDate} 15:00:00` : shanghaiDateTime();
}

function isRealtimeQuote(source, asOf) {
  if (source !== 'live' && source !== 'screen') return false;
  const match = /[ T](\d{2}):(\d{2})/.exec(String(asOf ?? ''));
  if (!match) return false;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 9 * 60 + 25 && minutes < 15 * 60;
}

export function createMarketData({ root, dataDir = join(root, 'data') }) {
  const historyCache = new Map();

  function historyFile(code) {
    return join(dataDir, 'history', `${code}.json`);
  }

  function getBars(code) {
    if (!/^\d{6}$/.test(String(code))) return [];
    const file = historyFile(code);
    if (!existsSync(file)) return [];
    try {
      const stat = statSync(file);
      const cached = historyCache.get(code);
      if (cached && cached.mtimeMs === stat.mtimeMs) return cached.bars;
      const json = JSON.parse(readFileSync(file, 'utf8'));
      const bars = Array.isArray(json?.bars) ? json.bars : [];
      historyCache.set(code, { mtimeMs: stat.mtimeMs, bars });
      return bars;
    } catch {
      return [];
    }
  }

  function latestDataDate() {
    const samples = ['000001', '600000', '600519', '000858', '601318', '002594'];
    let max = '';
    for (const code of samples) {
      const bar = getBars(code).at(-1);
      if (bar?.date && bar.date > max) max = bar.date;
    }
    if (max) return max;
    const calendarCandidates = [];
    const today = shanghaiDate();
    for (const code of ['000001', '600000']) {
      for (const bar of getBars(code)) {
        if (bar.date <= today) calendarCandidates.push(bar.date);
      }
    }
    return calendarCandidates.at(-1) ?? today;
  }

  function resolvePrice(code, priceMarks = new Map()) {
    const bars = getBars(code);
    const lastBar = bars.at(-1) ?? null;
    const mark = priceMarks.get(code) ?? null;
    const today = shanghaiDate();
    let chosen = null;

    if (mark && Number(mark.price) > 0) {
      const markDate = datePart(mark.as_of);
      if (!lastBar || markDate >= lastBar.date) {
        chosen = {
          price: Number(mark.price),
          preClose: Number(mark.pre_close) || Number(lastBar?.preClose) || 0,
          high: Number(mark.high) || Number(lastBar?.high) || 0,
          low: Number(mark.low) || Number(lastBar?.low) || 0,
          pctChg: Number(mark.pct_chg) || 0,
          asOf: mark.as_of,
          source: mark.source || 'manual',
          isRealtime: isRealtimeQuote(mark.source, mark.as_of),
        };
      }
    }

    if (!chosen && lastBar) {
      chosen = {
        price: Number(lastBar.close) || 0,
        preClose: Number(lastBar.preClose) || 0,
        high: Number(lastBar.high) || 0,
        low: Number(lastBar.low) || 0,
        pctChg: Number(lastBar.pct) || 0,
        asOf: `${lastBar.date} 15:00:00`,
        source: 'history',
        isRealtime: false,
      };
    }

    if (!chosen) return null;
    return {
      ...chosen,
      isStale: daysBetween(chosen.asOf, today) > 4,
      spark: bars.slice(-36).map((bar) => Number(bar.close) || 0),
    };
  }

  async function refreshLiveQuotes(codes, { fetchImpl } = {}) {
    const unique = [...new Set((codes ?? []).filter((code) => /^\d{6}$/.test(code)))];
    const quoteMap = unique.length ? await fetchQuotes(unique, { fetchImpl }) : new Map();
    if (unique.length > 0 && quoteMap.size === 0) {
      throw new Error('腾讯行情未返回任何股票报价');
    }
    // 指数条只是环境参考，指数接口失败不应阻止个股行情保存。
    let indices = [];
    try {
      indices = await fetchIndices({ fetchImpl });
    } catch {}
    const now = shanghaiDateTime();
    const quotes = [];
    for (const [code, row] of quoteMap.entries()) {
      const asOf = formatTencentTime(row.time, row.date) || now;
      quotes.push({
        code,
        name: row.name || '',
        price: Number(row.price) || 0,
        pre_close: Number(row.preClose) || 0,
        high: Number(row.high) || 0,
        low: Number(row.low) || 0,
        pct_chg: Number(row.pctChg) || 0,
        source: 'live',
        as_of: asOf,
      });
    }
    return { quotes, indices, fetchedAt: now };
  }

  /** 只更新推荐/验证需要的近期日线，补齐本机 data/history 的最新几天。 */
  async function refreshRecentBars(codes, { limit = 20, fetchImpl, concurrency = 6 } = {}) {
    const unique = [...new Set((codes ?? []).filter((code) => /^\d{6}$/.test(String(code))).map(String))];
    if (!unique.length) return { updated: 0 };
    const results = await mapLimit(unique, Math.max(1, Math.min(12, concurrency)), async (code) => {
      try {
        return { code, bars: await fetchDailyKline(code, { limit, fetchImpl }) };
      } catch {
        return null;
      }
    });
    mkdirSync(join(dataDir, 'history'), { recursive: true });
    let updated = 0;
    for (const item of results.filter(Boolean)) {
      if (!item.bars?.length) continue;
      const file = historyFile(item.code);
      let existing = [];
      try {
        existing = JSON.parse(readFileSync(file, 'utf8')).bars ?? [];
      } catch {}
      const byDate = new Map(existing.map((bar) => [bar.date, bar]));
      for (const bar of item.bars) byDate.set(bar.date, bar);
      const bars = [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
      writeFileSync(file, JSON.stringify({ fetchedAt: new Date().toISOString(), bars }));
      historyCache.delete(item.code);
      updated += 1;
    }
    return { updated };
  }

  async function fetchMarketSnapshot({ fetchImpl, concurrency = 6 } = {}) {
    const result = await fetchSnapshot({ fetchImpl, concurrency });
    return { quotes: result.quotes, failedPages: result.failedPages };
  }

  return { getBars, latestDataDate, resolvePrice, refreshLiveQuotes, refreshRecentBars, fetchMarketSnapshot };
}
