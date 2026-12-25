import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createControlCenter } from '../server.mjs';
import { openDatabase } from '../lib/db.mjs';
import { upsertSignals } from '../lib/signals.mjs';

async function request(url, path, method = 'GET', body) {
  const response = await fetch(`${url}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: response.status, data, headers: response.headers };
}

test('控制中心完整闭环：入金 → 计划 → 成交 → 持仓 → 卖出 → 复盘 → 备份 → 重启持久化', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'control-center-test-'));
  const dbPath = join(dir, 'control-center.sqlite');
  const backupDir = join(dir, 'backups');
  const app = createControlCenter({ root: dir, dataDir: join(dir, 'data'), dbPath, backupDir });
  const { url } = await app.listen({ port: 0 });

  try {
    const home = await fetch(`${url}/`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /操盘录/);

    const deposit = await request(url, '/api/account/cash', 'POST', { type: 'DEPOSIT', amount: 100000, happenedAt: '2026-12-09T09:00', note: '初始资金' });
    assert.equal(deposit.status, 201);
    assert.equal(deposit.data.overview.account.cash, 100000);

    const preview = await request(url, '/api/risk/plan-preview', 'POST', { code: '000001', name: '平安银行', side: 'BUY', plannedPrice: 12, stopPrice: 11 });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.preview.suggestedQty, 1000);

    const plan = await request(url, '/api/plans', 'POST', { code: '000001', name: '平安银行', side: 'BUY', plannedPrice: 12, plannedQty: 1000, stopPrice: 11, trailPct: 10, maxHoldDays: 60, downStopDays: 2, thesis: '测试信号' });
    assert.equal(plan.status, 201);
    assert.equal(plan.data.plan.status, 'PLANNED');

    const fill = await request(url, '/api/trades', 'POST', { planId: plan.data.plan.id, price: 12, qty: 600, executedAt: '2026-12-10T14:50', confirmWarnings: true });
    assert.equal(fill.status, 201);
    assert.equal(fill.data.trade.side, 'BUY');
    assert.equal(fill.data.overview.account.positionCount, 1);

    const plansAfterPartial = await request(url, '/api/plans');
    assert.equal(plansAfterPartial.data.plans[0].status, 'PARTIAL');
    assert.equal(plansAfterPartial.data.plans[0].remainingQty, 400);

    const secondFill = await request(url, '/api/trades', 'POST', { planId: plan.data.plan.id, price: 12.1, qty: 400, executedAt: '2026-12-10T14:58', confirmWarnings: true });
    assert.equal(secondFill.status, 201);
    const plansAfterFill = await request(url, '/api/plans');
    assert.equal(plansAfterFill.data.plans[0].status, 'FILLED');

    const t1 = await request(url, '/api/trades', 'POST', { side: 'SELL', code: '000001', name: '平安银行', price: 12.5, qty: 1000, executedAt: '2026-12-10T14:59', reason: '测试 T+1' });
    assert.equal(t1.status, 422);
    assert.ok(t1.data.details.errors.some((item) => item.code === 't_plus_1'));

    const sell = await request(url, '/api/trades', 'POST', { side: 'SELL', code: '000001', name: '平安银行', price: 12.5, qty: 1000, executedAt: '2026-12-11T14:59', reason: '回撤触发', confirmWarnings: true });
    assert.equal(sell.status, 201);
    assert.ok(sell.data.overview.account.realizedPnl > 0);
    assert.equal(sell.data.overview.positions.length, 0);

    const analytics = await request(url, '/api/analytics');
    assert.equal(analytics.status, 200);
    assert.equal(analytics.data.summary.closedCount, 2);
    assert.equal(analytics.data.summary.winRate, 100);

    const validation = await request(url, '/api/validation');
    assert.equal(validation.status, 200);
    assert.ok(Array.isArray(validation.data.days));
    assert.ok(validation.data.summary);

    const backup = await request(url, '/api/backup', 'POST', {});
    assert.equal(backup.status, 201);
    assert.ok(existsSync(join(backupDir, backup.data.backup.fileName)));

    const csv = await fetch(`${url}/api/export/trades.csv`);
    assert.equal(csv.status, 200);
    assert.match(await csv.text(), /000001/);

    const trades = await request(url, '/api/trades');
    const sellTrade = trades.data.trades.find((item) => item.side === 'SELL');
    const voided = await request(url, `/api/trades/${sellTrade.id}/void`, 'POST', { reason: '录错卖出' });
    assert.equal(voided.status, 200);
    const afterVoid = await request(url, '/api/overview');
    assert.equal(afterVoid.data.account.positionCount, 1);
    assert.ok(afterVoid.data.trades.some((item) => item.voided));

    const afterVoidAnalytics = await request(url, '/api/analytics');
    assert.equal(afterVoidAnalytics.data.summary.closedCount, 0);
  } finally {
    await app.close();
  }

  const reopened = createControlCenter({ root: dir, dataDir: join(dir, 'data'), dbPath, backupDir });
  const { url: reopenedUrl } = await reopened.listen({ port: 0 });
  try {
    const overview = await request(reopenedUrl, '/api/overview');
    assert.equal(overview.status, 200);
    assert.equal(overview.data.account.netDeposits, 100000);
    assert.equal(overview.data.account.positionCount, 1);
    assert.ok(readFileSync(dbPath).length > 0);
  } finally {
    await reopened.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('控制中心注册并可运行本周实时精选策略', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'control-center-weekly-live-'));
  const dbPath = join(dir, 'control-center.sqlite');
  const backupDir = join(dir, 'backups');
  const fakeFetch = async () => new Response('null', {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  const app = createControlCenter({
    root: dir,
    dataDir: join(dir, 'data'),
    dbPath,
    backupDir,
    fetchImpl: fakeFetch,
  });
  const { url } = await app.listen({ port: 0 });

  try {
    const before = await request(url, '/api/signals');
    assert.equal(before.status, 200);
    assert.ok(before.data.strategies.some((strategy) => strategy.key === 'weekly-live' && strategy.name === '本周实时精选'));
    assert.ok(before.data.strategies.some((strategy) => strategy.key === 'weekly-friday' && strategy.name === '周五筛选'));

    const started = await request(url, '/api/strategies/weekly-live/run', 'POST', {});
    assert.equal(started.status, 202);
    assert.equal(started.data.run.strategy_key, 'weekly-live');

    let run = started.data.run;
    for (let attempt = 0; attempt < 50 && run.status === 'RUNNING'; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      const runs = await request(url, '/api/strategy-runs');
      run = runs.data.runs.find((item) => item.id === started.data.run.id) ?? run;
    }
    assert.equal(run.status, 'SUCCESS');
    assert.equal(run.meta.realtime, true);

    const after = await request(url, '/api/signals');
    const liveStrategy = after.data.strategies.find((strategy) => strategy.key === 'weekly-live');
    assert.ok(liveStrategy);
    assert.equal(liveStrategy.lastRun.id, run.id);
    assert.equal(liveStrategy.lastRun.meta.realtime, true);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('重要提示只把当前交易日信号作为推荐买入', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'control-center-current-alerts-'));
  const dbPath = join(dir, 'control-center.sqlite');
  const backupDir = join(dir, 'backups');
  const stamp = '2026-12-17T03:00:00.000Z';
  const db = openDatabase(dbPath);
  const run = db.prepare(`
    INSERT INTO strategy_runs(strategy_key, status, started_at, finished_at, message, meta_json, log)
    VALUES ('mainline-momentum', 'SUCCESS', ?, ?, '测试扫描', '{}', '')
  `).run(stamp, stamp);
  const runId = Number(run.lastInsertRowid);
  upsertSignals(db, {
    runId,
    strategyKey: 'mainline-momentum',
    now: stamp,
    records: [
      {
        externalId: 'mainline-momentum:2026-12-16:000001', code: '000001', name: '昨日信号',
        signalDate: '2026-12-16', entryDate: '2026-12-16', channel: 'B', price: 10,
        alertEligible: true, flags: [], metrics: {},
      },
      {
        externalId: 'mainline-momentum:2026-12-17:000002', code: '000002', name: '今日信号',
        signalDate: '2026-12-17', entryDate: '2026-12-17', channel: 'B', price: 11,
        alertEligible: true, flags: [], metrics: {},
      },
    ],
  });
  db.close();

  const app = createControlCenter({
    root: dir, dataDir: join(dir, 'data'), dbPath, backupDir,
    now: () => new Date('2026-12-17T03:00:00.000Z'),
  });
  const { url } = await app.listen({ port: 0 });
  try {
    const overview = await request(url, '/api/overview');
    assert.equal(overview.status, 200);
    assert.deepEqual(overview.data.buyAlerts.map((item) => item.code), ['000002']);
    const signals = await request(url, '/api/signals');
    assert.equal(signals.data.signals.find((item) => item.code === '000001').isCurrent, false);
    assert.equal(signals.data.signals.find((item) => item.code === '000002').isCurrent, true);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
