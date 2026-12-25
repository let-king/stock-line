/**
 * 策略信号适配与导入。
 *
 * - 主线动量：读取 screen.mjs 输出的 out/<date>/screen.csv，或由控制中心启动现有 CLI 生成。
 * - v1 每周精选：以上一个完整周为信号周，调用共享扫描器做当日确认。
 * - 本周实时精选：以本周一至当前交易日为窗口，用已完成日线 + 实时快照捕捉本周启动。
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

import { fetchDaily, loadApiKey } from '../../.dsh/skills/mainline-momentum-screen/scripts/lib/ashare.mjs';
import {
  isLimitUpPick,
  resolveWeeklyRealtimeWindow,
  scanWeeklyFriday,
  scanWeeklyLive,
  scanWeeklyRealtime,
} from '../../.dsh/skills/mainline-momentum-screen/scripts/lib/weekly-picks-live.mjs';
import { parseJsonSafe } from './helpers.mjs';
import { normalizeSecurityCode } from './securities.mjs';
import { STRATEGIES, strategyName } from './config.mjs';

const CHANNEL_ORDER = { A: 0, A2: 1, B: 2, 实时精选: 0, 周精选: 0, 周五筛选: 0, 综合: 3 };
const CHANNEL_LABEL = { A: '首轮启动 A', A2: '加速确认 A2', B: '二波接力 B', 综合: '综合', 实时精选: '实时精选', 周精选: '周精选', 周五筛选: '周五筛选' };

export function parseCsv(text) {
  const input = String(text ?? '').replace(/^\ufeff/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell); cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      if (row.some((item) => item !== '')) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    if (row.some((item) => item !== '')) rows.push(row);
  }
  return rows;
}

function pickColumn(headers, candidates) {
  for (const name of candidates) {
    const index = headers.findIndex((header) => header === name);
    if (index >= 0) return index;
  }
  for (const name of candidates) {
    const index = headers.findIndex((header) => header.includes(name));
    if (index >= 0) return index;
  }
  return -1;
}

function parseFlags(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return [];
  const flags = [];
  if (/涨停/.test(raw)) flags.push('limitUp');
  if (/一字/.test(raw)) flags.push('oneWord');
  if (/巨量滞涨|量价派发/.test(raw)) flags.push('distribution');
  if (/炸板/.test(raw)) flags.push('limitUpBroken');
  return flags;
}

function channelRank(channel) {
  return CHANNEL_ORDER[channel] ?? 9;
}

/** 将 screen.csv 转成统一的信号记录。 */
export function parseMainlineCsv(text, { asOf }) {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const headers = rows[0].map((cell) => cell.trim());
  const col = {
    code: pickColumn(headers, ['代码']),
    name: pickColumn(headers, ['名称']),
    board: pickColumn(headers, ['板块']),
    channel: pickColumn(headers, ['通道']),
    week1Pct: pickColumn(headers, ['上周%']),
    week2Pct: pickColumn(headers, ['本周%']),
    downDays: pickColumn(headers, ['阴线', '本周阴线']),
    limitDowns: pickColumn(headers, ['跌停']),
    todayPct: pickColumn(headers, ['今日%']),
    price: pickColumn(headers, ['现价']),
    amountYi: pickColumn(headers, ['成交额(亿)']),
    turnover: pickColumn(headers, ['换手%', '换手']),
    marketCapYi: pickColumn(headers, ['流通市值(亿)']),
    flags: pickColumn(headers, ['标记']),
  };
  if (col.code < 0 || col.name < 0) return [];

  const get = (row, index) => (index >= 0 ? String(row[index] ?? '').trim() : '');
  const parsed = [];
  for (const row of rows.slice(1)) {
    const code = get(row, col.code);
    if (!/^\d{6}$/.test(code)) continue;
    const rawFlags = get(row, col.flags);
    const flags = parseFlags(rawFlags);
    const channel = get(row, col.channel) || '综合';
    parsed.push({
      code,
      name: get(row, col.name) || code,
      channel,
      signalDate: asOf,
      entryDate: asOf,
      side: 'BUY',
      price: Number(get(row, col.price)) || 0,
      flags,
      rawFlags,
      metrics: {
        board: get(row, col.board),
        week1Pct: Number(get(row, col.week1Pct)) || 0,
        week2Pct: Number(get(row, col.week2Pct)) || 0,
        downDays: Number(get(row, col.downDays)) || 0,
        limitDowns: Number(get(row, col.limitDowns)) || 0,
        todayPct: Number(get(row, col.todayPct)) || 0,
        amountYi: Number(get(row, col.amountYi)) || 0,
        turnover: Number(get(row, col.turnover)) || 0,
        marketCapYi: Number(get(row, col.marketCapYi)) || 0,
      },
    });
  }

  parsed.sort((a, b) => channelRank(a.channel) - channelRank(b.channel)
    || b.metrics.week2Pct - a.metrics.week2Pct
    || b.metrics.amountYi - a.metrics.amountYi);

  const perChannelRank = new Map();
  const perChannelActionableRank = new Map();
  return parsed.map((item) => {
    const rank = (perChannelRank.get(item.channel) ?? 0) + 1;
    perChannelRank.set(item.channel, rank);
    const limitBlocked = item.flags.includes('limitUp') || item.flags.includes('oneWord');
    const riskBlocked = item.flags.includes('distribution') || item.flags.includes('limitUpBroken');
    let actionableRank = null;
    if (!limitBlocked && !riskBlocked) {
      actionableRank = (perChannelActionableRank.get(item.channel) ?? 0) + 1;
      perChannelActionableRank.set(item.channel, actionableRank);
    }
    // 正式推荐名额只由非涨停候选占用；涨停票保留在打板观察，不再挤掉后面的可买票。
    const alertEligible = !limitBlocked && !riskBlocked && actionableRank != null && actionableRank <= 2;
    const channelLabel = CHANNEL_LABEL[item.channel] ?? item.channel;
    const reason = [
      `${channelLabel} #${rank}`,
      `本周 +${item.metrics.week2Pct.toFixed(2)}%`,
      `阴线 ${item.metrics.downDays}`,
      item.metrics.board,
      limitBlocked ? '打板观察' : '',
      riskBlocked ? '量价风险' : '',
    ].filter(Boolean).join(' · ');
    return {
      strategyKey: 'mainline-momentum',
      externalId: `mainline-momentum:${asOf}:${item.channel}:${item.code}`,
      code: item.code,
      name: item.name,
      signalDate: item.signalDate,
      entryDate: item.entryDate,
      side: 'BUY',
      channel: item.channel,
      price: item.price,
      kind: limitBlocked || riskBlocked ? 'blocked' : 'candidate',
      score: Math.max(0, 100 - (channelRank(item.channel) * 10) - rank),
      summary: reason,
      alertEligible,
      metrics: item.metrics,
      flags: item.flags,
    };
  });
}

