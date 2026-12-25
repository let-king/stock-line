import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadMainlineSignalsFromDisk, parseMainlineCsv, weeklyFridaySignalsFromScan, weeklyLiveSignalsFromScan, weeklySignalsFromScan } from '../lib/signals.mjs';
import {
  WEEKLY_PICK_DEFAULTS,
  resolveWeeklyRealtimeWindow,
  resolveWeeklyWindows,
  scanWeeklyFriday,
  scanWeeklyLive,
  scanWeeklyRealtime,
  selectWeeklyPicks,
  weekStart,
} from '../../.dsh/skills/mainline-momentum-screen/scripts/lib/weekly-picks-live.mjs';

test('主线 CSV 解析保留通道、指标与封板标记', () => {
  const csv = `\ufeff代码,名称,板块,通道,上周%,本周%,阴线,跌停,今日%,现价,成交额(亿),换手,流通市值(亿),标记\n000001,平安银行,银行,A,5.2,20.1,1,0,3.2,12.5,15.2,4.3,1200,涨停\n000002,万科A,地产,A2,12.5,22.3,0,0,4.1,9.8,10.1,2.2,900,\n000003,测试股,电子,B,25,31,2,0,5,20,8,3,80,一字;涨停\n000004,风险股,电子,A,5,20,0,0,3,10,20,30,100,巨量滞涨\n000005,炸板股,电子,A,5,20,0,0,3,10,20,30,100,炸板回落\n`;
  const rows = parseMainlineCsv(csv, { asOf: '2026-12-16' });
  assert.equal(rows.length, 5);
  const byCode = new Map(rows.map((item) => [item.code, item]));
  assert.equal(byCode.get('000001').channel, 'A');
  assert.equal(byCode.get('000001').metrics.week2Pct, 20.1);
  assert.ok(byCode.get('000001').flags.includes('limitUp'));
  assert.equal(byCode.get('000001').alertEligible, false);
  assert.equal(byCode.get('000002').channel, 'A2');
  assert.equal(byCode.get('000002').alertEligible, true);
  assert.equal(byCode.get('000003').channel, 'B');
  assert.equal(byCode.get('000003').alertEligible, false);
  assert.ok(byCode.get('000003').flags.includes('oneWord'));
  const riskRow = byCode.get('000004');
  assert.ok(riskRow.flags.includes('distribution'));
  assert.equal(riskRow.alertEligible, false);
  assert.equal(riskRow.kind, 'blocked');
  const brokenRow = byCode.get('000005');
  assert.ok(brokenRow.flags.includes('limitUpBroken'));
  assert.equal(brokenRow.alertEligible, false);
});

test('主线每个通道涨停顺延，只让前2只非涨停候选占正式名额', () => {
  const csv = `\ufeff代码,名称,板块,通道,上周%,本周%,阴线,跌停,今日%,现价,成交额(亿),换手,流通市值(亿),标记\n000001,涨停一,电子,A,5,30,0,0,10,10,8,5,50,涨停\n000002,涨停二,电子,A,5,29,0,0,10,10,8,5,50,一字;涨停\n000003,替补一,电子,A,5,28,0,0,3,10,8,5,50,\n000004,替补二,电子,A,5,27,0,0,3,10,8,5,50,\n000005,替补三,电子,A,5,26,0,0,3,10,8,5,50,\n000006,涨停B,电子,B,25,30,0,0,10,10,8,5,50,涨停\n000007,替补B,电子,B,25,29,0,0,3,10,8,5,50,\n`;
  const rows = parseMainlineCsv(csv, { asOf: '2026-12-22' });
  const byCode = new Map(rows.map((item) => [item.code, item]));
  const actionable = rows.filter((item) => item.alertEligible).map((item) => item.code);
  assert.deepEqual(actionable, ['000003', '000004', '000007']);
  assert.equal(byCode.get('000001').alertEligible, false);
  assert.equal(byCode.get('000002').alertEligible, false);
  assert.equal(byCode.get('000005').alertEligible, false);
  assert.match(byCode.get('000001').summary, /打板观察/);
});

