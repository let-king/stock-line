/**
 * 量价派发风险：识别「巨量滞涨」与「炸板回落」。
 *
 * 纯函数，盘中扫描、收盘扫描和回测共用：
 * - 盘中：asOf 当天用实时快照合成日 K（open/high/low/price/volume/turnover）
 * - 盘前 / 收盘后 / 回测：asOf 当天用日 K
 * - 前 N 日均量优先用成交量（股），换手率作为补充；缺量数据时保守不触发
 */

const EPS = 1e-9;

export const RISK_REASON_LABEL = {
  'heavy-volume-weak-close': '巨量滞涨',
  'limit-up-broken': '炸板回落',
};

const DEFAULT_DISTRIBUTION = {
  enabled: true,
  volumeSpikeRatio: 5,
  turnoverSpikePct: 25,
  maxUpperShadowPct: 5,
  minClosePosition: 0.45,
  lookbackDays: 5,
  brokeLimitUpRetracePct: 5,
  brokeLimitUpVolumeRatio: 3,
};

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function volumeOf(bar) {
  // 统一按「股」比较：AShareHub / 腾讯历史 / 快照都写入 vol 或 volume（股）。
  return num(bar?.vol ?? bar?.volume);
}

function configOf(config) {
  return { ...DEFAULT_DISTRIBUTION, ...(config?.risk?.distribution ?? {}) };
}

function limitUpPrice(preClose) {
  if (!(preClose > 0)) return 0;
  return Math.round(Math.round(preClose * 100) * 1.1) / 100;
}

function fmt(value, digits = 1) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(digits) : '—';
}

function barFromQuote(quote, date) {
  const price = num(quote?.price ?? quote?.close);
  if (!(price > 0)) return null;
  const high = Math.max(num(quote?.high) || price, price);
  const lowRaw = num(quote?.low);
  const low = lowRaw > 0 ? Math.min(lowRaw, price) : price;
  return {
    date,
    open: num(quote?.open),
    high,
    low,
    close: price,
    preClose: num(quote?.preClose),
    vol: num(quote?.volume ?? quote?.vol),
    turnover: num(quote?.turnover),
  };
}

/**
 * 单日量价派发评估。
 *
 * 触发条件：
 * 1. 巨量滞涨：(量比 ≥ 5 或 换手 ≥ 25%) 且 弱收盘
 *    弱收盘 = 收盘 < 开盘，或上影 ≥ 5%，或收盘位于当日振幅下 45%
 * 2. 炸板回落：触及涨停价后回落 ≥ 5%，且量比 ≥ 3
 *
 * @param {{bar: object, priorBars?: object[], config?: object}} args
 */