function weeklySignalEntries(scan) {
  const originalPicks = Array.isArray(scan?.picks) ? scan.picks : [];
  const hasFallback = Array.isArray(scan?.recommendationPicks);
  const recommendationPicks = hasFallback ? scan.recommendationPicks : originalPicks.filter((pick) => !isLimitUpPick(pick));
  const boardWatchPicks = hasFallback
    ? (Array.isArray(scan?.boardWatchPicks) ? scan.boardWatchPicks : originalPicks.filter(isLimitUpPick))
    : originalPicks.filter(isLimitUpPick);
  const seen = new Set();
  const rows = [];
  for (const pick of recommendationPicks) {
    if (!pick?.code || seen.has(pick.code) || isLimitUpPick(pick)) continue;
    seen.add(pick.code);
    rows.push({ pick, index: rows.length, alertEligible: true, boardWatch: false });
  }
  for (const pick of boardWatchPicks) {
    if (!pick?.code || seen.has(pick.code)) continue;
    seen.add(pick.code);
    rows.push({ pick, index: rows.length, alertEligible: false, boardWatch: true });
  }
  return rows;
}

export function weeklySignalsFromScan(scan) {
  return weeklySignalEntries(scan).map(({ pick, index, alertEligible, boardWatch }) => {
    const flags = pick.flags ?? [];
    const limitNote = boardWatch || isLimitUpPick(pick)
      ? (flags.includes('oneWord') ? ' · 一字板·打板观察' : ' · 涨停·打板观察')
      : '';
    return {
      strategyKey: 'weekly-v1',
      externalId: `weekly-v1:${scan.entryDate}:${pick.code}`,
      code: pick.code,
      name: pick.name,
      signalDate: scan.signalDate,
      entryDate: scan.entryDate,
      side: 'BUY',
      channel: '周精选',
      price: pick.price,
      kind: alertEligible ? 'confirmed' : 'blocked',
      score: 100 - index,
      summary: `周涨 +${pick.week2Pct.toFixed(2)}% · 换手 ${pick.turnover.toFixed(2)}% · 60日新高 · 确认日 +${pick.pct.toFixed(2)}%${limitNote}`,
      alertEligible,
      metrics: {
        ...pick,
        trailPct: scan.options?.trail ?? 10,
        downStopDays: scan.options?.downStop ?? 2,
        maxHoldDays: scan.options?.maxHold ?? 60,
      },
      flags,
    };
  });
}

