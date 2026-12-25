#!/usr/bin/env node
/**
 * 主线动量选股 CLI。
 *
 *   node scripts/screen.mjs                 # 按最近收盘跑一次
 *   node scripts/screen.mjs --watch 300     # 每 5 分钟重算并原地刷新页面
 *   node scripts/screen.mjs --top 20 --exclude-limit-up
 *   node scripts/screen.mjs --legacy        # 强制走东财逐只日 K 的老链路
 *
 * 默认数据源：AShareHub（一次调用拿全市场日线）+ 新浪/腾讯盘中快照。
 * 没有配 ASHAREHUB_API_KEY 时自动退回老链路。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { loadConfig } from './lib/config.mjs';
import { ensureTradingDay, fetchCalendarDates, loadCalendar, resolveWindow, saveCalendar, shanghaiDate } from './lib/calendar.mjs';
import { fetchSnapshot, inUniverse } from './lib/snapshot.mjs';
import { fetchTradeCalendar, fetchDaily, fetchFundamentals, fetchStocks, loadApiKey } from './lib/ashare.mjs';
import { getBarWithFallback, loadBars } from './lib/klines.mjs';
import { fetchBoards, pickMainBoards } from './lib/boards.mjs';
import { fetchIndices, fetchQuotes } from './lib/tencent.mjs';
import { evaluateMetrics, evaluateStock, rankRows } from './lib/rules.mjs';
import { evaluateWeekRisk } from './lib/risk.mjs';
import { computeMetrics } from './lib/metrics.mjs';
import { loadUniverse, mergeQuotes, saveUniverse } from './lib/universe.mjs';
import { renderCsv, renderHtml } from './lib/report.mjs';
import { mapLimit } from './lib/http.mjs';

const TZ = 'Asia/Shanghai';

const USAGE = `主线动量选股

用法:
  node scripts/screen.mjs [选项]

选项:
  --top <n>            每个 tab 最多显示多少只，默认不限制
  --watch [秒]         常驻刷新，默认 300 秒一轮（不带数值时用 300）
  --interval <秒>      同 --watch
  --out <目录>         输出目录，默认 ./out
  --data <目录>        缓存目录，默认 ./data
  --exclude-limit-up   直接剔除已涨停/一字板的票（默认只标红）
  --legacy             强制使用东财逐只日 K 的老链路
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
    legacy: false,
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
    } else if (arg === '--legacy') {
      opts.legacy = true;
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

function shiftDays(dateStr, days) {
  return new Date(new Date(`${dateStr}T00:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10);
}

function previousTradingDate(tradingDates, date) {
  return tradingDates.filter((tradingDate) => tradingDate < date).at(-1);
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

/** 快照：新浪为主，缺页/失败用腾讯补。 */
async function loadQuotes({ fetchImpl, dataDir }) {
  const snapshot = await fetchSnapshot({ fetchImpl });
  let quotes = snapshot.quotes;
  let failedPages = snapshot.failedPages;
  let source = 'sina';

  if (quotes.size < 1000 || failedPages > 0) {
    const codes = loadUniverse(dataDir) ?? [...quotes.keys()];
    if (codes.length > 0) {
      try {
        const fallback = await fetchQuotes(codes, { fetchImpl });
        if (fallback.size > 0) {
          source = quotes.size > 0 ? 'sina+tencent' : 'tencent';
          quotes = mergeQuotes(quotes, fallback);
        }
      } catch {
        // 兜底也失败就交给完整性检查。
      }
    }
  }

  if (quotes.size < 1000) {
    throw new Error(`行情快照只拿到 ${quotes.size} 只（新浪 + 腾讯兜底），本轮放弃（保留上一版榜单）`);
  }
  saveUniverse(dataDir, [...quotes.keys()]);

  return { quotes, failedPages, source };
}

/** 老链路：东财逐只日 K。 */
async function rowsFromEastmoney({ stocks, window, asOf, needThrough, dataDir, fetchImpl, config, tradingDates }) {
  const cacheDir = join(dataDir, 'klines');
  let failures = 0;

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

      const row = evaluateStock(quote, { weekBars, baseline, prevBaseline, n: window.n, config });
      if (!row) return null;

      const risk = evaluateWeekRisk({
        tradingDates,
        weekDates: window.weekToDate,
        asOf,
        getBar: (date) => bars.find((bar) => bar.date === date) ?? null,
        liveQuote: quote,
        config,
      });
      if (risk.excluded) {
        const day = risk.excludedDays.at(-1);
        return {
          rejected: {
            code: row.code,
            name: row.name,
            channel: row.channel,
            date: day?.date ?? asOf,
            reasons: risk.reasons,
            text: day ? `${day.date} ${day.text}` : '',
          },
        };
      }
      return { row: { ...row, board: '' } };
    } catch {
      failures += 1;
      return null;
    }
  });

  if (failures > stocks.length * 0.2) {
    throw new Error(`日 K 失败 ${failures}/${stocks.length}，疑似被限频，本轮放弃（保留上一版榜单）`);
  }

  const valid = evaluated.filter(Boolean);
  const rows = valid.filter((item) => item.row).map((item) => item.row);
  const riskRejected = valid.filter((item) => item.rejected).map((item) => item.rejected);

  // 板块逐只补，失败不影响出榜。
  let boardFails = 0;
  await mapLimit(rows.slice(0, 80), 6, async (row) => {
    const names = await fetchBoards(row.code, { fetchImpl });
    if (names.length === 0) boardFails += 1;
    row.board = pickMainBoards(names, 3).join(' / ');
  });
  const boardFailed = rows.length > 0 && boardFails > rows.length / 2;

  return { rows, failures, boardFailed, metaByCode: null, riskRejected };
}