test('周度选股顺延时保留原涨停票作打板观察，并补足非涨停正式推荐', () => {
  const limit = { code: '000001', name: '涨停票', price: 10, pct: 9.9, week2Pct: 20, turnover: 1, flags: ['limitUp'] };
  const fallback = { code: '000002', name: '替补票', price: 11, pct: 6, week2Pct: 18, turnover: 2, flags: [] };
  const extra = { code: '000003', name: '第二替补', price: 12, pct: 5.5, week2Pct: 16, turnover: 3, flags: [] };
  const lateLimit = { code: '000004', name: '后来确认涨停', price: 9, pct: 10, week2Pct: 15, turnover: 40, flags: ['limitUp'] };
  const selected = selectWeeklyPicks({ confirmedPool: [limit, lateLimit, fallback, extra], perWeek: 2, secondMaxTurnover: 30 });
  assert.deepEqual(selected.picks.map((item) => item.code), ['000001']);
  assert.deepEqual(selected.recommendationPicks.map((item) => item.code), ['000002', '000003']);
  assert.deepEqual(selected.boardWatchPicks.map((item) => item.code), ['000001', '000004']);

  const records = weeklySignalsFromScan({
    entryDate: '2026-12-22',
    signalDate: '2026-12-18',
    options: {},
    picks: selected.picks,
    recommendationPicks: selected.recommendationPicks,
    boardWatchPicks: selected.boardWatchPicks,
  });
  const byCode = new Map(records.map((item) => [item.code, item]));
  assert.equal(byCode.get('000002').alertEligible, true);
  assert.equal(byCode.get('000002').kind, 'confirmed');
  assert.equal(byCode.get('000001').alertEligible, false);
  assert.equal(byCode.get('000001').kind, 'blocked');
  assert.match(byCode.get('000001').summary, /打板观察/);
});

test('v1 每周精选默认参数与共享模块一致', () => {
  assert.equal(WEEKLY_PICK_DEFAULTS.trail, 10);
  assert.equal(WEEKLY_PICK_DEFAULTS.downStop, 2);
  assert.equal(WEEKLY_PICK_DEFAULTS.maxHold, 60);
  assert.equal(weekStart('2026-12-14'), '2026-12-14');
  assert.equal(weekStart('2026-12-16'), '2026-12-14');
  assert.equal(weekStart('2026-12-20'), '2026-12-14');
});


