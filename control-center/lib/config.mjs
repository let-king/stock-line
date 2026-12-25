/**
 * 控制中心公共配置与时间工具。
 *
 * 所有参数都以百分数或人民币元为单位，避免在界面层重复换算。
 */

export const DEFAULT_RISK = {
  maxSinglePositionPct: 30,
  maxTotalExposurePct: 80,
  maxPositions: 6,
  riskPerTradePct: 1,
  defaultStopPct: 8,
  defaultTrailPct: 10,
  defaultMaxHoldDays: 60,
  defaultDownStopDays: 2,
  commissionRate: 0.00025,
  minCommission: 5,
  stampDutyRate: 0.0005,
  transferFeeRate: 0.00001,
  enforceLotSize: true,
  tPlus1: true,
};

export const RISK_LIMITS = {
  maxSinglePositionPct: { min: 1, max: 100 },
  maxTotalExposurePct: { min: 1, max: 100 },
  maxPositions: { min: 1, max: 50 },
  riskPerTradePct: { min: 0.1, max: 20 },
  defaultStopPct: { min: 0.1, max: 60 },
  defaultTrailPct: { min: 0.1, max: 60 },
  defaultMaxHoldDays: { min: 1, max: 500 },
  defaultDownStopDays: { min: 1, max: 20 },
  commissionRate: { min: 0, max: 0.01 },
  minCommission: { min: 0, max: 100 },
  stampDutyRate: { min: 0, max: 0.01 },
  transferFeeRate: { min: 0, max: 0.01 },
};

export const STRATEGIES = [
  {
    key: 'weekly-v1',
    name: 'v1 每周精选',
    shortName: '每周精选',
    tone: 'gold',
    description: '周度确认启动 + 60 日新高 + 低换手；每周 1–2 只，回撤 10% / 连跌 2 日 / 最长 60 日出场。',
    exitPolicy: { trailPct: 10, downStopDays: 2, maxHoldDays: 60 },
  },
  {
    key: 'weekly-live',
    name: '本周实时精选',
    shortName: '实时精选',
    tone: 'green',
    description: '本周实时启动：本周涨 ≥ 3%×已过交易日、换手 ≤ 45%×N/5、60 日新高；盘中确认后成为当天推荐，未确认票只进观察池。',
    exitPolicy: { trailPct: 10, downStopDays: 2, maxHoldDays: 60 },
  },
  {
    key: 'weekly-friday',
    name: '周五筛选',
    shortName: '周五筛选',
    tone: 'amber',
    description: '周五用本周一至周五的完整周线筛选：本周涨 ≥15%、换手 ≤45%、60 日新高；不等待下一交易日确认，直接输出周五周度预筛候选。',
    exitPolicy: { trailPct: 10, downStopDays: 2, maxHoldDays: 60 },
  },
  {
    key: 'mainline-momentum',
    name: '主线动量筛选',
    shortName: '主线动量',
    tone: 'blue',
    description: '全市场沪深主板，按 A / A2 / B 三阶段动量通道筛选；回测持有 5 个交易日。',
    exitPolicy: { trailPct: 10, downStopDays: 2, maxHoldDays: 5 },
  },
];

export const STRATEGY_BY_KEY = new Map(STRATEGIES.map((item) => [item.key, item]));

export function strategyName(key) {
  if (!key || key === 'manual') return '手动计划';
  return STRATEGY_BY_KEY.get(key)?.name ?? key;
}

export function shanghaiParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const pick = (type) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour'),
    minute: pick('minute'),
    second: pick('second'),
  };
}

export function shanghaiDate(date = new Date()) {
  const p = shanghaiParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

export function shanghaiDateTime(date = new Date()) {
  const p = shanghaiParts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

export function isoTimestamp(date = new Date()) {
  return date.toISOString();
}

/** 将浏览器 datetime-local 或日期字符串规范成 YYYY-MM-DD HH:mm:ss（上海时间语义）。 */
export function normalizeExecutedAt(value, fallback = new Date()) {
  if (!value) return shanghaiDateTime(fallback);
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return `${text} 15:00:00`;
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?/.exec(text);
  if (m) return `${m[1]} ${m[2]}:${m[3] ?? '00'}`;
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) return shanghaiDateTime(parsed);
  throw new Error('成交时间格式无效，应为 YYYY-MM-DD HH:mm');
}

export function datePart(value) {
  return String(value ?? '').slice(0, 10);
}

export function daysBetween(dateA, dateB) {
  const a = Date.parse(`${datePart(dateA)}T00:00:00Z`);
  const b = Date.parse(`${datePart(dateB)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
}

export function round(value, digits = 2) {
  const factor = 10 ** digits;
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * factor) / factor;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function formatCny(value) {
  const n = Number(value) || 0;
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
