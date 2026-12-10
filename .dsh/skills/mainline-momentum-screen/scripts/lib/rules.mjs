/**
 * 规则引擎：纯函数，不碰网络、不读时钟。
 *
 * 两个入口：
 *  - evaluateMetrics：外部已经算好周涨幅/阴线/跌停（AShareHub 链路用这个）
 *  - evaluateStock：从「上周基准价 + 本周日 K」现算（东财逐只链路用这个）
 */

const EPS = 1e-9;

const CHANNEL_ORDER = { A: 0, A2: 1, B: 2 };

function pickChannel(week1Pct, week2Pct, n, channels) {
  const need = (factor) => factor * n - EPS;

  if (week1Pct > channels.A.week1Min && week1Pct <= channels.A.week1Max + EPS && week2Pct >= need(channels.A.factor)) {
    return 'A';
  }
  if (week1Pct > channels.A2.week1Min && week1Pct <= channels.A2.week1Max + EPS && week2Pct >= need(channels.A2.factor)) {
    return 'A2';
  }
  if (week1Pct > channels.B.week1Min && week2Pct >= need(channels.B.factor)) {
    return 'B';
  }
  return null;
}

/**
 * @param {object} input 行情
 * @param {{week1Pct:number, week2Pct:number, downDays:number, limitDowns:number, n:number, config:object}} ctx
 * @returns {object|null}
 */
export function evaluateMetrics(input, ctx) {
  const { week1Pct, week2Pct, downDays, limitDowns, n, config } = ctx;

  if (!input || !(input.price > 0)) return null;
  if (!(n >= 1)) return null;

  const todayPct = input.preClose > 0 ? (input.price / input.preClose - 1) * 100 : input.pctChg;

  const channel = pickChannel(week1Pct, week2Pct, n, config.channels);
  if (!channel) return null;
  if (downDays > config.risk.maxDownDays) return null;
  if (limitDowns > config.risk.maxLimitDown) return null;

  const flags = [];
  if (input.preClose > 0) {
    // 按整数分计算涨停价，避免 1.15*1.1=1.265 被浮点截成 1.26。
    const limitUpPrice = Math.round(Math.round(input.preClose * 100) * 1.1) / 100;
    if (input.price >= limitUpPrice - 0.005) {
      flags.push('limitUp');
      if (input.open >= limitUpPrice - 0.005) flags.push('oneWord');
    }
  }

  return {
    code: input.code,
    name: input.name,
    channel,
    week1Pct,
    week2Pct,
    todayPct,
    downDays,
    limitDowns,
    price: input.price,
    amount: input.amount,
    turnover: input.turnover,
    marketCap: input.marketCap,
    flags,
  };
}

/**
 * @param {object} input 快照行情
 * @param {object} ctx {weekBars, baseline, prevBaseline, n, config}
 * @returns {object|null}
 */
export function evaluateStock(input, ctx) {
  const { weekBars = [], baseline, prevBaseline, n, config } = ctx;

  if (!input || !(input.price > 0)) return null;
  if (!baseline || !prevBaseline || !(baseline.close > 0) || !(prevBaseline.close > 0)) return null;
  if (!(n >= 1)) return null;

  const week1Pct = (baseline.close / prevBaseline.close - 1) * 100;
  const week2Pct = (input.price / baseline.close - 1) * 100;
  const todayPct = input.preClose > 0 ? (input.price / input.preClose - 1) * 100 : input.pctChg;

  let downDays = 0;
  let limitDowns = 0;
  let prevClose = baseline.close;

  for (const bar of weekBars) {
    if (bar.close < prevClose - EPS) downDays += 1;
    if (bar.pct <= -config.risk.limitPct + EPS) limitDowns += 1;
    prevClose = bar.close;
  }

  if (input.price < prevClose - EPS) downDays += 1;
  if (todayPct <= -config.risk.limitPct + EPS) limitDowns += 1;

  return evaluateMetrics(input, { week1Pct, week2Pct, downDays, limitDowns, n, config });
}

/**
 * 通道 A > A2 > B，同通道按本周涨幅、再按成交额降序。
 */
export function rankRows(rows, config) {
  return rows
    .filter((row) => row && row.channel)
    .sort((a, b) => (
      CHANNEL_ORDER[a.channel] - CHANNEL_ORDER[b.channel]
      || b.week2Pct - a.week2Pct
      || (b.amount ?? 0) - (a.amount ?? 0)
    ))
    .slice(0, Number(config.top) > 0 ? config.top : rows.length);
}
