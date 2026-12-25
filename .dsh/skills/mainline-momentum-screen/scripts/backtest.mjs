#!/usr/bin/env node
/**
 * 回归验证：每周最后一个交易日收盘产生信号，下一交易日开盘买入，
 * 持有 N 个交易日后收盘卖出，按通道统计胜率与收益。
 *
 *   node scripts/backtest.mjs --months 2
 *   node scripts/backtest.mjs --since 20261001 --hold 5
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { loadConfig } from './lib/config.mjs';
import { weekStart } from './lib/calendar.mjs';
import { fetchDaily, fetchStocks, fetchTradeCalendar, loadApiKey, quotaUsed } from './lib/ashare.mjs';
import { computeMetrics } from './lib/metrics.mjs';
import { evaluateMetrics } from './lib/rules.mjs';
import { evaluateWeekRisk } from './lib/risk.mjs';
import { forwardStats, summarize } from './lib/backtest.mjs';

function shiftDays(dateStr, days) {
  return new Date(new Date(`${dateStr}T00:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10);
}

function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function compact(date) {
  return date.replaceAll('-', '');
}

function dailySize(store, date) {
  return date ? store.get(date)?.size ?? 0 : 0;
}

const CHANNEL_LABEL = { A: '首轮 A', A2: '加速 A2', B: '二波 B' };

function parseArgs(argv) {
  const opts = { months: 2, since: '', hold: 5, out: '', noRisk: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--months') { opts.months = Number(argv[index + 1]); index += 1; }
    else if (arg === '--since') { opts.since = argv[index + 1]; index += 1; }
    else if (arg === '--hold') { opts.hold = Number(argv[index + 1]); index += 1; }
    else if (arg === '--out') { opts.out = argv[index + 1]; index += 1; }
    else if (arg === '--no-risk') { opts.noRisk = true; }
    else if (arg === '--help') { console.log('用法: node scripts/backtest.mjs [--months 2] [--since 20261001] [--hold 5] [--out 目录] [--no-risk]'); process.exit(0); }
  }
  return opts;
}

function formatRow(label, stats) {
  return [
    label.padEnd(8),
    `信号 ${String(stats.count).padStart(4)}`,
    `买不进 ${String(stats.blocked).padStart(3)}`,
    `胜率 ${stats.winRate.toFixed(1).padStart(5)}%`,
    `平均 ${(stats.avg >= 0 ? '+' : '') + stats.avg.toFixed(2)}%`,
    `中位 ${(stats.median >= 0 ? '+' : '') + stats.median.toFixed(2)}%`,
    `最好 ${(stats.best >= 0 ? '+' : '') + stats.best.toFixed(1)}%`,
    `最差 ${stats.worst.toFixed(1)}%`,
    `均浮盈 ${stats.avgMaxGain.toFixed(1)}%`,
    `均回撤 ${stats.avgMaxDrawdown.toFixed(1)}%`,
  ].join('  ');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cwd = process.cwd();
  const dataDir = join(cwd, 'data');
  const outDir = resolve(opts.out || join(cwd, 'out', 'backtest'));
  const apiKey = loadApiKey({ cwd });
  if (!apiKey) throw new Error('没有 ASHAREHUB_API_KEY，先写进 .env.local');

  const config = loadConfig();
  const end = today();
  const since = opts.since ? `${opts.since.slice(0, 4)}-${opts.since.slice(4, 6)}-${opts.since.slice(6, 8)}` : shiftDays(end, -opts.months * 30);
  const fetchStart = shiftDays(since, -21);
  const fetchEnd = end;

  // 优先用本地历史库（东财免费源攒下来的），没有才走 AShareHub 按日拉。
  const historyDir = join(dataDir, 'history');
  const historyStore = new Map();
  if (existsSync(historyDir)) {
    for (const file of readdirSync(historyDir).filter((name) => /^\d{6}\.json$/.test(name))) {
      const code = file.slice(0, 6);
      let bars;
      try {
        bars = JSON.parse(readFileSync(join(historyDir, file), 'utf8')).bars ?? [];
      } catch {
        continue;
      }
      for (const bar of bars) {
        if (bar.date < fetchStart) continue;
        if (!historyStore.has(bar.date)) historyStore.set(bar.date, new Map());
        historyStore.get(bar.date).set(code, bar);
      }
    }
  }

  const historyDates = [...historyStore.keys()].sort();
  // 控制中心可能只给少数推荐票补了最新几天日线；这些日期不是全市场交易日，
  // 不能拿来判断历史库覆盖度，也不能混进回测日历。
  const completeHistoryDates = historyDates.filter((date) => dailySize(historyStore, date) >= 2000);
  const useHistory = completeHistoryDates.length >= 40;

  let tradingDates;
  let dailyByDate;
  if (useHistory) {
    tradingDates = completeHistoryDates.filter((date) => date >= fetchStart && date <= fetchEnd);
    dailyByDate = historyStore;
    console.error(`使用本地历史库：${tradingDates.length} 个交易日（${tradingDates[0]} → ${tradingDates.at(-1)}）`);
  } else {
    console.error(`读取交易日历 ${fetchStart} → ${fetchEnd}`);
    const calendar = await fetchTradeCalendar(compact(fetchStart), compact(fetchEnd), { dataDir, apiKey });
    tradingDates = calendar.filter((date) => date >= fetchStart && date <= fetchEnd);
    console.error('拉取日线（按日缓存，首次较慢）');
    dailyByDate = new Map();
    for (const date of tradingDates) {
      dailyByDate.set(date, await fetchDaily(compact(date), { dataDir, apiKey }));
    }
  }

  console.error('读取股票基础信息');
  const metaRows = await fetchStocks({ dataDir, apiKey });
  const universe = metaRows.filter((row) => {
    if (row.list_status !== 'L' || row.exchange === 'BSE') return false;
    const code = String(row.symbol).slice(0, 6);
    if (!config.universe.prefixes.some((prefix) => code.startsWith(prefix))) return false;
    if (/ST|退/.test(row.name ?? '')) return false;
    return true;
  });
  console.error(`股票池 ${universe.length} 只`);

  // 每周最后一个交易日作为信号日；需要之后还有 hold 个交易日才能评估。
  const byWeek = new Map();
  for (const date of tradingDates) {
    const key = weekStart(date);
    byWeek.set(key, date);
  }
  const signalDates = [...byWeek.values()]
    .filter((date) => date >= since && tradingDates.indexOf(date) + opts.hold < tradingDates.length)
    .sort();

  console.error(`信号日 ${signalDates.length} 个：${signalDates[0]} → ${signalDates.at(-1)}`);

  const getBar = (date, code) => dailyByDate.get(date)?.get(code) ?? null;
  const records = [];
  const riskRejected = [];
  const benchmarks = [];

  for (const asOf of signalDates) {
    const index = tradingDates.indexOf(asOf);
    const weekDates = tradingDates.filter((date) => weekStart(date) === weekStart(asOf));
    const prevStart = shiftDays(weekStart(asOf), -7);
    const prevPrevStart = shiftDays(weekStart(asOf), -14);
    const prevWeek = tradingDates.filter((date) => weekStart(date) === prevStart);
    const prevPrevWeek = tradingDates.filter((date) => weekStart(date) === prevPrevStart);
    const weekToDate = weekDates.filter((date) => date <= asOf);

    let benchSum = 0;
    let benchCount = 0;

    for (const item of universe) {
      const code = String(item.symbol).slice(0, 6);
      const bar = getBar(asOf, code);
      if (!bar) continue;

      const quote = {
        code,
        name: item.name,
        price: bar.close,
        preClose: bar.preClose,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        pctChg: bar.pct,
        amount: bar.amount,
        turnover: 0,
        marketCap: 0,
      };

      const stats = forwardStats({ tradingDates, asOf, holdDays: opts.hold, getBar: (date) => getBar(date, code) });
      if (stats) {
        benchSum += stats.ret;
        benchCount += 1;
      }

      const metrics = computeMetrics({
        prevWeek,
        weekToDate,
        asOf,
        getBar: (date) => getBar(date, code),
        limitPct: config.risk.limitPct,
      });

      const row = evaluateMetrics(quote, { ...metrics, n: weekToDate.length, config });
      if (!row || !stats) continue;

      if (!opts.noRisk) {
        const risk = evaluateWeekRisk({
          tradingDates,
          weekDates: weekToDate,
          asOf,
          getBar: (date) => getBar(date, code),
          config,
        });
        if (risk.excluded) {
          riskRejected.push({
            signalDate: asOf,
            channel: row.channel,
            code,
            name: row.name,
            ...stats,
          });
          continue;
        }
      }

      records.push({
        signalDate: asOf,
        channel: row.channel,
        code,
        name: row.name,
        week1Pct: row.week1Pct,
        week2Pct: row.week2Pct,
        downDays: row.downDays,
        limitDowns: row.limitDowns,
        ...stats,
      });
    }

    if (benchCount > 0) benchmarks.push(benchSum / benchCount);
    console.error(`  ${asOf} 信号 ${records.filter((r) => r.signalDate === asOf).length} 只（基准 ${(benchSum / Math.max(1, benchCount)).toFixed(2)}%）`);
  }

  const lines = [];
  const actualEnd = tradingDates.at(-1) ?? end;
  lines.push(`回归区间 ${since} → ${actualEnd}，持有 ${opts.hold} 个交易日，信号日 ${signalDates.length} 个`);
  lines.push('');
  for (const channel of ['A', 'A2', 'B']) {
    lines.push(formatRow(CHANNEL_LABEL[channel], summarize(records.filter((r) => r.channel === channel))));
  }
  lines.push(formatRow('A+A2', summarize(records.filter((r) => r.channel === 'A' || r.channel === 'A2'))));
  lines.push(formatRow('全部', summarize(records)));
  if (!opts.noRisk) {
    const riskStats = summarize(riskRejected);
    lines.push(formatRow('量价剔除', riskStats));
  }
  const benchAvg = benchmarks.length ? benchmarks.reduce((s, v) => s + v, 0) / benchmarks.length : 0;
  lines.push('');
  lines.push(`同期全市场等权基准：${benchAvg >= 0 ? '+' : ''}${benchAvg.toFixed(2)}%`);

  console.log(lines.join('\n'));

  mkdirSync(outDir, { recursive: true });
  const header = ['signal_date', 'channel', 'code', 'name', 'week1_pct', 'week2_pct', 'down_days', 'limit_downs',
    'entry_date', 'buy', 'exit_date', 'sell', 'ret', 'max_gain', 'max_drawdown', 'blocked'];
  const csv = [header.join(',')].concat(records.map((r) => [
    r.signalDate, r.channel, r.code, r.name,
    r.week1Pct.toFixed(2), r.week2Pct.toFixed(2), r.downDays, r.limitDowns,
    r.entryDate, r.buyPrice, r.exitDate, r.sellPrice,
    r.ret.toFixed(2), r.maxGain.toFixed(2), r.maxDrawdown.toFixed(2), r.blocked,
  ].join(','))).join('\n');
  const file = join(outDir, `${compact(since)}_${compact(end)}.csv`);
  writeFileSync(file, `\ufeff${csv}\n`);
  console.log(`\n明细 ${records.length} 条 → ${file}`);
  console.log(`本次额度：${quotaUsed(dataDir)}/95`);
}

main().catch((error) => {
  console.error(`回归失败：${error.message}`);
  process.exit(1);
});