export function weeklyLiveSignalsFromScan(scan) {
  return weeklySignalEntries(scan).map(({ pick, index, alertEligible, boardWatch }) => {
    const flags = pick.flags ?? [];
    const limitNote = boardWatch || isLimitUpPick(pick)
      ? (flags.includes('oneWord') ? ' · 一字板·打板观察' : ' · 涨停·打板观察')
      : '';
    const dataBlocked = pick.volumeComplete === false;
    return {
      strategyKey: 'weekly-live',
      externalId: `weekly-live:${scan.entryDate}:${pick.code}`,
      code: pick.code,
      name: pick.name,
      signalDate: pick.signalDate ?? scan.entryDate,
      entryDate: scan.entryDate,
      side: 'BUY',
      channel: '实时精选',
      price: pick.price,
      kind: alertEligible ? 'confirmed' : 'blocked',
      score: 100 - index,
      summary: `本周第${pick.elapsedDays}日 +${pick.week2Pct.toFixed(2)}% · 实时换手 ${pick.turnover.toFixed(2)}%/${pick.turnoverCapPct.toFixed(2)}% · 60日新高 · 今日 +${pick.pct.toFixed(2)}%${limitNote}`,
      alertEligible: alertEligible && !dataBlocked,
      metrics: {
        ...pick,
        isRealtime: true,
        trailPct: scan.options?.trail ?? 10,
        downStopDays: scan.options?.downStop ?? 2,
        maxHoldDays: scan.options?.maxHold ?? 60,
      },
      flags,
    };
  });
}


export function weeklyFridaySignalsFromScan(scan) {
  return weeklySignalEntries(scan).map(({ pick, index, alertEligible, boardWatch }) => {
    const flags = pick.flags ?? [];
    const limitNote = boardWatch || isLimitUpPick(pick)
      ? (flags.includes('oneWord') ? ' · 一字板·打板观察' : ' · 涨停·打板观察')
      : '';
    const dataBlocked = pick.volumeComplete === false;
    return {
      strategyKey: 'weekly-friday',
      externalId: `weekly-friday:${scan.entryDate}:${pick.code}`,
      code: pick.code,
      name: pick.name,
      signalDate: pick.signalDate ?? scan.entryDate,
      entryDate: scan.entryDate,
      side: 'BUY',
      channel: '周五筛选',
      price: pick.price,
      kind: alertEligible ? 'candidate' : 'blocked',
      score: 100 - index,
      summary: `本周 +${pick.week2Pct.toFixed(2)}% · 换手 ${pick.turnover == null ? '—' : pick.turnover.toFixed(2)}% · 60日新高 · 周五 ${pick.pct.toFixed(2)}%${limitNote}`,
      alertEligible: alertEligible && !dataBlocked,
      metrics: {
        ...pick,
        trailPct: scan.options?.trail ?? 10,
        downStopDays: scan.options?.downStop ?? 2,
        maxHoldDays: scan.options?.maxHold ?? 60,
      },
      flags,
    };
  });
}

