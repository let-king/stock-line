/**
 * 全市场代码表缓存。
 *
 * 作用：新浪快照整体不可用时，腾讯兜底需要知道"要拉哪些票"。
 * 这个表在每次成功出榜后落盘，所以只要跑过一次，后续就有底。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FILE = 'universe.json';

export function saveUniverse(dataDir, codes) {
  if (!codes?.length) return;
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, FILE), JSON.stringify({ savedAt: new Date().toISOString(), codes }));
}

export function loadUniverse(dataDir) {
  const file = join(dataDir, FILE);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(parsed.codes) && parsed.codes.length > 0 ? parsed.codes : null;
  } catch {
    return null;
  }
}

/** 兜底只补空缺：主源已经拿到的票不覆盖。 */
export function mergeQuotes(primary, fallback) {
  const merged = new Map(primary);
  for (const [code, quote] of fallback) {
    if (!merged.has(code)) merged.set(code, quote);
  }
  return merged;
}
