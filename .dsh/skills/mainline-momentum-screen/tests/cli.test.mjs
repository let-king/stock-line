import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

import { parseArgs } from '../scripts/screen.mjs';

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
