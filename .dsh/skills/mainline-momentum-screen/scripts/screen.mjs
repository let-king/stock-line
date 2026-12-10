#!/usr/bin/env node
/**
 * 主线动量选股 CLI。
 *
 *   node scripts/screen.mjs                 # 按最近收盘跑一次
 *   node scripts/screen.mjs --watch 300     # 每 5 分钟重算并原地刷新页面
 *   node scripts/screen.mjs --top 20 --exclude-limit-up
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { loadConfig } from './lib/config.mjs';
import { ensureTradingDay, fetchCalendarDates, loadCalendar, resolveWindow, saveCalendar, shanghaiDate } from './lib/calendar.mjs';
import { fetchSnapshot, inUniverse } from './lib/snapshot.mjs';
import { getBarWithFallback, loadBars } from './lib/klines.mjs';
import { fetchBoards, pickMainBoards } from './lib/boards.mjs';
import { fetchIndices, fetchQuotes } from './lib/tencent.mjs';
import { loadUniverse, mergeQuotes, saveUniverse } from './lib/universe.mjs';
import { evaluateStock, rankRows } from './lib/rules.mjs';
import { renderCsv, renderHtml } from './lib/report.mjs';
import { mapLimit } from './lib/http.mjs';

const TZ = 'Asia/Shanghai';

const USAGE = `主线动量选股

用法:
  node scripts/screen.mjs [选项]

选项:
  --top <n>            榜单条数，默认 30
  --watch [秒]         常驻刷新，默认 300 秒一轮（不带数值时用 300）
  --interval <秒>      同 --watch
  --out <目录>         输出目录，默认 ./out
  --data <目录>        日 K 缓存目录，默认 ./data
  --exclude-limit-up   直接剔除已涨停/一字板的票（默认只标红）
  --help               显示本帮助
`;

export function parseArgs(argv = []) {
  const opts = {
    top: undefined,
    watch: false,
    interval: undefined,
    out: undefined,
    data: undefined,
    excludeLimitUp: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--top') {
      opts.top = Number(argv[index + 1]);
      index += 1;
    } else if (arg === '--watch') {
      const next = Number(argv[index + 1]);
      if (Number.isFinite(next) && next > 0) {
        opts.watch = next;
        index += 1;
      } else {
        opts.watch = 300;
      }
    } else if (arg === '--interval') {
      opts.interval = Number(argv[index + 1]);
      index += 1;
    } else if (arg === '--out') {
      opts.out = argv[index + 1];
      index += 1;
    } else if (arg === '--data') {
      opts.data = argv[index + 1];
      index += 1;
    } else if (arg === '--exclude-limit-up') {
      opts.excludeLimitUp = true;
    } else if (arg.startsWith('--')) {
      throw new Error(`未知参数 ${arg}`);
    }
  }

  return opts;
}

export function resolveInterval(opts) {
  const raw = opts.interval != null ? opts.interval : (opts.watch || 300);
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error('--interval / --watch 必须是大于 0 的秒数');
  }
  return seconds;
}

function shanghaiNow() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const pick = (type) => parts.find((part) => part.type === type).value;
  return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}:${pick('second')}`;
}

function shortDate(date) {
  return `${date.slice(5, 7)}/${date.slice(8, 10)}`;
}

function limitPerChannel(rows, perChannel) {
  if (!(Number(perChannel) > 0)) return rows;
  const counts = new Map();
  return rows.filter((row) => {
    const used = (counts.get(row.channel) ?? 0) + 1;
    counts.set(row.channel, used);
    return used <= perChannel;
  });
}

function previousTradingDate(tradingDates, date) {
  return tradingDates.filter((tradingDate) => tradingDate < date).at(-1);
}

/**
 * 跑一轮筛选。
 * @param {object} [options]
 */