/** 新链路：AShareHub 按日批量日线 + 官方股票列表。 */
async function rowsFromAshare({ stocks, window, asOf, dataDir, fetchImpl, apiKey, config, tradingDates }) {
  const todayStr = shanghaiDate();
  const start = shiftDays(todayStr, -70);
  const end = shiftDays(todayStr, 14);
  const calendar = await fetchTradeCalendar(
    start.replaceAll('-', ''),
    end.replaceAll('-', ''),
    { fetchImpl, dataDir, apiKey },
  );

  const rowsMeta = await fetchStocks({ fetchImpl, dataDir, apiKey });
  const metaByCode = new Map(rowsMeta.map((item) => [String(item.symbol).slice(0, 6), item]));

  // 只拉「已完成」的交易日：asOf 当天一律用实时快照价，避免把盘中半根 K 当收盘。
  const needed = [...new Set([
    ...window.prevPrevWeek,
    ...window.prevWeek,
    ...window.weekToDate.filter((date) => date < asOf),
  ])].sort();

  const dailyByDate = new Map();
  for (const date of needed) {
    dailyByDate.set(date, await fetchDaily(date.replaceAll('-', ''), { fetchImpl, dataDir, apiKey }));
  }

  let fundamentals = new Map();
  try {
    fundamentals = await fetchFundamentals(asOf.replaceAll('-', ''), { fetchImpl, dataDir, apiKey });
  } catch {
    fundamentals = new Map();
  }

  const getBar = (date, code) => dailyByDate.get(date)?.get(code) ?? null;

  const rows = [];
  const riskRejected = [];
  let skipped = 0;
  // 60 个交易日 ≈ 90 个自然日，新股周结构不完整，直接排除。
  const newStockCutoff = shiftDays(todayStr, -90);

  for (const quote of stocks) {
    const meta = metaByCode.get(quote.code);
    if (!meta) {
      skipped += 1;
      continue;
    }
    const listDate = String(meta.list_date ?? '');
    const listDay = /^\d{8}$/.test(listDate)
      ? `${listDate.slice(0, 4)}-${listDate.slice(4, 6)}-${listDate.slice(6, 8)}`
      : '';
    if (listDay && listDay > newStockCutoff) continue;

    const metrics = computeMetrics({
      prevWeek: window.prevWeek,
      weekToDate: window.weekToDate,
      asOf,
      liveQuote: quote,
      getBar: (date) => getBar(date, quote.code),
      limitPct: config.risk.limitPct,
    });

    const fund = fundamentals.get(quote.code);
    const quoteWithFund = {
      ...quote,
      turnover: quote.turnover || fund?.turnover || 0,
      marketCap: quote.marketCap || fund?.marketCap || 0,
    };
    const row = evaluateMetrics(quoteWithFund, { ...metrics, n: window.n, config });
    if (!row) continue;

    const risk = evaluateWeekRisk({
      tradingDates,
      weekDates: window.weekToDate,
      asOf,
      getBar: (date) => getBar(date, quote.code),
      liveQuote: quoteWithFund,
      config,
    });
    if (risk.excluded) {
      const day = risk.excludedDays.at(-1);
      riskRejected.push({
        code: row.code,
        name: row.name,
        channel: row.channel,
        date: day?.date ?? asOf,
        reasons: risk.reasons,
        text: day ? `${day.date} ${day.text}` : '',
      });
      continue;
    }

    rows.push({ ...row, board: meta.industry ? String(meta.industry) : '' });
  }

  return { rows, failures: skipped, boardFailed: false, metaByCode, calendar, riskRejected };
}

