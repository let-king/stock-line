import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createMarketData } from '../lib/market-data.mjs';

test('推荐验证刷新近期日线时合并新数据，不丢失旧历史', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cc-market-'));
  try {
    const historyDir = join(dir, 'data/history');
    mkdirSync(historyDir, { recursive: true });
    writeFileSync(join(historyDir, '000721.json'), JSON.stringify({
      fetchedAt: '2026-12-14T00:00:00Z',
      bars: [{ date: '2026-12-14', open: 10.05, high: 10.05, low: 9.81, close: 10.05, preClose: 9.14, pct: 9.96, vol: 1000 }],
    }));
    const market = createMarketData({ root: dir, dataDir: join(dir, 'data') });
    const fetchImpl = async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          data: {
            sz000721: {
              qfqday: [
                ['2026-12-15', '10.6', '9.97', '10.75', '9.82', '198028300'],
                ['2026-12-16', '9.9', '8.97', '9.93', '8.97', '46391000'],
              ],
            },
          },
        };
      },
    });
    const result = await market.refreshRecentBars(['000721'], { fetchImpl });
    assert.equal(result.updated, 1);
    const bars = market.getBars('000721');
    assert.deepEqual(bars.map((bar) => bar.date), ['2026-12-14', '2026-12-15', '2026-12-16']);
    const saved = JSON.parse(readFileSync(join(historyDir, '000721.json'), 'utf8'));
    assert.equal(saved.bars.length, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
