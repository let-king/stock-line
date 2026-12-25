/**
 * 本机股票名录查询。
 *
 * 优先读取 data/ashare/meta/stocks.json，供手工录入代码/名称时双向补全。
 * 只做精确匹配；同名无法唯一命中时返回 null，避免把代码静默填错。
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function normalizeSecurityCode(value) {
  const compact = String(value ?? '').normalize('NFKC').replace(/\s+/g, '').toUpperCase();
  const suffix = /^(\d{6})(?:\.(?:SH|SZ|BJ))?$/.exec(compact);
  if (suffix) return suffix[1];
  const prefix = /^(?:SH|SZ|BJ)(\d{6})$/.exec(compact);
  return prefix ? prefix[1] : '';
}

export function normalizeSecurityName(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\s\u3000]+/g, '')
    .toUpperCase();
}

function displayName(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\s\u3000]+/g, '')
    .trim();
}

function readRows(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed?.rows)) return parsed.rows;
  return [];
}

function indexRows(rows) {
  const byCode = new Map();
  const byName = new Map();

  for (const row of rows) {
    const code = normalizeSecurityCode(row?.code ?? row?.symbol);
    const name = displayName(row?.name);
    if (!code || !name) continue;

    const entry = {
      code,
      name,
      listed: row.list_status == null ? true : row.list_status === 'L',
    };
    const existing = byCode.get(code);
    if (!existing || (!existing.listed && entry.listed)) byCode.set(code, entry);

    const key = normalizeSecurityName(name);
    const candidates = byName.get(key) ?? [];
    if (!candidates.some((item) => item.code === entry.code)) candidates.push(entry);
    byName.set(key, candidates);
  }

  return { byCode, byName };
}

export function createSecurityCatalog({ root, dataDir, stockFile } = {}) {
  const candidates = [];
  if (stockFile) candidates.push(resolve(stockFile));
  if (dataDir) candidates.push(resolve(join(dataDir, 'ashare', 'meta', 'stocks.json')));
  if (root) candidates.push(resolve(join(root, 'data', 'ashare', 'meta', 'stocks.json')));
  const files = [...new Set(candidates)];
  let cache = { file: '', mtimeMs: -1, size: -1, byCode: new Map(), byName: new Map() };

  function load() {
    const file = files.find((candidate) => existsSync(candidate));
    if (!file) return cache;
    let stat;
    try {
      stat = statSync(file);
    } catch {
      return cache;
    }
    if (cache.file === file && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) return cache;
    try {
      const rows = readRows(JSON.parse(readFileSync(file, 'utf8')));
      cache = { file, mtimeMs: stat.mtimeMs, size: stat.size, ...indexRows(rows) };
    } catch {
      cache = { file, mtimeMs: stat.mtimeMs, size: stat.size, byCode: new Map(), byName: new Map() };
    }
    return cache;
  }

  function lookup({ code, name } = {}) {
    const catalog = load();
    const normalizedCode = normalizeSecurityCode(code);
    if (normalizedCode) {
      const entry = catalog.byCode.get(normalizedCode);
      if (entry) return { code: entry.code, name: entry.name };
    }

    const normalizedName = normalizeSecurityName(name);
    if (!normalizedName) return null;
    const candidates = catalog.byName.get(normalizedName) ?? [];
    if (candidates.length === 1) return { code: candidates[0].code, name: candidates[0].name };
    const listed = candidates.filter((item) => item.listed);
    if (listed.length === 1) return { code: listed[0].code, name: listed[0].name };
    return null;
  }

  return { lookup };
}
