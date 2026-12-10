import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

import { parseArgs, resolveInterval } from '../scripts/screen.mjs';

const CLI = new URL('../scripts/screen.mjs', import.meta.url).pathname;

test('parseArgs 解析 top / watch / 开关', () => {
  const opts = parseArgs(['--top', '5', '--watch', '120', '--exclude-limit-up']);

  assert.equal(opts.top, 5);
  assert.equal(opts.watch, 120);
  assert.equal(opts.excludeLimitUp, true);
});

test('--help 退出码 0 并列出 --watch', () => {
  const result = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });

  assert.equal(result.status, 0);
  assert.match(result.stdout, /--watch/);
});

test('非法的 --interval 会拒绝，不会退化成 1ms 热循环', () => {
  const opts = parseArgs(['--interval', 'abc']);
  assert.throws(() => resolveInterval(opts), /大于 0/);

  assert.throws(() => resolveInterval(parseArgs(['--interval', '0'])), /大于 0/);
});

test('合法的 --watch 优先级高于 --interval', () => {
  assert.equal(resolveInterval(parseArgs(['--watch', '120', '--interval', '60'])), 60);
  assert.equal(resolveInterval(parseArgs(['--watch'])), 300);
});
