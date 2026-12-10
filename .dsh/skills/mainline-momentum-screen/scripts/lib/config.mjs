/**
 * 规则参数。所有阈值集中在这里，改规则不用碰逻辑。
 *
 * 百分比一律用「百分数」（8.5 表示 8.5%）。
 */

function clone(value) {
  return structuredClone(value);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function merge(base, override) {
  const out = clone(base);
  for (const [key, value] of Object.entries(override ?? {})) {
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = merge(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export const DEFAULTS = {
  universe: {
    /** 沪深主板：沪 600/601/603/605，深 000/001/002/003。 */
    prefixes: ['600', '601', '603', '605', '000', '001', '002', '003'],
    excludeNamePattern: 'ST|退',
    /** 上市不足这么多根日 K 的直接排除（新股没有完整的周结构）。 */
    minListedBars: 60,
  },
  channels: {
    A: { week1Min: 0, week1Max: 10, factor: 3 },
    A2: { week1Min: 10, week1Max: 20, factor: 3 },
    B: { week1Min: 20, week2Min: 5 },
  },
  risk: { maxDownDays: 2, maxLimitDown: 0, limitPct: 9.8 },
  /** 每个通道最多显示多少只；0 表示不截断。 */
  top: 0,
  intervalSec: 300,
  concurrency: 20,
};

/**
 * @param {object} [overrides]
 * @returns {typeof DEFAULTS & {universe: {excludeNameRe: RegExp}}}
 */
export function loadConfig(overrides = {}) {
  const config = merge(DEFAULTS, overrides);
  config.universe.excludeNameRe = new RegExp(config.universe.excludeNamePattern);
  return config;
}
