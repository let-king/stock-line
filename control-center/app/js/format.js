/** 展示格式与小工具。A 股配色遵循红涨绿跌。 */

export function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function num(value, digits = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function qty(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return Number.isInteger(n) ? n.toLocaleString('zh-CN') : n.toLocaleString('zh-CN', { maximumFractionDigits: 4 });
}

export function cny(value, { compact = false, digits = 2 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (compact) {
    if (abs >= 1e8) return `${sign}¥${(abs / 1e8).toFixed(2)}亿`;
    if (abs >= 1e4) return `${sign}¥${(abs / 1e4).toFixed(1)}万`;
  }
  return `${sign}¥${abs.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function signedCny(value, options = {}) {
  const n = Number(value) || 0;
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  return `${sign}${cny(Math.abs(n), options)}`;
}

export function pct(value, { signed = true, digits = 2 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const sign = signed && n > 0 ? '+' : '';
  return `${sign}${n.toFixed(digits)}%`;
}

export function fxClass(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return '';
  return n > 0 ? 'up' : 'down';
}

export function sideLabel(side) {
  return side === 'SELL' ? '卖出' : '买入';
}

export function sideClass(side) {
  return side === 'SELL' ? 'green' : 'red';
}

export function statusClass(status) {
  return {
    PLANNED: 'gold',
    PARTIAL: 'amber',
    FILLED: 'green',
    CANCELLED: 'muted',
    EXPIRED: 'muted',
    RUNNING: 'gold',
    SUCCESS: 'green',
    FAILED: 'red',
    OPEN: 'blue',
    WATCHING: 'amber',
    IGNORED: 'muted',
  }[status] ?? 'muted';
}

export function statusLabel(status) {
  return {
    PLANNED: '待执行',
    PARTIAL: '部分成交',
    FILLED: '已完成',
    CANCELLED: '已取消',
    EXPIRED: '已过期',
    RUNNING: '扫描中',
    SUCCESS: '完成',
    FAILED: '失败',
    OPEN: '待处理',
    WATCHING: '观察中',
    PLANNED_SIGNAL: '已计划',
    IGNORED: '已忽略',
  }[status] ?? status;
}

export function dateTimeShort(value) {
  const text = String(value ?? '');
  if (!text) return '—';
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(text)) return text.slice(5, 16);
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return text.slice(0, 16);
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(parsed).replaceAll('/', '-');
}

export function dateShort(value) {
  return String(value ?? '').slice(5, 10);
}

export function formatDateCn(dateStr) {
  if (!dateStr) return '';
  const date = new Date(`${String(dateStr).slice(0, 10)}T00:00:00+08:00`);
  if (Number.isNaN(date.getTime())) return dateStr;
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(date);
}

export function shanghaiNowInput() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

export function debounce(fn, wait = 260) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

export function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function tf(condition, yes, no = '') {
  return condition ? yes : no;
}
