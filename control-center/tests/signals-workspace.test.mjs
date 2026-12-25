import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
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
  return { status: response.status, data };
}

test('策略信号接口返回今日/历史统计，并把计划与持仓串回信号', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'control-center-signals-workspace-'));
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
        externalId: 'mainline-momentum:2026-12-17:000001', code: '000001', name: '今日信号',
        signalDate: '2026-12-17', entryDate: '2026-12-17', channel: 'A', price: 10,
        alertEligible: true, score: 90, flags: [], metrics: {},
      },
      {
        externalId: 'mainline-momentum:2026-12-16:000002', code: '000002', name: '历史信号',
        signalDate: '2026-12-16', entryDate: '2026-12-16', channel: 'B', price: 11,
        alertEligible: true, score: 80, flags: [], metrics: {},
      },
    ],
  });
  db.close();

  const app = createControlCenter({
    root: dir,
    dataDir: join(dir, 'data'),
    dbPath,
    backupDir,
    now: () => new Date(stamp),
  });
  const { url } = await app.listen({ port: 0 });

  try {
    const before = await request(url, '/api/signals');
    assert.equal(before.status, 200);
    const currentSignal = before.data.signals.find((item) => item.code === '000001');
    assert.equal(currentSignal.isCurrent, true);
    assert.equal(before.data.signals.find((item) => item.code === '000002').isCurrent, false);
    const beforeStrategy = before.data.strategies.find((item) => item.key === 'mainline-momentum');
    assert.equal(beforeStrategy.todaySignalCount, 1);
    assert.equal(beforeStrategy.historySignalCount, 1);
    assert.equal(beforeStrategy.todayActionableCount, 1);
    assert.equal(beforeStrategy.progressedSignalCount, 0);
    assert.equal(beforeStrategy.lastSuccessRun.id, runId);

    await request(url, '/api/account/cash', 'POST', {
      type: 'DEPOSIT', amount: 100000, happenedAt: '2026-12-17T09:00', note: '测试资金',
    });
    const plan = await request(url, '/api/plans', 'POST', {
      signalId: currentSignal.id,
      side: 'BUY',
      plannedPrice: 10,
      plannedQty: 100,
      stopPrice: 9,
      trailPct: 10,
      maxHoldDays: 60,
      downStopDays: 2,
    });
    assert.equal(plan.status, 201);
    const fill = await request(url, '/api/trades', 'POST', {
      planId: plan.data.plan.id,
      price: 10,
      qty: 100,
      executedAt: '2026-12-17T10:00',
      confirmWarnings: true,
    });
    assert.equal(fill.status, 201);

    const after = await request(url, '/api/signals');
    const enriched = after.data.signals.find((item) => item.code === '000001');
    assert.equal(enriched.relatedPlan.id, plan.data.plan.id);
    assert.equal(enriched.relatedPlan.status, 'FILLED');
    assert.equal(enriched.relatedPlan.filledQty, 100);
    assert.equal(enriched.position.code, '000001');
    assert.equal(enriched.position.qty, 100);
    assert.equal(enriched.hasPosition, true);

    const afterStrategy = after.data.strategies.find((item) => item.key === 'mainline-momentum');
    assert.equal(afterStrategy.todaySignalCount, 1);
    assert.equal(afterStrategy.historySignalCount, 1);
    assert.equal(afterStrategy.progressedSignalCount, 1);
    assert.equal(afterStrategy.todayActionableCount, 0);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
