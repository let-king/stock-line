import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fetchDaily, fetchFundamentals, loadApiKey, quotaDay, quotaUsed, setQuotaForTest } from '../scripts/lib/ashare.mjs';

const DAILY = readFileSync(new URL('./fixtures/ashare-daily.json', import.meta.url), 'utf8');
const FUND = readFileSync(new URL('./fixtures/ashare-fund.json', import.meta.url), 'utf8');

function fakeFetch(body) {
  const impl = async () => new Response(body, { status: 200 });
  impl.calls = 0;
  const wrapped = async (...args) => {
    impl.calls += 1;
    return impl(...args);
  };
  wrapped.count = () => impl.calls;
  return wrapped;
}

test('loadApiKey 优先环境变量，其次 .env.local', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ash-'));
  assert.equal(loadApiKey({ cwd: dir, env: { ASHAREHUB_API_KEY: 'ash_env' } }), 'ash_env');

  writeFileSync(join(dir, '.env.local'), 'ASHAREHUB_API_KEY=ash_file\n');
  assert.equal(loadApiKey({ cwd: dir, env: {} }), 'ash_file');
  assert.equal(loadApiKey({ cwd: mkdtempSync(join(tmpdir(), 'ash-empty-')), env: {} }), '');
});

test('fetchDaily 解析成 code → bar，并在第二次命中缓存', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ash-'));
  const fetchImpl = fakeFetch(DAILY);

  const first = await fetchDaily('20261209', { fetchImpl, dataDir: dir, apiKey: 'k' });
  assert.equal(first.size, 2);
  const bar = first.get('600519');
  assert.equal(bar.date, '2026-12-09');
  assert.equal(bar.close, 1523);
  assert.equal(bar.preClose, 1502);

  const second = await fetchDaily('20261209', { fetchImpl, dataDir: dir, apiKey: 'k' });
  assert.equal(second.size, 2);
  assert.equal(fetchImpl.count(), 1, '第二次应该直接读缓存');
});

test('fetchFundamentals 把流通市值从万元换成元', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ash-'));
  const map = await fetchFundamentals('20261209', { fetchImpl: fakeFetch(FUND), dataDir: dir, apiKey: 'k' });

  const item = map.get('000001');
  assert.equal(item.marketCap, 23442067.4691 * 10000);
  assert.equal(item.turnover, 0.6772);
});

test('额度用到上限就拒绝再请求', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ash-'));
  mkdirSync(join(dir, 'ashare'), { recursive: true });
  setQuotaForTest(dir, { date: quotaDay(), used: 95 });

  const fetchImpl = fakeFetch(DAILY);
  await assert.rejects(
    () => fetchDaily('20261210', { fetchImpl, dataDir: dir, apiKey: 'k' }),
    /额度/,
  );
  assert.equal(fetchImpl.count(), 0, '超额度时不应该发请求');
  assert.equal(quotaUsed(dir, quotaDay()), 95);
});
