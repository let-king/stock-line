/**
 * SQLite 持久化层。
 *
 * Node 24 自带 node:sqlite，不需要任何第三方依赖。数据库只存本机个人记录，
 * 默认位于 data/control-center/ 下，并已在 .gitignore 中排除。
 */

import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { DEFAULT_RISK, RISK_LIMITS, round, shanghaiDateTime } from './config.mjs';

const SCHEMA_VERSION = 3;

function ensureDir(path) {
  mkdirSync(path, { recursive: true });
}

export function openDatabase(dbPath) {
  ensureDir(dirname(dbPath));
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  migrate(db);
  seed(db);
  return db;
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  const row = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get();
  const current = Number(row?.version ?? 0);
  if (current >= SCHEMA_VERSION) return;

  if (current < 1) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        currency TEXT NOT NULL DEFAULT 'CNY',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cash_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id INTEGER NOT NULL REFERENCES accounts(id),
        type TEXT NOT NULL CHECK (type IN ('DEPOSIT', 'WITHDRAW', 'DIVIDEND', 'ADJUSTMENT')),
        amount REAL NOT NULL,
        happened_at TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS strategy_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        strategy_key TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('RUNNING', 'SUCCESS', 'FAILED')),
        started_at TEXT NOT NULL,
        finished_at TEXT,
        message TEXT NOT NULL DEFAULT '',
        meta_json TEXT NOT NULL DEFAULT '{}',
        log TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS signals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id INTEGER NOT NULL REFERENCES strategy_runs(id),
        strategy_key TEXT NOT NULL,
        external_id TEXT NOT NULL UNIQUE,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        signal_date TEXT NOT NULL,
        entry_date TEXT NOT NULL,
        side TEXT NOT NULL DEFAULT 'BUY',
        channel TEXT NOT NULL DEFAULT '',
        price REAL NOT NULL DEFAULT 0,
        kind TEXT NOT NULL DEFAULT 'candidate',
        score REAL NOT NULL DEFAULT 0,
        summary TEXT NOT NULL DEFAULT '',
        alert_eligible INTEGER NOT NULL DEFAULT 0,
        metrics_json TEXT NOT NULL DEFAULT '{}',
        flags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_signals_run ON signals(run_id);
      CREATE INDEX IF NOT EXISTS idx_signals_strategy ON signals(strategy_key, id DESC);

      CREATE TABLE IF NOT EXISTS signal_decisions (
        signal_id INTEGER PRIMARY KEY REFERENCES signals(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('OPEN', 'WATCHING', 'PLANNED', 'IGNORED')),
        note TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id INTEGER NOT NULL REFERENCES accounts(id),
        strategy_key TEXT NOT NULL DEFAULT '',
        signal_id INTEGER REFERENCES signals(id),
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
        status TEXT NOT NULL CHECK (status IN ('PLANNED', 'PARTIAL', 'FILLED', 'CANCELLED', 'EXPIRED')),
        planned_price REAL NOT NULL,
        planned_qty REAL NOT NULL,
        filled_qty REAL NOT NULL DEFAULT 0,
        stop_price REAL,
        trail_pct REAL,
        max_hold_days INTEGER,
        down_stop_days INTEGER,
        thesis TEXT NOT NULL DEFAULT '',
        valid_until TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_plans_status ON plans(status, id DESC);
      CREATE INDEX IF NOT EXISTS idx_plans_signal ON plans(signal_id);

      CREATE TABLE IF NOT EXISTS trades (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id INTEGER NOT NULL REFERENCES accounts(id),
        plan_id INTEGER REFERENCES plans(id),
        strategy_key TEXT NOT NULL DEFAULT '',
        code TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
        price REAL NOT NULL,
        qty REAL NOT NULL,
        fees REAL NOT NULL DEFAULT 0,
        executed_at TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        risk_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        voided_at TEXT,
        void_reason TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_trades_account ON trades(account_id, executed_at, id);
      CREATE INDEX IF NOT EXISTS idx_trades_code ON trades(code, executed_at, id);
      CREATE INDEX IF NOT EXISTS idx_trades_plan ON trades(plan_id);

      CREATE TABLE IF NOT EXISTS price_marks (
        code TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT '',
        price REAL NOT NULL,
        pre_close REAL NOT NULL DEFAULT 0,
        high REAL NOT NULL DEFAULT 0,
        low REAL NOT NULL DEFAULT 0,
        pct_chg REAL NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'manual',
        as_of TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entity_type TEXT NOT NULL,
        entity_id INTEGER,
        action TEXT NOT NULL,
        detail_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS equity_snapshots (
        date TEXT PRIMARY KEY,
        account_id INTEGER NOT NULL REFERENCES accounts(id),
        cash REAL NOT NULL,
        market_value REAL NOT NULL,
        equity REAL NOT NULL,
        exposure_pct REAL NOT NULL,
        realized_pnl REAL NOT NULL,
        unrealized_pnl REAL NOT NULL,
        recorded_at TEXT NOT NULL
      );
    `);
    const stmt = db.prepare('INSERT OR REPLACE INTO schema_migrations(version, applied_at) VALUES (?, ?)');
    stmt.run(1, new Date().toISOString());
  }

  if (current < 2) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS recommendation_days (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        strategy_key TEXT NOT NULL,
        recommendation_date TEXT NOT NULL,
        confirmed_run_id INTEGER REFERENCES strategy_runs(id),
        confirmed_run_at TEXT NOT NULL,
        confirmed_run_date TEXT NOT NULL,
        last_checked_at TEXT NOT NULL,
        last_check_run_id INTEGER REFERENCES strategy_runs(id),
        run_count INTEGER NOT NULL DEFAULT 0,
        backfilled INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(strategy_key, recommendation_date)
      );

      CREATE INDEX IF NOT EXISTS idx_recommendation_days_date
        ON recommendation_days(recommendation_date DESC, strategy_key);

      CREATE TABLE IF NOT EXISTS daily_recommendations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        day_id INTEGER NOT NULL REFERENCES recommendation_days(id) ON DELETE CASCADE,
        strategy_key TEXT NOT NULL,
        recommendation_date TEXT NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        channel TEXT NOT NULL DEFAULT '',
        signal_date TEXT NOT NULL,
        entry_date TEXT NOT NULL,
        price REAL NOT NULL,
        kind TEXT NOT NULL DEFAULT 'confirmed',
        flags_json TEXT NOT NULL DEFAULT '[]',
        metrics_json TEXT NOT NULL DEFAULT '{}',
        alert_eligible INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(day_id, code, channel)
      );

      CREATE INDEX IF NOT EXISTS idx_daily_recommendations_day
        ON daily_recommendations(day_id, code);
      CREATE INDEX IF NOT EXISTS idx_daily_recommendations_code
        ON daily_recommendations(code, recommendation_date DESC);

      CREATE TABLE IF NOT EXISTS recommendation_observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        recommendation_id INTEGER NOT NULL REFERENCES daily_recommendations(id) ON DELETE CASCADE,
        run_id INTEGER REFERENCES strategy_runs(id),
        observed_date TEXT NOT NULL,
        observed_at TEXT NOT NULL,
        price REAL NOT NULL,
        price_source TEXT NOT NULL DEFAULT '',
        price_as_of TEXT,
        prev_close REAL NOT NULL DEFAULT 0,
        high REAL NOT NULL DEFAULT 0,
        low REAL NOT NULL DEFAULT 0,
        day_pct REAL NOT NULL DEFAULT 0,
        return_pct REAL NOT NULL DEFAULT 0,
        next_day_return_pct REAL,
        max_gain_pct REAL,
        max_drawdown_pct REAL,
        status TEXT NOT NULL,
        verdict TEXT NOT NULL,
        reasons_json TEXT NOT NULL DEFAULT '[]',
        is_next_day INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_recommendation_observations_rec
        ON recommendation_observations(recommendation_id, observed_at DESC);
      CREATE INDEX IF NOT EXISTS idx_recommendation_observations_date
        ON recommendation_observations(observed_date DESC);
    `);
    db.prepare('INSERT OR REPLACE INTO schema_migrations(version, applied_at) VALUES (?, ?)').run(2, new Date().toISOString());
  }

  if (current < 3) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS security_blacklist (
        code TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT '',
        reason TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_security_blacklist_updated
        ON security_blacklist(updated_at DESC, code);
    `);
    db.prepare('INSERT OR REPLACE INTO schema_migrations(version, applied_at) VALUES (?, ?)').run(3, new Date().toISOString());
  }
}

function seed(db) {
  const now = new Date().toISOString();
  const account = db.prepare('SELECT id FROM accounts LIMIT 1').get();
  if (!account) {
    db.prepare('INSERT INTO accounts(id, name, currency, created_at) VALUES (1, ?, ?, ?)')
      .run('主账户', 'CNY', now);
  }
  const risk = db.prepare("SELECT key FROM settings WHERE key = 'risk'").get();
  if (!risk) {
    db.prepare('INSERT INTO settings(key, value_json, updated_at) VALUES (?, ?, ?)')
      .run('risk', JSON.stringify(DEFAULT_RISK), now);
  }
}

export function parseJson(text, fallback = null) {
  try {
    return text == null || text === '' ? fallback : JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function getSetting(db, key, fallback = null) {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  return parseJson(row.value_json, fallback);
}

export function setSetting(db, key, value) {
  db.prepare(`
    INSERT INTO settings(key, value_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run(key, JSON.stringify(value), new Date().toISOString());
}

export function listBlacklist(db) {
  return db.prepare(`
    SELECT code, name, reason, created_at, updated_at
    FROM security_blacklist
    ORDER BY updated_at DESC, code ASC
  `).all().map((row) => ({
    code: row.code,
    name: row.name || '',
    reason: row.reason || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export function getBlacklistCodes(db) {
  return new Set(db.prepare('SELECT code FROM security_blacklist').all().map((row) => row.code));
}

export function upsertBlacklist(db, { code, name = '', reason = '' }) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO security_blacklist(code, name, reason, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET
      name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE security_blacklist.name END,
      reason = excluded.reason,
      updated_at = excluded.updated_at
  `).run(code, name || '', String(reason ?? '').trim(), now, now);
  return db.prepare('SELECT code, name, reason, created_at, updated_at FROM security_blacklist WHERE code = ?').get(code);
}

export function removeBlacklist(db, code) {
  const result = db.prepare('DELETE FROM security_blacklist WHERE code = ?').run(code);
  return Number(result.changes) > 0;
}

export function getRiskSettings(db) {
  return normalizeRisk({ ...DEFAULT_RISK, ...(getSetting(db, 'risk', {}) ?? {}) });
}

export function normalizeRisk(input = {}) {
  const out = { ...DEFAULT_RISK, ...input };
  for (const [key, limits] of Object.entries(RISK_LIMITS)) {
    const value = Number(out[key]);
    if (!Number.isFinite(value)) out[key] = DEFAULT_RISK[key];
    else out[key] = Math.min(limits.max, Math.max(limits.min, value));
  }
  out.enforceLotSize = Boolean(out.enforceLotSize);
  out.tPlus1 = Boolean(out.tPlus1);
  return out;
}

export function saveRiskSettings(db, patch = {}) {
  const next = normalizeRisk({ ...getRiskSettings(db), ...patch });
  setSetting(db, 'risk', next);
  return next;
}

export function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

export function logAudit(db, { entityType, entityId = null, action, detail = {} }) {
  db.prepare(`
    INSERT INTO audit_log(entity_type, entity_id, action, detail_json, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(entityType, entityId, action, JSON.stringify(detail), new Date().toISOString());
}

export function getAccount(db, accountId = 1) {
  return db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId) ?? null;
}

export function getCashEvents(db, accountId = 1) {
  return db.prepare('SELECT * FROM cash_events WHERE account_id = ? ORDER BY happened_at ASC, id ASC').all(accountId);
}

export function getTrades(db, accountId = 1, { includeVoided = false } = {}) {
  const sql = `
    SELECT t.*, p.signal_id AS plan_signal_id, p.status AS plan_status, p.thesis AS plan_thesis
    FROM trades t
    LEFT JOIN plans p ON p.id = t.plan_id
    WHERE t.account_id = ? ${includeVoided ? '' : 'AND t.voided_at IS NULL'}
    ORDER BY t.executed_at ASC, t.id ASC
  `;
  return db.prepare(sql).all(accountId);
}

export function getPlans(db, accountId = 1) {
  const rows = db.prepare(`
    SELECT p.*, s.external_id AS signal_external_id, s.channel AS signal_channel,
           s.signal_date AS signal_date, s.entry_date AS signal_entry_date,
           s.metrics_json AS signal_metrics_json
    FROM plans p
    LEFT JOIN signals s ON s.id = p.signal_id
    WHERE p.account_id = ?
    ORDER BY
      CASE p.status WHEN 'PARTIAL' THEN 0 WHEN 'PLANNED' THEN 1 WHEN 'FILLED' THEN 2 ELSE 3 END,
      p.id DESC
  `).all(accountId);
  return rows.map((row) => ({
    ...row,
    filled_qty: Number(row.filled_qty) || 0,
    planned_qty: Number(row.planned_qty) || 0,
    remaining_qty: Math.max(0, (Number(row.planned_qty) || 0) - (Number(row.filled_qty) || 0)),
    signal_metrics: parseJson(row.signal_metrics_json, {}),
  }));
}

export function getPriceMarks(db) {
  return new Map(db.prepare('SELECT * FROM price_marks').all().map((row) => [row.code, row]));
}

export function upsertPriceMark(db, quote) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO price_marks(code, name, price, pre_close, high, low, pct_chg, source, as_of, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET
      name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE price_marks.name END,
      price = excluded.price,
      pre_close = excluded.pre_close,
      high = excluded.high,
      low = excluded.low,
      pct_chg = excluded.pct_chg,
      source = excluded.source,
      as_of = excluded.as_of,
      updated_at = excluded.updated_at
  `).run(
    quote.code,
    quote.name ?? '',
    Number(quote.price) || 0,
    Number(quote.pre_close ?? quote.preClose) || 0,
    Number(quote.high) || 0,
    Number(quote.low) || 0,
    Number(quote.pct_chg ?? quote.pctChg) || 0,
    quote.source ?? 'manual',
    quote.as_of ?? shanghaiDateTime(),
    now,
  );
}

export function recordEquitySnapshot(db, accountId, summary, date) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO equity_snapshots(date, account_id, cash, market_value, equity, exposure_pct, realized_pnl, unrealized_pnl, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(date) DO UPDATE SET
      cash = excluded.cash,
      market_value = excluded.market_value,
      equity = excluded.equity,
      exposure_pct = excluded.exposure_pct,
      realized_pnl = excluded.realized_pnl,
      unrealized_pnl = excluded.unrealized_pnl,
      recorded_at = excluded.recorded_at
  `).run(
    date,
    accountId,
    round(summary.cash),
    round(summary.marketValue),
    round(summary.equity),
    round(summary.exposurePct),
    round(summary.realizedPnl),
    round(summary.unrealizedPnl),
    now,
  );
}

export function getEquitySnapshots(db, accountId = 1) {
  return db.prepare('SELECT * FROM equity_snapshots WHERE account_id = ? ORDER BY date ASC').all(accountId);
}

export function createBackup(db, backupDir) {
  ensureDir(backupDir);
  const stamp = shanghaiDateTime().replaceAll('-', '').replaceAll(':', '').replace(' ', '-');
  const fileName = `control-center-${stamp}.sqlite`;
  const target = resolve(backupDir, fileName);
  const escaped = target.replaceAll("'", "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  return { fileName, path: target, size: statSync(target).size, createdAt: new Date().toISOString() };
}

export function listBackups(backupDir) {
  if (!existsSync(backupDir)) return [];
  return readdirSync(backupDir)
    .filter((name) => name.endsWith('.sqlite'))
    .map((name) => {
      const full = join(backupDir, name);
      const stat = statSync(full);
      return { fileName: name, size: stat.size, createdAt: new Date(stat.mtimeMs).toISOString() };
    })
    .sort((a, b) => b.fileName.localeCompare(a.fileName));
}
