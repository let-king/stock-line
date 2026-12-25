import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { parsePage, fetchSnapshot, inUniverse } from '../scripts/lib/snapshot.mjs';
import { loadConfig } from '../scripts/lib/config.mjs';

const FIXTURE = readFileSync(new URL('./fixtures/sina-page.json', import.meta.url), 'utf8');
const config = loadConfig();

test('parsePage 把字符串字段转成数字，市值按万元换算成元', () => {
  const quotes = parsePage(FIXTURE);
  const maotai = quotes.find((quote) => quote.code === '600519');

  assert.equal(quotes.length, 6);
  assert.equal(maotai.name, '贵州茅台');
  assert.equal(maotai.price, 1523);
  assert.equal(maotai.preClose, 1502);
  assert.equal(maotai.volume, 31394);
  assert.equal(maotai.amount, 4767744670);
  assert.equal(maotai.marketCap, 191300000 * 10000);
});

test('parsePage 遇到 null / 空串返回空数组', () => {
  assert.deepEqual(parsePage('null'), []);
  assert.deepEqual(parsePage(''), []);
});

test('inUniverse 剔除北交所、创业板、ST、停牌', () => {
  const quotes = parsePage(FIXTURE);
  const kept = quotes.filter((quote) => inUniverse(quote, config)).map((quote) => quote.code);

  assert.deepEqual(kept, ['600519', '000002']);
});

test('fetchSnapshot 翻页到空页即停，返回 code → quote 的 Map', async () => {
  const requested = [];
  const fetchImpl = async (url) => {
    requested.push(url);
    const page = Number(new URL(url).searchParams.get('page'));
    return new Response(page === 1 ? FIXTURE : 'null', { status: 200 });
  };

  const { quotes, failedPages } = await fetchSnapshot({ fetchImpl, concurrency: 2 });

  assert.equal(quotes.size, 6);
  assert.equal(quotes.get('600519').price, 1523);
  assert.equal(failedPages, 0);
  assert.ok(requested.length >= 2);
});

test('有分页失败时计数，不静默丢数据', async () => {
  const fetchImpl = async (url) => {
    if (Number(new URL(url).searchParams.get('page')) === 2) throw new Error('boom');
    return new Response(FIXTURE, { status: 200 });
  };

  const { quotes, failedPages } = await fetchSnapshot({ fetchImpl, concurrency: 2 });

  assert.equal(failedPages, 1);
  assert.equal(quotes.size, 6);
});
