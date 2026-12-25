import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parseQuotes, tencentCode, fetchIndices, fetchDailyKline } from '../scripts/lib/tencent.mjs';
import { mergeQuotes } from '../scripts/lib/universe.mjs';

// 2026-12-10 盘中抓的真实响应（原始 GBK 字节），字段用 ~ 分隔。
const GBK = readFileSync(new URL('./fixtures/tencent.gbk', import.meta.url));
const RAW = new TextDecoder('gbk').decode(GBK);
const STOCK_LINES = RAW.split('\n')
  .filter((line) => line.startsWith('v_sh600519') || line.startsWith('v_sz000001'))
  .join('\n');
const INDEX_LINES = RAW.split('\n').filter((line) => line.startsWith('v_sh000001')).join('\n');

test('parseQuotes 解析价格、涨幅、成交额和流通市值', () => {
  const map = parseQuotes(STOCK_LINES);

  assert.equal(map.size, 2);
  const maotai = map.get('600519');
  assert.equal(maotai.name, '贵州茅台');
  assert.equal(maotai.price, 1532.97);
  assert.equal(maotai.preClose, 1523);
  assert.equal(maotai.pctChg, 0.65);
  assert.equal(maotai.volume, 6471 * 100);
  assert.equal(maotai.amount, 98658 * 10000);
  assert.equal(maotai.turnover, 0.05);
  assert.equal(maotai.marketCap, 19163.38 * 1e8);
});

test('tencentCode 按沪深前缀补市场', () => {
  assert.equal(tencentCode('600519'), 'sh600519');
  assert.equal(tencentCode('000001'), 'sz000001');
  assert.equal(tencentCode('sh000001'), 'sh000001');
});

test('mergeQuotes 只补空缺，不覆盖已有行情', () => {
  const primary = new Map([['600519', { code: '600519', price: 1 }]]);
  const fallback = new Map([
    ['600519', { code: '600519', price: 2 }],
    ['000001', { code: '000001', price: 3 }],
  ]);

  const merged = mergeQuotes(primary, fallback);

  assert.equal(merged.get('600519').price, 1);
  assert.equal(merged.get('000001').price, 3);
  assert.equal(merged.size, 2);
});

test('fetchIndices 拉指数并标注名称', async () => {
  const fetchImpl = async () => new Response(GBK);

  const indices = await fetchIndices({ fetchImpl, codes: [{ code: 'sh000001', label: '上证' }] });

  assert.equal(indices.length, 1);
  assert.equal(indices[0].label, '上证');
  assert.equal(indices[0].name, '上证指数');
  assert.equal(indices[0].pctChg, -0.19);
});

test('fetchDailyKline 解析前复权日 K，并用前一日收盘推 pct', async () => {
  const payload = {
    data: {
      'sh600519': {
        qfqday: [
          ['2026-12-09', '1510.00', '1523.00', '1529.50', '1503.10', '31394'],
          ['2026-12-10', '1520.00', '1527.17', '1530.00', '1510.00', '40000'],
        ],
      },
    },
  };
  const fetchImpl = async () => new Response(JSON.stringify(payload), { status: 200 });

  const bars = await fetchDailyKline('600519', { fetchImpl, limit: 2 });

  assert.equal(bars.length, 2);
  assert.equal(bars[0].date, '2026-12-09');
  assert.equal(bars[1].preClose, 1523);
  assert.ok(Math.abs(bars[1].pct - 0.2738) < 0.001, `pct ${bars[1].pct}`);
});
