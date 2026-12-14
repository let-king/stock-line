#!/usr/bin/env node
/**
 * 扫本周的票（v1 规则）。
 *
 *   node scripts/scan-week.mjs                 # 默认：上一个完整周出信号，今天确认
 *   node scripts/scan-week.mjs --entry 20261214
 *
 * 规则见 docs/versions/2026-12-14-v1-weekly-picks.md
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const cwd = process.cwd();
const argv = process.argv.slice(2);
const argOf = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };

const opts = {
  entry: argOf('--entry') ?? null,
  maxTurnover: 45,
  secondMaxTurnover: 30,
  maxMcap: 200,
  minPrice: 4,
  maxPrice: 80,
  entryMin: 5,
  entryShadow: 1,
  perWeek: 2,
};

const fund = new Map(JSON.parse(readFileSync(join(cwd, 'data/ashare/fundamentals/20261209.json'), 'utf8')).map((f) => [f.code, f]));
const stocks = JSON.parse(readFileSync(join(cwd, 'data/ashare/meta/stocks.json'), 'utf8')).rows;

const weekStart = (d) => {
  const x = new Date(`${d}T00:00:00Z`);
  return new Date(x.getTime() - ((x.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
};
const shift = (d, n) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);

// 全局交易日
const allDates = new Set();
const barsCache = new Map();
for (const s of stocks.slice(0, 600)) {
  const code = String(s.symbol).slice(0, 6);
  const f = join(cwd, 'data/history', `${code}.json`);
  if (!existsSync(f)) continue;
  const bars = JSON.parse(readFileSync(f, 'utf8')).bars;
  barsCache.set(code, bars);
  for (const b of bars) allDates.add(b.date);
}
const tradingDates = [...allDates].sort();
const entry = opts.entry
  ? `${opts.entry.slice(0, 4)}-${opts.entry.slice(4, 6)}-${opts.entry.slice(6, 8)}`
  : tradingDates.at(-1);

const thisWeekStart = weekStart(entry);
const lastWeekStart = shift(thisWeekStart, -7);
const prevWeekStart = shift(thisWeekStart, -14);
const weekEnd = tradingDates.filter((d) => d >= lastWeekStart && d < thisWeekStart).at(-1);
const prevWeekEnd = tradingDates.filter((d) => d >= prevWeekStart && d < lastWeekStart).at(-1);

console.log(`信号周 ${lastWeekStart} → ${weekEnd}　确认日 ${entry}\n`);

const rows = [];
for (const s of stocks) {
  const code = String(s.symbol).slice(0, 6);
  if (s.list_status !== 'L' || s.exchange === 'BSE') continue;
  if (!/^(600|601|603|605|000|001|002|003)/.test(code)) continue;
  if (/ST|退/.test(s.name ?? '')) continue;
  const f = fund.get(code);
  if (!f) continue;

  let bars = barsCache.get(code);
  if (!bars) {
    const p = join(cwd, 'data/history', `${code}.json`);
    if (!existsSync(p)) continue;
    bars = JSON.parse(readFileSync(p, 'utf8')).bars;
    barsCache.set(code, bars);
  }
  const idx = new Map(bars.map((b, i) => [b.date, i]));
  const ei = idx.get(entry);
  if (ei === undefined) continue;

  const we = idx.get(weekEnd);
  const pwe = idx.get(prevWeekEnd);
  if (we === undefined || pwe === undefined) continue;

  const weekRet = (bars[we].close / bars[pwe].close - 1) * 100;
  const prevWeekRet = (() => {
    const pp = tradingDates.filter((d) => d < prevWeekStart).at(-1);
    const ppi = idx.get(pp);
    return ppi === undefined ? NaN : (bars[pwe].close / bars[ppi].close - 1) * 100;
  })();
  if (!(prevWeekRet > 0) || weekRet < 15) continue;

  const d1 = bars[ei];
  if (d1.close <= opts.minPrice || d1.close > opts.maxPrice) continue;
  const refClose = bars[idx.get('2026-12-09')]?.close ?? bars.at(-1).close;
  const floatShares = f.marketCap / refClose;
  const mcap = (floatShares * d1.close) / 1e8;
  if (mcap >= opts.maxMcap) continue;

  const hi60 = Math.max(...bars.slice(Math.max(0, ei - 59), ei + 1).map((b) => b.high));
  const newHigh = d1.close >= hi60 * 0.999;
  const turnover = (bars.slice(Math.max(0, we - 4), we + 1).reduce((sum, b) => sum + b.vol, 0) / floatShares) * 100;
  const shadow = ((d1.high - d1.close) / d1.close) * 100;
  const confirmed = d1.pct > opts.entryMin && shadow < opts.entryShadow;

  if (!newHigh || turnover > opts.maxTurnover) continue;

  rows.push({ code, name: s.name, close: d1.close, pct: d1.pct, shadow, weekRet, prevWeekRet, turnover, mcap, confirmed, newHigh });
}

rows.sort((a, b) => a.turnover - b.turnover);
const confirmed = rows.filter((r) => r.confirmed);

console.log(`候选池（周启动 + 新高 + 换手≤${opts.maxTurnover}%）：${rows.length} 只`);
for (const r of rows.slice(0, 12)) {
  console.log(`  ${r.confirmed ? '✓' : ' '} ${r.name.padEnd(5)} ${r.code}  换手 ${r.turnover.toFixed(0).padStart(3)}%  周涨 ${r.weekRet.toFixed(0).padStart(3)}%  今日 ${r.pct >= 0 ? '+' : ''}${r.pct.toFixed(1)}%  收盘 ${r.close.toFixed(2)}  市值 ${r.mcap.toFixed(0)}亿`);
}
console.log(`\n今日确认（涨>${opts.entryMin}% 且贴高）：${confirmed.length} 只`);
for (const r of confirmed.slice(0, 6)) {
  console.log(`  ${r.name} ${r.code}  换手 ${r.turnover.toFixed(0)}%  今日 +${r.pct.toFixed(1)}%  收盘 ${r.close.toFixed(2)}`);
}
if (confirmed.length) {
  const top = confirmed.slice(0, 2).filter((r, i) => i === 0 || r.turnover <= opts.secondMaxTurnover);
  console.log('\n本周买入选：');
  top.forEach((r, i) => console.log(`  ${i + 1}. ${r.name} ${r.code}  换手 ${r.turnover.toFixed(0)}%  收盘 ${r.close.toFixed(2)}`));
} else {
  console.log('\n今天没有满足确认条件的票，本周不买（等下周）。');
}
