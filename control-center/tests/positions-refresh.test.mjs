import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createControlCenter } from '../server.mjs';

function tencentQuoteLine(code, price, preClose, high, low) {
  const fields = Array(50).fill('0');
  fields[1] = code === '000001' ? 'PingAn' : 'TestStock';
  fields[3] = String(price);
  fields[4] = String(preClose);
  fields[5] = String(preClose);
  fields[30] = '20261216140000';
  fields[32] = String(((price / preClose) - 1) * 100);
  fields[33] = String(high);
  fields[34] = String(low);
  fields[37] = '1000';
  fields[38] = '1.2';
  fields[44] = '100';
  return `v_${code.startsWith('6') ? 'sh' : 'sz'}${code}="${fields.join('~')}";`;
}

test('更新持仓行情会拉取实时价与近期日线，并重算持仓和风控', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cc-positions-refresh-'));
  const fetchImpl = async (url) => {
    const target = String(url);
    if (target.includes('fqkline')) {
      return new Response(JSON.stringify({
        data: {
          sz000001: {
            qfqday: [
              ['2026-12-15', '10.1', '10.5', '10.7', '10.0', '1000'],
              ['2026-12-16', '10.6', '10.8', '11.0', '10.2', '2000'],
            ],
          },
        },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (target.includes('qt.gtimg.cn/q=')) {
      // 指数批量请求没有个股代码；持仓刷新允许指数为空，不阻塞持仓行情。
      if (target.includes('sz000001') && !target.includes('sh000001')) {
        return new Response(tencentQuoteLine('000001', 10.8, 10.5, 11.0, 10.2), { status: 200 });
      }
      return new Response('', { status: 200 });
    }
    return new Response('', { status: 200 });
  };
  const app = createControlCenter({
    root: dir,
    dataDir: join(dir, 'data'),
    dbPath: join(dir, 'db.sqlite'),
    backupDir: join(dir, 'backups'),
    fetchImpl,
    now: () => new Date('2026-12-16T06:00:00Z'),
  });
  const { url } = await app.listen({ port: 0 });
  const call = async (path, method = 'GET', body) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    return { status: response.status, data };
  };

  try {
    await call('/api/account/cash', 'POST', { type: 'DEPOSIT', amount: 100000, happenedAt: '2026-12-09T09:00' });
    const buy = await call('/api/trades', 'POST', {
      side: 'BUY', code: '000001', name: '平安银行', price: 10, qty: 1000, executedAt: '2026-12-10T14:00',
      reason: '测试买入', stopPrice: 9, trailPct: 10, maxStopDays: 2, maxHoldDays: 60, downStopDays: 2, confirmWarnings: true,
    });
    assert.equal(buy.status, 201);

    const refreshed = await call('/api/positions/refresh', 'POST', {});
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.data.refreshed.positionCount, 1);
    assert.equal(refreshed.data.refreshed.quoteCount, 1);
    assert.equal(refreshed.data.refreshed.barsUpdated, 1);
    assert.deepEqual(refreshed.data.refreshed.missing, []);

    const position = refreshed.data.positions[0];
    assert.equal(position.code, '000001');
    assert.equal(position.currentPrice, 10.8);
    assert.equal(position.priceSource, 'live');
    assert.equal(position.priceAsOf, '2026-12-16 14:00:00');
    assert.equal(position.sellStatus, 'OK');
    assert.ok(position.trailingLine > 0);

    const historyFile = join(dir, 'data/history/000001.json');
    assert.ok(existsSync(historyFile));
    const saved = JSON.parse(readFileSync(historyFile, 'utf8'));
    assert.ok(saved.bars.some((bar) => bar.date === '2026-12-16'));
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
