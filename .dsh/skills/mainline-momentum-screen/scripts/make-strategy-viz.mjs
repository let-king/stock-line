#!/usr/bin/env node
/**
 * 策略回放：只保留「涨幅>5% 且收盘贴高」的入场，按回撤/连跌出场，
 * 生成一个可点的页面，用来检查策略的问题。
 *
 *   node scripts/make-strategy-viz.mjs
 *   → out/strategy/index.html
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const cwd = process.cwd();
const csvPath = process.argv[2] ?? join(cwd, 'out/backtest/20251215_20261210.csv');
const outFile = process.argv[3] ?? join(cwd, 'out/strategy/index.html');

// 回撤用「收盘确认」：盘中破了不算，收盘价落到线下方才卖（盘中假跌破太多）
const opts = { entryMin: 5, entryShadow: 1, trail: 10, maxHold: 60, downStop: 2 };

const lines = readFileSync(csvPath, 'utf8').replace(/^\ufeff/, '').trim().split('\n');
const rows = lines.slice(1).map((line) => line.split(','));

const cache = new Map();
function barsOf(code) {
  if (!cache.has(code)) {
    const file = join(cwd, 'data/history', `${code}.json`);
    cache.set(code, existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).bars : []);
  }
  return cache.get(code);
}

const trades = [];
for (const row of rows) {
  const [signal, channel, code, name, week1, week2, , , entry, , , , , , , blocked] = row;
  if (blocked === 'true') continue;

  const bars = barsOf(code);
  const i = bars.findIndex((b) => b.date === entry);
  if (i < 1) continue;

  const d1 = bars[i];
  const upperShadow = ((d1.high - d1.close) / d1.close) * 100;
  if (d1.pct <= opts.entryMin) continue;
  if (upperShadow >= opts.entryShadow) continue;

  const buy = d1.close;
  let peak = buy;
  let peakDate = d1.date;
  let down = 0;
  let exitIdx = null;
  let reason = '到期';

  for (let k = 1; k <= opts.maxHold; k += 1) {
    const b = bars[i + k];
    if (!b) break;
    if (b.high > peak) { peak = b.high; peakDate = b.date; }
    down = b.close < b.preClose ? down + 1 : 0;

    if (b.close <= peak * (1 - opts.trail / 100)) { exitIdx = i + k; reason = '回撤'; break; }
    if (down >= opts.downStop) { exitIdx = i + k; reason = '连跌'; break; }
    if (k === opts.maxHold) { exitIdx = i + k; reason = '到期'; break; }
  }
  if (exitIdx === null) continue;

  const window = bars.slice(Math.max(0, i - 8), Math.min(bars.length, exitIdx + 8));
  trades.push({
    signal,
    channel,
    code,
    name,
    week1: +week1,
    week2: +week2,
    entry: d1.date,
    buy: +buy.toFixed(2),
    exit: bars[exitIdx].date,
    sell: +bars[exitIdx].close.toFixed(2),
    ret: +(((bars[exitIdx].close / buy) - 1) * 100).toFixed(2),
    peak: +peak.toFixed(2),
    peakDate,
    mfe: +(((peak / buy) - 1) * 100).toFixed(2),
    gaved: +((((peak - bars[exitIdx].close) / peak) * 100)).toFixed(2),
    days: exitIdx - i,
    reason,
    bars: window.map((b) => [b.date, +b.open.toFixed(2), +b.high.toFixed(2), +b.low.toFixed(2), +b.close.toFixed(2), Math.round(b.vol / 100)]),
  });
}

const payload = { opts, trades };
const template = readFileSync(new URL('./viz/strategy.html', import.meta.url), 'utf8');
mkdirSync(join(outFile, '..'), { recursive: true });
writeFileSync(outFile, template.replace('/*__DATA__*/null', JSON.stringify(payload)));
console.log(`策略交易 ${trades.length} 笔 → ${outFile}（${(Buffer.byteLength(readFileSync(outFile)) / 1024 / 1024).toFixed(1)} MB）`);
