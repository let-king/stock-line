#!/usr/bin/env node
/**
 * 策略记录控制中心 · 本地服务端
 *
 *   node control-center/server.mjs
 *   → http://127.0.0.1:4317
 *
 * 仅使用 Node 24 内置能力 + 本机 SQLite，不引入第三方依赖。服务只监听 127.0.0.1。
 */

import http from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  STRATEGIES,
  STRATEGY_BY_KEY,
  datePart,
  normalizeExecutedAt,
  round,
  shanghaiDate,
  shanghaiDateTime,
  strategyName,
} from './lib/config.mjs';
import {
  createBackup as makeDbBackup,
  getBlacklistCodes,
  getCashEvents,
  getPlans,
  getPriceMarks,
  listBlacklist,
  removeBlacklist,
  getRiskSettings,
  getSetting,
  getTrades,
  listBackups,
  logAudit,
  openDatabase,
  parseJson,
  recordEquitySnapshot,
  saveRiskSettings,
  upsertBlacklist,
  setSetting,
  upsertPriceMark,
  withTransaction,
  getAccount,
} from './lib/db.mjs';
import { computePortfolio } from './lib/ledger.mjs';
import { createMarketData } from './lib/market-data.mjs';
import { createSecurityCatalog, normalizeSecurityCode } from './lib/securities.mjs';
import { computeAlerts } from './lib/alerts.mjs';
import { computeAnalytics } from './lib/analytics.mjs';
import { estimateFees, previewPlan, validateTrade } from './lib/risk.mjs';
import {
  filterBlacklistedSignals,
  getLatestRuns,
  getLatestSignals,
  loadMainlineSignalsFromDisk,
  loadWeeklyRealtimeDailyBars,
  runMainlineScanProcess,
  runWeeklyFridayScan,
  runWeeklyLiveScan,
  runWeeklyScan,
  setSignalDecision,
  upsertSignals,
} from './lib/signals.mjs';
import { loadTradingDates } from '../.dsh/skills/mainline-momentum-screen/scripts/lib/weekly-picks-live.mjs';
import {
  backfillRecommendationDays,
  getValidationPayload as buildValidationPayload,
  latestTradingDateOnOrBefore,
  recordRecommendationSet,
  recordValidationObservations,
} from './lib/recommendations.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, '..');
const APP_DIR = join(__dirname, 'app');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

class HttpError extends Error {
  constructor(status, message, details = null) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, status, body, type = 'text/plain; charset=utf-8', headers = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new HttpError(413, '请求体过大');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, '请求 JSON 格式无效');
  }
}

