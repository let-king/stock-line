import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openDatabase, withTransaction } from '../lib/db.mjs';
import {
  evaluateRecommendation,
  getValidationPayload,
  recommendationRules,
  recordRecommendationSet,
} from '../lib/recommendations.mjs';

function makeDb() {
  const dir = mkdtempSync(join(tmpdir(), 'cc-recommendations-'));
  const db = openDatabase(join(dir, 'test.sqlite'));
  return { db, dir, cleanup: () => { try { db.close(); } catch {} rmSync(dir, { recursive: true, force: true }); } };
}

function signal(code, name, overrides = {}) {
  return {
    code, name, channel: 'A', signalDate: '2026-12-16', entryDate: '2026-12-16',
    price: 10, kind: 'candidate', flags: [], metrics: {}, alertEligible: true, ...overrides,
  };
}

test('每天最后一次成功运行覆盖当天最终推荐；不同日期分开保存', () => {
  const { db, cleanup } = makeDb();
  try {
    withTransaction(db, () => {
      recordRecommendationSet(db, {
        strategyKey: 'mainline-momentum', recommendationDate: '2026-12-16', runDate: '2026-12-16',
        runAt: '2026-12-16T02:00:00Z', signals: [signal('000001', '甲'), signal('000002', '乙')],
      });
      recordRecommendationSet(db, {
        strategyKey: 'mainline-momentum', recommendationDate: '2026-12-16', runDate: '2026-12-16',
        runAt: '2026-12-16T05:00:00Z', signals: [signal('000002', '乙'), signal('000003', '丙')],
      });
      recordRecommendationSet(db, {
        strategyKey: 'mainline-momentum', recommendationDate: '2026-12-17', runDate: '2026-12-17',
        runAt: '2026-12-17T05:00:00Z', signals: [signal('000004', '丁', { signalDate: '2026-12-17', entryDate: '2026-12-17' })],
      });
    });
    const day = db.prepare("SELECT * FROM recommendation_days WHERE strategy_key = 'mainline-momentum' AND recommendation_date = '2026-12-16'").get();
    assert.equal(day.run_count, 2);
    const rows = db.prepare('SELECT code FROM daily_recommendations WHERE day_id = ? ORDER BY code').all(day.id);
    assert.deepEqual(rows.map((row) => row.code), ['000002', '000003']);
    const nextDay = db.prepare("SELECT * FROM recommendation_days WHERE recommendation_date = '2026-12-17'").get();
    assert.ok(nextDay);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM daily_recommendations WHERE day_id = ?').get(nextDay.id).n, 1);
  } finally { cleanup(); }
});

test('每周精选也按天归档：新的交易日生成独立推荐，同日最后一次运行覆盖当天', () => {
  const { db, cleanup } = makeDb();
  try {
    withTransaction(db, () => {
      recordRecommendationSet(db, {
        strategyKey: 'weekly-v1', recommendationDate: '2026-12-14', runDate: '2026-12-14',
        runAt: '2026-12-14T06:00:00Z', signals: [{
          code: '000721', name: '西安饮食', channel: '周精选', signalDate: '2026-12-11', entryDate: '2026-12-14',
          price: 10.05, kind: 'blocked', flags: ['limitUp', 'oneWord'], alertEligible: false,
        }],
      });
      recordRecommendationSet(db, {
        strategyKey: 'weekly-v1', recommendationDate: '2026-12-16', runDate: '2026-12-16',
        runAt: '2026-12-16T02:00:00Z', signals: [{
          code: '000001', name: '平安银行', channel: '周精选', signalDate: '2026-12-11', entryDate: '2026-12-16',
          price: 13.4, kind: 'confirmed', flags: [], alertEligible: true,
        }],
      });
      recordRecommendationSet(db, {
        strategyKey: 'weekly-v1', recommendationDate: '2026-12-16', runDate: '2026-12-16',
        runAt: '2026-12-16T05:00:00Z', signals: [{
          code: '000002', name: '万科A', channel: '周精选', signalDate: '2026-12-11', entryDate: '2026-12-16',
          price: 8.5, kind: 'confirmed', flags: [], alertEligible: true,
        }],
      });
    });
    const monday = db.prepare("SELECT * FROM recommendation_days WHERE strategy_key = 'weekly-v1' AND recommendation_date = '2026-12-14'").get();
    const wednesday = db.prepare("SELECT * FROM recommendation_days WHERE strategy_key = 'weekly-v1' AND recommendation_date = '2026-12-16'").get();
    assert.ok(monday && wednesday);
    assert.deepEqual(db.prepare('SELECT code FROM daily_recommendations WHERE day_id = ?').all(monday.id).map((row) => row.code), ['000721']);
    assert.deepEqual(db.prepare('SELECT code FROM daily_recommendations WHERE day_id = ?').all(wednesday.id).map((row) => row.code), ['000002']);
    assert.equal(wednesday.run_count, 2);
  } finally { cleanup(); }
});