test('主线扫描结果可从 out/<date>/screen.csv 幂等读取', () => {
  const dir = mkdtempSync(join(tmpdir(), 'control-center-signals-'));
  try {
    mkdirSync(join(dir, 'out/2026-12-16'), { recursive: true });
    writeFileSync(join(dir, 'out/2026-12-16/screen.csv'), '\ufeff代码,名称,板块,通道,上周%,本周%,阴线,跌停,今日%,现价,成交额(亿),换手,流通市值(亿),标记\n603040,新坐标,汽车,A,1.5,35.4,0,0,1.7,49.03,0.97,0.99,96.8,\n');
    const loaded = loadMainlineSignalsFromDisk(dir);
    assert.equal(loaded.asOf, '2026-12-16');
    assert.equal(loaded.signals.length, 1);
    assert.equal(loaded.signals[0].code, '603040');
    assert.equal(loaded.signals[0].channel, 'A');
    assert.ok(loaded.mtimeMs > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test('v1 一字板信号保留在列表但不进入推荐买入', () => {
  const records = weeklySignalsFromScan({
    entryDate: '2026-12-14',
    signalDate: '2026-12-11',
    options: { trail: 10, downStop: 2, maxHold: 60 },
    picks: [{ code: '000721', name: '西安饮食', price: 10.05, pct: 9.96, week2Pct: 61.2, turnover: 34.97, flags: ['limitUp', 'oneWord'] }],
  });
  assert.equal(records.length, 1);
  assert.equal(records[0].kind, 'blocked');
  assert.equal(records[0].alertEligible, false);
  assert.ok(records[0].flags.includes('oneWord'));
  assert.match(records[0].summary, /一字板·打板观察/);
});


test('每周精选以上一个完整周为信号周，但运行确认日可以是周一或周二', () => {
  const tradingDates = [
    '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11',
    '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18',
    '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-28',
  ];
  const monday = resolveWeeklyWindows({ tradingDates, asOfDate: '2026-12-14' });
  assert.equal(monday.runDate, '2026-12-14');
  assert.equal(monday.signalWeekEnd, '2026-12-11');

  const tuesday = resolveWeeklyWindows({ tradingDates, asOfDate: '2026-12-16' });
  assert.equal(tuesday.runDate, '2026-12-16');
  assert.equal(tuesday.signalWeekEnd, '2026-12-11');

  const nextMonday = resolveWeeklyWindows({ tradingDates, asOfDate: '2026-12-21' });
  assert.equal(nextMonday.runDate, '2026-12-21');
  assert.equal(nextMonday.signalWeekEnd, '2026-12-18');
});

test('每周精选可在周二用当天实时行情确认命中，不再被周一锁死', () => {
  const dir = mkdtempSync(join(tmpdir(), 'control-center-weekly-live-'));
  try {
    const tradingDates = [];
    for (let cursor = new Date('2026-08-03T00:00:00Z'); cursor <= new Date('2026-12-28T00:00:00Z'); cursor = new Date(cursor.getTime() + 86400000)) {
      const day = cursor.getUTCDay();
      if (day !== 0 && day !== 6) tradingDates.push(cursor.toISOString().slice(0, 10));
    }
    const historyDates = tradingDates.filter((date) => date <= '2026-12-14');
    const closes = new Map();
    for (const date of historyDates) {
      let close = 10;
      if (date >= '2026-12-04') close = 10.6;
      if (date === '2026-12-07') close = 10.8;
      if (date === '2026-12-08') close = 11.2;
      if (date === '2026-12-09') close = 11.6;
      if (date === '2026-12-10') close = 12.0;
      if (date === '2026-12-11') close = 12.6;
      if (date === '2026-12-14') close = 12.6;
      closes.set(date, close);
    }
    const bars = historyDates.map((date, i) => {
      const close = closes.get(date);
      const prevDate = historyDates[i - 1];
      const preClose = prevDate ? closes.get(prevDate) : close;
      return {
        date, open: close, high: close * 1.005, low: close * 0.99, close, preClose,
        pct: ((close / preClose) - 1) * 100, vol: 1_000_000, amount: 0, turnover: 0,
      };
    });
    mkdirSync(join(dir, 'data/ashare/meta'), { recursive: true });
    mkdirSync(join(dir, 'data/ashare/fundamentals'), { recursive: true });
    mkdirSync(join(dir, 'data/history'), { recursive: true });
    writeFileSync(join(dir, 'data/ashare/meta/stocks.json'), JSON.stringify({ rows: [
      { symbol: '000001.SZ', name: '平安银行', list_status: 'L', exchange: 'SZSE', industry: '银行' },
    ] }));
    writeFileSync(join(dir, 'data/ashare/meta/calendar-test.json'), JSON.stringify(tradingDates));
    writeFileSync(join(dir, 'data/calendar.json'), JSON.stringify({ dates: tradingDates }));
    writeFileSync(join(dir, 'data/ashare/fundamentals/20261209.json'), JSON.stringify([
      { code: '000001', marketCap: 100_000_000 * 11.6 },
    ]));
    writeFileSync(join(dir, 'data/history/000001.json'), JSON.stringify({ bars }));

    const liveQuotes = new Map([['000001', {
      code: '000001', name: '平安银行', price: 13.4, preClose: 12.6, open: 13.0, high: 13.405, low: 12.9, pctChg: 6.35,
    }]]);
    const tuesday = scanWeeklyLive({ cwd: dir, today: '2026-12-16', liveQuotes });
    assert.equal(tuesday.usedLiveSnapshot, true);
    assert.equal(tuesday.entryDate, '2026-12-16');
    assert.equal(tuesday.signalDate, '2026-12-11');
    assert.equal(tuesday.picks.length, 1);
    assert.equal(tuesday.picks[0].code, '000001');
    assert.equal(tuesday.funnel.universe, 1);
    assert.equal(tuesday.funnel.confirmed, 1);
    assert.match(tuesday.message, /2026-12-16 命中 1 只/);
    assert.match(tuesday.message, /2026-12-11 收盘/);

    const noLive = scanWeeklyLive({ cwd: dir, today: '2026-12-16' });
    assert.equal(noLive.picks.length, 0);
    assert.match(noLive.message, /缺少 2026-12-16 行情数据/);

    const monday = scanWeeklyLive({ cwd: dir, today: '2026-12-14', liveQuotes });
    assert.equal(monday.entryDate, '2026-12-14');
    assert.equal(monday.signalDate, '2026-12-11');
    assert.equal(monday.picks.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


function weekdayDates(start, end) {
  const dates = [];
  for (let cursor = new Date(`${start}T00:00:00Z`); cursor <= new Date(`${end}T00:00:00Z`); cursor = new Date(cursor.getTime() + 86400000)) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) dates.push(cursor.toISOString().slice(0, 10));
  }
  return dates;
}

function makeRealtimeFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'control-center-weekly-realtime-'));
  const tradingDates = weekdayDates('2026-08-03', '2026-12-31');
  const historyDates = tradingDates.filter((date) => date <= '2026-12-11');
  const bars = historyDates.map((date, index) => {
    const close = date <= '2026-12-04' ? 9.5 : 10;
    const preClose = index === 0 ? close : (historyDates[index - 1] <= '2026-12-04' ? 9.5 : 10);
    return {
      date,
      open: close,
      high: close * 1.005,
      low: close * 0.995,
      close,
      preClose,
      pct: preClose > 0 ? ((close / preClose) - 1) * 100 : 0,
      vol: 1_000_000,
      amount: 0,
      turnover: 0,
    };
  });
  mkdirSync(join(dir, 'data/ashare/meta'), { recursive: true });
  mkdirSync(join(dir, 'data/ashare/fundamentals'), { recursive: true });
  mkdirSync(join(dir, 'data/history'), { recursive: true });
  writeFileSync(join(dir, 'data/ashare/meta/stocks.json'), JSON.stringify({ rows: [
    { symbol: '000001.SZ', name: '平安银行', list_status: 'L', exchange: 'SZSE', industry: '银行' },
  ] }));
  writeFileSync(join(dir, 'data/ashare/meta/calendar-test.json'), JSON.stringify(tradingDates));
  writeFileSync(join(dir, 'data/calendar.json'), JSON.stringify({ dates: tradingDates }));
  writeFileSync(join(dir, 'data/ashare/fundamentals/20261209.json'), JSON.stringify([
    { code: '000001', marketCap: 1_000_000_000 },
  ]));
  writeFileSync(join(dir, 'data/history/000001.json'), JSON.stringify({ bars }));
  return { dir, tradingDates };
}

test('周五筛选固定用本周一至周五作信号周，不需要周一确认', () => {
  const dir = mkdtempSync(join(tmpdir(), 'control-center-weekly-friday-'));
  try {
    const tradingDates = weekdayDates('2026-08-03', '2026-12-31');
    const historyDates = tradingDates.filter((date) => date <= '2026-12-18');
    const bars = historyDates.map((date, index) => {
      const close = date <= '2026-12-11' ? 10 : 10.5;
      const prevDate = historyDates[index - 1];
      const preClose = prevDate ? (prevDate <= '2026-12-11' ? 10 : 10.5) : close;
      return {
        date, open: close, high: close, low: close, close, preClose,
        pct: preClose > 0 ? ((close / preClose) - 1) * 100 : 0,
        vol: 1_000_000, amount: 0, turnover: 0,
      };
    });
    mkdirSync(join(dir, 'data/ashare/meta'), { recursive: true });
    mkdirSync(join(dir, 'data/ashare/fundamentals'), { recursive: true });
    mkdirSync(join(dir, 'data/history'), { recursive: true });
    writeFileSync(join(dir, 'data/ashare/meta/stocks.json'), JSON.stringify({ rows: [
      { symbol: '000001.SZ', name: '周三启动', list_status: 'L', exchange: 'SZSE', industry: '银行' },
    ] }));
    writeFileSync(join(dir, 'data/ashare/meta/calendar-test.json'), JSON.stringify(tradingDates));
    writeFileSync(join(dir, 'data/calendar.json'), JSON.stringify({ dates: tradingDates }));
    writeFileSync(join(dir, 'data/ashare/fundamentals/20261209.json'), JSON.stringify([
      { code: '000001', marketCap: 1_000_000_000 },
    ]));
    writeFileSync(join(dir, 'data/history/000001.json'), JSON.stringify({ bars }));
    const dailyBars = new Map([
      ['2026-12-21', new Map([['000001', { date: '2026-12-21', open: 11, high: 11, low: 11, close: 11, preClose: 10.5, vol: 1_000_000 }]])],
      ['2026-12-22', new Map([['000001', { date: '2026-12-22', open: 11.4, high: 11.4, low: 11.4, close: 11.4, preClose: 11, vol: 1_000_000 }]])],
      ['2026-12-23', new Map([['000001', { date: '2026-12-23', open: 11.7, high: 11.7, low: 11.7, close: 11.7, preClose: 11.4, vol: 1_000_000 }]])],
      ['2026-12-24', new Map([['000001', { date: '2026-12-24', open: 12, high: 12, low: 12, close: 12, preClose: 11.7, vol: 1_000_000 }]])],
    ]);
    const liveQuotes = new Map([['000001', {
      code: '000001', name: '周三启动', price: 12.3, preClose: 12, open: 12.1, high: 12.3, low: 12,
      pctChg: 2.5, volume: 1_000_000,
    }]]);
    const scan = scanWeeklyFriday({ cwd: dir, today: '2026-12-25', liveQuotes, dailyBars });
    assert.equal(scan.strategyKey, 'weekly-friday');
    assert.equal(scan.entryDate, '2026-12-25');
    assert.equal(scan.weekStartDate, '2026-12-21');
    assert.equal(scan.elapsedDays, 5);
    assert.equal(scan.friday, true);
    assert.equal(scan.funnel.confirmed, 1);
    assert.equal(scan.recommendationPicks.length, 1);
    assert.equal(scan.recommendationPicks[0].code, '000001');
    assert.ok(scan.recommendationPicks[0].week2Pct >= 15);
    assert.match(scan.message, /周五筛选命中 1 只/);

    const thursday = scanWeeklyFriday({ cwd: dir, today: '2026-12-24', dailyBars });
    assert.equal(thursday.recommendationPicks.length, 0);
    assert.match(thursday.message, /不是周五/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('周五筛选信号适配保留涨停打板观察，非涨停补入正式推荐', () => {
  const limit = { code: '000001', name: '涨停票', price: 10, pct: 10, week2Pct: 20, turnover: 2, newHigh: true, mcap: 50, flags: ['limitUp'] };
  const normal = { code: '000002', name: '正式票', price: 11, pct: 3, week2Pct: 18, turnover: 3, newHigh: true, mcap: 60, flags: [] };
  const records = weeklyFridaySignalsFromScan({
    entryDate: '2026-12-25', signalDate: '2026-12-25', options: {},
    picks: [limit], recommendationPicks: [normal], boardWatchPicks: [limit],
  });
  const byCode = new Map(records.map((item) => [item.code, item]));
  assert.equal(byCode.get('000002').strategyKey, 'weekly-friday');
  assert.equal(byCode.get('000002').channel, '周五筛选');
  assert.equal(byCode.get('000002').alertEligible, true);
  assert.equal(byCode.get('000001').alertEligible, false);
  assert.match(byCode.get('000001').summary, /打板观察/);
});

test('本周实时窗口按已过交易日定位，周一为第 1 日、周五为第 5 日', () => {
  const tradingDates = [
    '2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11',
    '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18',
  ];
  const monday = resolveWeeklyRealtimeWindow({ tradingDates, asOfDate: '2026-12-14' });
  assert.equal(monday.runDate, '2026-12-14');
  assert.equal(monday.weekStartDate, '2026-12-14');
  assert.equal(monday.elapsedDays, 1);
  assert.equal(monday.prevWeekEnd, '2026-12-11');
  assert.equal(monday.prev2WeekEnd, '2026-12-04');

  const thursday = resolveWeeklyRealtimeWindow({ tradingDates, asOfDate: '2026-12-17' });
  assert.equal(thursday.elapsedDays, 4);
  assert.deepEqual(thursday.currentWeekDates, ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']);

  const friday = resolveWeeklyRealtimeWindow({ tradingDates, asOfDate: '2026-12-18' });
  assert.equal(friday.elapsedDays, 5);
});

test('本周实时精选周一即可按 3%×N 捕获本周启动，换手上限同步折算', () => {
  const { dir } = makeRealtimeFixture();
  try {
    const liveQuotes = new Map([['000001', {
      code: '000001', name: '平安银行', price: 10.6, preClose: 10, open: 10.2, high: 10.605, low: 10.15,
      pctChg: 6, volume: 1_000_000,
    }]]);
    const scan = scanWeeklyRealtime({ cwd: dir, today: '2026-12-14', liveQuotes });
    assert.equal(scan.strategyKey, 'weekly-live');
    assert.equal(scan.entryDate, '2026-12-14');
    assert.equal(scan.elapsedDays, 1);
    assert.equal(scan.minWeekReturnPct, 3);
    assert.equal(scan.turnoverCapPct, 9);
    assert.equal(scan.secondTurnoverCapPct, 6);
    assert.equal(scan.picks.length, 1);
    assert.equal(scan.picks[0].code, '000001');
    assert.equal(scan.picks[0].week2Pct, 6);
    assert.equal(scan.picks[0].turnover, 1);
    assert.equal(scan.picks[0].volumeComplete, true);
    assert.equal(scan.picks[0].confirmed, true);
    assert.match(scan.message, /本周第 1 个交易日/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('本周实时精选区分今日确认与本周观察池，并按 N 折算换手阈值', () => {
  const { dir } = makeRealtimeFixture();
  try {
    const mondayBar = {
      code: '000001', date: '2026-12-14', open: 10.2, high: 10.25, low: 10.1, close: 10.2,
      preClose: 10, pct: 2, vol: 1_000_000, amount: 0, turnover: 0,
    };
    const dailyBars = new Map([['2026-12-14', new Map([['000001', mondayBar]])]]);
    const watchQuote = new Map([['000001', {
      code: '000001', name: '平安银行', price: 10.7, preClose: 10.2, open: 10.4, high: 10.701, low: 10.3,
      pctChg: 4.9, volume: 1_000_000,
    }]]);
    const watching = scanWeeklyRealtime({ cwd: dir, today: '2026-12-15', liveQuotes: watchQuote, dailyBars });
    assert.equal(watching.elapsedDays, 2);
    assert.equal(watching.minWeekReturnPct, 6);
    assert.equal(watching.turnoverCapPct, 18);
    assert.equal(watching.picks.length, 0);
    assert.equal(watching.watchPool.length, 1);
    assert.equal(watching.watchPool[0].code, '000001');
    assert.equal(watching.watchPool[0].volumeComplete, true);
    assert.match(watching.message, /观察池 1 只/);

    const confirmedQuote = new Map([['000001', {
      code: '000001', name: '平安银行', price: 10.73, preClose: 10.2, open: 10.4, high: 10.735, low: 10.3,
      pctChg: 5.2, volume: 1_000_000,
    }]]);
    const confirmed = scanWeeklyRealtime({ cwd: dir, today: '2026-12-15', liveQuotes: confirmedQuote, dailyBars });
    assert.equal(confirmed.picks.length, 1);
    assert.equal(confirmed.picks[0].week2Pct, 7.3);
    assert.equal(confirmed.picks[0].confirmed, true);

    const heavyBar = { ...mondayBar, vol: 10_000_000 };
    const heavyQuote = new Map([['000001', { ...confirmedQuote.get('000001'), volume: 10_000_000 }]]);
    const overTurnover = scanWeeklyRealtime({
      cwd: dir,
      today: '2026-12-15',
      liveQuotes: heavyQuote,
      dailyBars: new Map([['2026-12-14', new Map([['000001', heavyBar]])]]),
    });
    assert.equal(overTurnover.poolCount, 0);
    assert.equal(overTurnover.picks.length, 0);
    assert.equal(overTurnover.watchPool.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('本周量能数据不完整时不生成确认推荐，只进入带标记的观察池', () => {
  const { dir } = makeRealtimeFixture();
  try {
    const mondayBar = {
      code: '000001', date: '2026-12-14', open: 10.2, high: 10.25, low: 10.1, close: 10.2,
      preClose: 10, pct: 2, vol: 1_000_000, amount: 0, turnover: 0,
    };
    const dailyBars = new Map([['2026-12-14', new Map([['000001', mondayBar]])]]);
    const liveQuotes = new Map([['000001', {
      code: '000001', name: '平安银行', price: 11.1, preClose: 10.5, open: 10.55, high: 11.105, low: 10.5,
      pctChg: 5.71, volume: 1_000_000,
    }]]);
    const scan = scanWeeklyRealtime({ cwd: dir, today: '2026-12-16', liveQuotes, dailyBars });
    assert.equal(scan.elapsedDays, 3);
    assert.equal(scan.picks.length, 0);
    assert.equal(scan.watchPool.length, 1);
    assert.equal(scan.watchPool[0].volumeComplete, false);
    assert.equal(scan.watchPool[0].confirmed, false);
    assert.ok(scan.watchPool[0].flags.includes('dataIncomplete'));
    assert.match(scan.message, /暂无确认/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('本周实时精选信号适配保留实时口径和观察来源', () => {
  const records = weeklyLiveSignalsFromScan({
    entryDate: '2026-12-14',
    signalDate: '2026-12-14',
    options: { trail: 10, downStop: 2, maxHold: 60 },
    picks: [{
      code: '000001', name: '平安银行', elapsedDays: 1, price: 10.6, week2Pct: 6, turnover: 1,
      turnoverCapPct: 9, pct: 6, volumeComplete: true, flags: [], signalDate: '2026-12-14',
    }],
  });
  assert.equal(records.length, 1);
  assert.equal(records[0].strategyKey, 'weekly-live');
  assert.equal(records[0].channel, '实时精选');
  assert.equal(records[0].alertEligible, true);
  assert.equal(records[0].metrics.isRealtime, true);
  assert.match(records[0].summary, /本周第1日/);
});
