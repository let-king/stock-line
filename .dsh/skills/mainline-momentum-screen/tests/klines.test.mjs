import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fetchBars, getBarWithFallback, loadBars, secid } from '../scripts/lib/klines.mjs';
import { pickMainBoards } from '../scripts/lib/boards.mjs';

const RAW = {
  rc: 0,
  data: {
    code: '600519',
    dktotal: 6060,
    klines: [
      '2026-12-03,1477.02,1485.00,1485.00,1466.00,29834,4410000000.00,1.29,0.54,8.00,0.24',
      '2026-12-04,1489.88,1513.00,1518.51,1472.80,57515,8700000000.00,3.09,1.89,28.00,0.46',
      '2026-12-07,1518.00,1520.00,1525.00,1510.00,40000,6000000000.00,0.99,0.46,7.00,0.32',
      '2026-12-08,1520.00,1502.00,1522.00,1498.00,38000,5700000000.00,1.58,-1.18,-18.00,0.30',
      '2026-12-09,1510.00,1523.00,1529.50,1503.10,31394,4767744670.00,1.76,1.40,21.00,0.25',
    ],
  },
};

function fakeFetch(payload = RAW, calls = { count: 0 }) {
  const impl = async () => {
    calls.count += 1;
    return new Response(JSON.stringify(payload), { status: 200 });
  };
  impl.calls = calls;
  return impl;
}

test('secid 按交易所前缀拼', () => {
  assert.equal(secid('600519'), '1.600519');
  assert.equal(secid('000001'), '0.000001');
  assert.equal(secid('300750'), '0.300750');
});

test('fetchBars 解析日 K，pct 用接口原值', async () => {
  const { dktotal, bars } = await fetchBars('600519', { fetchImpl: fakeFetch() });

  assert.equal(dktotal, 6060);
  assert.equal(bars.length, 5);
  assert.equal(bars.at(-1).date, '2026-12-09');
  assert.equal(bars.at(-1).pct, 1.4);
  assert.equal(bars.at(-1).close, 1523);
  assert.equal(bars.at(-1).volume, 31394);
  assert.equal(bars.at(-1).vol, 31394 * 100);
});

test('getBarWithFallback 精确命中优先，缺失时向前回退，超过窗口返回 null', () => {
  const bars = [
    { date: '2026-12-03', close: 1, pct: 0 },
    { date: '2026-12-04', close: 2, pct: 0 },
    { date: '2026-12-09', close: 3, pct: 0 },
  ];

  assert.equal(getBarWithFallback(bars, '2026-12-04').close, 2);
  assert.equal(getBarWithFallback(bars, '2026-12-08').date, '2026-12-04');
  assert.equal(getBarWithFallback(bars, '2026-11-01'), null);
});

test('loadBars 缓存新鲜时不重复请求，过期时刷新并落盘', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'klines-'));
  const fetchImpl = fakeFetch(RAW);

  await loadBars('600519', { asOf: '2026-12-09', needThrough: '2026-12-08', cacheDir: dir, fetchImpl });
  assert.equal(fetchImpl.calls.count, 1);

  await loadBars('600519', { asOf: '2026-12-09', needThrough: '2026-12-08', cacheDir: dir, fetchImpl });
  assert.equal(fetchImpl.calls.count, 1);

  const cached = JSON.parse(readFileSync(join(dir, '600519.json'), 'utf8'));
  assert.equal(cached.lastBarDate, '2026-12-08'); // 只缓存到 needThrough 为止

  await loadBars('600519', { asOf: '2026-12-10', needThrough: '2026-12-10', cacheDir: dir, fetchImpl });
  assert.equal(fetchImpl.calls.count, 2);
});

test('pickMainBoards 过滤地域和通道类板块', () => {
  const names = ['电动乘用车', '汽车', '广东板块', '半导体概念', '深股通', 'MSCI中国', '华为概念'];

  assert.deepEqual(pickMainBoards(names, 3), ['电动乘用车', '汽车', '半导体概念']);
});

test('缓存里混进未收盘的当日 K → 裁掉且不重拉', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'klines-heal-'));
  const cached = {
    asOf: '2026-12-10',
    lastBarDate: '2026-12-10',
    dktotal: 6060,
    bars: [
      { date: '2026-12-09', close: 1523, pct: 1.4 },
      { date: '2026-12-10', close: 1600, pct: 5.0 },
    ],
  };
  writeFileSync(join(dir, '600519.json'), JSON.stringify(cached));

  const fetchImpl = async () => {
    throw new Error('不该重拉');
  };

  const result = await loadBars('600519', { asOf: '2026-12-10', needThrough: '2026-12-09', cacheDir: dir, fetchImpl });
  assert.equal(result.bars.at(-1).date, '2026-12-09');

  const healed = JSON.parse(readFileSync(join(dir, '600519.json'), 'utf8'));
  assert.equal(healed.lastBarDate, '2026-12-09');
  assert.equal(healed.bars.length, 1);
});

test('除权日基准价变化 → 强制刷新缓存', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'klines-ex-'));
  writeFileSync(join(dir, '600519.json'), JSON.stringify({
    asOf: '2026-12-09',
    lastBarDate: '2026-12-09',
    dktotal: 6060,
    bars: [{ date: '2026-12-09', close: 100, pct: 0 }],
  }));

  const fetchImpl = fakeFetch(RAW);
  const result = await loadBars('600519', {
    asOf: '2026-12-10',
    needThrough: '2026-12-09',
    cacheDir: dir,
    fetchImpl,
    expectedLastClose: 90,
  });

  assert.equal(fetchImpl.calls.count, 1, '基准价不一致时必须重新拉取');
  assert.equal(result.bars.at(-1).date, '2026-12-09');
});

test('旧缓存只有 volume（手）时读取后补齐 vol（股）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'klines-legacy-vol-'));
  writeFileSync(join(dir, '600519.json'), JSON.stringify({
    asOf: '2026-12-09',
    lastBarDate: '2026-12-09',
    dktotal: 6060,
    bars: [{
      date: '2026-12-09',
      open: 1510,
      close: 1523,
      high: 1529.5,
      low: 1503.1,
      volume: 31394,
      amount: 4767744670,
      pct: 1.4,
      turnover: 0.25,
    }],
  }));
  const fetchImpl = async () => {
    throw new Error('不该重拉');
  };

  const result = await loadBars('600519', {
    asOf: '2026-12-09',
    needThrough: '2026-12-09',
    cacheDir: dir,
    fetchImpl,
  });

  assert.equal(result.bars[0].volume, 31394);
  assert.equal(result.bars[0].vol, 31394 * 100);
});
