#!/usr/bin/env node
/**
 * 交易回放：把回测里的每一笔交易连同它的行情窗口，生成一个可以点的单页界面。
 *
 *   node scripts/make-viz.mjs
 *   → out/trades/index.html（双击打开，无外部依赖）
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const cwd = process.cwd();
const csvPath = process.argv[2] ?? join(cwd, 'out/backtest/20251215_20261210.csv');
const outFile = process.argv[3] ?? join(cwd, 'out/trades/index.html');

const lines = readFileSync(csvPath, 'utf8').replace(/^\ufeff/, '').trim().split('\n');
const header = lines[0].split(',');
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
  const [signal, channel, code, name, week1, week2, downDays, limitDowns, entry, buy, exit, sell, ret, maxGain, maxDrawdown, blocked] = row;
  const bars = barsOf(code);
  const i = bars.findIndex((b) => b.date === signal);
  if (i < 0) continue;

  const window = bars.slice(Math.max(0, i - 20), Math.min(bars.length, i + 45));
  trades.push({
    signal,
    channel,
    code,
    name,
    week1: +week1,
    week2: +week2,
    downDays: +downDays,
    limitDowns: +limitDowns,
    entry,
    buy: +buy,
    exit,
    sell: +sell,
    ret: +ret,
    maxGain: +maxGain,
    maxDrawdown: +maxDrawdown,
    blocked: blocked === 'true',
    bars: window.map((b) => [b.date, +b.open.toFixed(2), +b.high.toFixed(2), +b.low.toFixed(2), +b.close.toFixed(2), Math.round(b.vol / 100)]),
  });
}

const payload = {
  range: [trades[0]?.signal ?? '', trades.at(-1)?.signal ?? ''],
  fields: ['date', 'open', 'high', 'low', 'close', 'vol'],
  trades,
};

const template = readFileSync(new URL('./viz/template.html', import.meta.url), 'utf8');
const html = template.replace('/*__DATA__*/null', JSON.stringify(payload));

mkdirSync(join(outFile, '..'), { recursive: true });
writeFileSync(outFile, html);

const mb = (Buffer.byteLength(html) / 1024 / 1024).toFixed(1);
console.log(`交易 ${trades.length} 笔 → ${outFile}（${mb} MB）`);
console.log(`列：${header.slice(0, 4).join(', ')} … 共 ${header.length} 列`);