test('次日验证计算收益、可买性、回撤与失效状态', () => {
  const base = {
    id: 1, day_id: 1, strategy_key: 'mainline-momentum', recommendation_date: '2026-12-15', code: '600719', name: '大连热电',
    channel: 'A2', signal_date: '2026-12-15', entry_date: '2026-12-15', price: 10, kind: 'candidate', flags_json: '[]', metrics_json: '{}',
  };
  const tradingDates = ['2026-12-15', '2026-12-16'];
  const rules = recommendationRules('mainline-momentum');
  const valid = evaluateRecommendation({
    rec: base, bars: [], tradingDates, referenceDate: '2026-12-16', rules,
    quote: { price: 10.5, preClose: 10, high: 10.6, low: 9.9, asOf: '2026-12-16 14:00:00', source: 'live', isRealtime: true },
  });
  assert.equal(valid.status, 'VALID');
  assert.equal(valid.nextDayStatus, 'INTRADAY');
  assert.equal(valid.nextDayReturnPct, 5);
  assert.equal(valid.buyable, true);

  const invalid = evaluateRecommendation({
    rec: base, bars: [], tradingDates, referenceDate: '2026-12-16', rules,
    quote: { price: 8.8, preClose: 10, high: 10.2, low: 8.7, asOf: '2026-12-16 14:00:00', source: 'live', isRealtime: true },
  });
  assert.equal(invalid.status, 'INVALID');
  assert.ok(invalid.exitReasons.some((item) => item.code === 'trail'));

  const unbuyable = evaluateRecommendation({
    rec: { ...base, kind: 'blocked', flags_json: '["limitUp","oneWord"]' },
    bars: [], tradingDates, referenceDate: '2026-12-16', rules,
    quote: { price: 11, preClose: 10, high: 11, low: 10, asOf: '2026-12-16 14:00:00', source: 'live', isRealtime: true },
  });
  assert.equal(unbuyable.buyable, false);
  assert.equal(unbuyable.status, 'UNBUYABLE');

  const pending = evaluateRecommendation({
    rec: { ...base, recommendation_date: '2026-12-16' }, bars: [], tradingDates, referenceDate: '2026-12-16', rules,
    quote: null,
  });
  assert.equal(pending.status, 'PENDING');
});

test('推荐列表按天分组并标出昨日最终推荐与次日统计', () => {
  const { db, cleanup } = makeDb();
  try {
    withTransaction(db, () => {
      recordRecommendationSet(db, {
        strategyKey: 'mainline-momentum', recommendationDate: '2026-12-15', runDate: '2026-12-15', runAt: '2026-12-15T07:00:00Z',
        signals: [signal('600719', '大连热电', { signalDate: '2026-12-15', entryDate: '2026-12-15', price: 10, channel: 'A2' })],
      });
      recordRecommendationSet(db, {
        strategyKey: 'weekly-v1', recommendationDate: '2026-12-15', runDate: '2026-12-15', runAt: '2026-12-15T06:00:00Z',
        signals: [signal('000721', '西安饮食', { channel: '周精选', price: 10.05 })],
      });
      recordRecommendationSet(db, {
        strategyKey: 'mainline-momentum', recommendationDate: '2026-12-16', runDate: '2026-12-16', runAt: '2026-12-16T03:00:00Z',
        signals: [signal('000001', '平安银行', { price: 12.5 })],
      });
    });
    const payload = getValidationPayload({
      db,
      tradingDates: ['2026-12-15', '2026-12-16'],
      riskSettings: {},
      today: '2026-12-16',
      getBars: () => [],
      getQuote: (code) => code === '600719'
        ? { price: 10.5, preClose: 10, high: 10.6, low: 9.9, asOf: '2026-12-16 14:00:00', source: 'live', isRealtime: true }
        : code === '000721'
          ? { price: 9.8, preClose: 10.05, high: 10.05, low: 9.7, asOf: '2026-12-16 14:00:00', source: 'live', isRealtime: true }
          : { price: 12.5, preClose: 12.5, high: 12.6, low: 12.4, asOf: '2026-12-16 14:00:00', source: 'live', isRealtime: true },
    });
    assert.equal(payload.previousTradingDate, '2026-12-15');
    assert.equal(payload.yesterdayGroups.length, 2);
    assert.equal(payload.yesterday.recommendationDate, '2026-12-15');
    assert.equal(payload.summary.yesterdayTotal, 2);
    assert.equal(payload.summary.yesterdayUp, 1);
    assert.equal(payload.todayGroups.length, 1);
    assert.equal(payload.todayGroup.recommendationDate, '2026-12-16');
    assert.equal(payload.todayGroup.items[0].status, 'PENDING');
  } finally { cleanup(); }
});


