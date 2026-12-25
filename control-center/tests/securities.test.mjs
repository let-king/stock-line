import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createControlCenter } from '../server.mjs';
import {
  createSecurityCatalog,
  normalizeSecurityCode,
  normalizeSecurityName,
} from '../lib/securities.mjs';

const STOCK_ROWS = [
  { symbol: '000001.SZ', name: '平安银行', list_status: 'L' },
  { symbol: '000002.SZ', name: '万 科Ａ', list_status: 'L' },
  { symbol: '300750.SZ', name: '宁德时代', list_status: 'L' },
  { symbol: '600001.SH', name: '重名测试', list_status: 'L' },
  { symbol: '600002.SH', name: '重名测试', list_status: 'L' },
];

function writeStockDirectory(dir) {
  const metaDir = join(dir, 'data', 'ashare', 'meta');
  mkdirSync(metaDir, { recursive: true });
  writeFileSync(join(metaDir, 'stocks.json'), JSON.stringify({ rows: STOCK_ROWS }));
}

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

test('股票名录规范化并支持代码、名称双向精确查询', () => {
  const dir = mkdtempSync(join(tmpdir(), 'control-center-securities-'));
  try {
    writeStockDirectory(dir);
    const catalog = createSecurityCatalog({ root: dir, dataDir: join(dir, 'data') });

    assert.equal(normalizeSecurityCode('sz000001'), '000001');
    assert.equal(normalizeSecurityCode('600519.SH'), '600519');
    assert.equal(normalizeSecurityName('万 科Ａ'), '万科A');
    assert.deepEqual(catalog.lookup({ code: '000001' }), { code: '000001', name: '平安银行' });
    assert.deepEqual(catalog.lookup({ name: '万 科Ａ' }), { code: '000002', name: '万科A' });
    assert.equal(catalog.lookup({ name: '重名测试' }), null);
    assert.equal(catalog.lookup({ code: '999999' }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('控制中心通过查询接口和保存兜底同步股票代码与名称', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'control-center-security-api-'));
  writeStockDirectory(dir);
  const app = createControlCenter({
    root: dir,
    dataDir: join(dir, 'data'),
    dbPath: join(dir, 'control-center.sqlite'),
    backupDir: join(dir, 'backups'),
  });
  const { url } = await app.listen({ port: 0 });

  try {
    const deposit = await request(url, '/api/account/cash', 'POST', {
      type: 'DEPOSIT', amount: 100000, happenedAt: '2026-12-18T09:00', note: '测试资金',
    });
    assert.equal(deposit.status, 201);

    const byCode = await request(url, '/api/securities/lookup?code=000001');
    assert.equal(byCode.status, 200);
    assert.deepEqual(byCode.data.security, { code: '000001', name: '平安银行' });

    const byName = await request(url, `/api/securities/lookup?name=${encodeURIComponent('万 科Ａ')}`);
    assert.equal(byName.status, 200);
    assert.deepEqual(byName.data.security, { code: '000002', name: '万科A' });

    const ambiguous = await request(url, `/api/securities/lookup?name=${encodeURIComponent('重名测试')}`);
    assert.equal(ambiguous.status, 200);
    assert.equal(ambiguous.data.security, null);

    const preview = await request(url, '/api/risk/trade-preview', 'POST', {
      side: 'BUY', name: '万科A', price: 10, qty: 100, executedAt: '2026-12-18T10:00', stopPrice: 9,
    });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.preview.code, '000002');
    assert.ok(!preview.data.preview.errors.some((item) => item.code === 'code'));

    const codeOnlyTrade = await request(url, '/api/trades', 'POST', {
      side: 'BUY', code: '000001', price: 10, qty: 100,
      executedAt: '2026-12-18T10:01', stopPrice: 9, confirmWarnings: true,
    });
    assert.equal(codeOnlyTrade.status, 201);
    assert.equal(codeOnlyTrade.data.trade.code, '000001');
    assert.equal(codeOnlyTrade.data.trade.name, '平安银行');

    const nameOnlyTrade = await request(url, '/api/trades', 'POST', {
      side: 'BUY', name: '万科A', price: 9, qty: 100,
      executedAt: '2026-12-18T10:02', stopPrice: 8, confirmWarnings: true,
    });
    assert.equal(nameOnlyTrade.status, 201);
    assert.equal(nameOnlyTrade.data.trade.code, '000002');
    assert.equal(nameOnlyTrade.data.trade.name, '万科A');

    const nameOnlyPlan = await request(url, '/api/plans', 'POST', {
      side: 'BUY', name: '宁德时代', plannedPrice: 200, plannedQty: 100, stopPrice: 180,
    });
    assert.equal(nameOnlyPlan.status, 201);
    assert.equal(nameOnlyPlan.data.plan.code, '300750');
    assert.equal(nameOnlyPlan.data.plan.name, '宁德时代');
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