export function upsertSignals(db, { runId, strategyKey, records, now = new Date().toISOString() }) {
  const stmt = db.prepare(`
    INSERT INTO signals(
      run_id, strategy_key, external_id, code, name, signal_date, entry_date, side, channel,
      price, kind, score, summary, alert_eligible, metrics_json, flags_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(external_id) DO UPDATE SET
      run_id = excluded.run_id,
      strategy_key = excluded.strategy_key,
      code = excluded.code,
      name = excluded.name,
      signal_date = excluded.signal_date,
      entry_date = excluded.entry_date,
      side = excluded.side,
      channel = excluded.channel,
      price = excluded.price,
      kind = excluded.kind,
      score = excluded.score,
      summary = excluded.summary,
      alert_eligible = excluded.alert_eligible,
      metrics_json = excluded.metrics_json,
      flags_json = excluded.flags_json
  `);

  for (const item of records) {
    stmt.run(
      runId,
      strategyKey ?? item.strategyKey,
      item.externalId,
      item.code,
      item.name,
      item.signalDate,
      item.entryDate,
      item.side ?? 'BUY',
      item.channel ?? '',
      Number(item.price) || 0,
      item.kind ?? 'candidate',
      Number(item.score) || 0,
      item.summary ?? '',
      item.alertEligible ? 1 : 0,
      JSON.stringify(item.metrics ?? {}),
      JSON.stringify(item.flags ?? []),
      now,
    );
  }
  return records.length;
}

function latestSuccessRunIds(db, strategyKey = null) {
  const rows = db.prepare(`
    SELECT r.id, r.strategy_key
    FROM strategy_runs r
    WHERE r.status = 'SUCCESS'
      AND r.id = (
        SELECT MAX(r2.id) FROM strategy_runs r2
        WHERE r2.strategy_key = r.strategy_key AND r2.status = 'SUCCESS'
      )
      ${strategyKey ? 'AND r.strategy_key = ?' : ''}
  `).all(...(strategyKey ? [strategyKey] : []));
  return rows;
}

export function getLatestRuns(db, { strategyKey = null, limit = 20 } = {}) {
  const rows = db.prepare(`
    SELECT * FROM strategy_runs
    ${strategyKey ? 'WHERE strategy_key = ?' : ''}
    ORDER BY id DESC LIMIT ?
  `).all(...(strategyKey ? [strategyKey, limit] : [limit]));
  return rows.map((row) => ({
    ...row,
    meta: parseJsonSafe(row.meta_json, {}),
  }));
}

export function filterBlacklistedSignals(records = [], excludeCodes = new Set()) {
  const excluded = excludeCodes instanceof Set ? excludeCodes : new Set(excludeCodes ?? []);
  if (!excluded.size) return [...records];
  return records.filter((item) => !excluded.has(normalizeSecurityCode(item?.code) || item?.code));
}

export function getLatestSignals(db, { strategyKey = null, heldCodes = new Set(), excludeCodes = new Set() } = {}) {
  const runs = latestSuccessRunIds(db, strategyKey);
  if (!runs.length) return [];
  const runIds = runs.map((run) => run.id);
  const placeholders = runIds.map(() => '?').join(',');
  const excluded = excludeCodes instanceof Set ? excludeCodes : new Set(excludeCodes ?? []);
  const rows = db.prepare(`
    SELECT s.*,
           COALESCE(d.status, 'OPEN') AS decision_status,
           COALESCE(d.note, '') AS decision_note,
           (SELECT p.id FROM plans p WHERE p.signal_id = s.id AND p.status IN ('PLANNED', 'PARTIAL') ORDER BY p.id DESC LIMIT 1) AS active_plan_id
    FROM signals s
    LEFT JOIN signal_decisions d ON d.signal_id = s.id
    WHERE s.run_id IN (${placeholders})
    ORDER BY s.alert_eligible DESC,
             CASE s.strategy_key WHEN 'weekly-v1' THEN 0 WHEN 'weekly-live' THEN 1 WHEN 'weekly-friday' THEN 2 ELSE 3 END,
             s.score DESC, s.id DESC
  `).all(...runIds).filter((row) => !excluded.has(normalizeSecurityCode(row.code) || row.code));

  return rows.map((row) => {
    const flags = parseJsonSafe(row.flags_json, []);
    const alertEligible = Boolean(row.alert_eligible);
    const limitUp = flags.includes('limitUp') || flags.includes('oneWord');
    const recommendationBucket = limitUp ? 'BOARD_WATCH' : (alertEligible ? 'ACTIONABLE' : 'CANDIDATE');
    let decisionStatus = row.decision_status || 'OPEN';
    if (row.active_plan_id) decisionStatus = 'PLANNED';
    return {
      id: row.id,
      runId: row.run_id,
      strategyKey: row.strategy_key,
      strategyName: strategyName(row.strategy_key),
      externalId: row.external_id,
      code: row.code,
      name: row.name,
      signalDate: row.signal_date,
      entryDate: row.entry_date,
      side: row.side,
      channel: row.channel,
      channelLabel: CHANNEL_LABEL[row.channel] ?? row.channel,
      price: Number(row.price) || 0,
      kind: row.kind,
      score: Number(row.score) || 0,
      summary: row.summary,
      alertEligible,
      recommendationBucket,
      metrics: parseJsonSafe(row.metrics_json, {}),
      flags,
      limitUp,
      oneWord: flags.includes('oneWord'),
      decisionStatus,
      decisionNote: row.decision_note || '',
      activePlanId: row.active_plan_id ?? null,
      hasPosition: heldCodes.has(row.code),
      createdAt: row.created_at,
    };
  });
}