test('推荐验证分开统计正式推荐、打板观察和普通候选', () => {
  const { db, cleanup } = makeDb();
  try {
    withTransaction(db, () => {
      recordRecommendationSet(db, {
        strategyKey: 'mainline-momentum', recommendationDate: '2026-12-15', runDate: '2026-12-15', runAt: '2026-12-15T03:00:00Z',
        signals: [
          signal('000001', '正式推荐', { alertEligible: true }),
          signal('000002', '涨停观察', { alertEligible: false, kind: 'blocked', flags: ['limitUp', 'oneWord'] }),
          signal('000003', '普通候选', { alertEligible: false }),
        ],
      });
    });
    const payload = getValidationPayload({
      db,
      tradingDates: ['2026-12-15', '2026-12-16'],
      riskSettings: {},
      today: '2026-12-16',
      getBars: () => [{ date: '2026-12-16', open: 10.2, high: 11.2, low: 9.8, close: 11, preClose: 10, pct: 10 }],
      getQuote: () => null,
    });
    const group = payload.days[0];
    assert.equal(group.stats.total, 3);
    assert.equal(group.stats.actionable, 1);
    assert.equal(group.stats.boardWatch, 1);
    assert.equal(group.stats.buyable, 2);
    assert.equal(group.stats.actionableNextDayUp, 1);
    assert.equal(group.stats.boardWatchNextDayUp, 1);
    const byCode = new Map(group.items.map((item) => [item.code, item]));
    assert.equal(byCode.get('000001').recommendationBucket, 'ACTIONABLE');
    assert.equal(byCode.get('000002').recommendationBucket, 'BOARD_WATCH');
    assert.equal(byCode.get('000002').statusLabel, '打板观察');
    assert.equal(byCode.get('000003').recommendationBucket, 'CANDIDATE');
  } finally { cleanup(); }
});

test('一字板推荐随后跌破回撤且连续收跌时优先标记已失效', () => {
  const rec = {
    id: 1, day_id: 1, strategy_key: 'weekly-v1', recommendation_date: '2026-12-14', code: '000721', name: '西安饮食',
    channel: '周精选', signal_date: '2026-12-11', entry_date: '2026-12-14', price: 10.05,
    kind: 'blocked', flags_json: '["limitUp","oneWord"]', metrics_json: '{}',
  };
  const result = evaluateRecommendation({
    rec,
    bars: [{ date: '2026-12-15', open: 10.6, high: 10.75, low: 9.82, close: 9.97, preClose: 10.05, pct: -0.8 }],
    quote: { price: 8.97, preClose: 9.97, high: 9.93, low: 8.97, asOf: '2026-12-16 13:33:00', source: 'live', isRealtime: true },
    tradingDates: ['2026-12-14', '2026-12-15', '2026-12-16'],
    referenceDate: '2026-12-16',
    rules: recommendationRules('weekly-v1'),
  });
  assert.equal(result.status, 'INVALID');
  assert.equal(result.buyable, false);
  assert.ok(result.exitReasons.some((item) => item.code === 'trail'));
  assert.ok(result.exitReasons.some((item) => item.code === 'down_days'));
  assert.ok(result.reasons.some((text) => text.includes('信号日一字板')));
  assert.ok(result.reasons.some((text) => text.includes('跌破 10% 回撤线')));
});
