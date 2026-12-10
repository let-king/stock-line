/**
 * 周度指标：把逐日行情折算成「上周涨幅 / 本周涨幅 / 阴线数 / 跌停数」。
 *
 * 关键点是涨跌幅用**连乘**而不是收盘价相除——交易所给的 pct 已经处理过除权，
 * 连乘出来的周涨幅在除权日也不会错，不需要复权因子。
 */

/** @param {number[]} pcts 每日涨跌幅（百分数） */
export function chainReturn(pcts) {
  let factor = 1;
  for (const pct of pcts) factor *= 1 + (Number(pct) || 0) / 100;
  return (factor - 1) * 100;
}

/**
 * @param {object} args
 * @param {string[]} args.prevWeek 上周的交易日
 * @param {string[]} args.weekToDate 本周截至 asOf（含）的交易日
 * @param {string} args.asOf
 * @param {{price:number, preClose:number, pctChg:number}|null} [args.liveQuote] 盘中实时价
 * @param {(date: string) => object|null} args.getBar
 * @param {number} args.limitPct
 */
export function computeMetrics({ prevWeek, weekToDate, asOf, liveQuote, getBar, limitPct }) {
  const week1Pct = chainReturn(prevWeek.map((date) => getBar(date)?.pct ?? 0));

  const weekPcts = [];
  let downDays = 0;
  let limitDowns = 0;

  for (const date of weekToDate) {
    const isLive = Boolean(liveQuote) && date === asOf;
    const bar = getBar(date);

    let pct;
    let close;
    let preClose;

    if (isLive) {
      close = Number(liveQuote.price) || 0;
      preClose = Number(liveQuote.preClose) || 0;
      pct = preClose > 0 ? (close / preClose - 1) * 100 : Number(liveQuote.pctChg) || 0;
    } else {
      if (!bar) continue; // 停牌：这一天没有价格变化
      close = bar.close;
      preClose = bar.preClose;
      pct = bar.pct;
    }

    weekPcts.push(pct);
    if (preClose > 0 && close < preClose) downDays += 1;
    if (pct <= -limitPct) limitDowns += 1;
  }

  // 实时价已经覆盖了当天那根 K；其余交易日按连乘。
  return {
    week1Pct,
    week2Pct: chainReturn(weekPcts),
    downDays,
    limitDowns,
  };
}