/** 排名、出榜、写盘。 */
function publish({ rows, window, stocks, failures, boardFailed, quotes, indices, source, options, outDir, extraMeta = {}, riskRejected = [] }) {
  const asOf = window.asOf;
  const config = extraMeta.config;

  const ranked = rankRows(rows, { ...config, top: rows.length });
  const filtered = options.excludeLimitUp
    ? ranked.filter((row) => !row.flags.includes('limitUp'))
    : ranked;
  const shown = limitPerChannel(filtered, config.top);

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
    hitCount: shown.length,
    passed: ranked.length,
    riskRejectedCount: riskRejected.length,
    riskRejected: riskRejected.slice(0, 8),
    klineFailed: failures,
    snapshotFailedPages: quotes?.failedPages ?? 0,
    droppedCount: Math.max(0, stocks.length - rows.length - failures),
    boardFailed,
    indices,
    source,
    intervalSec: options.intervalSec ?? config.intervalSec,
  };

  const html = renderHtml({ rows: shown, meta, prevCodes });
  writeFileSync(join(targetDir, 'index.html'), html);
  writeFileSync(join(targetDir, 'screen.csv'), renderCsv(shown));
  writeFileSync(join(outDir, 'index.html'), html);
  writeFileSync(lastFile, JSON.stringify({ codes: shown.map((row) => row.code), generatedAt: meta.generatedAt }));

  return {
    ...meta,
    csv: join(targetDir, 'screen.csv'),
    candidates: ranked.length + riskRejected.length,
    prevCodes,
    removed: prevCodes ? prevCodes.filter((code) => !shown.some((row) => row.code === code)) : [],
    file: join(targetDir, 'index.html'),
  };
}

export async function runOnce(options = {}) {
  const startedAt = Date.now();
  const cwd = options.cwd ?? process.cwd();
  const outDir = resolve(options.outDir ?? join(cwd, 'out'));
  const dataDir = resolve(options.dataDir ?? join(cwd, 'data'));
  const fetchImpl = options.fetchImpl;

  const overrides = {};
  if (Number.isFinite(options.top) && options.top > 0) overrides.top = options.top;
  const config = loadConfig(overrides);

  const apiKey = options.apiKey ?? loadApiKey({ cwd });
  const useAshare = Boolean(apiKey) && !options.legacy;

  let tradingDates;
  let calendar = null;
  if (useAshare) {
    // 日历直接问 API，省掉「日 K 里有没有今天」这类判断。
    const start = shiftDays(shanghaiDate(), -70).replaceAll('-', '');
    const end = shiftDays(shanghaiDate(), 14).replaceAll('-', '');
    calendar = await fetchTradeCalendar(start, end, { fetchImpl, dataDir, apiKey });
    tradingDates = calendar;
    saveCalendar(dataDir, tradingDates);
  } else {
    try {
      tradingDates = await fetchCalendarDates({ fetchImpl });
      saveCalendar(dataDir, tradingDates);
    } catch (error) {
      const cached = loadCalendar(dataDir);
      if (!cached) throw error;
      console.error(`交易日历改用本地缓存（${error.message}）`);
      tradingDates = cached;
    }
  }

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

  const { quotes, failedPages, source } = await loadQuotes({ fetchImpl, dataDir });
  const stocks = [...quotes.values()].filter((quote) => inUniverse(quote, config));

  let result;
  if (useAshare) {
    const { rows, failures, boardFailed, riskRejected } = await rowsFromAshare({
      stocks, window, asOf, dataDir, fetchImpl, apiKey, config, tradingDates,
    });
    result = publish({
      rows, window, stocks, failures, boardFailed, quotes: { failedPages }, indices,
      source: `${source}+ashare`, options, outDir, extraMeta: { config }, riskRejected,
    });
  } else {
    const needThrough = window.mode === 'live' ? previousTradingDate(tradingDates, asOf) : asOf;
    const { rows, failures, boardFailed, riskRejected } = await rowsFromEastmoney({
      stocks, window, asOf, needThrough, dataDir, fetchImpl, config, tradingDates,
    });
    result = publish({
      rows, window, stocks, failures, boardFailed, quotes: { failedPages }, indices,
      source, options, outDir, extraMeta: { config }, riskRejected,
    });
  }

  return { ...result, elapsedMs: Date.now() - startedAt, calendar };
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
    legacy: opts.legacy,
    intervalSec,
  };

  const run = async () => {
    try {
      const result = await runOnce(runOptions);
      const removedText = result.removed.length ? `，移出 ${result.removed.length}` : '';
      const riskText = result.riskRejectedCount ? `，量价剔除 ${result.riskRejectedCount}` : '';
      console.error(
        `[${result.generatedAt}] ${result.asOf} ${result.mode} n=${result.n} `
        + `候选 ${result.candidates} → 命中 ${result.hitCount}${riskText}${removedText}，`
        + `用时 ${result.elapsedMs}ms → ${result.file}`,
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
  const loop = async () => {
    await run();
    setTimeout(loop, intervalSec * 1000);
  };
  await loop();
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