export function setSignalDecision(db, signalId, status, note = '') {
  const allowed = new Set(['OPEN', 'WATCHING', 'PLANNED', 'IGNORED']);
  if (!allowed.has(status)) throw new Error('无效的信号状态');
  const signal = db.prepare('SELECT id FROM signals WHERE id = ?').get(signalId);
  if (!signal) throw new Error('信号不存在');
  const now = new Date().toISOString();
  if (status === 'OPEN') {
    db.prepare('DELETE FROM signal_decisions WHERE signal_id = ?').run(signalId);
  } else {
    db.prepare(`
      INSERT INTO signal_decisions(signal_id, status, note, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(signal_id) DO UPDATE SET status = excluded.status, note = excluded.note, updated_at = excluded.updated_at
    `).run(signalId, status, note, now);
  }
  return { signalId, status, note };
}

export function findLatestMainlineCsv(root) {
  const outDir = join(root, 'out');
  if (!existsSync(outDir)) return null;
  const candidates = [];
  for (const name of readdirSync(outDir)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(name)) continue;
    const file = join(outDir, name, 'screen.csv');
    if (existsSync(file)) candidates.push({ asOf: name, file });
  }
  candidates.sort((a, b) => b.asOf.localeCompare(a.asOf));
  return candidates[0] ?? null;
}

export function loadMainlineSignalsFromDisk(root) {
  const found = findLatestMainlineCsv(root);
  if (!found) return { asOf: '', signals: [], file: '', mtimeMs: 0 };
  const text = readFileSync(found.file, 'utf8');
  return {
    asOf: found.asOf,
    signals: parseMainlineCsv(text, { asOf: found.asOf }),
    file: found.file,
    mtimeMs: statSync(found.file).mtimeMs,
  };
}

export function runMainlineScanProcess({ root, timeoutMs = 10 * 60 * 1000 }) {
  const script = join(root, '.dsh/skills/mainline-momentum-screen/scripts/screen.mjs');
  if (!existsSync(script)) return Promise.reject(new Error(`找不到主线动量脚本：${script}`));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, '--top', '30'], { cwd: root, env: process.env });
    let stdout = '';
    let stderr = '';
    let finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      child.kill('SIGTERM');
      reject(new Error('主线动量扫描超时'));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout = (stdout + chunk.toString()).slice(-64000); });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-64000); });
    child.on('error', (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`主线动量扫描失败（退出码 ${code}）\n${stderr.slice(-3000)}`));
    });
  });
}

export function runWeeklyScan({ root, today, liveQuotes }) {
  const scan = scanWeeklyLive({ cwd: root, today, liveQuotes });
  return {
    asOf: scan.entryDate,
    signalDate: scan.signalDate,
    today: scan.today,
    liveQuoteCount: scan.liveQuoteCount,
    usedLiveSnapshot: scan.usedLiveSnapshot,
    entryDataCount: scan.entryDataCount,
    signals: weeklySignalsFromScan(scan),
    scan,
    file: scan.usedLiveSnapshot
      ? `实时快照 + data/history (确认日 ${scan.entryDate})`
      : `data/history (确认日 ${scan.entryDate})`,
  };
}