function toNumberOrNull(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function csvLine(values) {
  return values.map(csvCell).join(',');
}

export function createControlCenter(options = {}) {
  const root = resolve(options.root ?? PROJECT_ROOT);
  const dataDir = resolve(options.dataDir ?? join(root, 'data'));
  const dbPath = resolve(options.dbPath ?? join(dataDir, 'control-center', 'control-center.sqlite'));
  const backupDir = resolve(options.backupDir ?? join(dataDir, 'control-center', 'backups'));
  const nowFn = options.now ?? (() => new Date());
  const today = () => shanghaiDate(nowFn());
  const nowIso = () => nowFn().toISOString();
  const db = openDatabase(dbPath);
  const market = createMarketData({ root, dataDir });
  const securities = createSecurityCatalog({ root, dataDir });
  const activeJobs = new Map();
  const getTradingDates = () => loadTradingDates(root);
  backfillRecommendationDays(db);

  // 上次进程异常退出时仍在 RUNNING 的任务标记为中断。
  db.prepare(`
    UPDATE strategy_runs
    SET status = 'FAILED', finished_at = ?, message = CASE WHEN message = '' THEN '服务重启，扫描任务中断' ELSE message END
    WHERE status = 'RUNNING'
  `).run(nowIso());

  function readPortfolioContext() {
    const riskSettings = getRiskSettings(db);
    const priceMarks = getPriceMarks(db);
    const tradesAll = getTrades(db, 1, { includeVoided: true });
    const cashEvents = getCashEvents(db, 1);
    const portfolio = computePortfolio({
      trades: tradesAll,
      cashEvents,
      priceLookup: (code) => market.resolvePrice(code, priceMarks),
      riskSettings,
    });
    return { riskSettings, priceMarks, tradesAll, cashEvents, portfolio };
  }

  function resolveSecurityIdentity(codeValue, nameValue) {
    const rawCode = String(codeValue ?? '').trim();
    let code = normalizeSecurityCode(rawCode);
    let name = String(nameValue ?? '').trim();
    if ((!code || !name) && (code || rawCode || name)) {
      const match = securities.lookup({ code: code || rawCode, name });
      if (match) {
        if (!code) code = match.code;
        if (!name) name = match.name;
      }
    }
    return { code: code || rawCode, name };
  }

  function assertBuyAllowed(side, code, name = '') {
    if (side !== 'BUY') return;
    const normalized = normalizeSecurityCode(code) || code;
    if (getBlacklistCodes(db).has(normalized)) {
      throw new HttpError(422, `该股票已在永久黑名单，禁止新建买入${name ? `：${name}` : ''}`, { code: normalized, blacklisted: true });
    }
  }

  function persistSnapshot(portfolio) {
    recordEquitySnapshot(db, 1, portfolio.summary, today());
  }

  function validationForContext(ctx, { limitDays = 10 } = {}) {
    const tradingDates = getTradingDates();
    return buildValidationPayload({
      db,
      getBars: market.getBars,
      getQuote: (code) => market.resolvePrice(code, ctx.priceMarks),
      tradingDates,
      riskSettings: ctx.riskSettings,
      today: today(),
      limitDays,
    });
  }

  function validateAfterActivity({ runId = null } = {}) {
    try {
      const ctx = readPortfolioContext();
      const tradingDates = getTradingDates();
      const referenceDate = latestTradingDateOnOrBefore(tradingDates, today()) || today();
      recordValidationObservations({
        db,
        tradingDates,
        riskSettings: ctx.riskSettings,
        referenceDate,
        getBars: market.getBars,
        getQuote: (code) => market.resolvePrice(code, ctx.priceMarks),
        runId,
        nowIso: nowIso(),
      });
    } catch (error) {
      console.error('[control-center] validation update failed:', error);
    }
  }

  function mapTrade(row, portfolio) {
    return {
      id: Number(row.id),
      accountId: Number(row.account_id),
      planId: row.plan_id == null ? null : Number(row.plan_id),
      strategyKey: row.strategy_key || '',
      strategyName: strategyName(row.strategy_key),
      code: row.code,
      name: row.name || '',
      side: row.side,
      price: round(row.price, 4),
      qty: round(row.qty, 4),
      fees: round(row.fees),
      notional: round(Number(row.price) * Number(row.qty)),
      executedAt: row.executed_at,
      reason: row.reason || '',
      notes: row.notes || '',
      risk: parseJson(row.risk_json, {}),
      voided: Boolean(row.voided_at),
      voidedAt: row.voided_at ?? null,
      voidReason: row.void_reason || '',
      createdAt: row.created_at,
      realizedPnl: portfolio.tradePnls.has(Number(row.id)) ? portfolio.tradePnls.get(Number(row.id)) : null,
      cashflow: portfolio.tradeCashflows.has(Number(row.id)) ? portfolio.tradeCashflows.get(Number(row.id)) : null,
    };
  }

  function mapPlan(row) {
    const labels = {
      PLANNED: '待执行',
      PARTIAL: '部分成交',
      FILLED: '已完成',
      CANCELLED: '已取消',
      EXPIRED: '已过期',
    };
    const plannedQty = Number(row.planned_qty) || 0;
    const filledQty = Number(row.filled_qty) || 0;
    return {
      id: Number(row.id),
      accountId: Number(row.account_id),
      strategyKey: row.strategy_key || '',
      strategyName: strategyName(row.strategy_key),
      signalId: row.signal_id == null ? null : Number(row.signal_id),
      code: row.code,
      name: row.name || '',
      side: row.side,
      status: row.status,
      statusLabel: labels[row.status] ?? row.status,
      plannedPrice: round(row.planned_price, 4),
      plannedQty: round(plannedQty, 4),
      filledQty: round(filledQty, 4),
      remainingQty: round(Math.max(0, plannedQty - filledQty), 4),
      progressPct: plannedQty > 0 ? round(Math.min(100, (filledQty / plannedQty) * 100)) : 0,
      stopPrice: row.stop_price == null ? null : round(row.stop_price, 4),
      trailPct: row.trail_pct == null ? null : round(row.trail_pct),
      maxHoldDays: row.max_hold_days == null ? null : Number(row.max_hold_days),
      downStopDays: row.down_stop_days == null ? null : Number(row.down_stop_days),
      thesis: row.thesis || '',
      validUntil: row.valid_until || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      signal: row.signal_id ? {
        date: row.signal_date || null,
        entryDate: row.signal_entry_date || null,
        channel: row.signal_channel || '',
        metrics: row.signal_metrics || {},
      } : null,
    };
  }

  function loadPlans() {
    return getPlans(db, 1).map(mapPlan);
  }

  function getStrategyCards(signals) {
    const runs = getLatestRuns(db, { limit: 100 });
    return STRATEGIES.map((strategy) => {
      const lastRun = runs.find((run) => run.strategy_key === strategy.key) ?? null;
      const lastSuccessRun = runs.find((run) => run.strategy_key === strategy.key && run.status === 'SUCCESS') ?? null;
      const mine = signals.filter((signal) => signal.strategyKey === strategy.key);
      const todaySignals = mine.filter((signal) => signal.isCurrent);
      const historySignals = mine.filter((signal) => !signal.isCurrent);
      const invalid = mine.filter((signal) => signal.validationStatus === 'INVALID').length;
      const unbuyable = mine.filter((signal) => signal.validationStatus === 'UNBUYABLE'
        || signal.oneWord || signal.limitUp).length;
      const active = mine.filter((signal) => signal.validationStatus !== 'INVALID'
        && signal.validationStatus !== 'UNBUYABLE'
        && !signal.oneWord && !signal.limitUp).length;
      const todayActionable = todaySignals.filter((signal) => !signal.relatedPlan
        && !signal.position
        && signal.decisionStatus !== 'IGNORED'
        && signal.alertEligible
        && signal.validationStatus !== 'INVALID'
        && signal.validationStatus !== 'UNBUYABLE'
        && !signal.oneWord && !signal.limitUp).length;
      const progressed = mine.filter((signal) => signal.relatedPlan || signal.position || signal.decisionStatus === 'PLANNED').length;
      return {
        ...strategy,
        lastRun,
        lastSuccessRun,
        latestSignalCount: mine.length,
        activeSignalCount: active,
        invalidSignalCount: invalid,
        unbuyableSignalCount: unbuyable,
        todaySignalCount: todaySignals.length,
        historySignalCount: historySignals.length,
        progressedSignalCount: progressed,
        todayActionableCount: todayActionable,
        alertEligibleCount: mine.filter((signal) => signal.alertEligible && signal.validationStatus !== 'INVALID').length,
      };
    });
  }

  function attachSignalValidation(signals, validation) {
    const referenceDate = validation?.referenceDate || '';
    const byStrategyCode = new Map();
    for (const group of validation?.days ?? []) {
      for (const item of group.items ?? []) {
        const key = `${item.strategyKey}:${item.code}`;
        if (!byStrategyCode.has(key)) byStrategyCode.set(key, item);
      }
    }
    return (signals ?? []).map((signal) => {
      const item = byStrategyCode.get(`${signal.strategyKey}:${signal.code}`);
      const signalDate = datePart(signal.entryDate || signal.signalDate || '');
      return {
        ...signal,
        isCurrent: Boolean(referenceDate && signalDate === referenceDate),
        validationStatus: item?.status ?? null,
        validationLabel: item?.statusLabel ?? '',
        validationBucket: item?.recommendationBucket ?? '',
        validationReasons: item?.reasons ?? [],
        validationStillValid: item?.stillValid ?? null,
        validationDate: item?.recommendationDate ?? null,
        validationCurrentReturnPct: item?.currentReturnPct ?? null,
        validationNextDayReturnPct: item?.nextDayReturnPct ?? null,
      };
    });
  }

  function attachSignalRelationships(signals, plans, portfolio) {
    const plansBySignal = new Map();
    for (const plan of plans) {
      if (plan.signalId == null) continue;
      const list = plansBySignal.get(plan.signalId) ?? [];
      list.push(plan);
      plansBySignal.set(plan.signalId, list);
    }
    const positionsByCode = new Map((portfolio.positions ?? []).map((position) => [position.code, position]));

    return (signals ?? []).map((signal) => {
      const planCandidates = (plansBySignal.get(signal.id) ?? []).filter((plan) => (
        plan.status === 'PLANNED' || plan.status === 'PARTIAL' || plan.status === 'FILLED'
      ));
      const relatedPlan = planCandidates.find((plan) => plan.status === 'PLANNED' || plan.status === 'PARTIAL')
        ?? planCandidates.find((plan) => plan.status === 'FILLED')
        ?? null;
      const position = positionsByCode.get(signal.code) ?? null;
      return {
        ...signal,
        relatedPlan: relatedPlan ? {
          id: relatedPlan.id,
          status: relatedPlan.status,
          statusLabel: relatedPlan.statusLabel,
          filledQty: relatedPlan.filledQty,
          plannedQty: relatedPlan.plannedQty,
          remainingQty: relatedPlan.remainingQty,
          progressPct: relatedPlan.progressPct,
          createdAt: relatedPlan.createdAt,
        } : null,
        position: position ? {
          code: position.code,
          qty: position.qty,
          avgCost: position.avgCost,
          currentPrice: position.currentPrice,
          pnlPct: position.pnlPct,
          strategyKey: position.strategyKey || '',
          planId: position.planId,
        } : null,
      };
    });
  }

  function loadEnrichedSignals(ctx, validation) {
    const plans = loadPlans();
    const heldCodes = new Set(ctx.portfolio.positions.map((position) => position.code));
    const excludeCodes = getBlacklistCodes(db);
    const signals = attachSignalRelationships(
      attachSignalValidation(getLatestSignals(db, { heldCodes, excludeCodes }), validation),
      plans,
      ctx.portfolio,
    );
    return { signals, plans };
  }

  function buildOverview({ persist = true } = {}) {
    const ctx = readPortfolioContext();
    const { portfolio, riskSettings } = ctx;
    const validation = validationForContext(ctx, { limitDays: 8 });
    const { signals, plans } = loadEnrichedSignals(ctx, validation);
    const alerts = computeAlerts({
      positions: portfolio.positions,
      signals,
      plans,
      getBars: market.getBars,
      riskSettings,
      currentDate: validation.referenceDate,
      excludeCodes: getBlacklistCodes(db),
    });
    const positions = alerts.positions;
    if (persist) persistSnapshot(portfolio);

    const allTrades = [...ctx.tradesAll]
      .sort((a, b) => String(b.executed_at).localeCompare(String(a.executed_at)) || Number(b.id) - Number(a.id))
      .map((row) => mapTrade(row, portfolio));
    const activePlans = plans.filter((plan) => plan.status === 'PLANNED' || plan.status === 'PARTIAL');
    const indicesSnapshot = getSetting(db, 'market_indices', null);
    const latestPriceAsOf = positions
      .map((position) => position.priceAsOf)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;

    return {
      generatedAt: nowIso(),
      today: today(),
      account: {
        id: 1,
        name: getAccount(db, 1)?.name ?? '主账户',
        currency: 'CNY',
        ...portfolio.summary,
      },
      positions,
      buyAlerts: alerts.buyAlerts,
      sellAlerts: alerts.sellAlerts,
      riskWatches: alerts.riskWatches,
      signals: signals.slice(0, 24),
      plans: activePlans.slice(0, 12),
      trades: allTrades.slice(0, 15),
      strategies: getStrategyCards(signals),
      indices: indicesSnapshot?.indices ?? [],
      indicesFetchedAt: indicesSnapshot?.fetchedAt ?? null,
      riskSettings,
      validation: {
        summary: validation.summary,
        yesterday: validation.yesterday,
        yesterdayGroups: validation.yesterdayGroups,
        todayGroup: validation.todayGroup,
        todayGroups: validation.todayGroups,
        invalidItems: validation.invalidItems,
        previousTradingDate: validation.previousTradingDate,
        todayIsTradingDay: validation.todayIsTradingDay,
      },
      priceSummary: {
        staleCount: positions.filter((position) => position.isStale).length,
        latestAsOf: latestPriceAsOf,
        hasLiveQuote: positions.some((position) => position.priceSource === 'live'),
      },
      warnings: portfolio.warnings,
    };
  }

  function getSignalsPayload() {
    const ctx = readPortfolioContext();
    const validation = validationForContext(ctx, { limitDays: 8 });
    const { signals } = loadEnrichedSignals(ctx, validation);
    return {
      generatedAt: nowIso(),
      today: today(),
      signals,
      runs: getLatestRuns(db, { limit: 25 }),
      strategies: getStrategyCards(signals),
    };
  }

  function getPlansPayload() {
    const plans = loadPlans();
    return { generatedAt: nowIso(), plans };
  }

  function getTradesPayload() {
    const ctx = readPortfolioContext();
    const trades = [...ctx.tradesAll]
      .sort((a, b) => String(b.executed_at).localeCompare(String(a.executed_at)) || Number(b.id) - Number(a.id))
      .map((row) => mapTrade(row, ctx.portfolio));
    return { generatedAt: nowIso(), trades, summary: ctx.portfolio.summary };
  }

  function getAnalyticsPayload() {
    const ctx = readPortfolioContext();
    const analytics = computeAnalytics({
      portfolio: ctx.portfolio,
      trades: ctx.tradesAll,
      cashEvents: ctx.cashEvents,
      getBars: market.getBars,
      today: today(),
    });
    return { generatedAt: nowIso(), ...analytics };
  }

  function getValidationApiPayload({ limitDays = 40 } = {}) {
    const ctx = readPortfolioContext();
    return validationForContext(ctx, { limitDays });
  }

  function getSettingsPayload() {
    const ctx = readPortfolioContext();
    const validation = validationForContext(ctx, { limitDays: 8 });
    const { signals: enrichedSignals } = loadEnrichedSignals(ctx, validation);
    const cashEvents = [...ctx.cashEvents]
      .sort((a, b) => String(b.happened_at).localeCompare(String(a.happened_at)) || Number(b.id) - Number(a.id))
      .map((event) => ({ ...event, amount: round(event.amount) }));
    return {
      generatedAt: nowIso(),
      today: today(),
      riskSettings: ctx.riskSettings,
      account: ctx.portfolio.summary,
      cashEvents,
      backups: listBackups(backupDir),
      blacklist: listBlacklist(db),
      strategies: getStrategyCards(enrichedSignals),
      paths: {
        root,
        dataDir,
        dbPath,
        backupDir,
      },
      meta: {
        localOnly: true,
        host: '127.0.0.1',
        node: process.version,
      },
    };
  }

  function resolveSignal(signalId) {
    if (signalId == null || signalId === '') return null;
    const row = db.prepare('SELECT * FROM signals WHERE id = ?').get(Number(signalId));
    if (!row) throw new HttpError(404, '信号不存在');
    return {
      ...row,
      metrics: parseJson(row.metrics_json, {}),
      flags: parseJson(row.flags_json, []),
    };
  }

  function buildPlanDraft(body) {
    const signal = resolveSignal(body.signalId);
    const riskSettings = getRiskSettings(db);
    const strategyKey = body.strategyKey || signal?.strategy_key || '';
    const policy = STRATEGY_BY_KEY.get(strategyKey)?.exitPolicy ?? {};
    const side = body.side === 'SELL' ? 'SELL' : 'BUY';
    const identity = signal
      ? { code: signal.code, name: signal.name }
      : resolveSecurityIdentity(body.code, body.name);
    const code = identity.code;
    const name = identity.name;
    const plannedPrice = Number(body.plannedPrice ?? signal?.price) || 0;
    const plannedQtyRaw = body.plannedQty;
    const defaultStop = plannedPrice > 0 ? round(plannedPrice * (1 - (Number(riskSettings.defaultStopPct) || 8) / 100), 4) : null;
    const stopPrice = body.stopPrice == null || body.stopPrice === ''
      ? (side === 'BUY' ? defaultStop : null)
      : toNumberOrNull(body.stopPrice);
    return {
      signal,
      strategyKey,
      side,
      code,
      name,
      plannedPrice,
      plannedQtyRaw,
      stopPrice,
      trailPct: body.trailPct == null || body.trailPct === ''
        ? (policy.trailPct ?? riskSettings.defaultTrailPct)
        : toNumberOrNull(body.trailPct),
      maxHoldDays: body.maxHoldDays == null || body.maxHoldDays === ''
        ? (policy.maxHoldDays ?? riskSettings.defaultMaxHoldDays)
        : toNumberOrNull(body.maxHoldDays),
      downStopDays: body.downStopDays == null || body.downStopDays === ''
        ? (policy.downStopDays ?? riskSettings.defaultDownStopDays)
        : toNumberOrNull(body.downStopDays),
      thesis: String(body.thesis ?? '').trim(),
      validUntil: body.validUntil ? String(body.validUntil).slice(0, 10) : null,
      metrics: signal?.metrics ?? {},
    };
  }

  function planPreview({ body }) {
    const ctx = readPortfolioContext();
    let signal = null;
    if (body.signalId != null && body.signalId !== '') signal = resolveSignal(body.signalId);
    const identity = signal
      ? { code: signal.code, name: signal.name }
      : resolveSecurityIdentity(body.code, body.name);
    let draft = {
      ...body,
      code: identity.code,
      name: identity.name,
      plannedPrice: body.plannedPrice ?? signal?.price ?? 0,
      strategyKey: body.strategyKey || signal?.strategy_key || '',
      thesis: String(body.thesis ?? '').trim(),
      validUntil: body.validUntil ? String(body.validUntil).slice(0, 10) : null,
    };
    const defaultPolicy = STRATEGY_BY_KEY.get(draft.strategyKey)?.exitPolicy ?? {};
    if (draft.stopPrice == null || draft.stopPrice === '') {
      if (draft.side !== 'SELL' && Number(draft.plannedPrice) > 0) {
        draft.stopPrice = round(Number(draft.plannedPrice) * (1 - (ctx.riskSettings.defaultStopPct || 8) / 100), 4);
      }
    }
    if (draft.trailPct == null || draft.trailPct === '') draft.trailPct = defaultPolicy.trailPct ?? ctx.riskSettings.defaultTrailPct;
    if (draft.maxHoldDays == null || draft.maxHoldDays === '') draft.maxHoldDays = defaultPolicy.maxHoldDays ?? ctx.riskSettings.defaultMaxHoldDays;
    if (draft.downStopDays == null || draft.downStopDays === '') draft.downStopDays = defaultPolicy.downStopDays ?? ctx.riskSettings.defaultDownStopDays;

    assertBuyAllowed(draft.side === 'SELL' ? 'SELL' : 'BUY', draft.code, draft.name);
    let preview = previewPlan({ portfolio: ctx.portfolio, riskSettings: ctx.riskSettings, draft });
    if ((draft.plannedQty == null || draft.plannedQty === '') && draft.side !== 'SELL') {
      draft = { ...draft, plannedQty: preview.suggestedQty };
      preview = previewPlan({ portfolio: ctx.portfolio, riskSettings: ctx.riskSettings, draft });
    }
    return { preview, draft, signal };
  }

  function createPlan(body) {
    const prepared = planPreview({ body });
    const { preview, signal } = prepared;
    let draft = prepared.draft;
    if (draft.side === 'BUY' && (draft.plannedQty == null || draft.plannedQty === '' || Number(draft.plannedQty) <= 0)) {
      draft = { ...draft, plannedQty: preview.suggestedQty };
    }
    if (draft.side === 'SELL' && (draft.plannedQty == null || draft.plannedQty === '' || Number(draft.plannedQty) <= 0)) {
      const position = readPortfolioContext().portfolio.positions.find((item) => item.code === draft.code);
      draft = { ...draft, plannedQty: position?.qty ?? 0 };
    }
    const finalPreview = previewPlan({
      portfolio: readPortfolioContext().portfolio,
      riskSettings: getRiskSettings(db),
      draft,
    });
    if (!(Number(draft.plannedQty) > 0)) {
      throw new HttpError(422, '无法确定计划数量，请填写数量或先入金', { preview: finalPreview });
    }
    if (finalPreview.errors.length) {
      throw new HttpError(422, '计划未通过风险检查', { errors: finalPreview.errors, warnings: finalPreview.warnings, preview: finalPreview });
    }
    if (signal) {
      const existing = db.prepare("SELECT id FROM plans WHERE signal_id = ? AND status IN ('PLANNED','PARTIAL') ORDER BY id DESC LIMIT 1").get(signal.id);
      if (existing) throw new HttpError(409, '该信号已有进行中的交易计划', { existingPlanId: Number(existing.id) });
    }
    if (draft.validUntil && !/^\d{4}-\d{2}-\d{2}$/.test(draft.validUntil)) {
      throw new HttpError(422, '计划有效期格式不正确');
    }

    const now = nowIso();
    let planId;
    withTransaction(db, () => {
      const result = db.prepare(`
        INSERT INTO plans(
          account_id, strategy_key, signal_id, code, name, side, status,
          planned_price, planned_qty, filled_qty, stop_price, trail_pct, max_hold_days,
          down_stop_days, thesis, valid_until, created_at, updated_at
        ) VALUES (1, ?, ?, ?, ?, ?, 'PLANNED', ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        draft.strategyKey || '',
        signal?.id ?? null,
        draft.code,
        draft.name || draft.code,
        draft.side,
        Number(draft.plannedPrice),
        Number(draft.plannedQty),
        draft.stopPrice == null ? null : Number(draft.stopPrice),
        draft.trailPct == null ? null : Number(draft.trailPct),
        draft.maxHoldDays == null ? null : Math.round(Number(draft.maxHoldDays)),
        draft.downStopDays == null ? null : Math.round(Number(draft.downStopDays)),
        draft.thesis || '',
        draft.validUntil,
        now,
        now,
      );
      planId = Number(result.lastInsertRowid);
      if (signal) {
        db.prepare(`
          INSERT INTO signal_decisions(signal_id, status, note, updated_at)
          VALUES (?, 'PLANNED', ?, ?)
          ON CONFLICT(signal_id) DO UPDATE SET status = 'PLANNED', note = excluded.note, updated_at = excluded.updated_at
        `).run(signal.id, '已创建交易计划', now);
      }
      logAudit(db, {
        entityType: 'plan',
        entityId: planId,
        action: 'CREATE',
        detail: { code: draft.code, side: draft.side, qty: Number(draft.plannedQty), price: Number(draft.plannedPrice), warnings: finalPreview.warnings },
      });
    });

    const plan = loadPlans().find((item) => item.id === planId);
    return { plan, warnings: finalPreview.warnings, preview: finalPreview };
  }

  function cancelPlan(planId) {
    const row = db.prepare('SELECT * FROM plans WHERE id = ?').get(Number(planId));
    if (!row) throw new HttpError(404, '交易计划不存在');
    if (row.status === 'FILLED' || row.status === 'CANCELLED' || row.status === 'EXPIRED') {
      throw new HttpError(409, `计划状态为 ${row.status}，不能取消`);
    }
    const now = nowIso();
    withTransaction(db, () => {
      db.prepare("UPDATE plans SET status = 'CANCELLED', updated_at = ? WHERE id = ?").run(now, Number(planId));
      if (row.signal_id) {
        const other = db.prepare("SELECT id FROM plans WHERE signal_id = ? AND id <> ? AND status IN ('PLANNED','PARTIAL') LIMIT 1").get(row.signal_id, Number(planId));
        if (!other) setSignalDecision(db, row.signal_id, 'OPEN', '');
      }
      logAudit(db, { entityType: 'plan', entityId: Number(planId), action: 'CANCEL', detail: { code: row.code } });
    });
    return { plan: loadPlans().find((item) => item.id === Number(planId)) };
  }

  function previewTrade(body) {
    const ctx = readPortfolioContext();
    const plan = body.planId ? loadPlans().find((item) => item.id === Number(body.planId)) : null;
    if (body.planId && !plan) throw new HttpError(404, '交易计划不存在');
    const executedAt = normalizeExecutedAt(body.executedAt || shanghaiDateTime(nowFn()), nowFn());
    const fees = body.fees == null || body.fees === '' ? null : Number(body.fees);
    const identity = plan
      ? { code: plan.code, name: plan.name }
      : resolveSecurityIdentity(body.code, body.name);
    const trade = {
      side: plan?.side ?? body.side,
      code: identity.code,
      name: identity.name,
      price: Number(body.price ?? plan?.plannedPrice) || 0,
      qty: Number(body.qty) || 0,
      fees,
      executedAt,
      reason: body.reason ?? '',
      stopPrice: body.stopPrice,
    };
    const rawPlan = plan ? {
      code: plan.code,
      side: plan.side,
      planned_price: plan.plannedPrice,
      planned_qty: plan.plannedQty,
      filled_qty: plan.filledQty,
      status: plan.status,
      stop_price: plan.stopPrice,
    } : null;
    assertBuyAllowed(trade.side, trade.code, trade.name);
    const preview = validateTrade({ portfolio: ctx.portfolio, riskSettings: ctx.riskSettings, trade, plan: rawPlan });
    return {
      preview,
      feesEstimated: fees == null,
      estimatedFees: estimateFees({ side: trade.side, price: trade.price, qty: trade.qty, riskSettings: ctx.riskSettings }),
      executedAt,
    };
  }

  function recordTrade(body) {
    const ctx = readPortfolioContext();
    const plan = body.planId ? loadPlans().find((item) => item.id === Number(body.planId)) : null;
    if (body.planId && !plan) throw new HttpError(404, '交易计划不存在');
    if (plan && plan.status === 'CANCELLED') throw new HttpError(409, '已取消的计划不能记录成交');

    let executedAt;
    try {
      executedAt = normalizeExecutedAt(body.executedAt || shanghaiDateTime(nowFn()), nowFn());
    } catch (error) {
      throw new HttpError(422, error.message);
    }
    const side = plan?.side ?? body.side;
    const identity = plan
      ? { code: plan.code, name: plan.name }
      : resolveSecurityIdentity(body.code, body.name);
    const code = identity.code;
    const name = identity.name;
    const price = Number(body.price ?? plan?.plannedPrice) || 0;
    const qty = Number(body.qty) || 0;
    const riskSettings = ctx.riskSettings;
    const providedFees = body.fees == null || body.fees === '' ? null : Number(body.fees);
    const fees = providedFees == null ? estimateFees({ side, price, qty, riskSettings }) : providedFees;
    const rawPlan = plan ? {
      code: plan.code,
      side: plan.side,
      planned_price: plan.plannedPrice,
      planned_qty: plan.plannedQty,
      filled_qty: plan.filledQty,
      status: plan.status,
      stop_price: plan.stopPrice,
    } : null;
    assertBuyAllowed(side, code, name);
    const validation = validateTrade({
      portfolio: ctx.portfolio,
      riskSettings,
      trade: { side, code, name, price, qty, fees, executedAt, reason: String(body.reason ?? '').trim(), stopPrice: body.stopPrice },
      plan: rawPlan,
    });
    if (validation.errors.length) {
      throw new HttpError(422, '成交未通过校验', { errors: validation.errors, warnings: validation.warnings, preview: validation });
    }
    if (validation.warnings.length && !body.confirmWarnings) {
      throw new HttpError(409, '存在风险提示，请核对后确认记录', { code: 'WARNINGS_REQUIRED', warnings: validation.warnings, preview: validation });
    }

    const strategyKey = plan?.strategyKey ?? (body.strategyKey || '');
    const policy = STRATEGY_BY_KEY.get(strategyKey)?.exitPolicy ?? {};
    const riskSnapshot = plan ? {
      stopPrice: plan.stopPrice,
      trailPct: plan.trailPct,
      maxHoldDays: plan.maxHoldDays,
      downStopDays: plan.downStopDays,
    } : (side === 'BUY' ? {
      stopPrice: toNumberOrNull(body.stopPrice),
      trailPct: toNumberOrNull(body.trailPct) ?? policy.trailPct ?? riskSettings.defaultTrailPct,
      maxHoldDays: toNumberOrNull(body.maxHoldDays) ?? policy.maxHoldDays ?? riskSettings.defaultMaxHoldDays,
      downStopDays: toNumberOrNull(body.downStopDays) ?? policy.downStopDays ?? riskSettings.defaultDownStopDays,
    } : {});

    const now = nowIso();
    let tradeId;
    withTransaction(db, () => {
      const result = db.prepare(`
        INSERT INTO trades(
          account_id, plan_id, strategy_key, code, name, side, price, qty, fees,
          executed_at, reason, notes, risk_json, created_at
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        plan?.id ?? null,
        strategyKey,
        code,
        name || code,
        side,
        price,
        qty,
        fees,
        executedAt,
        String(body.reason ?? '').trim(),
        String(body.notes ?? '').trim(),
        JSON.stringify(riskSnapshot),
        now,
      );
      tradeId = Number(result.lastInsertRowid);

      if (plan) {
        const newFilled = Number(plan.filledQty) + qty;
        const status = newFilled + 1e-6 >= Number(plan.plannedQty) ? 'FILLED' : 'PARTIAL';
        db.prepare('UPDATE plans SET filled_qty = ?, status = ?, updated_at = ? WHERE id = ?')
          .run(newFilled, status, now, plan.id);
        if (plan.signalId) {
          db.prepare(`
            INSERT INTO signal_decisions(signal_id, status, note, updated_at)
            VALUES (?, 'PLANNED', ?, ?)
            ON CONFLICT(signal_id) DO UPDATE SET status = 'PLANNED', updated_at = excluded.updated_at
          `).run(plan.signalId, '已记录成交', now);
        }
      }
      logAudit(db, {
        entityType: 'trade',
        entityId: tradeId,
        action: 'CREATE',
        detail: { code, side, price, qty, fees, planId: plan?.id ?? null, warnings: validation.warnings },
      });
    });

    const overview = buildOverview({ persist: false });
    persistSnapshot(readPortfolioContext().portfolio);
    const trade = getTrades(db, 1, { includeVoided: true }).find((row) => Number(row.id) === tradeId);
    return { trade: trade ? mapTrade(trade, readPortfolioContext().portfolio) : null, overview };
  }

  function voidTrade(tradeId, reason) {
    const row = db.prepare('SELECT * FROM trades WHERE id = ?').get(Number(tradeId));
    if (!row) throw new HttpError(404, '成交记录不存在');
    if (row.voided_at) throw new HttpError(409, '该成交已作废');
    const note = String(reason ?? '').trim();
    if (!note) throw new HttpError(422, '请填写作废原因');
    const now = nowIso();
    withTransaction(db, () => {
      db.prepare('UPDATE trades SET voided_at = ?, void_reason = ? WHERE id = ?').run(now, note, Number(tradeId));
      if (row.plan_id) {
        const filled = db.prepare('SELECT COALESCE(SUM(qty), 0) AS qty FROM trades WHERE plan_id = ? AND voided_at IS NULL').get(row.plan_id).qty;
        const plan = db.prepare('SELECT * FROM plans WHERE id = ?').get(row.plan_id);
        if (plan && !['CANCELLED', 'EXPIRED'].includes(plan.status)) {
          const status = Number(filled) + 1e-6 >= Number(plan.planned_qty) ? 'FILLED' : (Number(filled) > 0 ? 'PARTIAL' : 'PLANNED');
          db.prepare('UPDATE plans SET filled_qty = ?, status = ?, updated_at = ? WHERE id = ?').run(Number(filled), status, now, plan.id);
        }
      }
      logAudit(db, { entityType: 'trade', entityId: Number(tradeId), action: 'VOID', detail: { code: row.code, reason: note } });
    });
    return { overview: buildOverview() };
  }

  function recordCash(body) {
    const type = String(body.type ?? '').toUpperCase();
    if (!['DEPOSIT', 'WITHDRAW', 'DIVIDEND', 'ADJUSTMENT'].includes(type)) {
      throw new HttpError(422, '资金流水类型无效');
    }
    const rawAmount = Number(body.amount);
    if (!Number.isFinite(rawAmount) || rawAmount === 0) throw new HttpError(422, '金额必须是非零数字');
    const signed = type === 'WITHDRAW' ? -Math.abs(rawAmount) : type === 'ADJUSTMENT' ? rawAmount : Math.abs(rawAmount);
    const ctx = readPortfolioContext();
    if (ctx.portfolio.summary.cash + signed < -0.01) {
      throw new HttpError(422, `现金不足，当前可用 ${ctx.portfolio.summary.cash.toFixed(2)} 元`);
    }
    const happenedAt = normalizeExecutedAt(body.happenedAt || shanghaiDateTime(nowFn()), nowFn());
    const note = String(body.note ?? '').trim();
    let eventId;
    withTransaction(db, () => {
      const result = db.prepare(`
        INSERT INTO cash_events(account_id, type, amount, happened_at, note, created_at)
        VALUES (1, ?, ?, ?, ?, ?)
      `).run(type, signed, happenedAt, note, nowIso());
      eventId = Number(result.lastInsertRowid);
      logAudit(db, { entityType: 'cash_event', entityId: eventId, action: 'CREATE', detail: { type, amount: signed, note } });
    });
    const overview = buildOverview();
    return {
      event: db.prepare('SELECT * FROM cash_events WHERE id = ?').get(eventId),
      overview,
    };
  }

  async function refreshQuotes() {
    const ctx = readPortfolioContext();
    const heldCodes = new Set(ctx.portfolio.positions.map((position) => position.code));
    const signals = getLatestSignals(db, { heldCodes });
    const codes = new Set(ctx.portfolio.positions.map((position) => position.code));
    for (const signal of signals) {
      if (codes.size >= 260) break;
      codes.add(signal.code);
    }
    const cutoff = new Date(Date.parse(`${today()}T00:00:00Z`) - 90 * 86400000).toISOString().slice(0, 10);
    const recentRecs = db.prepare(`
      SELECT dr.code, MAX(d.recommendation_date) AS recommendation_date
      FROM daily_recommendations dr
      JOIN recommendation_days d ON d.id = dr.day_id
      WHERE d.recommendation_date >= ?
      GROUP BY dr.code
      ORDER BY recommendation_date DESC
      LIMIT 200
    `).all(cutoff);
    for (const row of recentRecs) {
      if (codes.size >= 300) break;
      codes.add(row.code);
    }
    const recentBarCodes = recentRecs
      .filter((row) => row.recommendation_date < today())
      .map((row) => row.code)
      .slice(0, 60);
    let result;
    try {
      result = await market.refreshLiveQuotes([...codes], { fetchImpl: options.fetchImpl });
    } catch (error) {
      throw new HttpError(502, `行情刷新失败：${error.message}`);
    }
    withTransaction(db, () => {
      for (const quote of result.quotes) upsertPriceMark(db, quote);
      setSetting(db, 'market_indices', { fetchedAt: result.fetchedAt, indices: result.indices });
      logAudit(db, {
        entityType: 'market',
        entityId: null,
        action: 'REFRESH_QUOTES',
        detail: { quoteCount: result.quotes.length, codes: [...codes], fetchedAt: result.fetchedAt },
      });
    });
    let barsUpdated = 0;
    if (recentBarCodes.length) {
      try {
        const barsResult = await market.refreshRecentBars(recentBarCodes, { limit: 20, fetchImpl: options.fetchImpl });
        barsUpdated = barsResult.updated;
      } catch (error) {
        console.warn('[control-center] recent bars refresh failed:', error?.message ?? error);
      }
    }
    validateAfterActivity();
    return {
      ...buildOverview(),
      refreshed: { quoteCount: result.quotes.length, indexCount: result.indices.length, barsUpdated, fetchedAt: result.fetchedAt },
    };
  }

  async function refreshPositions() {
    const ctx = readPortfolioContext();
    const codes = [...new Set(ctx.portfolio.positions.map((position) => position.code))];
    if (!codes.length) {
      return {
        ...buildOverview(),
        refreshed: { positionCount: 0, quoteCount: 0, barsUpdated: 0, missing: [], fetchedAt: shanghaiDateTime(nowFn()) },
      };
    }
    let result;
    try {
      result = await market.refreshLiveQuotes(codes, { fetchImpl: options.fetchImpl });
    } catch (error) {
      throw new HttpError(502, `持仓行情更新失败：${error.message}`);
    }
    let barsUpdated = 0;
    try {
      const barsResult = await market.refreshRecentBars(codes, { limit: 20, fetchImpl: options.fetchImpl });
      barsUpdated = barsResult.updated;
    } catch (error) {
      console.warn('[control-center] position recent bars refresh failed:', error?.message ?? error);
    }
    const quotedCodes = new Set(result.quotes.map((quote) => quote.code));
    const missing = codes.filter((code) => !quotedCodes.has(code));
    withTransaction(db, () => {
      for (const quote of result.quotes) upsertPriceMark(db, quote);
      setSetting(db, 'market_indices', { fetchedAt: result.fetchedAt, indices: result.indices });
      logAudit(db, {
        entityType: 'positions',
        entityId: null,
        action: 'REFRESH_POSITIONS',
        detail: { codes, quoteCount: result.quotes.length, barsUpdated, missing, fetchedAt: result.fetchedAt },
      });
    });
    validateAfterActivity();
    return {
      ...buildOverview(),
      refreshed: {
        positionCount: codes.length,
        quoteCount: result.quotes.length,
        barsUpdated,
        missing,
        fetchedAt: result.fetchedAt,
      },
    };
  }

  function updateSettings(body) {
    const risk = saveRiskSettings(db, body.risk ?? body);
    logAudit(db, { entityType: 'settings', entityId: null, action: 'UPDATE_RISK', detail: risk });
    return { riskSettings: risk, settings: getSettingsPayload() };
  }

  function getBlacklistPayload() {
    return { blacklist: listBlacklist(db), generatedAt: nowIso() };
  }

  function addBlacklistItem(body = {}) {
    const identity = resolveSecurityIdentity(body.code, body.name);
    const code = normalizeSecurityCode(identity.code);
    if (!code) throw new HttpError(422, '无法识别股票代码或名称');
    const name = identity.name || String(body.name ?? '').trim() || code;
    const reason = String(body.reason ?? '').trim();
    const row = upsertBlacklist(db, { code, name, reason });
    logAudit(db, { entityType: 'blacklist', entityId: null, action: 'ADD', detail: { code, name, reason } });
    return {
      item: {
        code: row.code,
        name: row.name || '',
        reason: row.reason || '',
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
      blacklist: listBlacklist(db),
    };
  }

  function deleteBlacklistItem(codeValue) {
    const code = normalizeSecurityCode(codeValue);
    if (!code) throw new HttpError(422, '股票代码格式不正确');
    const removed = removeBlacklist(db, code);
    if (removed) logAudit(db, { entityType: 'blacklist', entityId: null, action: 'REMOVE', detail: { code } });
    return { removed, code, blacklist: listBlacklist(db) };
  }

  function createBackup() {
    const backup = makeDbBackup(db, backupDir);
    logAudit(db, { entityType: 'backup', entityId: null, action: 'CREATE', detail: backup });
    return { backup, backups: listBackups(backupDir) };
  }

  function exportTradesCsv() {
    const ctx = readPortfolioContext();
    const rows = [...ctx.tradesAll]
      .sort((a, b) => String(b.executed_at).localeCompare(String(a.executed_at)) || Number(b.id) - Number(a.id));
    const header = ['成交时间', '代码', '名称', '方向', '价格', '数量', '费用', '成交额', '已实现盈亏', '策略', '计划ID', '原因', '备注', '作废', '作废原因'];
    const lines = [
      csvLine(header),
      ...rows.map((row) => {
        const trade = mapTrade(row, ctx.portfolio);
        return csvLine([
          trade.executedAt, trade.code, trade.name, trade.side === 'BUY' ? '买入' : '卖出',
          trade.price, trade.qty, trade.fees, trade.notional, trade.realizedPnl ?? '',
          trade.strategyName, trade.planId ?? '', trade.reason, trade.notes, trade.voided ? '是' : '否', trade.voidReason,
        ]);
      }),
    ];
    return `\ufeff${lines.join('\r\n')}\r\n`;
  }

  function exportPositionsCsv() {
    const ctx = readPortfolioContext();
    const alerts = computeAlerts({
      positions: ctx.portfolio.positions,
      signals: [],
      plans: [],
      getBars: market.getBars,
      riskSettings: ctx.riskSettings,
    });
    const header = ['代码', '名称', '数量', '平均成本', '现价', '市值', '浮动盈亏', '盈亏%', '仓位%', '止损线', '回撤线', '持有交易日', '策略', '价格时间'];
    const lines = [
      csvLine(header),
      ...alerts.positions.map((p) => csvLine([
        p.code, p.name, p.qty, p.avgCost, p.currentPrice, p.marketValue, p.unrealizedPnl, p.pnlPct,
        p.weightPct, p.stopLine ?? '', p.trailingLine ?? '', p.holdDays ?? '', strategyName(p.strategyKey), p.priceAsOf ?? '',
      ])),
    ];
    return `\ufeff${lines.join('\r\n')}\r\n`;
  }

  function getRun(runId) {
    const row = db.prepare('SELECT * FROM strategy_runs WHERE id = ?').get(Number(runId));
    if (!row) return null;
    return { ...row, meta: parseJson(row.meta_json, {}) };
  }

  function startStrategyRun(strategyKey) {
    if (!STRATEGY_BY_KEY.has(strategyKey)) throw new HttpError(404, `未知策略：${strategyKey}`);
    const activeId = activeJobs.get(strategyKey);
    if (activeId) return getRun(activeId);

    const startedAt = nowIso();
    const result = db.prepare(`
      INSERT INTO strategy_runs(strategy_key, status, started_at, message, meta_json, log)
      VALUES (?, 'RUNNING', ?, '正在扫描…', '{}', '')
    `).run(strategyKey, startedAt);
    const runId = Number(result.lastInsertRowid);
    activeJobs.set(strategyKey, runId);

    const startedAtMs = Date.now();
    (async () => {
      try {
        let imported = 0;
        let meta = {};
        let log = '';
        let message = '';

        if (strategyKey === 'mainline-momentum') {
          const processResult = await runMainlineScanProcess({ root });
          const loaded = loadMainlineSignalsFromDisk(root);
          if (!loaded.file || loaded.mtimeMs < startedAtMs - 2000) {
            throw new Error('主线动量扫描未生成本轮新结果，已保留上一版信号');
          }
          const mainlineBlacklist = getBlacklistCodes(db);
          const importedSignals = filterBlacklistedSignals(loaded.signals, mainlineBlacklist);
          imported = importedSignals.length;
          const actionableCount = importedSignals.filter((item) => item.alertEligible).length;
          const boardWatchCount = importedSignals.filter((item) => (item.flags ?? []).some((flag) => flag === 'limitUp' || flag === 'oneWord')).length;
          const runDate = today();
          const tradingDates = getTradingDates();
          const recommendationDate = latestTradingDateOnOrBefore(tradingDates, runDate) || loaded.asOf || runDate;
          meta = { asOf: loaded.asOf, recommendationDate, runDate, source: loaded.file, signalCount: imported };
          log = `${processResult.stdout}\n${processResult.stderr}`.trim().slice(-12000);
          message = imported
            ? `${loaded.asOf} 导入 ${imported} 个动量候选（正式推荐 ${actionableCount} 只，打板观察 ${boardWatchCount} 只；${recommendationDate} 当日最后运行确认）`
            : '扫描完成，但结果文件中没有可导入的候选';
          const screenStamp = shanghaiDateTime(nowFn());
          withTransaction(db, () => {
            upsertSignals(db, { runId, strategyKey, records: importedSignals });
            // 主线快照里的现价是扫描时的实时价，顺手落成价格标记；
            // 不覆盖比本轮扫描更新的实时行情。这样刚落盘后不会拿旧收盘价去误判卖出纪律。
            const existingMarks = getPriceMarks(db);
            for (const item of importedSignals) {
              if (!(Number(item.price) > 0)) continue;
              const old = existingMarks.get(item.code);
              if (old && String(old.as_of || '') >= screenStamp) continue;
              const todayPct = Number(item.metrics?.todayPct) || 0;
              const preClose = todayPct > -99 && todayPct !== 0
                ? Number(item.price) / (1 + todayPct / 100)
                : Number(old?.pre_close) || 0;
              upsertPriceMark(db, {
                code: item.code,
                name: item.name,
                price: Number(item.price),
                pre_close: preClose,
                high: 0,
                low: 0,
                pct_chg: todayPct,
                source: 'screen',
                as_of: screenStamp,
              });
            }
            const finishedAt = nowIso();
            recordRecommendationSet(db, {
              strategyKey,
              recommendationDate,
              runId,
              runDate,
              runAt: finishedAt,
              signals: importedSignals,
            });
            db.prepare("UPDATE strategy_runs SET status = 'SUCCESS', finished_at = ?, message = ?, meta_json = ?, log = ? WHERE id = ?")
              .run(finishedAt, message, JSON.stringify(meta), log, runId);
            logAudit(db, { entityType: 'strategy_run', entityId: runId, action: 'SUCCESS', detail: meta });
          });
          validateAfterActivity({ runId });
        } else {
          const isWeeklyLive = strategyKey === 'weekly-live';
          const isWeeklyFriday = strategyKey === 'weekly-friday';
          const weeklyCurrent = isWeeklyLive || isWeeklyFriday;
          // v1 每周精选用上一个完整周确认；本周实时/周五筛选用本周窗口，周五筛选固定取本周一至周五。
          const tradingDates = weeklyCurrent ? getTradingDates() : [];
          let liveQuotes = null;
          let snapshotFailedPages = 0;
          try {
            const snapshot = await market.fetchMarketSnapshot({ fetchImpl: options.fetchImpl });
            snapshotFailedPages = snapshot.failedPages ?? 0;
            if (snapshot.quotes?.size) liveQuotes = snapshot.quotes;
          } catch (error) {
            console.warn('[control-center] strategy full snapshot failed:', error?.message ?? error);
          }

          let scanned;
          let realtimeBars = { dailyBarDates: [], missingDates: [], error: '' };
          if (weeklyCurrent) {
            const bars = await loadWeeklyRealtimeDailyBars({
              root,
              dataDir,
              tradingDates,
              today: today(),
              fetchImpl: options.fetchImpl,
              includePriorWeeks: isWeeklyFriday,
            });
            realtimeBars = {
              dailyBarDates: [...bars.dailyBars.keys()].sort(),
              missingDates: bars.missingDates ?? [],
              error: bars.error || '',
            };
            scanned = isWeeklyFriday
              ? runWeeklyFridayScan({ root, today: today(), liveQuotes, dailyBars: bars.dailyBars })
              : runWeeklyLiveScan({ root, today: today(), liveQuotes, dailyBars: bars.dailyBars });
          } else {
            scanned = runWeeklyScan({ root, today: today(), liveQuotes });
          }

          const weeklyBlacklist = getBlacklistCodes(db);
          const rawWeeklySignalCount = (scanned.signals ?? []).length;
          scanned.signals = filterBlacklistedSignals(scanned.signals, weeklyBlacklist);
          const blacklistExcludedCount = rawWeeklySignalCount - scanned.signals.length;
          imported = scanned.signals.length;
          const scan = scanned.scan ?? {};
          const runDate = scanned.today || today();
          const recommendationDate = scanned.asOf;
          const clockNow = shanghaiDateTime(nowFn()).slice(11, 16);
          const intraday = weeklyCurrent && tradingDates.includes(today()) && clockNow >= '09:25' && clockNow < '15:00';
          const commonMeta = {
            entryDate: scanned.asOf,
            recommendationDate,
            runDate,
            signalDate: scanned.signalDate,
            today: scanned.today,
            liveQuoteCount: scanned.liveQuoteCount,
            usedLiveSnapshot: scanned.usedLiveSnapshot,
            snapshotFailedPages,
            entryDataCount: scanned.entryDataCount,
            funnel: scan.funnel ?? {},
            universeCount: scan.universeCount ?? 0,
            poolCount: scan.poolCount ?? 0,
            signalCount: imported,
            source: scanned.file,
          };
          meta = weeklyCurrent
            ? {
              ...commonMeta,
              weekStartDate: scan.weekStartDate ?? '',
              elapsedDays: scan.elapsedDays ?? 0,
              minWeekReturnPct: scan.minWeekReturnPct ?? null,
              turnoverCapPct: scan.turnoverCapPct ?? null,
              secondTurnoverCapPct: scan.secondTurnoverCapPct ?? null,
              watchPool: (scan.watchPool ?? []).slice(0, 12),
              realtime: isWeeklyLive,
              fridayScreen: isWeeklyFriday,
              intraday,
              dailyBarDates: realtimeBars.dailyBarDates,
              dailyBarMissingDates: realtimeBars.missingDates,
              dailyBarError: realtimeBars.error,
            }
            : {
              ...commonMeta,
              watchPool: (scan.watchPool ?? []).slice(0, 8),
            };
          const realtimeLog = isWeeklyLive
            ? ` window=${scan.weekStartDate} n=${scan.elapsedDays} dailyBars=${realtimeBars.dailyBarDates.join(',')} missingBars=${realtimeBars.missingDates.join(',')}`
            : '';
          log = `universe=${scan.universeCount ?? 0} entryData=${scanned.entryDataCount ?? 0} pool=${scan.poolCount ?? 0} picks=${imported} funnel=${JSON.stringify(scan.funnel ?? {})}${realtimeLog}`;
          message = scan.message || `${scanned.asOf} 选出 ${imported} 只`;
          if (blacklistExcludedCount > 0 && imported === 0) {
            message = `${scanned.asOf} 策略命中 ${rawWeeklySignalCount} 只，已按永久黑名单排除 ${blacklistExcludedCount} 只`;
          }
          withTransaction(db, () => {
            upsertSignals(db, { runId, strategyKey, records: scanned.signals });
            recordRecommendationSet(db, {
              strategyKey,
              recommendationDate,
              runId,
              runDate,
              runAt: nowIso(),
              signals: scanned.signals,
            });
            // 先保持 RUNNING，等实时行情、近期日线和当前失效判断完成后再写最终成功状态。
            db.prepare('UPDATE strategy_runs SET message = ?, meta_json = ?, log = ? WHERE id = ?')
              .run('正在验证推荐…', JSON.stringify(meta), log, runId);
          });

          // 确认名单只有 1–2 只，顺手拉一次实时价和近期日线，确保重跑时能立刻识别回撤与连续收跌。
          const pickCodes = [...new Set(scanned.signals.map((signal) => signal.code).filter(Boolean))].slice(0, 10);
          if (pickCodes.length) {
            try {
              const quoteResult = await market.refreshLiveQuotes(pickCodes, { fetchImpl: options.fetchImpl });
              withTransaction(db, () => {
                for (const quote of quoteResult.quotes) upsertPriceMark(db, quote);
              });
            } catch (error) {
              console.warn('[control-center] strategy quote refresh failed:', error?.message ?? error);
            }
            try {
              await market.refreshRecentBars(pickCodes, { limit: 20, fetchImpl: options.fetchImpl });
            } catch (error) {
              console.warn('[control-center] strategy recent bars refresh failed:', error?.message ?? error);
            }
          }
          validateAfterActivity({ runId });

          let finalMessage = message;
          const finalMeta = { ...meta };
          try {
            const validation = getValidationApiPayload({ limitDays: 5 });
            const group = validation.days.find((item) => item.strategyKey === strategyKey && item.recommendationDate === recommendationDate);
            if (group) {
              const actionableItems = group.items.filter((item) => item.recommendationBucket === 'ACTIONABLE');
              const boardWatchItems = group.items.filter((item) => item.recommendationBucket === 'BOARD_WATCH');
              const actionableInvalid = actionableItems.filter((item) => item.status === 'INVALID').length;
              const liveValid = actionableItems.filter((item) => item.buyable && item.status !== 'INVALID').length;
              const invalidCount = group.items.filter((item) => item.status === 'INVALID').length;
              finalMeta.liveValidCount = liveValid;
              finalMeta.liveInvalidCount = invalidCount;
              finalMeta.liveActionableCount = actionableItems.length;
              finalMeta.liveBoardWatchCount = boardWatchItems.length;
              if (imported > 0) {
                const prefix = isWeeklyFriday
                  ? `${recommendationDate} 周五筛选命中 ${group.items.length} 只`
                  : (isWeeklyLive
                    ? `${recommendationDate} 本周第 ${scan.elapsedDays} 个交易日实时命中 ${group.items.length} 只`
                    : `${recommendationDate} 命中 ${group.items.length} 只`);
                const parts = [
                  `${prefix}，正式推荐 ${actionableItems.length} 只，打板观察 ${boardWatchItems.length} 只`,
                ];
                if (actionableInvalid) parts.push(`正式推荐已失效 ${actionableInvalid} 只`);
                finalMessage = parts.join('，') + (isWeeklyFriday
                  ? (intraday ? '（周五盘中口径，未收盘）' : '（周五收盘口径）')
                  : (isWeeklyLive
                    ? (intraday ? '（盘中实时口径，未收盘）' : '（本周实时口径）')
                    : (scanned.signalDate ? `（周度条件基于 ${scanned.signalDate} 收盘）` : '')));
              }
            }
          } catch (error) {
            console.warn('[control-center] strategy live summary failed:', error?.message ?? error);
          }

          const finishedAt = nowIso();
          db.prepare("UPDATE strategy_runs SET status = 'SUCCESS', finished_at = ?, message = ?, meta_json = ?, log = ? WHERE id = ?")
            .run(finishedAt, finalMessage, JSON.stringify(finalMeta), log, runId);
          logAudit(db, { entityType: 'strategy_run', entityId: runId, action: 'SUCCESS', detail: finalMeta });
        }
      } catch (error) {
        const message = String(error?.message || error).slice(0, 2000);
        try {
          db.prepare("UPDATE strategy_runs SET status = 'FAILED', finished_at = ?, message = ?, log = ? WHERE id = ?")
            .run(nowIso(), message, message, runId);
          logAudit(db, { entityType: 'strategy_run', entityId: runId, action: 'FAILED', detail: { strategyKey, message } });
        } catch {}
      } finally {
        activeJobs.delete(strategyKey);
      }
    })();

    return getRun(runId);
  }

  function serveStatic(pathname, res) {
    let relative = pathname === '/' ? '/index.html' : pathname;
    try { relative = decodeURIComponent(relative); } catch { throw new HttpError(400, '路径编码无效'); }
    const target = normalize(join(APP_DIR, relative));
    if (target !== APP_DIR && !target.startsWith(`${APP_DIR}${sep}`)) throw new HttpError(403, '禁止访问');
    let file = target;
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) file = join(APP_DIR, 'index.html'); // SPA fallback
    if (!file.startsWith(APP_DIR)) throw new HttpError(403, '禁止访问');
    const stat = statSync(file);
    if (!stat.isFile()) throw new HttpError(404, '文件不存在');
    const body = readFileSync(file);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
    });
    res.end(body);
  }

  async function handleApi(req, res, url) {
    const { pathname } = url;
    const method = req.method ?? 'GET';

    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, today: today(), generatedAt: nowIso(), localOnly: true });
    }
    if (method === 'GET' && pathname === '/api/overview') {
      return sendJson(res, 200, buildOverview());
    }
    if (method === 'GET' && pathname === '/api/signals') {
      return sendJson(res, 200, getSignalsPayload());
    }
    if (method === 'GET' && (pathname === '/api/validation' || pathname === '/api/recommendations')) {
      const rawDays = Number(url.searchParams.get('days'));
      const limitDays = Number.isFinite(rawDays) && rawDays > 0 ? Math.min(120, Math.max(1, Math.round(rawDays))) : 40;
      return sendJson(res, 200, getValidationApiPayload({ limitDays }));
    }
    const decisionMatch = /^\/api\/signals\/(\d+)\/decision$/.exec(pathname);
    if (method === 'POST' && decisionMatch) {
      const body = await readJsonBody(req);
      const result = setSignalDecision(db, Number(decisionMatch[1]), body.status, body.note ?? '');
      logAudit(db, { entityType: 'signal', entityId: Number(decisionMatch[1]), action: 'DECISION', detail: result });
      return sendJson(res, 200, { result, ...getSignalsPayload() });
    }
    if (method === 'GET' && pathname === '/api/strategy-runs') {
      return sendJson(res, 200, { runs: getLatestRuns(db, { limit: 30 }), generatedAt: nowIso() });
    }
    const runMatch = /^\/api\/strategies\/([a-z0-9-]+)\/run$/.exec(pathname);
    if (method === 'POST' && runMatch) {
      const run = startStrategyRun(runMatch[1]);
      return sendJson(res, 202, { run });
    }
    if (method === 'GET' && pathname === '/api/plans') {
      return sendJson(res, 200, getPlansPayload());
    }
    if (method === 'POST' && pathname === '/api/plans') {
      const body = await readJsonBody(req);
      return sendJson(res, 201, createPlan(body));
    }
    const cancelMatch = /^\/api\/plans\/(\d+)\/cancel$/.exec(pathname);
    if (method === 'POST' && cancelMatch) {
      return sendJson(res, 200, cancelPlan(Number(cancelMatch[1])));
    }
    if (method === 'POST' && pathname === '/api/risk/plan-preview') {
      const body = await readJsonBody(req);
      return sendJson(res, 200, planPreview({ body }));
    }
    if (method === 'POST' && pathname === '/api/risk/trade-preview') {
      const body = await readJsonBody(req);
      return sendJson(res, 200, previewTrade(body));
    }
    if (method === 'GET' && pathname === '/api/trades') {
      return sendJson(res, 200, getTradesPayload());
    }
    if (method === 'GET' && pathname === '/api/securities/lookup') {
      const security = securities.lookup({
        code: url.searchParams.get('code') ?? '',
        name: url.searchParams.get('name') ?? '',
      });
      return sendJson(res, 200, { security });
    }
    if (method === 'POST' && pathname === '/api/trades') {
      const body = await readJsonBody(req);
      return sendJson(res, 201, recordTrade(body));
    }
    const voidMatch = /^\/api\/trades\/(\d+)\/void$/.exec(pathname);
    if (method === 'POST' && voidMatch) {
      const body = await readJsonBody(req);
      return sendJson(res, 200, voidTrade(Number(voidMatch[1]), body.reason));
    }
    if (method === 'GET' && pathname === '/api/analytics') {
      return sendJson(res, 200, getAnalyticsPayload());
    }
    if (method === 'GET' && pathname === '/api/blacklist') {
      return sendJson(res, 200, getBlacklistPayload());
    }
    if (method === 'POST' && pathname === '/api/blacklist') {
      const body = await readJsonBody(req);
      return sendJson(res, 201, addBlacklistItem(body));
    }
    const blacklistMatch = /^\/api\/blacklist\/([0-9]{6})$/.exec(pathname);
    if (method === 'DELETE' && blacklistMatch) {
      return sendJson(res, 200, deleteBlacklistItem(blacklistMatch[1]));
    }
    if (method === 'GET' && pathname === '/api/settings') {
      return sendJson(res, 200, getSettingsPayload());
    }
    if (method === 'PUT' && pathname === '/api/settings') {
      const body = await readJsonBody(req);
      return sendJson(res, 200, updateSettings(body));
    }
    if (method === 'POST' && pathname === '/api/account/cash') {
      const body = await readJsonBody(req);
      return sendJson(res, 201, recordCash(body));
    }
    if (method === 'POST' && pathname === '/api/quotes/refresh') {
      return sendJson(res, 200, await refreshQuotes());
    }
    if (method === 'POST' && pathname === '/api/positions/refresh') {
      return sendJson(res, 200, await refreshPositions());
    }
    if (method === 'POST' && pathname === '/api/backup') {
      return sendJson(res, 201, createBackup());
    }
    if (method === 'GET' && pathname === '/api/export/trades.csv') {
      return sendText(res, 200, exportTradesCsv(), 'text/csv; charset=utf-8', {
        'Content-Disposition': 'attachment; filename="trades.csv"',
      });
    }
    if (method === 'GET' && pathname === '/api/export/positions.csv') {
      return sendText(res, 200, exportPositionsCsv(), 'text/csv; charset=utf-8', {
        'Content-Disposition': 'attachment; filename="positions.csv"',
      });
    }
    throw new HttpError(404, '接口不存在');
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'");
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url);
      } else {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, '只支持 GET');
        serveStatic(url.pathname, res);
      }
    } catch (error) {
      if (res.headersSent) {
        try { res.end(); } catch {}
        return;
      }
      if (error instanceof HttpError) {
        sendJson(res, error.status, { error: error.message, details: error.details ?? null });
      } else {
        console.error('[control-center]', error);
        sendJson(res, 500, { error: `服务器内部错误：${error?.message ?? error}` });
      }
    }
  });

  return {
    root,
    dataDir,
    dbPath,
    backupDir,
    db,
    server,
    async listen({ port = 4317, host = '127.0.0.1' } = {}) {
      await new Promise((resolveListen, rejectListen) => {
        server.once('error', rejectListen);
        server.listen(port, host, () => {
          server.off('error', rejectListen);
          resolveListen();
        });
      });
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      return { url: `http://${host}:${actualPort}`, host, port: actualPort };
    },
    async close() {
      await new Promise((resolveClose) => server.close(() => resolveClose()));
      try { db.close(); } catch {}
    },
  };
}

function parseCliArgs(argv) {
  const opts = { port: 4317, db: null, dataDir: null, open: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port') opts.port = Number(argv[++i]);
    else if (arg === '--db') opts.db = argv[++i];
    else if (arg === '--data') opts.dataDir = argv[++i];
    else if (arg === '--open') opts.open = true;
    else if (arg === '--help' || arg === '-h') {
      console.log(`策略记录控制中心\n\n用法:\n  node control-center/server.mjs [--port 4317] [--db 路径] [--data 目录] [--open]\n\n默认只监听 127.0.0.1。`);
      process.exit(0);
    }
  }
  return opts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = parseCliArgs(process.argv.slice(2));
  if (!Number.isFinite(args.port) || args.port <= 0) {
    console.error('端口无效');
    process.exit(1);
  }
  const app = createControlCenter({
    dbPath: args.db ?? undefined,
    dataDir: args.dataDir ?? undefined,
  });
  const { url } = await app.listen({ port: args.port });
  console.log(`策略记录控制中心已启动：${url}`);
  console.log(`数据库：${app.dbPath}`);
  if (args.open && process.platform === 'darwin') {
    const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
    child.unref();
  }
  const shutdown = async () => {
    console.log('\n正在关闭控制中心…');
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