export function evaluateDayRisk({ bar, priorBars = [], config }) {
  const cfg = configOf(config);
  const close = num(bar?.close ?? bar?.price);
  if (!(close > 0)) return null;

  const open = num(bar.open);
  const high = Math.max(num(bar.high) || close, close);
  const lowRaw = num(bar.low);
  const low = lowRaw > 0 ? Math.min(lowRaw, close) : close;
  const vol = volumeOf(bar);

  const priorVols = priorBars.map(volumeOf).filter((value) => value > 0);
  const avgVol = priorVols.length >= 3
    ? priorVols.reduce((sum, value) => sum + value, 0) / priorVols.length
    : 0;
  const volumeRatio = avgVol > 0 && vol > 0 ? vol / avgVol : null;

  const turnover = num(bar.turnover);
  const upperShadowPct = ((high - close) / close) * 100;
  const range = high - low;
  const closePosition = range > EPS ? (close - low) / range : 1;
  const closeBelowOpen = close < open - EPS;
  const weakClose = closeBelowOpen
    || upperShadowPct >= cfg.maxUpperShadowPct - EPS
    || closePosition <= cfg.minClosePosition + EPS;
  const heavyVolume = (volumeRatio != null && volumeRatio >= cfg.volumeSpikeRatio - EPS)
    || (turnover > 0 && turnover >= cfg.turnoverSpikePct - EPS);
  const distribution = heavyVolume && weakClose;

  const preClose = num(bar.preClose);
  const lu = limitUpPrice(preClose);
  const touchedLimitUp = lu > 0 && high >= lu - 0.005;
  const retraceFromLimitUpPct = touchedLimitUp ? ((lu - close) / lu) * 100 : 0;
  const brokeLimitUp = touchedLimitUp
    && retraceFromLimitUpPct >= cfg.brokeLimitUpRetracePct - EPS
    && volumeRatio != null
    && volumeRatio >= cfg.brokeLimitUpVolumeRatio - EPS;

  const reasons = [];
  if (distribution) reasons.push('heavy-volume-weak-close');
  if (brokeLimitUp) reasons.push('limit-up-broken');

  const labels = reasons.map((reason) => RISK_REASON_LABEL[reason]).filter(Boolean);
  const details = [];
  if (volumeRatio != null) details.push(`量比${fmt(volumeRatio)}`);
  if (turnover > 0) details.push(`换手${fmt(turnover)}%`);
  details.push(`上影${fmt(upperShadowPct)}%`);
  if (brokeLimitUp) details.push(`炸板回落${fmt(retraceFromLimitUpPct)}%`);

  return {
    date: bar.date ?? '',
    volumeRatio,
    turnover: turnover > 0 ? turnover : null,
    upperShadowPct,
    closePosition,
    closeBelowOpen,
    weakClose,
    heavyVolume,
    distribution,
    touchedLimitUp,
    retraceFromLimitUpPct,
    brokeLimitUp,
    reasons,
    excluded: reasons.length > 0 && cfg.enabled !== false,
    text: reasons.length ? `${labels.join('·')}（${details.join('，')}）` : '',
  };
}

/**
 * 扫描本周截至 asOf 的所有交易日，任一日触发量价派发即剔除。
 *
 * @param {object} args
 * @param {string[]} [args.tradingDates] 升序交易日，用于回看前 N 个交易日
 * @param {string[]} [args.weekDates] 本周截至 asOf 的交易日（含 asOf）
 * @param {string} [args.asOf]
 * @param {(date: string) => object|null} [args.getBar] 取日 K（过去交易日）
 * @param {object|null} [args.liveQuote] 盘中/盘前实时快照；有则优先用于 asOf 当天
 * @param {object} [args.config]
 */
export function evaluateWeekRisk({
  tradingDates = [],
  weekDates = [],
  asOf = '',
  getBar = null,
  liveQuote = null,
  config,
} = {}) {
  const cfg = configOf(config);
  if (cfg.enabled === false) {
    return { excluded: false, days: [], excludedDays: [], reasons: [], today: null, text: '' };
  }

  const dates = [...new Set([...tradingDates, ...weekDates, asOf].filter(Boolean))].sort();
  const lookback = Math.max(1, Number(cfg.lookbackDays) || 5);
  const days = [];

  for (const date of weekDates) {
    if (asOf && date > asOf) continue;

    let bar = null;
    if (date === asOf && liveQuote) bar = barFromQuote(liveQuote, date);
    if (!bar && typeof getBar === 'function') bar = getBar(date);
    if (!bar) continue;

    const priorBars = dates
      .filter((item) => item < date)
      .slice(-lookback)
      .map((item) => (typeof getBar === 'function' ? getBar(item) : null))
      .filter(Boolean);

    const result = evaluateDayRisk({ bar, priorBars, config });
    if (result) days.push(result);
  }

  const excludedDays = days.filter((day) => day.excluded);
  const reasons = [...new Set(excludedDays.flatMap((day) => day.reasons))];
  return {
    excluded: excludedDays.length > 0,
    days,
    excludedDays,
    reasons,
    today: days.at(-1) ?? null,
    text: excludedDays.map((day) => `${day.date} ${day.text}`).join('；'),
  };
}
