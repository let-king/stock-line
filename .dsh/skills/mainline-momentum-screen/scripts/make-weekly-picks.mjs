#!/usr/bin/env node
/**
 * 每周 1–2 只的精选：在「周度确认启动」的基础上，只保留
 *   收盘创 60 日新高 + 信号周换手 ≤45%
 * 的票，每周按换手从低到高取前 1–2 只，趋势出场。
 *
 *   node scripts/make-weekly-picks.mjs
 *   → out/weekly-picks/index.html + picks.csv
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const cwd = process.cwd();
let outDir = join(cwd, 'out/weekly-picks');
const opts = {
  entryMin: 5, entryShadow: 1, maxTurnover: 45, maxWeekGain: 999,
  perWeek: 2, secondMaxTurnover: 30, trail: 10, maxHold: 60, downStop: 2, maxMcap: 200, minPrice: 4, maxPrice: 80,
  tp: null, tpPart: 0.5,
};

// 参数：--tp 15 表示 +15% 卖一半；--out 目录 可指定输出
const argv = process.argv.slice(2);
const argOf = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
if (argOf('--tp')) opts.tp = Number(argOf('--tp'));
if (argOf('--out')) outDir = join(cwd, argOf('--out'));

const fund = new Map(JSON.parse(readFileSync(join(cwd, 'data/ashare/fundamentals/20261209.json'), 'utf8')).map((f) => [f.code, f]));
const stocks = JSON.parse(readFileSync(join(cwd, 'data/ashare/meta/stocks.json'), 'utf8')).rows;

const universe = [];
for (const s of stocks) {
  const code = String(s.symbol).slice(0, 6);
  if (s.list_status !== 'L' || s.exchange === 'BSE') continue;
  if (!/^(600|601|603|605|000|001|002|003)/.test(code)) continue;
  if (/ST|退/.test(s.name ?? '')) continue;
  universe.push({ code, name: s.name });
}

function barsOf(code) {
  const file = join(cwd, 'data/history', `${code}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).bars : null;
}

const weekStart = (d) => {
  const x = new Date(`${d}T00:00:00Z`);
  return new Date(x.getTime() - ((x.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
};

// 全局交易日
const allDates = new Set();
for (const { code } of universe.slice(0, 400)) {
  for (const b of barsOf(code) ?? []) allDates.add(b.date);
}
const tradingDates = [...allDates].sort();

// 周末（每个自然周的最后一个交易日）
const weekEnds = [];
let cursor = '';
for (const d of tradingDates) {
  const w = weekStart(d);
  if (w !== cursor) { weekEnds.push(d); cursor = w; } else weekEnds[weekEnds.length - 1] = d;
}

const candidates = [];
for (const { code, name } of universe) {
  const f = fund.get(code);
  if (!f) continue;
  const bars = barsOf(code);
  if (!bars || bars.length < 80) continue;

  const index = new Map(bars.map((b, i) => [b.date, i]));
  const refClose = bars.find((b) => b.date === '2026-12-09')?.close ?? bars.at(-1).close;
  const floatShares = f.marketCap / refClose;

  for (const wEnd of weekEnds) {
    const wi = index.get(wEnd);
    if (wi === undefined || wi < 30) continue;
    const d1 = bars[wi + 1];
    if (!d1) continue;
    const d1i = wi + 1;

    // 买入日确认：涨 >5% 且收盘贴高
    if (d1.pct <= opts.entryMin) continue;
    if ((d1.high - d1.close) / d1.close >= opts.entryShadow) continue;
    if (d1.close <= opts.minPrice || d1.close > opts.maxPrice) continue;

    const mcap = (floatShares * d1.close) / 1e8;
    if (mcap >= opts.maxMcap) continue;

    // 周度启动：本周涨幅 ≥15%（3%×5），且上周涨幅 >0
    const prevWeekEnd = weekEnds[weekEnds.indexOf(wEnd) - 1];
    const prev2End = weekEnds[weekEnds.indexOf(wEnd) - 2];
    if (!prevWeekEnd || !prev2End) continue;
    const ci = index.get(wEnd), pi = index.get(prevWeekEnd), ppi = index.get(prev2End);
    if (ci === undefined || pi === undefined || ppi === undefined) continue;
    const weekRet = (bars[ci].close / bars[pi].close - 1) * 100;
    const prevRet = (bars[pi].close / bars[ppi].close - 1) * 100;
    if (prevRet <= 0 || weekRet < 15) continue;

    // 60 日新高
    const hi60 = Math.max(...bars.slice(Math.max(0, d1i - 59), d1i + 1).map((b) => b.high));
    if (d1.close < hi60 * 0.999) continue;

    // 信号周换手
    const week = bars.slice(Math.max(0, wi - 4), wi + 1);
    const turnover = (week.reduce((s, b) => s + b.vol, 0) / floatShares) * 100;
    if (turnover > opts.maxTurnover) continue;

    candidates.push({ code, name, signal: wEnd, entry: d1.date, d1i, buy: d1.close, turnover, mcap, bars, week1: prevRet, week2: weekRet });
  }
}

// 按周分组，每周按换手从低到高取前 N 只
const byWeek = new Map();
for (const c of candidates) {
  const w = weekStart(c.entry);
  if (!byWeek.has(w)) byWeek.set(w, []);
  byWeek.get(w).push(c);
}
const picks = [];
for (const [, list] of [...byWeek.entries()].sort()) {
  list.sort((a, b) => a.turnover - b.turnover);
  picks.push(list[0]);                                   // 每周第一只
  if (opts.perWeek > 1 && list[1] && list[1].turnover <= opts.secondMaxTurnover) {
    picks.push(list[1]);                                 // 第二只必须明显更优（换手更低）
  }
}
picks.sort((a, b) => a.entry.localeCompare(b.entry));

// 出场：回撤 10% 收盘确认 / 连跌 2 天 / 最长 60 日
const trades = [];
for (const p of picks) {
  const { bars, d1i, buy } = p;
  let peak = buy, peakDate = bars[d1i].date, down = 0, exitIdx = null, reason = '到期', partial = 0;
  for (let k = 1; k <= opts.maxHold; k += 1) {
    const b = bars[d1i + k];
    if (!b) break;
    if (b.high > peak) { peak = b.high; peakDate = b.date; }
    down = b.close < b.preClose ? down + 1 : 0;
    if (opts.tp && partial === 0 && b.high >= buy * (1 + opts.tp / 100)) partial = opts.tpPart;
    if (b.close <= peak * (1 - opts.trail / 100)) { exitIdx = d1i + k; reason = partial ? '回撤（半仓）' : '回撤'; break; }
    if (down >= opts.downStop) { exitIdx = d1i + k; reason = partial ? '连跌（半仓）' : '连跌'; break; }
    if (k === opts.maxHold) { exitIdx = d1i + k; reason = '到期'; break; }
  }
  if (exitIdx === null) continue;

  const exitBar = bars[exitIdx];
  const window = bars.slice(Math.max(0, d1i - 8), Math.min(bars.length, exitIdx + 8));
  trades.push({
    signal: p.signal, channel: '-', code: p.code, name: p.name,
    week1: +p.week1.toFixed(2), week2: +p.week2.toFixed(2),
    entry: p.entry, buy: +buy.toFixed(2),
    exit: exitBar.date, sell: +exitBar.close.toFixed(2),
    ret: +(partial
      ? (partial * opts.tp + (1 - partial) * ((exitBar.close / buy) - 1) * 100)
      : (exitBar.close / buy - 1) * 100).toFixed(2),
    peak: +peak.toFixed(2), peakDate,
    mfe: +(((peak / buy) - 1) * 100).toFixed(2),
    gaved: +(((peak - exitBar.close) / peak) * 100).toFixed(2),
    days: exitIdx - d1i, reason,
    turnover: +p.turnover.toFixed(0), mcap: +p.mcap.toFixed(0),
    bars: window.map((b) => [b.date, +b.open.toFixed(2), +b.high.toFixed(2), +b.low.toFixed(2), +b.close.toFixed(2), Math.round(b.vol / 100)]),
  });
}

// 统计
const rets = trades.map((t) => t.ret);
const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
let streak = 0, maxStreak = 0, run = 0, worst = 0;
for (const v of rets) { streak = v <= 0 ? streak + 1 : 0; maxStreak = Math.max(maxStreak, streak); run = Math.min(0, run + v); worst = Math.min(worst, run); }

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'picks.csv'),
  `\ufeff信号周,买入日,代码,名称,买入价,卖出日,卖出价,收益%,最高%,回吐%,持有天,出场,换手%,市值亿\n`
  + trades.map((t) => [t.signal, t.entry, t.code, t.name, t.buy, t.exit, t.sell, t.ret, t.mfe, t.gaved, t.days, t.reason, t.turnover, t.mcap].join(',')).join('\n') + '\n');

const template = readFileSync(new URL('./viz/strategy.html', import.meta.url), 'utf8');
const payload = { opts: { ...opts, label: `每周 1 只（第二只换手≤${opts.secondMaxTurnover}%）· 新高 + 换手≤${opts.maxTurnover}% · 回撤 ${opts.trail}%` + (opts.tp ? ` · +${opts.tp}% 卖一半` : '') }, trades };
writeFileSync(join(outDir, 'index.html'), template.replace('/*__DATA__*/null', JSON.stringify(payload)));

console.log(`候选 ${candidates.length} 个 → 入选 ${trades.length} 笔（${(new Set(trades.map((t) => weekStart(t.entry))).size)} 周）`);
console.log(`平均 ${avg(rets).toFixed(2)}%  胜率 ${(rets.filter((v) => v > 0).length / rets.length * 100).toFixed(0)}%  ≥50% ${rets.filter((v) => v >= 50).length} 笔  最大连亏 ${maxStreak}  最差连续 ${worst.toFixed(0)}pp`);
console.log(`输出：${join(outDir, 'index.html')}`);
