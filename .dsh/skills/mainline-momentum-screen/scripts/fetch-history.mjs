#!/usr/bin/env node
/**
 * 一次性把全市场历史日 K 拉到本地，供回归验证用（不消耗 AShareHub 额度）。
 *
 *   node scripts/fetch-history.mjs --limit 300
 *
 * 每只票一个文件：data/history/<code>.json。已存在且足够新就跳过，所以中断后重跑能续。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { loadConfig } from './lib/config.mjs';
import { fetchDailyKline } from './lib/tencent.mjs';
import { fetchStocks, loadApiKey } from './lib/ashare.mjs';
import { mapLimit } from './lib/http.mjs';

function parseArgs(argv) {
  const opts = { limit: 300, concurrency: 10, minBars: 250, force: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--limit') { opts.limit = Number(argv[index + 1]); index += 1; }
    else if (arg === '--concurrency') { opts.concurrency = Number(argv[index + 1]); index += 1; }
    else if (arg === '--force') { opts.force = true; }
    else if (arg === '--min-bars') { opts.minBars = Number(argv[index + 1]); index += 1; }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cwd = process.cwd();
  const dataDir = join(cwd, 'data');
  const histDir = join(dataDir, 'history');
  mkdirSync(histDir, { recursive: true });

  const config = loadConfig();
  const apiKey = loadApiKey({ cwd });
  const rows = apiKey ? await fetchStocks({ dataDir, apiKey }) : [];

  let codes = rows
    .filter((row) => {
      if (row.list_status !== 'L' || row.exchange === 'BSE') return false;
      const code = String(row.symbol).slice(0, 6);
      if (!config.universe.prefixes.some((prefix) => code.startsWith(prefix))) return false;
      return !/ST|退/.test(row.name ?? '');
    })
    .map((row) => String(row.symbol).slice(0, 6));

  if (codes.length === 0) {
    // 没有 key 时退回「快照里出现过的代码」。
    const snapshot = JSON.parse(readFileSync(join(dataDir, 'universe.json'), 'utf8'));
    codes = snapshot.codes ?? [];
  }
  console.log(`股票池 ${codes.length} 只，目标 ${opts.limit} 根日 K`);

  let done = 0;
  let skipped = 0;
  const failed = [];

  await mapLimit(codes, opts.concurrency, async (code) => {
    const file = join(histDir, `${code}.json`);
    if (!opts.force && existsSync(file)) {
      try {
        const cached = JSON.parse(readFileSync(file, 'utf8'));
        if (cached.bars?.length >= opts.minBars) { skipped += 1; return; }
      } catch { /* 坏文件重拉 */ }
    }

    try {
      const bars = await fetchDailyKline(code, { limit: opts.limit });
      writeFileSync(file, JSON.stringify({ fetchedAt: new Date().toISOString(), bars }));
      done += 1;
      if (done % 200 === 0) console.log(`  已拉 ${done}（跳过 ${skipped}，失败 ${failed.length}）`);
    } catch (error) {
      failed.push({ code, error: error.message });
    }
  });

  console.log(`完成：新拉 ${done}，跳过 ${skipped}，失败 ${failed.length}`);
  if (failed.length) {
    console.log(`失败示例：${failed.slice(0, 5).map((item) => `${item.code}:${item.error}`).join(' | ')}`);
    process.exitCode = failed.length > codes.length * 0.2 ? 1 : 0;
  }
}

main().catch((error) => {
  console.error(`失败：${error.message}`);
  process.exit(1);
});
