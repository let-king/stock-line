/** 小型共享工具，避免各模块重复实现 JSON / 舍入。 */

export function parseJsonSafe(text, fallback = null) {
  try {
    return text == null || text === '' ? fallback : JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function round(value, digits = 2) {
  const factor = 10 ** digits;
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * factor) / factor;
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

export function shanghaiDate(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

export function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function shanghaiDateTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const pick = (type) => parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}:${pick('second')}`;
}
