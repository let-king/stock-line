import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULTS, loadConfig } from '../scripts/lib/config.mjs';

test('loadConfig 深合并且不改动 DEFAULTS', () => {
  const config = loadConfig({ top: 10, channels: { A: { week1Max: 12 } } });

  assert.equal(config.top, 10);
  assert.equal(config.channels.A.week1Max, 12);
  assert.equal(config.channels.A.factor, 3);
  assert.equal(DEFAULTS.top, 30);
  assert.equal(DEFAULTS.channels.A.week1Max, 10);
});

test('loadConfig 把 excludeNamePattern 编译成 RegExp', () => {
  const config = loadConfig();

  assert.ok(config.universe.excludeNameRe instanceof RegExp);
  assert.ok(config.universe.excludeNameRe.test('ST海航'));
  assert.ok(config.universe.excludeNameRe.test('*ST中广'));
  assert.ok(config.universe.excludeNameRe.test('退市海润'));
  assert.ok(!config.universe.excludeNameRe.test('贵州茅台'));
});