export async function runOnce(options = {}) {
  const startedAt = Date.now();
  const cwd = options.cwd ?? process.cwd();
  const outDir = resolve(options.outDir ?? join(cwd, 'out'));
  const dataDir = resolve(options.dataDir ?? join(cwd, 'data'));
  const fetchImpl = options.fetchImpl;

  const overrides = {};
  if (Number.isFinite(options.top) && options.top > 0) overrides.top = options.top;
  const config = loadConfig(overrides);

  // 1. 交易日历由指数日 K 推导：东财优先、新浪兜底，都挂了用当天缓存。
  let tradingDates;
  try {
    tradingDates = await fetchCalendarDates({ fetchImpl });
    saveCalendar(dataDir, tradingDates);
  } catch (error) {
    const cached = loadCalendar(dataDir);
    if (!cached) throw error;
    console.error(`交易日历改用本地缓存（${error.message}）`);
    tradingDates = cached;
  }

  // 指数行情顺带用来确认“今天到底算不算交易日”：
  // 交易所日 K 盘中往往还没有今天这一根，只靠日 K 会把今天判成非交易日。
  let indices = [];
  try {
    indices = await fetchIndices({ fetchImpl });
  } catch {
    indices = [];
  }
  const today = shanghaiDate(options.now ?? new Date());
  if (indices.some((item) => item.date === today)) {
    tradingDates = ensureTradingDay(tradingDates, today);
  }

  const window = resolveWindow({ now: options.now, tradingDates });
  const asOf = window.asOf;
  const needThrough = window.mode === 'live' ? previousTradingDate(tradingDates, asOf) : asOf;

  // 2. 全市场快照。
  const snapshot = await fetchSnapshot({ fetchImpl });
  let quotes = snapshot.quotes;
  let snapshotFailedPages = snapshot.failedPages;
  let quoteSource = 'sina';

  // 新浪缺页或整体失败时用腾讯批量行情补齐。代码表来自上一次成功出榜的缓存。
  if (quotes.size < 1000 || snapshotFailedPages > 0) {
    const codes = loadUniverse(dataDir) ?? [...quotes.keys()];
    if (codes.length > 0) {
      try {
        const fallback = await fetchQuotes(codes, { fetchImpl });
        if (fallback.size > 0) {
          quoteSource = quotes.size > 0 ? 'sina+tencent' : 'tencent';
          quotes = mergeQuotes(quotes, fallback);
        }
      } catch {
        // 兜底也失败就交给下面的完整性检查。
      }
    }
  }

  if (quotes.size < 1000) {
    throw new Error(`行情快照只拿到 ${quotes.size} 只（新浪 + 腾讯兜底），本轮放弃（保留上一版榜单）`);
  }
  saveUniverse(dataDir, [...quotes.keys()]);

  const stocks = [...quotes.values()].filter((quote) => inUniverse(quote, config));
  const cacheDir = join(dataDir, 'klines');

  // 3. 逐只补日 K，算规则。
  let fetchFailures = 0;
  const evaluated = await mapLimit(stocks, config.concurrency, async (quote) => {
    try {
      const { bars, dktotal } = await loadBars(quote.code, {
        asOf,
        needThrough,
        cacheDir,
        fetchImpl,
        expectedLastClose: quote.preClose,
      });

      if (dktotal < config.universe.minListedBars) return null;

      const baseline = getBarWithFallback(bars, window.prevWeek.at(-1));
      const prevBaseline = getBarWithFallback(bars, window.prevPrevWeek.at(-1));
      if (!baseline || !prevBaseline) return null;

      const weekBars = bars.filter((bar) => bar.date < asOf && window.weekToDate.includes(bar.date));

      const row = evaluateStock(quote, {
        weekBars,
        baseline,
        prevBaseline,
        n: window.n,
        config,
      });

      return row ? { ...row, board: '' } : null;
    } catch {
      fetchFailures += 1;
      return null;
    }
  });

  if (fetchFailures > stocks.length * 0.2) {
    throw new Error(`日 K 失败 ${fetchFailures}/${stocks.length}，疑似被限频，本轮放弃（保留上一版榜单）`);
  }

  const rows = evaluated.filter(Boolean);
  const ranked = rankRows(rows, { ...config, top: rows.length });
  const filtered = options.excludeLimitUp
    ? ranked.filter((row) => !row.flags.includes('limitUp'))
    : ranked;
  // 每个通道各自限额，避免首轮通道把名额吃光、另外两个阶段永远看不到。
  const top = limitPerChannel(filtered, config.top);

  // 4. 板块只给入榜的票补，失败不影响出榜。
  let boardFails = 0;
  await mapLimit(top.slice(0, 80), 6, async (row) => {
    const names = await fetchBoards(row.code, { fetchImpl });
    if (names.length === 0) boardFails += 1;
    row.board = pickMainBoards(names, 3).join(' / ');
  });
  const boardFailed = top.length > 0 && boardFails > top.length / 2;

  // 5. 出榜。上一轮的名单用来标「新进」。
  const targetDir = join(outDir, asOf);
  mkdirSync(targetDir, { recursive: true });

  const lastFile = join(targetDir, 'last.json');
  let prevCodes = null;
  if (existsSync(lastFile)) {
    try {
      prevCodes = JSON.parse(readFileSync(lastFile, 'utf8')).codes ?? null;
    } catch {
      prevCodes = null;
    }
  }

  const meta = {
    asOf,
    mode: window.mode,
    n: window.n,
    generatedAt: shanghaiNow(),
    weekLabel: `${shortDate(window.weekToDate[0])}–${shortDate(window.weekToDate.at(-1))}`,
    hitCount: top.length,
    passed: ranked.length,
    klineFailed: fetchFailures,
    snapshotFailedPages,
    droppedCount: stocks.length - rows.length - fetchFailures,
    boardFailed,
    indices,
    source: quoteSource,
    intervalSec: options.intervalSec ?? config.intervalSec,
  };

  const html = renderHtml({ rows: top, meta, prevCodes });
  const csv = renderCsv(top);

  writeFileSync(join(targetDir, 'index.html'), html);
  writeFileSync(join(targetDir, 'screen.csv'), csv);
  writeFileSync(join(outDir, 'index.html'), html);
  writeFileSync(lastFile, JSON.stringify({ codes: top.map((row) => row.code), generatedAt: meta.generatedAt }));

  const removed = prevCodes ? prevCodes.filter((code) => !top.some((row) => row.code === code)) : [];

  return {
    ...meta,
    candidates: ranked.length,
    prevCodes,
    removed,
    elapsedMs: Date.now() - startedAt,
    file: join(targetDir, 'index.html'),
  };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    process.exit(2);
  }

  if (opts.help) {
    console.log(USAGE);
    return;
  }

  let intervalSec;
  try {
    intervalSec = resolveInterval(opts);
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    process.exit(2);
  }
  const runOptions = {
    top: opts.top,
    outDir: opts.out,
    dataDir: opts.data,
    excludeLimitUp: opts.excludeLimitUp,
    intervalSec,
  };

  const run = async () => {
    try {
      const result = await runOnce(runOptions);
      const removedText = result.removed.length ? `，移出 ${result.removed.length}` : '';
      console.error(
        `[${result.generatedAt}] ${result.asOf} ${result.mode} n=${result.n} `
        + `候选 ${result.candidates} → 命中 ${result.hitCount}${removedText}，用时 ${result.elapsedMs}ms → ${result.file}`,
      );
      return true;
    } catch (error) {
      console.error(`[${shanghaiNow()}] 本轮失败：${error.message}（上一版榜单保留）`);
      return false;
    }
  };

  if (!opts.watch) {
    const ok = await run();
    if (!ok) process.exitCode = 1;
    return;
  }

  console.error(`常驻模式：每 ${intervalSec} 秒重算一次，Ctrl+C 退出`);
  // 自调度而不是 setInterval：一轮没跑完就不会叠下一轮。
  const loop = async () => {
    await run();
    setTimeout(loop, intervalSec * 1000);
  };
  await loop();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
