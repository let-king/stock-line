import test from 'node:test';
import assert from 'node:assert/strict';

import { getJson, mapLimit } from '../scripts/lib/http.mjs';

test('mapLimit 保持顺序且并发不超过上限', async () => {
  let active = 0;
  let peak = 0;
  const out = await mapLimit([1, 2, 3, 4, 5], 2, async (n) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 10));
    active -= 1;
    return n * 10;
  });

  assert.deepEqual(out, [10, 20, 30, 40, 50]);
  assert.ok(peak <= 2, `并发峰值 ${peak} 超过 2`);
});

test('getJson 遇到 503 会重试，最终成功', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls < 3) return new Response('upstream error', { status: 503 });
    return new Response(JSON.stringify({ ok: 1 }), { status: 200 });
  };

  const data = await getJson('http://example.test/x', { fetchImpl, backoffMs: 1 });

  assert.deepEqual(data, { ok: 1 });
  assert.equal(calls, 3);
});

test('getJson 网络错误重试用尽后抛错', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    const err = new Error('boom');
    err.name = 'AbortError';
    throw err;
  };

  await assert.rejects(() => getJson('http://example.test/x', { fetchImpl, retries: 2, backoffMs: 1 }), /boom/);
  assert.equal(calls, 3);
});

test('getJson 不重试 4xx（非 429）', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response('nope', { status: 404 });
  };

  await assert.rejects(() => getJson('http://example.test/x', { fetchImpl, retries: 3, backoffMs: 1 }), /HTTP 404/);
  assert.equal(calls, 1);
});
