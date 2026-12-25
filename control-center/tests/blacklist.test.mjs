import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createControlCenter } from '../server.mjs';
import {
  getBlacklistCodes,
  listBlacklist,
  openDatabase,
  removeBlacklist,
  upsertBlacklist,
} from '../lib/db.mjs';
import { computeBuyAlerts } from '../lib/alerts.mjs';
import { filterBlacklistedSignals, upsertSignals } from '../lib/signals.mjs';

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

test('永久黑名单可增删查，并能过滤策略信号', () => {
  const dir = mkdtempSync(join(tmpdir(), 'control-center-blacklist-db-'));
  const db = openDatabase(join(dir, 'test.sqlite'));
  try {
    const version = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get().version;
    assert.equal(version, 3);
    const added = upsertBlacklist(db, { code: '603823', name: '百合花', reason: '反复骗线' });
    assert.equal(added.code, '603823');
    assert.equal(listBlacklist(db).length, 1);
    assert.equal(getBlacklistCodes(db).has('603823'), true);
    assert.deepEqual(listBlacklist(db)[0].reason, '反复骗线');

    const filtered = filterBlacklistedSignals([
      { code: '603823', name: '百合花' },
      { code: '000001', name: '平安银行' },
    ], getBlacklistCodes(db));
    assert.deepEqual(filtered.map((item) => item.code), ['000001']);
    assert.equal(removeBlacklist(db, '603823'), true);
    assert.equal(listBlacklist(db).length, 0);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('买入提示排除黑名单代码', () => {
  const signal = {
    id: 1, strategyKey: 'weekly-v1', strategyName: 'v1 每周精选', code: '603823', name: '百合花',
    side: 'BUY', channel: '周精选', price: 10, signalDate: '2026-12-25', entryDate: '2026-12-25',
    alertEligible: true, decisionStatus: 'OPEN', metrics: {}, flags: [],
  };
  assert.equal(computeBuyAlerts({ signals: [signal], plans: [], positions: [] }).length, 1);
  assert.equal(computeBuyAlerts({
    signals: [signal], plans: [], positions: [], excludeCodes: new Set(['603823']),
  }).length, 0);
});

test('黑名单股票从当前信号与设置接口隐藏，并禁止新建买入计划或买入成交', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'control-center-blacklist-api-'));
  const dbPath = join(dir, 'control-center.sqlite');
  const backupDir = join(dir, 'backups');
  const db = openDatabase(dbPath);
  const stamp = '2026-12-25T02:00:00.000Z';
  const run = db.prepare(`
    INSERT INTO strategy_runs(strategy_key, status, started_at, finished_at, message, meta_json, log)
    VALUES ('weekly-v1', 'SUCCESS', ?, ?, '测试', '{}', '')
  `).run(stamp, stamp);
  upsertSignals(db, {
    runId: Number(run.lastInsertRowid),
    strategyKey: 'weekly-v1',
    now: stamp,
    records: [
      { externalId: 'weekly-v1:2026-12-25:603823', code: '603823', name: '百合花', signalDate: '2026-12-25', entryDate: '2026-12-25', price: 10, alertEligible: true, flags: [], metrics: {} },
      { externalId: 'weekly-v1:2026-12-25:000001', code: '000001', name: '平安银行', signalDate: '2026-12-25', entryDate: '2026-12-25', price: 11, alertEligible: true, flags: [], metrics: {} },
    ],
  });
  db.close();

  const app = createControlCenter({ root: dir, dataDir: join(dir, 'data'), dbPath, backupDir });
  const { url } = await app.listen({ port: 0 });
  try {
    const before = await request(url, '/api/signals');
    assert.ok(before.data.signals.some((item) => item.code === '603823'));

    const added = await request(url, '/api/blacklist', 'POST', { code: '603823', name: '百合花', reason: '永久排除' });
    assert.equal(added.status, 201);
    assert.equal(added.data.item.code, '603823');

    const after = await request(url, '/api/signals');
    assert.equal(after.data.signals.some((item) => item.code === '603823'), false);
    assert.ok(after.data.signals.some((item) => item.code === '000001'));

    const settings = await request(url, '/api/settings');
    assert.ok(settings.data.blacklist.some((item) => item.code === '603823'));

    const plan = await request(url, '/api/plans', 'POST', {
      code: '603823', name: '百合花', side: 'BUY', plannedPrice: 10, plannedQty: 100,
    });
    assert.equal(plan.status, 422);
    assert.match(JSON.stringify(plan.data), /永久黑名单/);

    const buy = await request(url, '/api/trades', 'POST', {
      code: '603823', name: '百合花', side: 'BUY', price: 10, qty: 100, executedAt: '2026-12-25T10:00',
    });
    assert.equal(buy.status, 422);
    assert.match(JSON.stringify(buy.data), /永久黑名单/);

    const sell = await request(url, '/api/trades', 'POST', {
      code: '603823', name: '百合花', side: 'SELL', price: 10, qty: 100, executedAt: '2026-12-25T10:00',
    });
    assert.equal(sell.status, 422);
    assert.doesNotMatch(JSON.stringify(sell.data), /永久黑名单/);

    const removed = await request(url, '/api/blacklist/603823', 'DELETE', {});
    assert.equal(removed.status, 200);
    assert.equal(removed.data.removed, true);
    const restored = await request(url, '/api/signals');
    assert.ok(restored.data.signals.some((item) => item.code === '603823'));
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
