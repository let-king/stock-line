/**
 * 回归验证的纯计算部分：给定信号日和之后的行情，算持有期收益。
 *
 * 口径：信号日是周五收盘 → 下一交易日**开盘**买入 → 持有 N 个交易日后**收盘**卖出。
 * 次日开盘就涨停的标记为「买不进」，单独统计，不混进主收益。
 */

/**
 * @param {object} args
 * @param {string[]} args.tradingDates 升序交易日
 * @param {string} args.asOf 信号日
 * @param {number} args.holdDays 持有交易日数
 * @param {(date: string) => object|null} args.getBar
 */
export function forwardStats({ tradingDates, asOf, holdDays, getBar }) {
  const index = tradingDates.indexOf(asOf);
  if (index < 0) return null;

  const window = tradingDates.slice(index + 1, index + 1 + holdDays);
  if (window.length < holdDays) return null;

  const entryDate = window[0];
  const exitDate = window.at(-1);
  const entryBar = getBar(entryDate);
  const exitBar = getBar(exitDate);
  if (!entryBar || !exitBar || !(entryBar.open > 0) || !(exitBar.close > 0)) return null;

  const bars = window.map(getBar).filter(Boolean);
  const high = Math.max(...bars.map((bar) => bar.high));
  const low = Math.min(...bars.map((bar) => bar.low));

  const limitUp = Math.round(Math.round(entryBar.preClose * 100) * 1.1) / 100;
  const blocked = entryBar.open >= limitUp - 0.005;

  return {
    entryDate,
    exitDate,
    buyPrice: entryBar.open,
    sellPrice: exitBar.close,
    ret: (exitBar.close / entryBar.open - 1) * 100,
    maxGain: (high / entryBar.open - 1) * 100,
    maxDrawdown: (low / entryBar.open - 1) * 100,
    blocked,
  };
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * @param {Array<{ret:number, maxGain:number, maxDrawdown:number, blocked:boolean}>} records
 */
export function summarize(records) {
  const tradable = records.filter((record) => !record.blocked);
  const rets = tradable.map((record) => record.ret);

  return {
    count: records.length,
    blocked: records.length - tradable.length,
    tradable: tradable.length,
    winRate: rets.length ? (rets.filter((value) => value > 0).length / rets.length) * 100 : 0,
    avg: rets.length ? rets.reduce((sum, value) => sum + value, 0) / rets.length : 0,
    median: median(rets),
    best: rets.length ? Math.max(...rets) : 0,
    worst: rets.length ? Math.min(...rets) : 0,
    avgMaxGain: tradable.length ? tradable.reduce((sum, r) => sum + r.maxGain, 0) / tradable.length : 0,
    avgMaxDrawdown: tradable.length ? tradable.reduce((sum, r) => sum + r.maxDrawdown, 0) / tradable.length : 0,
  };
}