/** 读取本周实时精选所需的已完成交易日全市场日线；优先命中 AShareHub 本地缓存。 */
export async function loadWeeklyRealtimeDailyBars({
  root,
  dataDir = join(root, 'data'),
  tradingDates = [],
  today,
  fetchImpl,
  includePriorWeeks = false,
}) {
  const window = resolveWeeklyRealtimeWindow({ tradingDates, asOfDate: today });
  const dateSet = new Set(window.currentWeekDates.filter((date) => date < window.runDate));
  if (includePriorWeeks) {
    if (window.prevWeekEnd) dateSet.add(window.prevWeekEnd);
    if (window.prev2WeekEnd) dateSet.add(window.prev2WeekEnd);
  }
  const neededDates = [...dateSet].sort();
  if (!neededDates.length) return { window, dailyBars: new Map(), missingDates: [], error: '' };

  const apiKey = loadApiKey(root);
  if (!apiKey) {
    return {
      window,
      dailyBars: new Map(),
      missingDates: neededDates,
      error: '未配置 AShareHub API Key，已退回本地日线数据',
    };
  }

  const dailyBars = new Map();
  const missingDates = [];
  let error = '';
  for (const date of neededDates) {
    try {
      const rows = await fetchDaily(date.replaceAll('-', ''), { fetchImpl, dataDir, apiKey });
      if (rows?.size) dailyBars.set(date, rows);
      else missingDates.push(date);
    } catch (errorCaught) {
      missingDates.push(date);
      error = String(errorCaught?.message || errorCaught);
    }
  }
  return { window, dailyBars, missingDates, error };
}

export function runWeeklyLiveScan({ root, today, liveQuotes, dailyBars }) {
  const scan = scanWeeklyRealtime({ cwd: root, today, liveQuotes, dailyBars });
  return {
    asOf: scan.entryDate,
    signalDate: scan.signalDate,
    today: scan.today,
    liveQuoteCount: scan.liveQuoteCount,
    usedLiveSnapshot: scan.usedLiveSnapshot,
    entryDataCount: scan.entryDataCount,
    signals: weeklyLiveSignalsFromScan(scan),
    scan,
    file: scan.usedLiveSnapshot
      ? `实时快照 + 本周日线 + data/history（本周第 ${scan.elapsedDays} 日）`
      : `数据/历史日线（本周第 ${scan.elapsedDays} 日）`,
  };
}

export function runWeeklyFridayScan({ root, today, liveQuotes, dailyBars }) {
  const scan = scanWeeklyFriday({ cwd: root, today, liveQuotes, dailyBars });
  return {
    asOf: scan.entryDate,
    signalDate: scan.signalDate,
    today: scan.today,
    liveQuoteCount: scan.liveQuoteCount,
    usedLiveSnapshot: scan.usedLiveSnapshot,
    entryDataCount: scan.entryDataCount,
    signals: weeklyFridaySignalsFromScan(scan),
    scan,
    file: scan.usedLiveSnapshot
      ? `实时快照 + 本周日线 + data/history（周五筛选 ${scan.entryDate}）`
      : `数据/历史日线（周五筛选 ${scan.entryDate}）`,
  };
}

export function strategySummary(db) {
  return STRATEGIES.map((strategy) => ({
    ...strategy,
    lastRun: db.prepare(`
      SELECT id, strategy_key, status, started_at, finished_at, message, meta_json
      FROM strategy_runs WHERE strategy_key = ? ORDER BY id DESC LIMIT 1
    `).get(strategy.key) ?? null,
    latestSignalCount: db.prepare(`
      SELECT COUNT(*) AS count FROM signals
      WHERE strategy_key = ? AND run_id = (
        SELECT id FROM strategy_runs WHERE strategy_key = ? AND status = 'SUCCESS' ORDER BY id DESC LIMIT 1
      )
    `).get(strategy.key, strategy.key)?.count ?? 0,
  }));
}
