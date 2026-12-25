import { api } from './api.js';
import {
  esc, num, qty, cny, signedCny, pct, fxClass, sideLabel, sideClass,
  statusClass, statusLabel, dateTimeShort, dateShort, formatDateCn,
  shanghaiNowInput, debounce, safeNumber,
} from './format.js';
import { sparkline, lineChart, horizontalBars, allocationBars } from './charts.js';

/* --------------------------------------------------------------------------
   图标
   -------------------------------------------------------------------------- */
const ICONS = {
  logo: '<path d="M4 18 9.2 11l4.1 3.8L20 5.5"/><circle cx="20" cy="5.5" r="1.8" fill="currentColor" stroke="none"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
  radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12 18.5 5.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.5h6V4"/><path d="M9 10h6M9 14h6M9 18h4"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 16 9 5 9-5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4" cy="6" r="1" fill="currentColor"/><circle cx="4" cy="12" r="1" fill="currentColor"/><circle cx="4" cy="18" r="1" fill="currentColor"/>',
  chart: '<path d="M4 20V4"/><path d="M4 20h16"/><path d="m7 15 4-4 3 2 5-6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21h-4v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3v-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.5V3h4v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1h.1v4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  refresh: '<path d="M20 6v5h-5"/><path d="M4 18v-5h5"/><path d="M18.4 9A7.5 7.5 0 0 0 5.7 6.7L4 11M5.6 15A7.5 7.5 0 0 0 18.3 17.3L20 13"/>',
  play: '<path d="m8 5 11 7-11 7V5Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.2 4.2L19 7"/>',
  alert: '<path d="M12 3 2.8 19a1.4 1.4 0 0 0 1.2 2h16a1.4 1.4 0 0 0 1.2-2L12 3Z"/><path d="M12 9v4.5"/><circle cx="12" cy="17" r=".7" fill="currentColor"/>',
  shield: '<path d="M12 3 4.5 6v5.5c0 4.6 3.1 7.8 7.5 9.5 4.4-1.7 7.5-4.9 7.5-9.5V6L12 3Z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4 4"/>',
  download: '<path d="M12 3v12"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4 20h16"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  upRight: '<path d="M7 17 17 7M8 7h9v9"/>',
  downRight: '<path d="M7 7 17 17M17 8v9H8"/>',
  wallet: '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6.5A2.5 2.5 0 0 1 4 17.5v-10Z"/><path d="M4 8h16"/><circle cx="16" cy="13.5" r="1" fill="currentColor"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  trend: '<path d="m3 17 6-6 4 4 8-9"/><path d="M15 6h6v6"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle cx="12" cy="8" r=".8" fill="currentColor"/>',
  database: '<ellipse cx="12" cy="5.5" rx="7.5" ry="3"/><path d="M4.5 5.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/><path d="M4.5 11.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22V5.5Z"/><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>',
  eye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/>',
  edit: '<path d="m4 20 4.3-1 10.4-10.4-3.3-3.3L5 15.7 4 20Z"/><path d="m13.8 6.8 3.4 3.4"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
};

function icon(name, cls = '') {
  const content = ICONS[name] ?? ICONS.info;
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${content}</svg>`;
}

/* --------------------------------------------------------------------------
   状态与导航
   -------------------------------------------------------------------------- */
const NAV = [
  { route: 'overview', label: '总览', icon: 'grid' },
  { route: 'alerts', label: '重要提示', icon: 'bell' },
  { route: 'signals', label: '策略信号', icon: 'radar' },
  { route: 'validation', label: '推荐验证', icon: 'target' },
  { route: 'plans', label: '交易计划', icon: 'clipboard' },
  { route: 'positions', label: '持仓与风控', icon: 'layers' },
  { route: 'trades', label: '交易记录', icon: 'list' },
  { route: 'analytics', label: '复盘分析', icon: 'chart' },
  { route: 'settings', label: '账户设置', icon: 'settings' },
];

const ROUTE_META = {
  overview: { title: '今日作战台', eyebrow: 'COMMAND DECK' },
  alerts: { title: '重要提示', eyebrow: 'ACTION CENTER' },
  signals: { title: '策略信号', eyebrow: 'SIGNAL RADAR' },
  validation: { title: '推荐验证', eyebrow: 'DAILY VALIDATION' },
  plans: { title: '交易计划', eyebrow: 'EXECUTION PLAN' },
  positions: { title: '持仓与风控', eyebrow: 'POSITION CONTROL' },
  trades: { title: '交易记录', eyebrow: 'TRADE JOURNAL' },
  analytics: { title: '复盘分析', eyebrow: 'REVIEW & ATTRIBUTION' },
  settings: { title: '账户设置', eyebrow: 'ACCOUNT & RISK' },
};

const state = {
  route: getRoute(),
  routeParams: getRouteParams(),
  overview: null,
  signalsData: null,
  validationData: null,
  plansData: null,
  tradesData: null,
  analytics: null,
  settingsData: null,
  loading: true,
  loadError: null,
  modal: null,
  drawer: null,
  signalFilter: { strategy: 'ALL', channel: 'ALL', query: '', includeInvalid: false },
  signalTab: 'TODAY',
  planFilter: 'OPEN',
  tradeFilter: 'ALL',
  tradeQuery: '',
  runningStrategy: null,
  pollingRunId: null,
  pollTimer: null,
};

function parseRouteHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  const route = NAV.some((item) => item.route === pathPart) ? pathPart : 'overview';
  return { route, params: Object.fromEntries(new URLSearchParams(queryPart)) };
}

function getRoute() {
  return parseRouteHash().route;
}

function getRouteParams() {
  return parseRouteHash().params;
}

function navigate(route, params = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value != null && String(value).trim() !== '') query.set(key, String(value));
  }
  const suffix = query.toString();
  const hash = `#/${route}${suffix ? `?${suffix}` : ''}`;
  if (location.hash === hash) {
    state.route = route;
    state.routeParams = Object.fromEntries(query);
    loadDataForRoute(route);
    return;
  }
  location.hash = hash;
}

function toast(message, type = 'info', ms = 3600) {
  const root = document.getElementById('toast-root');
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.innerHTML = `${icon(type === 'success' ? 'check' : type === 'error' ? 'alert' : 'info')}<span>${esc(message)}</span>`;
  node.querySelector('svg').style.width = '14px';
  node.querySelector('svg').style.height = '14px';
  root.appendChild(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transform = 'translateY(6px)';
    node.style.transition = '0.2s ease';
    setTimeout(() => node.remove(), 220);
  }, ms);
}

function stockCell(code, name, { spark, positive = true } = {}) {
  const market = String(code).startsWith('6') ? 'SH' : 'SZ';
  return `<div class="stock-cell">
    <div class="stock-avatar">${market}</div>
    <div><div class="stock-name">${esc(name || code)}</div><div class="stock-code">${esc(code)}${spark ? ` ${sparkline(spark, { positive })}` : ''}</div></div>
  </div>`;
}

function strategyTag(key) {
  if (key === 'weekly-v1') return '<span class="tag gold">每周精选</span>';
  if (key === 'weekly-live') return '<span class="tag green">实时精选</span>';
  if (key === 'weekly-friday') return '<span class="tag amber">周五筛选</span>';
  if (key === 'mainline-momentum') return '<span class="tag blue">主线动量</span>';
  return '<span class="tag muted">手动计划</span>';
}

function strategyLabel(key) {
  if (key === 'weekly-v1') return 'v1 每周精选';
  if (key === 'weekly-live') return '本周实时精选';
  if (key === 'weekly-friday') return '周五筛选';
  if (key === 'mainline-momentum') return '主线动量筛选';
  return '手动计划';
}

function strategyTone(key) {
  if (key === 'weekly-v1') return 'gold';
  if (key === 'weekly-live') return 'green';
  if (key === 'weekly-friday') return 'amber';
  if (key === 'mainline-momentum') return 'blue';
  return 'muted';
}

function channelTag(channel, label) {
  if (!channel && !label) return '';
  const text = label || ({ A: '首轮 A', A2: '加速 A2', B: '二波 B', 实时精选: '实时精选', 周精选: '周精选', 周五筛选: '周五筛选', 综合: '综合' }[channel] ?? channel);
  const cls = channel === 'A' ? 'red' : channel === 'A2' ? 'gold' : channel === 'B' ? 'blue' : channel === '实时精选' ? 'green' : channel === '周五筛选' ? 'amber' : 'gold';
  return `<span class="tag ${cls}">${esc(text)}</span>`;
}

function positionStatusTag(position) {
  const watched = state.overview?.riskWatches?.some((item) => item.code === position.code);
  if (position.sellStatus === 'NO_CURRENT_PRICE') return '<span class="tag muted">待刷新行情</span>';
  if (position.sellStatus === 'ALERT') return '<span class="tag red">触发卖出</span>';
  if (position.sellStatus === 'INTRADAY') return '<span class="tag amber">盘中预警</span>';
  if (watched) return '<span class="tag amber">接近卖出线</span>';
  if (position.sellStatus === 'NO_PRICE') return '<span class="tag muted">缺少行情</span>';
  return '<span class="tag green">纪律内</span>';
}

function priceSourceLabel(position) {
  if (position.priceSource === 'live') return '实时';
  if (position.priceSource === 'screen') return '扫描快照';
  if (position.priceSource === 'cost') return '成本参考';
  if (position.priceSource === 'manual') return '手动';
  return position.isStale ? '过期收盘' : '收盘';
}

function alertCount() {
  if (!state.overview) return 0;
  return (state.overview.buyAlerts?.length ?? 0) + (state.overview.sellAlerts?.length ?? 0);
}

function openPlanCount() {
  return state.overview?.plans?.filter((plan) => plan.status === 'PLANNED' || plan.status === 'PARTIAL').length ?? 0;
}

/* --------------------------------------------------------------------------
   外壳：侧栏 / 顶栏
   -------------------------------------------------------------------------- */
function renderShell() {
  renderSidebar();
  renderTopbar();
}

function renderSidebar() {
  const sidebar = document.getElementById('sidebar');
  const invalidRecs = state.overview?.validation?.summary?.invalidCount ?? 0;
  const badges = {
    alerts: alertCount() ? { value: alertCount(), cls: 'alert' } : null,
    validation: invalidRecs ? { value: invalidRecs, cls: 'alert' } : null,
    plans: openPlanCount() ? { value: openPlanCount(), cls: 'gold' } : null,
  };
  const navHtml = NAV.map((item) => {
    const badge = badges[item.route];
    return `<button class="nav-item ${state.route === item.route ? 'active' : ''}" data-action="navigate" data-route="${item.route}" title="${esc(item.label)}">
      ${icon(item.icon)}
      <span class="nav-text">${esc(item.label)}</span>
      ${badge ? `<span class="nav-badge ${badge.cls}">${badge.value}</span>` : ''}
    </button>`;
  }).join('');
  const latestQuote = state.overview?.priceSummary?.latestAsOf || state.overview?.indicesFetchedAt || '暂无行情';
  sidebar.innerHTML = `
    <div class="brand">
      <div class="brand-mark">${icon('logo')}</div>
      <div class="brand-copy">
        <div class="brand-name">操盘录</div>
        <div class="brand-sub">CONTROL CENTER</div>
      </div>
    </div>
    <div class="nav-label">WORKSPACE</div>
    <nav class="nav-list">${navHtml}</nav>
    <div class="sidebar-foot">
      <div class="mode-chip"><span class="mode-dot"></span><span>本机模式 · 127.0.0.1</span></div>
      <div class="side-quote">行情时间<br><b>${esc(dateTimeShort(latestQuote))}</b></div>
    </div>`;
}

function renderTopbar() {
  const topbar = document.getElementById('topbar');
  const meta = ROUTE_META[state.route] ?? ROUTE_META.overview;
  const indices = state.overview?.indices ?? [];
  const indexHtml = indices.length
    ? `<div class="index-strip">${indices.map((item) => `<span class="index-chip">${esc(item.label)} <b>${esc(num(item.price, 2))}</b><span class="pct ${fxClass(item.pctChg)}">${esc(pct(item.pctChg))}</span></span>`).join('')}</div>`
    : '';
  const quoteTime = state.overview?.priceSummary?.latestAsOf || state.overview?.indicesFetchedAt;
  const stale = (state.overview?.priceSummary?.staleCount ?? 0) > 0;
  topbar.innerHTML = `
    <div class="topbar-context">
      <span class="mode-dot"></span>
      <span class="eyebrow">${esc(meta.eyebrow)} · ${esc(String(state.overview?.today ?? '').slice(5))}</span>
    </div>
    <div class="topbar-right">
      ${indexHtml}
      <span class="quote-time ${stale ? 'stale' : ''}">${quoteTime ? `行情 ${esc(dateTimeShort(quoteTime))}` : '行情未刷新'}</span>
      <button class="btn sm ghost" data-action="refresh-quotes">${icon('refresh')}刷新行情</button>
    </div>`;
}

/* --------------------------------------------------------------------------
   数据加载
   -------------------------------------------------------------------------- */
async function loadDataForRoute(route = state.route, { silent = false } = {}) {
  if (!silent && !state.overview) {
    state.loading = true;
    renderPage();
  }
  state.loadError = null;
  try {
    const wants = new Set(['overview']);
    if (route === 'overview') wants.add('analytics');
    if (route === 'signals') wants.add('signals');
    if (route === 'validation') wants.add('validation');
    if (route === 'plans') wants.add('plans');
    if (route === 'trades') wants.add('trades');
    if (route === 'analytics') wants.add('analytics');
    if (route === 'settings') wants.add('settings');

    const requests = [];
    const keys = [];
    for (const key of wants) {
      keys.push(key);
      requests.push(api(`/api/${key === 'signals' ? 'signals' : key}`));
    }
    const values = await Promise.all(requests);
    keys.forEach((key, index) => {
      if (key === 'overview') state.overview = values[index];
      else if (key === 'analytics') state.analytics = values[index];
      else if (key === 'signals') state.signalsData = values[index];
      else if (key === 'validation') state.validationData = values[index];
      else if (key === 'plans') state.plansData = values[index];
      else if (key === 'trades') state.tradesData = values[index];
      else if (key === 'settings') state.settingsData = values[index];
    });
    state.loading = false;
    prepareRouteView();
    renderShell();
    renderPage();
  } catch (error) {
    state.loading = false;
    state.loadError = error.message;
    if (!state.overview) renderPage();
    else toast(error.message, 'error');
  }
}

async function refreshCurrent(options = {}) {
  await loadDataForRoute(state.route, { silent: true, ...options });
}

async function refreshQuotes(button) {
  const previous = button?.innerHTML;
  if (button) { button.disabled = true; button.innerHTML = `<span class="spinner"></span>刷新中`; }
  try {
    await api('/api/quotes/refresh', { method: 'POST' });
    await refreshCurrent();
    toast('实时行情已刷新', 'success');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    if (button) { button.disabled = false; button.innerHTML = previous; }
  }
}

async function refreshPositions(button) {
  const previous = button?.innerHTML;
  if (button) { button.disabled = true; button.innerHTML = `<span class="spinner"></span>更新中`; }
  try {
    const result = await api('/api/positions/refresh', { method: 'POST', body: {} });
    const meta = result.refreshed ?? {};
    if (!meta.positionCount) {
      toast('当前没有持仓需要更新', 'info');
    } else if (meta.missing?.length) {
      toast(`已更新 ${meta.quoteCount}/${meta.positionCount} 只持仓，未取得：${meta.missing.join('、')}`, 'warning', 4800);
    } else {
      toast(`已更新 ${meta.quoteCount} 只持仓股价${meta.barsUpdated ? `，并补齐 ${meta.barsUpdated} 只近期日线` : ''}`, 'success');
    }
    await refreshCurrent();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    if (button && document.body.contains(button)) {
      button.disabled = false;
      button.innerHTML = previous;
    }
  }
}

function prepareRouteView() {
  const params = state.routeParams ?? {};
  const focus = String(params.focus ?? '');
  if (state.route === 'signals' && /^signal-\d+$/.test(focus)) {
    const signal = (state.signalsData?.signals ?? []).find((item) => `signal-${item.id}` === focus);
    if (signal) {
      state.signalTab = signalIsProgressed(signal) ? 'PROGRESSED' : signal.isCurrent ? 'TODAY' : 'HISTORY';
      state.signalFilter.strategy = signal.strategyKey;
      state.signalFilter.channel = 'ALL';
      state.signalFilter.query = '';
      if (signal.validationStatus === 'INVALID') state.signalFilter.includeInvalid = true;
    }
  }
  if (state.route === 'plans' && /^plan-\d+$/.test(focus)) {
    state.planFilter = 'ALL';
  }
  if (state.route === 'trades' && params.q) {
    state.tradeQuery = String(params.q);
  }
}

function applyRouteFocus() {
  const focus = String(state.routeParams?.focus ?? '');
  if (!focus) return;
  let target = document.getElementById(focus);
  if (!target) return;
  let parent = target.closest('details');
  while (parent) {
    parent.open = true;
    parent = parent.parentElement?.closest('details') ?? null;
  }
  target.classList.add('route-focus');
  if (state.route === 'positions' && /^position-/.test(focus)) {
    const code = focus.slice('position-'.length);
    if (state.drawer?.code !== code) openDrawer({ type: 'position', code });
  }
  requestAnimationFrame(() => {
    if (document.body.contains(target)) target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}

/* --------------------------------------------------------------------------
   页面级渲染
   -------------------------------------------------------------------------- */
function renderPage() {
  const page = document.getElementById('page');
  if (state.loading && !state.overview) {
    page.innerHTML = `<div class="loading-screen"><div class="loading-mark"></div><div>正在读取本地账本…</div></div>`;
    return;
  }
  if (state.loadError && !state.overview) {
    page.innerHTML = `<div class="panel panel-pad"><div class="empty-state"><div class="empty-icon">${icon('alert')}</div><h4>无法连接控制中心服务</h4><p>${esc(state.loadError)}</p><button class="btn primary" data-action="retry-load">${icon('refresh')}重试</button></div></div>`;
    return;
  }
  if (!state.overview) return;
  const renderers = {
    overview: renderOverviewPage,
    alerts: renderAlertsPage,
    signals: renderSignalsPage,
    validation: renderValidationPage,
    plans: renderPlansPage,
    positions: renderPositionsPage,
    trades: renderTradesPage,
    analytics: renderAnalyticsPage,
    settings: renderSettingsPage,
  };
  const renderer = renderers[state.route] ?? renderOverviewPage;
  page.innerHTML = renderer();
  page.scrollTop = 0;
  if (state.route === 'signals') {
    const input = page.querySelector('[data-signal-search]');
    if (input) input.value = state.signalFilter.query;
  }
  if (state.route === 'trades') {
    const input = page.querySelector('[data-trade-search]');
    if (input) input.value = state.tradeQuery;
  }
  applyRouteFocus();
}

function renderPageHead(title, sub, actions = '', kicker = '') {
  return `<div class="page-head">
    <div>
      ${kicker ? `<div class="kicker">${esc(kicker)}</div>` : ''}
      <h1>${esc(title)}</h1>
      <div class="sub">${sub}</div>
    </div>
    <div class="page-actions">${actions}</div>
  </div>`;
}

function renderBuyAlertRow(alert, { compact = false } = {}) {
  const reasons = (alert.reasons ?? []).map((reason) => `<span class="reason-chip">${esc(reason)}</span>`).join('');
  return `<div class="alert-row">
    <div class="alert-main">
      <div class="alert-name">
        <strong>${esc(alert.name)}</strong><span class="code">${esc(alert.code)}</span>
        <span class="tag ${strategyTone(alert.strategyKey)}">${esc(alert.label || '推荐买入')}</span>
        ${compact ? '' : `<span class="tag muted">${esc(alert.strategyName)}</span>`}
      </div>
      <div class="alert-reasons">${reasons}</div>
      <div class="alert-meta">${esc(alert.strategyName)} · 信号 ${esc(dateShort(alert.signalDate))} · ${compact ? '重要提示' : `参考价 ¥${esc(num(alert.price, 2))}`}</div>
    </div>
    <div class="alert-side">
      <div class="alert-price">¥${esc(num(alert.price, 2))}</div>
      <button class="btn primary sm" data-action="open-plan" data-signal-id="${alert.signalId}">${icon('plus')}创建计划</button>
    </div>
  </div>`;
}

function renderSellAlertRow(alert, { compact = false } = {}) {
  const provisional = alert.provisional || alert.urgency === 'INTRADAY';
  const reasons = (alert.reasons ?? []).map((reason) => `<span class="reason-chip">${esc(reason.label ?? reason)}</span>`).join('');
  const pnlClass = fxClass(alert.pnlPct);
  return `<div class="alert-row">
    <div class="alert-main">
      <div class="alert-name">
        <strong>${esc(alert.name)}</strong><span class="code">${esc(alert.code)}</span>
        <span class="tag ${provisional ? 'amber' : 'red'}">${provisional ? '盘中预警 · 收盘确认' : '立马卖出'}</span>
        ${compact ? '' : `<span class="tag muted">${esc(alert.strategyName)}</span>`}
      </div>
      <div class="alert-reasons">${reasons}</div>
      <div class="alert-meta">${alert.qty ? `${esc(qty(alert.qty))} 股` : ''} · 成本 ¥${esc(num(alert.avgCost, 2))} · 持仓盈亏 <span class="${pnlClass}">${esc(pct(alert.pnlPct))}</span>${alert.isStale ? ' · 行情已过期' : ''}</div>
    </div>
    <div class="alert-side">
      <div class="alert-price">¥${esc(num(alert.currentPrice, 2))}</div>
      <button class="btn ${provisional ? 'primary' : 'danger'} sm" data-action="open-sell" data-code="${esc(alert.code)}" data-reason="${esc(alert.primaryReason)}">${icon('downRight')}${provisional ? '记录卖出' : '立马卖出'}</button>
    </div>
  </div>`;
}

function renderAlertDeck(o) {
  const buy = o.buyAlerts ?? [];
  const sell = o.sellAlerts ?? [];
  const blockedBuy = (o.signals ?? []).filter((signal) => signal.isCurrent && signal.side === 'BUY' && signal.decisionStatus === 'OPEN' && (signal.limitUp || signal.oneWord || signal.validationStatus === 'INVALID'));
  const buyHtml = buy.length
    ? buy.slice(0, 3).map((alert) => renderBuyAlertRow(alert, { compact: true })).join('')
    : blockedBuy.length
      ? `<div class="alert-empty">${icon('radar')}<div><b>今日暂无可执行买入信号</b>今日有 ${blockedBuy.length} 个信号封板或失效；昨日信号只保留在「推荐验证」。</div></div>`
      : `<div class="alert-empty">${icon('radar')}<div><b>今日暂无推荐或候选买入</b>运行今日策略扫描后，符合当前交易日条件的信号会出现在这里。</div></div>`;
  const sellHtml = sell.length
    ? sell.slice(0, 3).map((alert) => renderSellAlertRow(alert, { compact: true })).join('')
    : `<div class="alert-empty">${icon('shield')}<div><b>没有触发卖出纪律的持仓</b>持仓跌破回撤线、连续收跌或到期时会立刻出现在这里。</div></div>`;
  return `<section class="alert-deck" aria-label="重要提示">
    <div class="alert-panel buy">
      <div class="alert-panel-head">
        <div class="alert-head-title"><div class="alert-head-icon">${icon('upRight')}</div><div><h3>推荐买入</h3><p>仅当前交易日信号，不沿用昨日</p></div></div>
        <span class="alert-count">${buy.length}</span>
      </div>
      <div class="alert-list">${buyHtml}</div>
    </div>
    <div class="alert-panel sell">
      <div class="alert-panel-head">
        <div class="alert-head-title"><div class="alert-head-icon">${icon('downRight')}</div><div><h3>立马卖出</h3><p>持仓触发止损 / 回撤 / 到期纪律</p></div></div>
        <span class="alert-count">${sell.length}</span>
      </div>
      <div class="alert-list">${sellHtml}</div>
    </div>
  </section>`;
}

function renderKpiGrid(o) {
  const a = o.account;
  const exposureMax = Number(o.riskSettings?.maxTotalExposurePct) || 80;
  const exposureWidth = Math.min(100, (a.exposurePct / exposureMax) * 100);
  return `<section class="kpi-grid" aria-label="账户概览">
    <div class="kpi"><div class="kpi-label">总资产</div><div class="kpi-value">${esc(cny(a.equity, { compact: true }))}</div><div class="kpi-sub">累计收益 <span class="${fxClass(a.totalPnlPct)}">${esc(pct(a.totalPnlPct))}</span></div></div>
    <div class="kpi"><div class="kpi-label">可用现金</div><div class="kpi-value">${esc(cny(a.cash, { compact: true }))}</div><div class="kpi-sub">净入金 ${esc(cny(a.netDeposits, { compact: true }))}</div></div>
    <div class="kpi"><div class="kpi-label">持仓市值</div><div class="kpi-value">${esc(cny(a.marketValue, { compact: true }))}</div><div class="kpi-sub">当前持有 ${esc(a.positionCount)} 只</div></div>
    <div class="kpi"><div class="kpi-label">总盈亏</div><div class="kpi-value ${fxClass(a.totalPnl)}">${esc(signedCny(a.totalPnl, { compact: true }))}</div><div class="kpi-sub">已实现 ${esc(signedCny(a.realizedPnl, { compact: true }))} · 浮动 ${esc(signedCny(a.unrealizedPnl, { compact: true }))}</div></div>
    <div class="kpi"><div class="kpi-label">仓位使用</div><div class="kpi-value">${esc(num(a.exposurePct, 1))}%</div><div class="kpi-sub">上限 ${esc(num(exposureMax, 0))}% · 今日 ${esc(signedCny(a.dayPnl, { compact: true }))}</div><div class="mini-progress"><i style="width:${exposureWidth.toFixed(1)}%"></i></div></div>
    <div class="kpi"><div class="kpi-label">已实现盈亏</div><div class="kpi-value ${fxClass(a.realizedPnl)}">${esc(signedCny(a.realizedPnl, { compact: true }))}</div><div class="kpi-sub">${o.positions?.some((p) => p.isStale) ? '部分行情已过期' : '行情来自本机缓存'}</div></div>
  </section>`;
}

function renderOverviewStrategies(strategies, { interactive = false } = {}) {
  return `<div class="strategy-grid ${interactive ? 'interactive-grid' : ''}">${(strategies ?? []).map((strategy) => {
    const run = strategy.lastRun;
    const running = run?.status === 'RUNNING';
    const active = interactive && state.signalFilter.strategy === strategy.key;
    const runText = run?.message || '等待运行本地策略扫描';
    const runState = run
      ? `<span class="strategy-run-state ${statusClass(run.status)}">${esc(statusLabel(run.status))}</span>`
      : '<span class="strategy-run-state muted">尚未扫描</span>';
    if (interactive) {
      return `<article class="strategy-card interactive ${active ? 'active' : ''}" role="button" tabindex="0" data-action="filter-signal-strategy" data-value="${esc(strategy.key)}" aria-pressed="${active}" title="${esc(runText)}">
        <div class="strategy-title"><h3>${esc(strategy.name)}</h3><span class="tag ${strategyTone(strategy.key)}">${esc(strategy.shortName)}</span></div>
        <div class="strategy-counts">
          <span>原始 <b>${esc(strategy.latestSignalCount ?? 0)}</b></span>
          <span>可买 <b>${esc(strategy.activeSignalCount ?? 0)}</b></span>
          ${strategy.unbuyableSignalCount ? `<span>不可买 <b>${esc(strategy.unbuyableSignalCount)}</b></span>` : ''}
          ${strategy.invalidSignalCount ? `<span class="red">已失效 <b>${esc(strategy.invalidSignalCount)}</b></span>` : ''}
          ${runState}
          <span class="strategy-select-hint ${active ? 'active' : ''}">${active ? '已筛选' : '筛选'}</span>
        </div>
      </article>`;
    }
    return `<article class="strategy-card">
      <div class="strategy-title"><h3>${esc(strategy.name)}</h3><span class="tag ${strategyTone(strategy.key)}">${esc(strategy.shortName)}</span></div>
      <div class="strategy-desc">${esc(strategy.description)}</div>
      <div class="strategy-meta">
        <span class="tag muted">原始 ${esc(strategy.latestSignalCount ?? 0)}</span>
        <span class="tag ${strategy.activeSignalCount ? 'green' : 'muted'}">可买 ${esc(strategy.activeSignalCount ?? 0)}</span>
        ${strategy.unbuyableSignalCount ? `<span class="tag amber">不可买 ${esc(strategy.unbuyableSignalCount)}</span>` : ''}
        ${strategy.invalidSignalCount ? `<span class="tag red">已失效 ${esc(strategy.invalidSignalCount)}</span>` : ''}
        <span class="tag ${strategy.alertEligibleCount ? 'gold' : 'muted'}">重点提示 ${esc(strategy.alertEligibleCount ?? 0)}</span>
        ${run ? `<span class="tag ${statusClass(run.status)}">${esc(statusLabel(run.status))}</span>` : '<span class="tag muted">尚未扫描</span>'}
      </div>
      <div class="strategy-foot">
        <span class="run-status ${run ? String(run.status).toLowerCase() : ''}" title="${esc(runText)}">${esc(runText)}</span>
        <button class="btn sm ghost" data-action="run-strategy" data-strategy="${esc(strategy.key)}" ${running ? 'disabled' : ''}>${running ? '<span class="spinner"></span>扫描中' : `${icon('play')}运行扫描`}</button>
      </div>
    </article>`;
  }).join('')}</div>`;
}

function renderPositionRow(position, { compact = false } = {}) {
  const pnlClass = fxClass(position.unrealizedPnl);
  const status = positionStatusTag(position);
  const trailing = position.trailingLine ? `¥${num(position.trailingLine, 2)}` : '—';
  const stop = position.stopLine ? `¥${num(position.stopLine, 2)}` : '—';
  const notice = position.priceNotice ? `<div class="cell-sub">${esc(position.priceNotice)}</div>` : '';
  if (compact) {
    return `<tr class="clickable" data-action="open-position" data-code="${esc(position.code)}">
      <td>${stockCell(position.code, position.name, { spark: position.spark, positive: position.pnlPct >= 0 })}</td>
      <td class="num"><div class="cell-main">${esc(qty(position.qty))}</div><div class="cell-sub">均价 ¥${esc(num(position.avgCost, 2))}</div></td>
      <td class="num"><div class="cell-main">¥${esc(num(position.currentPrice, 2))}</div><div class="cell-sub">${esc(priceSourceLabel(position))} ${position.priceAsOf ? esc(dateTimeShort(position.priceAsOf)) : ''}</div></td>
      <td class="num"><div class="cell-main ${pnlClass}">${esc(signedCny(position.unrealizedPnl))}</div><div class="cell-sub ${pnlClass}">${esc(pct(position.pnlPct))}</div></td>
      <td class="num"><div class="cell-main">${esc(num(position.weightPct, 1))}%</div><div class="cell-sub">${esc(cny(position.marketValue, { compact: true }))}</div></td>
      <td><div class="sub-line">${status}</div>${notice || `<div class="cell-sub">回撤 ${esc(trailing)} · 止损 ${esc(stop)}</div>`}</td>
    </tr>`;
  }
  return `<tr class="clickable" data-action="open-position" data-code="${esc(position.code)}">
    <td>${stockCell(position.code, position.name, { spark: position.spark, positive: position.pnlPct >= 0 })}</td>
    <td><div class="cell-main">${esc(qty(position.qty))}</div><div class="cell-sub">均价 ¥${esc(num(position.avgCost, 2))}</div></td>
    <td class="num"><div class="cell-main">¥${esc(num(position.currentPrice, 2))}</div><div class="cell-sub">${esc(priceSourceLabel(position))} ${position.priceAsOf ? esc(dateTimeShort(position.priceAsOf)) : ''}</div></td>
    <td class="num"><div class="cell-main ${pnlClass}">${esc(signedCny(position.unrealizedPnl))}</div><div class="cell-sub ${pnlClass}">${esc(pct(position.pnlPct))}</div></td>
    <td class="num"><div class="cell-main">${esc(num(position.weightPct, 1))}%</div><div class="cell-sub">${esc(cny(position.marketValue, { compact: true }))}</div></td>
    <td class="num"><div class="cell-main">${esc(trailing)}</div><div class="cell-sub">止损 ${esc(stop)}</div></td>
    <td><div class="sub-line">${status}</div>${notice}</td>
    <td class="num"><button class="btn sm ${position.sellStatus === 'ALERT' ? 'danger' : 'ghost'}" data-action="open-sell" data-code="${esc(position.code)}" data-reason="策略纪律卖出">记录卖出</button></td>
  </tr>`;
}

function renderOverviewActivity(o) {
  const items = [];
  for (const plan of (o.plans ?? []).slice(0, 4)) {
    items.push(`<div class="list-item">
      <div class="list-item-main">
        <div class="list-item-title"><span class="tag ${sideClass(plan.side)}">${esc(sideLabel(plan.side))}</span><strong>${esc(plan.name || plan.code)}</strong><span class="mono dim">${esc(plan.code)}</span><span class="tag ${statusClass(plan.status)}">${esc(plan.statusLabel)}</span></div>
        <div class="list-item-sub">计划 ${esc(qty(plan.plannedQty))} 股 @ ¥${esc(num(plan.plannedPrice, 2))} · 已成交 ${esc(qty(plan.filledQty))} 股</div>
      </div>
      <button class="btn sm primary" data-action="open-trade" data-plan-id="${plan.id}">记录成交</button>
    </div>`);
  }
  if (!items.length) {
    for (const trade of (o.trades ?? []).filter((item) => !item.voided).slice(0, 5)) {
      items.push(`<div class="list-item">
        <div class="list-item-main">
          <div class="list-item-title"><span class="tag ${sideClass(trade.side)}">${esc(sideLabel(trade.side))}</span><strong>${esc(trade.name || trade.code)}</strong><span class="mono dim">${esc(trade.code)}</span></div>
          <div class="list-item-sub">${esc(dateTimeShort(trade.executedAt))} · ${esc(qty(trade.qty))} 股 @ ¥${esc(num(trade.price, 2))} ${trade.realizedPnl != null ? `· 已实现 <span class="${fxClass(trade.realizedPnl)}">${esc(signedCny(trade.realizedPnl))}</span>` : ''}</div>
        </div>
      </div>`);
    }
  }
  return items.length ? `<div class="list-stack">${items.join('')}</div>` : `<div class="empty-state"><div class="empty-icon">${icon('clipboard')}</div><h4>还没有计划或成交</h4><p>从「重要提示」创建交易计划，或直接记录一笔已发生的成交。</p><button class="btn sm primary" data-action="open-trade">${icon('plus')}记录成交</button></div>`;
}

function renderOverviewPage() {
  const o = state.overview;
  const a = o.account;
  const hasFunds = a.netDeposits > 0 || a.cash > 0 || o.positions.length > 0;
  const curve = (state.analytics?.equityCurve ?? []).slice(-160);
  const actions = `
    <button class="btn ghost" data-action="open-trade">${icon('plus')}记录成交</button>
    <button class="btn primary" data-action="navigate" data-route="signals">${icon('radar')}运行策略扫描</button>`;
  return `
    ${renderPageHead('今日作战台', `${esc(formatDateCn(o.today))} · ${esc(a.name)} · 本机账本`, actions, 'COMMAND DECK · 策略记录控制中心')}
    ${!hasFunds ? `<div class="onboarding"><div><h3>先设置账户资金</h3><p>控制中心需要知道可用现金才能计算建议仓位、风控占用和净值曲线。资金只保存在本机 SQLite。</p></div><button class="btn primary" data-action="open-cash" data-cash-type="DEPOSIT">${icon('wallet')}设置初始资金</button></div>` : ''}
    ${renderAlertDeck(o)}
    ${renderKpiGrid(o)}
    ${renderOverviewValidation(o.validation)}
    <div class="dashboard-grid">
      <section class="panel panel-pad">
        <div class="panel-head"><h3>${icon('trend')}账户净值曲线 <span class="hint">基于已记录流水重建</span></h3><a class="panel-link" href="#/analytics">完整复盘 ${icon('arrow')}</a></div>
        ${lineChart(curve, { yKey: 'equity', label: '净值', height: 215 })}
      </section>
      <section class="panel panel-pad">
        <div class="panel-head"><h3>${icon('layers')}仓位结构</h3><span class="hint">${esc(cny(a.equity, { compact: true }))}</span></div>
        <div class="allocation-list">${allocationBars(o.positions, a)}</div>
      </section>
    </div>
    <div class="dashboard-lower">
      <section class="panel panel-pad">
        <div class="panel-head"><h3>${icon('layers')}当前持仓</h3><div class="page-actions"><button class="btn xs ghost" data-action="refresh-positions" ${o.positions.length ? '' : 'disabled'}>${icon('refresh')}更新持仓</button><a class="panel-link" href="#/positions">持仓与风控 ${icon('arrow')}</a></div></div>
        ${o.positions.length ? `<div class="table-wrap"><table class="data-table compact">
          <thead><tr><th>股票</th><th class="num">数量 / 成本</th><th class="num">现价</th><th class="num">浮动盈亏</th><th class="num">仓位</th><th>卖出纪律 / 防线</th></tr></thead>
          <tbody>${o.positions.slice(0, 5).map((p) => renderPositionRow(p, { compact: true })).join('')}</tbody>
        </table></div>` : `<div class="empty-state"><div class="empty-icon">${icon('layers')}</div><h4>当前没有持仓</h4><p>买入成交记录后，仓位、成本、回撤线和卖出提示会自动计算。</p><button class="btn sm primary" data-action="open-trade">${icon('plus')}记录买入</button></div>`}
      </section>
      <section class="panel panel-pad">
        <div class="panel-head"><h3>${icon('clipboard')}执行队列与动态</h3><a class="panel-link" href="#/plans">全部计划 ${icon('arrow')}</a></div>
        ${renderOverviewActivity(o)}
      </section>
    </div>
    <section class="panel panel-pad section-gap">
      <div class="panel-head"><h3>${icon('radar')}策略雷达</h3><a class="panel-link" href="#/signals">策略信号中心 ${icon('arrow')}</a></div>
      ${renderOverviewStrategies(o.strategies)}
    </section>`;
}

/* --------------------------------------------------------------------------
   重要提示页
   -------------------------------------------------------------------------- */
function renderAlertsPage() {
  const o = state.overview;
  const buy = o.buyAlerts ?? [];
  const sell = o.sellAlerts ?? [];
  const watches = o.riskWatches ?? [];
  const invalidRecs = o.validation?.invalidItems ?? [];
  const critical = sell.filter((item) => item.urgency === 'CRITICAL').length;
  const intraday = sell.length - critical;
  const blockedBuy = (o.signals ?? []).filter((signal) => signal.isCurrent && signal.side === 'BUY' && signal.decisionStatus === 'OPEN' && (signal.limitUp || signal.oneWord || signal.validationStatus === 'INVALID'));
  const actions = `
    <button class="btn ghost" data-action="refresh-quotes">${icon('refresh')}刷新行情</button>
    <button class="btn primary" data-action="navigate" data-route="signals">${icon('radar')}策略信号中心</button>`;
  return `
    ${renderPageHead('重要提示', '推荐买入只保留当前交易日的推荐与候选；昨日及更早信号转入推荐验证，不再作为今天的买入提示。', actions, 'ACTION CENTER · 买入 / 卖出提示')}
    <div class="risk-strip">
      <div class="risk-cell"><div class="label">推荐买入</div><div class="value gold">${esc(buy.length)}</div><div class="sub">仅当前交易日可执行信号</div></div>
      <div class="risk-cell"><div class="label">立马卖出</div><div class="value red">${esc(critical)}</div><div class="sub">已触发收盘确认纪律</div></div>
      <div class="risk-cell"><div class="label">盘中预警</div><div class="value" style="color:var(--warning)">${esc(intraday)}</div><div class="sub">等待收盘确认，不提前制造恐慌</div></div>
      <div class="risk-cell"><div class="label">行情新鲜度</div><div class="value ${o.priceSummary?.staleCount ? 'red' : 'green'}">${o.priceSummary?.staleCount ? `${o.priceSummary.staleCount} 只过期` : '正常'}</div><div class="sub">${o.priceSummary?.latestAsOf ? `最近 ${esc(dateTimeShort(o.priceSummary.latestAsOf))}` : '尚无持仓行情'}</div></div>
    </div>
    <div class="alert-deck">
      <section class="alert-panel buy">
        <div class="alert-panel-head"><div class="alert-head-title"><div class="alert-head-icon">${icon('upRight')}</div><div><h3>推荐买入</h3><p>推荐来源：本周实时精选 / v1 每周精选 / 主线动量候选</p></div></div><span class="alert-count">${buy.length}</span></div>
        <div class="alert-list">${buy.length ? buy.map((alert) => renderBuyAlertRow(alert)).join('') : `<div class="alert-empty">${icon('radar')}<div><b>${blockedBuy.length ? '今日暂无可执行买入信号' : '今日暂无推荐或候选买入'}</b>${blockedBuy.length ? `今日有 ${blockedBuy.length} 个策略信号封板或失效，不作为可执行推荐；昨日信号已转入推荐验证。` : '请运行今日策略扫描；昨日及更早信号只保留在推荐验证中，不会沿用为今天的买入提示。'}</div></div>`}</div>
      </section>
      <section class="alert-panel sell">
        <div class="alert-panel-head"><div class="alert-head-title"><div class="alert-head-icon">${icon('downRight')}</div><div><h3>立马卖出</h3><p>回撤 10% / 连跌 2 日 / 最长持有 / 手动止损</p></div></div><span class="alert-count">${sell.length}</span></div>
        <div class="alert-list">${sell.length ? sell.map((alert) => renderSellAlertRow(alert)).join('') : `<div class="alert-empty">${icon('shield')}<div><b>当前没有卖出信号</b>所有持仓都在各自策略纪律之内；接近卖出线的仓位会显示在下方观察区。</div></div>`}</div>
      </section>
    </div>
    <div class="stack">
      ${invalidRecs.length ? `<section class="panel panel-pad" style="border-color:rgba(241,100,111,.25)">
        <div class="panel-head"><h3>${icon('alert')}推荐失效</h3><a class="panel-link" href="#/validation">进入推荐验证 ${icon('arrow')}</a></div>
        <div class="list-stack">${invalidRecs.slice(0, 5).map((item) => `<div class="list-item"><div class="list-item-main"><div class="list-item-title"><strong>${esc(item.name)}</strong><span class="mono dim">${esc(item.code)}</span>${strategyTag(item.strategyKey)}<span class="tag red">已失效</span></div><div class="list-item-sub">推荐日 ${esc(item.recommendationDate)} · ${esc((item.reasons ?? []).join(' · '))}</div></div><span class="mono dim">${item.currentReturnPct == null ? '—' : esc(pct(item.currentReturnPct))}</span></div>`).join('')}</div>
      </section>` : ''}
      ${watches.length ? `<section class="panel panel-pad">
        <div class="panel-head"><h3>${icon('eye')}接近卖出线</h3><span class="hint">距离止损线或回撤线 ≤ 2%</span></div>
        <div class="list-stack">${watches.map((watch) => `<div class="list-item"><div class="list-item-main"><div class="list-item-title"><strong>${esc(watch.name)}</strong><span class="mono dim">${esc(watch.code)}</span><span class="tag amber">${esc(watch.message)}</span></div><div class="list-item-sub">现价 ¥${esc(num(watch.currentPrice, 2))} · 回撤线 ¥${esc(num(watch.trailingLine, 2))} · 止损线 ${watch.stopLine ? `¥${esc(num(watch.stopLine, 2))}` : '未设置'}</div></div><button class="btn sm ghost" data-action="open-position" data-code="${esc(watch.code)}">查看仓位</button></div>`).join('')}</div>
      </section>` : ''}
      <section class="panel panel-pad">
        <div class="panel-head"><h3>${icon('info')}提示口径</h3><span class="hint">不自动下单，只做决策提示与记录</span></div>
        <div class="rule-strip">
          <span><b>v1 每周精选 / 本周实时精选</b> · 回撤 ${esc(num(o.riskSettings.defaultTrailPct, 0))}% · 连跌 ${esc(o.riskSettings.defaultDownStopDays)} 日 · 最长 ${esc(o.riskSettings.defaultMaxHoldDays)} 交易日</span><i class="sep"></i>
          <span><b>主线动量</b> · 回测持有 5 交易日</span><i class="sep"></i>
          <span><b>默认止损</b> · ${esc(num(o.riskSettings.defaultStopPct, 0))}%</span><i class="sep"></i>
          <span><b>盘中预警</b>使用刷新后的实时价；<b>收盘确认</b>使用日线收盘价。</span>
        </div>
        <p class="subtle-note">“立马卖出”是按你自己的策略纪律触发的重要提示，不是收益保证，也不替代你的独立判断。执行后请在控制中心记录实际成交价与费用。</p>
      </section>
    </div>`;
}

/* --------------------------------------------------------------------------
   策略信号页
   -------------------------------------------------------------------------- */
function dateFullLabel(value) {
  const text = String(value ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

function signalIsProgressed(signal) {
  return Boolean(signal?.position || signal?.relatedPlan || signal?.decisionStatus === 'PLANNED');
}

function signalValidationFocus(signal) {
  const date = signal.validationDate || signal.entryDate || signal.signalDate || '';
  return `validation-${signal.strategyKey}-${date}-${signal.code}`;
}

function renderSignalMetrics(signal) {
  const m = signal.metrics ?? {};
  const pills = [];
  const push = (label, value) => pills.push(`<span class="metric-pill">${esc(label)} <b>${esc(value)}</b></span>`);
  if (m.week1Pct != null) push('上周', pct(m.week1Pct));
  if (signal.strategyKey === 'weekly-v1') {
    push('周涨', pct(m.week2Pct));
    push('换手', `${num(m.turnover, 1)}%`);
    push('确认日', pct(m.pct));
    push('流通市值', `${num(m.mcap, 0)}亿`);
  } else if (signal.strategyKey === 'weekly-live') {
    push('本周', `第${num(m.elapsedDays, 0)}日`);
    push('周涨', pct(m.week2Pct));
    push('换手', `${num(m.turnover, 1)}% / ${num(m.turnoverCapPct, 1)}%`);
    push('今日', pct(m.pct));
  } else if (signal.strategyKey === 'weekly-friday') {
    push('本周', pct(m.week2Pct));
    push('周换手', `${num(m.turnover, 1)}% / ${num(m.turnoverCapPct, 1)}%`);
    push('60日高', m.newHigh ? '是' : '否');
    push('周五', pct(m.pct));
    push('流通市值', `${num(m.mcap, 0)}亿`);
  } else {
    push('本周', pct(m.week2Pct));
    push('今日', pct(m.todayPct));
    push('换手', `${num(m.turnover, 1)}%`);
    push('板块', m.board ? String(m.board).split(' / ')[0] : '—');
  }
  return pills.join('');
}

function renderSignalChain(signal) {
  const plan = signal.relatedPlan;
  const position = signal.position;
  if (!plan && !position) return '';
  const recommendationDate = dateFullLabel(signal.entryDate || signal.signalDate);
  const steps = [];
  if (recommendationDate) steps.push(`<span class="signal-chain-step done">推荐 ${esc(recommendationDate.slice(5))}</span>`);
  if (plan) {
    steps.push(`<span class="signal-chain-step ${plan.status === 'FILLED' ? 'done' : 'active'}">计划 #${esc(plan.id)} · ${esc(plan.statusLabel || statusLabel(plan.status))}</span>`);
    if (Number(plan.plannedQty) > 0) {
      steps.push(`<span class="signal-chain-step ${Number(plan.filledQty) > 0 ? 'done' : ''}">成交 ${esc(qty(plan.filledQty ?? 0))}/${esc(qty(plan.plannedQty))}</span>`);
    }
  }
  if (position) steps.push(`<span class="signal-chain-step done">持仓 ${esc(qty(position.qty))} 股</span>`);
  if (steps.length < 2) return '';
  return `<div class="signal-chain">${steps.map((step, index) => `${index ? '<span class="signal-chain-arrow">→</span>' : ''}${step}`).join('')}</div>`;
}

function renderSignalPrimaryAction(signal) {
  const plan = signal.relatedPlan;
  const position = signal.position;
  if (position) {
    return `<button class="btn sm primary" data-action="navigate" data-route="positions" data-focus="position-${esc(signal.code)}">${icon('layers')}查看持仓</button>`;
  }
  if (plan) {
    return `<button class="btn sm primary" data-action="navigate" data-route="plans" data-focus="plan-${esc(plan.id)}">${icon('clipboard')}查看计划 #${esc(plan.id)}</button>`;
  }
  if (signal.decisionStatus === 'IGNORED') {
    return `<button class="btn sm ghost" data-action="signal-decision" data-signal-id="${signal.id}" data-status="OPEN">${icon('refresh')}恢复信号</button>`;
  }
  const invalid = signal.validationStatus === 'INVALID';
  const unbuyable = signal.validationStatus === 'UNBUYABLE' || signal.oneWord || signal.limitUp;
  if (!signal.isCurrent || invalid || unbuyable) {
    return `<button class="btn sm ghost" data-action="navigate" data-route="validation" data-focus="${esc(signalValidationFocus(signal))}">${icon('target')}查看验证</button>`;
  }
  return `<button class="btn sm primary" data-action="open-plan" data-signal-id="${signal.id}">${icon('plus')}创建计划</button>`;
}

function renderSignalSecondaryActions(signal) {
  const actions = [];
  const plan = signal.relatedPlan;
  const position = signal.position;
  if (plan || position) {
    actions.push(`<button class="btn xs subtle" data-action="navigate" data-route="validation" data-focus="${esc(signalValidationFocus(signal))}">查看推荐记录</button>`);
  }
  actions.push(`<button class="btn xs subtle" data-action="blacklist-signal" data-code="${esc(signal.code)}" data-name="${esc(signal.name)}">${icon('x')}拉黑</button>`);
  if (signal.isCurrent && !plan && !position && signal.decisionStatus !== 'IGNORED') {
    const watching = signal.decisionStatus === 'WATCHING';
    const actionable = signal.alertEligible
      && signal.validationStatus !== 'INVALID'
      && signal.validationStatus !== 'UNBUYABLE'
      && !signal.oneWord && !signal.limitUp;
    if (actionable) {
      actions.push(`<button class="btn xs subtle" data-action="signal-decision" data-signal-id="${signal.id}" data-status="${watching ? 'OPEN' : 'WATCHING'}">${watching ? '取消观察' : '观察'}</button>`);
      actions.push(`<button class="btn xs subtle" data-action="signal-decision" data-signal-id="${signal.id}" data-status="IGNORED">忽略</button>`);
    }
  }
  return actions.length ? `<div class="signal-secondary">${actions.join('')}</div>` : '';
}

function renderSignalCard(signal) {
  const ignored = signal.decisionStatus === 'IGNORED';
  const watching = signal.decisionStatus === 'WATCHING';
  const invalid = signal.validationStatus === 'INVALID';
  const unbuyableNow = signal.validationStatus === 'UNBUYABLE' || signal.oneWord || signal.limitUp;
  const plan = signal.relatedPlan;
  const position = signal.position;
  const current = Boolean(signal.isCurrent);
  const actionable = current && signal.alertEligible && !invalid && !unbuyableNow && !ignored && !plan && !position;
  const classes = [
    'signal-card',
    ignored ? 'ignored' : '',
    invalid ? 'invalid' : '',
    actionable ? 'actionable' : '',
    current ? 'current' : 'history',
    plan || position ? 'progressed' : '',
  ].filter(Boolean).join(' ');
  const tags = [strategyTag(signal.strategyKey), channelTag(signal.channel, signal.channelLabel)];
  if (position) tags.push('<span class="tag green">已持有</span>');
  else if (plan) tags.push(`<span class="tag ${statusClass(plan.status)}">${esc(plan.statusLabel || statusLabel(plan.status))}</span>`);
  else if (ignored) tags.push('<span class="tag muted">已忽略</span>');
  else if (watching) tags.push('<span class="tag amber">观察中</span>');
  if (invalid) tags.push('<span class="tag red">已失效</span>');
  else if (signal.recommendationBucket === 'BOARD_WATCH' || signal.limitUp) tags.push('<span class="tag red">打板观察</span>');
  else if (signal.validationStatus === 'UNBUYABLE') tags.push('<span class="tag red">当前不可买</span>');
  else if (signal.validationStatus === 'WEAK') tags.push('<span class="tag amber">走弱</span>');
  if (actionable) tags.push('<span class="tag solid-gold">今日可执行</span>');
  if (!current && !plan && !position) tags.push('<span class="tag muted">历史</span>');

  const recommendationDate = dateFullLabel(signal.entryDate || signal.signalDate) || '日期未知';
  const signalDate = dateFullLabel(signal.signalDate);
  const basisText = signalDate && signalDate !== recommendationDate ? `信号基准 ${esc(signalDate)} · ` : '';
  const generatedAt = signal.createdAt ? dateTimeShort(signal.createdAt) : '时间未知';
  const validationNote = invalid
    ? `<div class="signal-summary signal-validation-note"><span class="red">已失效${signal.validationReasons?.length ? ` · ${esc(signal.validationReasons.slice(0, 2).join(' · '))}` : ''}</span></div>`
    : '';
  return `<article class="${classes}" id="signal-${signal.id}">
    <div class="signal-main">
      ${stockCell(signal.code, signal.name)}
      <div class="signal-info">
        <div class="signal-info-top">${tags.join('')}</div>
        <div class="signal-time-line ${current ? 'current' : 'historical'}">
          <span class="signal-time-primary">推荐日 ${esc(recommendationDate)}${current ? ' · 今日' : ''}</span>
          <span class="signal-time-secondary">${basisText}生成 ${esc(generatedAt)}</span>
        </div>
        <div class="signal-summary">${esc(signal.summary)}</div>
        ${validationNote}
      </div>
    </div>
    <div class="signal-data">
      <div class="signal-quote"><span>信号参考价</span><strong>¥${esc(num(signal.price, 2))}</strong></div>
      <div class="signal-metrics">${renderSignalMetrics(signal)}</div>
      ${renderSignalChain(signal)}
    </div>
    <div class="signal-actions">
      ${renderSignalPrimaryAction(signal)}
      ${renderSignalSecondaryActions(signal)}
    </div>
  </article>`;
}

function signalMatchesTab(signal, tab) {
  const progressed = signalIsProgressed(signal);
  if (tab === 'PROGRESSED') return progressed;
  if (tab === 'HISTORY') return !progressed && !signal.isCurrent;
  return !progressed && Boolean(signal.isCurrent);
}

function signalTabCounts(signals) {
  return {
    TODAY: (signals ?? []).filter((signal) => signalMatchesTab(signal, 'TODAY')).length,
    PROGRESSED: (signals ?? []).filter((signal) => signalMatchesTab(signal, 'PROGRESSED')).length,
    HISTORY: (signals ?? []).filter((signal) => signalMatchesTab(signal, 'HISTORY')).length,
  };
}

function renderSignalTabs(signals) {
  const counts = signalTabCounts(signals);
  const tabs = [
    ['TODAY', '今日待办'],
    ['PROGRESSED', '已推进'],
    ['HISTORY', '历史信号'],
  ];
  return `<div class="signal-tabs" role="tablist" aria-label="信号分组">
    ${tabs.map(([value, label]) => `<button class="signal-tab ${state.signalTab === value ? 'active' : ''}" role="tab" aria-selected="${state.signalTab === value}" data-action="filter-signal-tab" data-value="${value}">
      <span>${esc(label)}</span><b>${esc(counts[value] ?? 0)}</b>
    </button>`).join('')}
  </div>`;
}

function renderSignalRunConsole(strategies) {
  const activeKey = state.signalFilter.strategy;
  return `<section class="signal-run-console" aria-label="策略运行台">
    <div class="signal-console-head">
      <div>
        <div class="eyebrow">SCAN CONTROL · 扫描与产出</div>
        <h2>策略运行台</h2>
        <p>点击策略卡筛选信号；每张卡显示最近运行时间和本次产出。</p>
      </div>
      <button class="chip ${activeKey === 'ALL' ? 'active' : ''}" data-action="filter-signal-strategy" data-value="ALL" aria-pressed="${activeKey === 'ALL'}">全部策略</button>
    </div>
    <div class="strategy-run-grid">
      ${(strategies ?? []).map((strategy) => {
        const run = strategy.lastRun;
        const lastSuccess = strategy.lastSuccessRun ?? (run?.status === 'SUCCESS' ? run : null);
        const running = state.runningStrategy === strategy.key || run?.status === 'RUNNING';
        const active = activeKey === strategy.key;
        const runTime = run ? dateTimeShort(run.finished_at || run.started_at) : '';
        const successTime = lastSuccess ? dateTimeShort(lastSuccess.finished_at || lastSuccess.started_at) : '';
        const runSummary = run
          ? `最近运行 ${runTime} · ${statusLabel(run.status)}`
          : '尚未运行';
        return `<article class="strategy-run-card ${active ? 'active' : ''} ${running ? 'running' : ''}">
          <button class="strategy-run-main" data-action="filter-signal-strategy" data-value="${esc(strategy.key)}" aria-pressed="${active}">
            <div class="strategy-run-title">
              <h3>${esc(strategy.name)}</h3>
              <span class="tag ${strategyTone(strategy.key)}">${esc(strategy.shortName)}</span>
              ${active ? '<span class="tag solid-gold">已筛选</span>' : ''}
            </div>
            <div class="strategy-run-stats">
              <span><b>${esc(strategy.todaySignalCount ?? 0)}</b>今日</span>
              <span><b>${esc(strategy.todayActionableCount ?? 0)}</b>可执行</span>
              <span><b>${esc(strategy.progressedSignalCount ?? 0)}</b>已推进</span>
              <span><b>${esc(strategy.historySignalCount ?? 0)}</b>历史</span>
            </div>
          </button>
          <div class="strategy-run-foot">
            <div class="strategy-run-time ${run?.status ? statusClass(run.status) : 'muted'}" title="${esc(run?.message || '')}">
              <span class="run-dot"></span>
              <span>${esc(runSummary)}</span>
              ${run?.status === 'FAILED' && successTime ? `<small>上次成功 ${esc(successTime)}</small>` : ''}
            </div>
            <button class="btn xs ${running ? '' : 'ghost'}" data-action="run-strategy" data-strategy="${esc(strategy.key)}" ${running ? 'disabled' : ''}>
              ${running ? '<span class="spinner"></span>扫描中' : `${icon('play')}运行扫描`}
            </button>
          </div>
        </article>`;
      }).join('')}
    </div>
  </section>`;
}

function sortSignalsForTab(signals, tab) {
  const decisionRank = { OPEN: 0, WATCHING: 1, PLANNED: 2, IGNORED: 3 };
  return [...signals].sort((a, b) => {
    if (tab === 'PROGRESSED') {
      if (Boolean(b.position) !== Boolean(a.position)) return b.position ? 1 : -1;
      const aTime = a.relatedPlan?.createdAt || a.entryDate || '';
      const bTime = b.relatedPlan?.createdAt || b.entryDate || '';
      if (aTime !== bTime) return String(bTime).localeCompare(String(aTime));
    } else if (tab === 'HISTORY') {
      const aDate = a.entryDate || a.signalDate || '';
      const bDate = b.entryDate || b.signalDate || '';
      if (aDate !== bDate) return String(bDate).localeCompare(String(aDate));
    } else {
      if (Boolean(b.alertEligible) !== Boolean(a.alertEligible)) return b.alertEligible ? 1 : -1;
      const rankDiff = (decisionRank[a.decisionStatus] ?? 9) - (decisionRank[b.decisionStatus] ?? 9);
      if (rankDiff) return rankDiff;
    }
    if (Number(b.score) !== Number(a.score)) return Number(b.score) - Number(a.score);
    return Number(b.id) - Number(a.id);
  });
}

function renderSignalsResults() {
  const data = state.signalsData;
  if (!data) return `<div class="skeleton-list" aria-label="正在读取信号">${Array.from({ length: 3 }, () => '<div class="skeleton-row"></div>').join('')}</div>`;
  const query = state.signalFilter.query.trim().toLowerCase();
  const allSignals = data.signals ?? [];
  const scopedSignals = allSignals.filter((signal) => (
    state.signalFilter.strategy === 'ALL' || signal.strategyKey === state.signalFilter.strategy
  )).filter((signal) => (
    state.signalFilter.strategy !== 'mainline-momentum'
    || state.signalFilter.channel === 'ALL'
    || signal.channel === state.signalFilter.channel
  ));
  const inTab = scopedSignals.filter((signal) => signalMatchesTab(signal, state.signalTab));
  const hiddenInvalid = inTab.filter((signal) => signal.validationStatus === 'INVALID').length;
  const visible = sortSignalsForTab(inTab.filter((signal) => {
    if (!state.signalFilter.includeInvalid && signal.validationStatus === 'INVALID') return false;
    if (query && !`${signal.code} ${signal.name} ${signal.strategyName} ${signal.summary} ${(signal.validationReasons ?? []).join(' ')}`.toLowerCase().includes(query)) return false;
    return true;
  }), state.signalTab);

  if (!visible.length) {
    if (inTab.length && hiddenInvalid && !state.signalFilter.includeInvalid && !query) {
      return `<div class="empty-state empty-state-inline"><div class="empty-icon">${icon('shield')}</div><h4>当前分组没有有效信号</h4><p>这里有 ${hiddenInvalid} 条信号已失效。它们只保留用于回看和验证，不会进入当前买入提示。</p><button class="btn primary sm" data-action="toggle-signal-invalid">查看已失效信号</button></div>`;
    }
    if (query) {
      return `<div class="empty-state empty-state-inline"><div class="empty-icon">${icon('search')}</div><h4>没有找到匹配的信号</h4><p>请调整股票代码、名称或清除搜索词后重试。</p></div>`;
    }
    const counts = signalTabCounts(scopedSignals);
    if (state.signalTab === 'TODAY') {
      return `<div class="empty-state empty-state-inline"><div class="empty-icon">${icon('radar')}</div><h4>今日没有待处理信号</h4><p>运行上方策略扫描后，今日确认或候选的信号会进入这里。${counts.HISTORY ? `当前还有 ${counts.HISTORY} 条历史信号可供回看。` : ''}</p>${counts.HISTORY ? `<button class="btn primary sm" data-action="filter-signal-tab" data-value="HISTORY">查看历史信号</button>` : ''}</div>`;
    }
    if (state.signalTab === 'PROGRESSED') {
      return `<div class="empty-state empty-state-inline"><div class="empty-icon">${icon('clipboard')}</div><h4>还没有已推进的信号</h4><p>从今日待办中创建计划或记录成交后，对应信号会自动归到这里。</p>${counts.TODAY ? `<button class="btn primary sm" data-action="filter-signal-tab" data-value="TODAY">回到今日待办</button>` : ''}</div>`;
    }
    return `<div class="empty-state empty-state-inline"><div class="empty-icon">${icon('calendar')}</div><h4>还没有历史信号</h4><p>新扫描会覆盖最新名单，之前的推荐会按日期保留在这里。</p></div>`;
  }

  if (state.signalTab === 'HISTORY') {
    const groups = new Map();
    for (const signal of visible) {
      const date = dateFullLabel(signal.entryDate || signal.signalDate) || '日期未知';
      if (!groups.has(date)) groups.set(date, []);
      groups.get(date).push(signal);
    }
    const focus = String(state.routeParams?.focus ?? '');
    return [...groups.entries()].map(([date, items], index) => {
      const hasFocus = items.some((item) => `signal-${item.id}` === focus);
      const open = Boolean(query) || hasFocus || index === 0;
      return `<details class="signal-history-day" ${open ? 'open' : ''}>
        <summary>
          <span class="signal-history-date"><strong>${esc(date)}</strong><span>推荐日</span></span>
          <span class="signal-history-count">${esc(items.length)} 条<span class="history-toggle">展开 / 收起</span></span>
        </summary>
        <div class="signal-list">${items.map(renderSignalCard).join('')}</div>
      </details>`;
    }).join('');
  }

  const heading = state.signalTab === 'PROGRESSED' ? '已推进信号' : '今日待办';
  return `<div class="signal-list-heading"><strong>${heading}</strong><span>${esc(visible.length)} 条</span></div>
    <div class="signal-list">${visible.map(renderSignalCard).join('')}</div>`;
}

function renderRunsList(runs) {
  if (!runs?.length) return '';
  const renderRun = (run) => `<div class="scan-run">
    <span class="scan-run-dot ${statusClass(run.status)}"></span>
    <div class="scan-run-main">
      <div class="scan-run-title"><strong>${esc(strategyLabel(run.strategy_key))}</strong><span class="tag ${statusClass(run.status)}">${esc(statusLabel(run.status))}</span></div>
      <div class="scan-run-sub">${esc(run.message || '—')} · ${esc(dateTimeShort(run.finished_at || run.started_at))}</div>
    </div>
  </div>`;
  const visible = runs.slice(0, 4);
  const rest = runs.slice(4, 20);
  return `<section class="panel panel-pad runs-panel">
    <div class="panel-head"><h3>${icon('clock')}扫描时间线</h3><span class="hint">按运行时间倒序，历史记录保留</span></div>
    <div class="scan-timeline">${visible.map(renderRun).join('')}</div>
    ${rest.length ? `<details class="scan-more"><summary>展开其余 ${esc(rest.length)} 条扫描记录</summary><div class="scan-timeline">${rest.map(renderRun).join('')}</div></details>` : ''}
  </section>`;
}

function renderWeeklyLiveWatchPool(meta) {
  const items = meta?.watchPool ?? [];
  if (!items.length) return '';
  const elapsed = Number(meta.elapsedDays) || 0;
  const minReturn = meta.minWeekReturnPct == null ? null : Number(meta.minWeekReturnPct);
  const turnoverCap = meta.turnoverCapPct == null ? null : Number(meta.turnoverCapPct);
  const renderItem = (item) => {
    const flags = [];
    if (item.limitUp) flags.push(`<span class="tag red">${item.oneWord ? '一字板' : '涨停'}</span>`);
    if (!item.volumeComplete) flags.push('<span class="tag amber">量能数据不完整</span>');
    flags.push('<span class="tag muted">待确认</span>');
    return `<div class="list-item watch-item">
      <div class="list-item-main">${stockCell(item.code, item.name)}</div>
      <div class="list-item-main">
        <div class="list-item-sub">本周 +${esc(num(item.week2Pct, 2))}% · 换手 ${esc(num(item.turnover, 2))}/${esc(num(item.turnoverCapPct, 2))}% · 今日 ${esc(pct(item.pct))} · 现价 ¥${esc(num(item.price, 2))}</div>
        <div class="sub-line">${flags.join('')}</div>
      </div>
    </div>`;
  };
  return `<details class="panel panel-pad watch-pool">
    <summary class="watch-pool-summary">
      <span class="watch-pool-title">${icon('eye')}<strong>本周已启动 · 今日待确认</strong><span class="hint">只观察，不进入推荐买入</span></span>
      <span class="watch-pool-meta">${esc(items.length)} 只 · 点击展开</span>
    </summary>
    <div class="watch-pool-body">
      <div class="watch-rule">本周第 <b>${esc(elapsed)}</b> 个交易日${minReturn == null ? '' : ` · 涨幅门槛 <b>+${esc(num(minReturn, 2))}%</b>`}${turnoverCap == null ? '' : ` · 换手上限 <b>${esc(num(turnoverCap, 2))}%</b>`} · 本周条件已命中，等待今日确认；未确认原因见行内标记</div>
      <div class="watch-list">${items.map(renderItem).join('')}</div>
    </div>
  </details>`;
}

function renderSignalsPage() {
  const data = state.signalsData ?? { signals: [], runs: [], strategies: state.overview.strategies ?? [] };
  const strategies = (data.strategies?.length ? data.strategies : state.overview?.strategies) ?? [];
  const weeklyMeta = strategies.find((strategy) => strategy.key === 'weekly-v1')?.lastRun?.meta ?? {};
  const liveRuns = (data.runs ?? []).filter((run) => run.strategy_key === 'weekly-live' && run.status === 'SUCCESS');
  const liveMeta = liveRuns[0]?.meta ?? strategies.find((strategy) => strategy.key === 'weekly-live' && strategy.lastRun?.status === 'SUCCESS')?.lastRun?.meta ?? {};
  const scopedSignals = (data.signals ?? []).filter((signal) => (
    state.signalFilter.strategy === 'ALL' || signal.strategyKey === state.signalFilter.strategy
  )).filter((signal) => (
    state.signalFilter.strategy !== 'mainline-momentum'
    || state.signalFilter.channel === 'ALL'
    || signal.channel === state.signalFilter.channel
  ));
  const invalidCount = scopedSignals.filter((signal) => signalMatchesTab(signal, state.signalTab)
    && signal.validationStatus === 'INVALID').length;
  const activeStrategy = strategies.find((strategy) => strategy.key === state.signalFilter.strategy);
  const isMainlineView = state.signalFilter.strategy === 'mainline-momentum';
  const channelOptions = [
    ['ALL', '全部'],
    ['A', 'A · 首轮'],
    ['A2', 'A2 · 加速'],
    ['B', 'B · 二波'],
  ];
  const showWatchPool = state.signalFilter.strategy === 'ALL' || state.signalFilter.strategy === 'weekly-live';
  const liveScan = liveMeta.entryDate
    ? `本周第 ${liveMeta.elapsedDays ?? 0} 个交易日${liveMeta.intraday ? ' · 盘中实时' : ' · 最新行情'}`
    : '按本周实时行情捕捉启动';
  const rulesDisclosure = `<details class="rules-disclosure">
    <summary>
      <span class="rules-summary-title">${icon('book')}策略规则与数据口径</span>
      <span class="rule-toggle">${esc(liveScan)} · 展开</span>
    </summary>
    <div class="rules-body">
      <div class="rule-strip"><span><b>本周实时精选</b> 本周涨 ≥ 3%×已过交易日、实时换手 ≤ 45%×N/5、当前价创 60 日新高；今日涨 &gt; 5% 且贴高才确认推荐。盘中按实时价估算，收盘后按当日收盘口径；观察池不提示买入。${liveMeta.entryDate ? `最近扫描：${esc(liveMeta.entryDate)}，本周第 ${esc(liveMeta.elapsedDays ?? 0)} 个交易日${liveMeta.intraday ? '（盘中实时）' : '（最新行情）'}${liveMeta.dailyBarError ? `（${esc(liveMeta.dailyBarError)}）` : ''}。` : ''}</span></div>
      <div class="rule-strip"><span><b>v1 每周精选</b> 每个交易日都可以运行确认：以上一周完整周度条件为池，只要当天命中规则就产生当天推荐；每天最后一次成功运行覆盖当天最终名单，下一交易日验证。${weeklyMeta.signalDate ? `最近一次周度条件基准：${esc(weeklyMeta.signalDate)} 收盘。` : ''}</span></div>
      <div class="rule-strip"><span><b>周五筛选</b> 只在周五或周末回看时运行，信号周固定为本周一至周五；本周涨幅 ≥15%、本周换手 ≤45%、60 日新高，直接输出周度预筛候选，不等下一交易日确认。涨停票进入打板观察。</span></div>
      <div class="rule-strip"><span><b>主线动量</b> 全市场沪深主板，按 A / A2 / B 三阶段动量通道筛选；本周涨 ≥ 3%×已过交易日，阴线 ≤ 2、跌停 = 0，并应用量价派发风险过滤。</span></div>
    </div>
  </details>`;
  const tab = state.signalTab;
  const tabHint = tab === 'TODAY'
    ? '先处理今日信号；历史信号不会混入这里。'
    : tab === 'PROGRESSED'
      ? '已进入计划或持仓的信号会集中在这里。'
      : '按推荐日归档，只用于回看和验证，不再作为今日买入依据。';
  const headMeta = `<span class="head-data-time">${icon('clock')}数据刷新 ${esc(dateTimeShort(data.generatedAt))}</span>`;
  return `
    ${renderPageHead('策略信号', '先看最近扫描时间，再推进今日信号；历史信号只做验证，不再作为当前买入依据。', headMeta, 'SIGNAL RADAR · 信号到计划')}
    ${renderSignalRunConsole(strategies)}
    ${rulesDisclosure}
    ${showWatchPool ? renderWeeklyLiveWatchPool(liveMeta) : ''}
    <section class="panel signals-panel">
      <div class="signal-workspace-head">
        ${renderSignalTabs(scopedSignals)}
        <span class="signal-workspace-hint">${esc(tabHint)}</span>
      </div>
      <div class="filter-row">
        ${isMainlineView ? `<div class="filter-group"><span class="filter-label">通道</span>${channelOptions.map(([value, label]) => `<button class="chip ${state.signalFilter.channel === value ? 'active' : ''}" data-action="filter-signal-channel" data-value="${esc(value)}" aria-pressed="${state.signalFilter.channel === value}">${esc(label)}</button>`).join('')}</div><span class="filter-divider" aria-hidden="true"></span>` : ''}
        <button class="filter-toggle ${state.signalFilter.includeInvalid ? 'active' : ''}" data-action="toggle-signal-invalid" aria-pressed="${state.signalFilter.includeInvalid}">
          <span class="filter-check">${state.signalFilter.includeInvalid ? icon('check') : ''}</span>
          <span>显示已失效${invalidCount ? ` (${invalidCount})` : ''}</span>
        </button>
        ${activeStrategy ? `<span class="filter-summary active"><span>${esc(activeStrategy.name)}</span><button class="filter-clear" data-action="filter-signal-strategy" data-value="ALL" aria-label="清除策略筛选">${icon('x')}</button></span>` : ''}
        <label class="search-input">${icon('search')}<input type="search" data-signal-search placeholder="搜索代码 / 名称" aria-label="搜索信号"></label>
      </div>
      <div id="signals-results">${renderSignalsResults()}</div>
    </section>
    ${renderRunsList(data.runs)}`;
}

/* --------------------------------------------------------------------------
   推荐验证页（按天最后运行确认 + 次日验证）
   -------------------------------------------------------------------------- */
function recStatusClass(status) {
  if (status === 'VALID') return 'green';
  if (status === 'WEAK') return 'amber';
  if (status === 'INVALID') return 'red';
  if (status === 'PENDING' || status === 'OBSERVING') return 'blue';
  return 'muted';
}

function recStatusTag(item) {
  return `<span class="tag ${recStatusClass(item.status)}">${esc(item.statusLabel || item.status)}</span>`;
}

function recPriceSourceLabel(source) {
  if (source === 'live') return '实时';
  if (source === 'screen') return '扫描快照';
  if (source === 'history') return '收盘';
  if (source === 'manual') return '手动';
  return '参考价';
}

function validationBucket(item) {
  if (item?.recommendationBucket) return item.recommendationBucket;
  const flags = item?.flags ?? [];
  if (flags.includes('limitUp') || flags.includes('oneWord')) return 'BOARD_WATCH';
  return item?.buyable ? 'ACTIONABLE' : 'CANDIDATE';
}

function renderValidationItemRows(items) {
  if (!items?.length) return '';
  return `<div class="table-wrap validation-table-scroll"><table class="data-table">
    <thead><tr><th>股票</th><th>策略 / 通道</th><th class="num">推荐价</th><th class="num">现价 / 时间</th><th class="num">次日收益</th><th class="num">当前收益</th><th class="num">最高 / 回撤</th><th>状态 / 依据</th></tr></thead>
    <tbody>${items.map((item) => {
      const nextText = item.nextDayReturnPct == null
        ? `<span class="dim">${item.nextDayStatus === 'MISSING' ? '缺次日数据' : item.nextDayStatus === 'PENDING' ? '待验证' : '—'}</span>`
        : `<span class="${fxClass(item.nextDayReturnPct)}">${esc(pct(item.nextDayReturnPct))}</span><div class="cell-sub">${item.nextDayStatus === 'INTRADAY' ? '盘中' : item.nextDayStatus === 'FINAL' ? '收盘' : ''}</div>`;
      const currentText = item.currentReturnPct == null
        ? '<span class="dim">—</span>'
        : `<span class="${fxClass(item.currentReturnPct)}">${esc(pct(item.currentReturnPct))}</span>`;
      const flags = (item.flags ?? []).map((flag) => flag === 'oneWord' ? '<span class="tag red">一字</span>' : flag === 'limitUp' ? '<span class="tag red">涨停</span>' : '').join('');
      const bucket = validationBucket(item);
      const bucketTag = bucket === 'ACTIONABLE'
        ? '<span class="tag gold">正式推荐</span>'
        : bucket === 'BOARD_WATCH'
          ? '<span class="tag red">打板观察</span>'
          : '<span class="tag muted">普通候选</span>';
      const priceNote = bucket === 'ACTIONABLE' ? '正式可买' : bucket === 'BOARD_WATCH' ? '打板观察' : '候选';
      const statusTag = bucket === 'BOARD_WATCH' && item.status === 'UNBUYABLE'
        ? '<span class="tag red">打板观察</span>'
        : recStatusTag(item);
      const reasonText = (item.reasons ?? []).slice(0, 2).join(' · ');
      return `<tr id="validation-${esc(item.strategyKey)}-${esc(item.recommendationDate)}-${esc(item.code)}">
        <td>${stockCell(item.code, item.name)}</td>
        <td><div class="sub-line">${strategyTag(item.strategyKey)}${channelTag(item.channel)}${bucketTag}</div><div class="cell-sub">推荐日 ${esc(dateShort(item.recommendationDate))}</div></td>
        <td class="num"><div class="cell-main">¥${esc(num(item.price, 2))}</div><div class="cell-sub">${flags || priceNote}</div></td>
        <td class="num"><div class="cell-main">${item.latestPrice == null ? '—' : `¥${esc(num(item.latestPrice, 2))}`}</div><div class="cell-sub">${item.latestPriceAsOf ? `${esc(recPriceSourceLabel(item.latestPriceSource))} ${esc(dateTimeShort(item.latestPriceAsOf))}` : '等待行情'}</div></td>
        <td class="num">${nextText}</td>
        <td class="num">${currentText}</td>
        <td class="num"><div class="cell-main up">${esc(pct(item.maxGainPct ?? 0))}</div><div class="cell-sub down">${esc(pct(item.maxDrawdownPct ?? 0))}</div></td>
        <td><div class="sub-line">${statusTag}${item.holdDays ? `<span class="tag muted">${esc(item.holdDays)}日</span>` : ''}</div><div class="cell-sub">${esc(reasonText || '等待次日数据')}</div></td>
      </tr>`;
    }).join('')}</tbody>
  </table></div>`;
}

function analysisStatusLabel(status) {
  return {
    PENDING: '待次日验证',
    INTRADAY: '次日盘中',
    FINAL: '次日已确认',
    MISSING: '次日数据缺失',
  }[status] ?? status;
}

function validationMetric(stats, key, fallbackKey) {
  return Object.prototype.hasOwnProperty.call(stats ?? {}, key) ? stats[key] : stats?.[fallbackKey];
}

function renderValidationGroup(group, { open = false } = {}) {
  const stats = group.stats ?? {};
  const actionable = Number(stats.actionable ?? stats.buyable ?? 0);
  const boardWatch = Number(stats.boardWatch ?? 0);
  const otherCandidates = Math.max(0, Number(stats.total ?? 0) - actionable - boardWatch);
  const actionableUp = stats.actionableNextDayUp ?? stats.nextDayUp ?? 0;
  const actionableDown = stats.actionableNextDayDown ?? stats.nextDayDown ?? 0;
  const actionableAvgNext = validationMetric(stats, 'actionableAvgNextDayReturn', 'avgNextDayReturn');
  const actionableAvgCurrent = validationMetric(stats, 'actionableAvgCurrentReturn', 'avgCurrentReturn');
  const statusClass = group.analysisStatus === 'FINAL' ? 'green' : group.analysisStatus === 'INTRADAY' ? 'amber' : group.analysisStatus === 'MISSING' ? 'red' : 'blue';
  const summaryNote = group.backfilled
    ? `补扫确认：${group.confirmedRunDate} 运行，归入 ${group.recommendationDate} 确认日`
    : `最后确认运行 ${dateTimeShort(group.confirmedRunAt)}`;
  return `<details class="validation-day" ${open ? 'open' : ''}>
    <summary>
      <div class="validation-summary-left">
        <strong class="mono">${esc(group.recommendationDate)}</strong>
        ${strategyTag(group.strategyKey)}
        ${group.isToday ? '<span class="tag gold">今日最终推荐</span>' : ''}
        ${group.isYesterday ? '<span class="tag blue">昨日推荐 · 今日验证</span>' : ''}
        ${group.backfilled ? '<span class="tag amber">补扫确认</span>' : ''}
        <span class="tag ${statusClass}">${esc(analysisStatusLabel(group.analysisStatus))}</span>
      </div>
      <div class="validation-summary-right">
        <span>正式推荐 <b>${esc(actionable)}</b></span>
        <span>打板观察 <b>${esc(boardWatch)}</b></span>
        <span>正式次日涨 <b class="up">${esc(actionableUp)}</b> / 跌 <b class="down">${esc(actionableDown)}</b></span>
        <span>失效 <b class="red">${esc(stats.invalid ?? 0)}</b></span>
      </div>
    </summary>
    <div class="validation-day-body">
      <div class="validation-meta-line"><span>${esc(summaryNote)}</span><span>正式推荐 ${esc(actionable)} · 打板观察 ${esc(boardWatch)} · 其他候选 ${esc(otherCandidates)} · 正式平均次日收益 <b class="${fxClass(actionableAvgNext)}">${actionableAvgNext == null ? '—' : esc(pct(actionableAvgNext))}</b> · 正式平均当前收益 <b class="${fxClass(actionableAvgCurrent)}">${actionableAvgCurrent == null ? '—' : esc(pct(actionableAvgCurrent))}</b></span></div>
      ${group.items?.length ? renderValidationItemRows(group.items) : '<div class="empty-state" style="padding:18px"><p>本轮最后运行没有确认推荐。</p></div>'}
    </div>
  </details>`;
}

function aggregateValidationGroups(groups) {
  const items = (groups ?? []).flatMap((group) => group.items ?? []);
  const summarize = (list) => {
    const withNext = list.filter((item) => item.nextDayReturnPct != null);
    const up = withNext.filter((item) => item.nextDayReturnPct > 0).length;
    const down = withNext.filter((item) => item.nextDayReturnPct < 0).length;
    return {
      nextDayCount: withNext.length,
      nextDayUp: up,
      nextDayDown: down,
      nextDayFlat: withNext.length - up - down,
      avgNextDayReturn: withNext.length ? withNext.reduce((sum, item) => sum + item.nextDayReturnPct, 0) / withNext.length : null,
    };
  };
  const actionable = items.filter((item) => validationBucket(item) === 'ACTIONABLE');
  const boardWatch = items.filter((item) => validationBucket(item) === 'BOARD_WATCH');
  const all = summarize(items);
  const action = summarize(actionable);
  const board = summarize(boardWatch);
  return {
    total: items.length,
    buyable: items.filter((item) => item.buyable).length,
    unbuyable: items.filter((item) => !item.buyable).length,
    ...all,
    actionable: actionable.length,
    boardWatch: boardWatch.length,
    otherCandidates: Math.max(0, items.length - actionable.length - boardWatch.length),
    actionableNextDayCount: action.nextDayCount,
    actionableNextDayUp: action.nextDayUp,
    actionableNextDayDown: action.nextDayDown,
    actionableNextDayFlat: action.nextDayFlat,
    actionableAvgNextDayReturn: action.avgNextDayReturn,
    boardWatchNextDayCount: board.nextDayCount,
    boardWatchNextDayUp: board.nextDayUp,
    boardWatchNextDayDown: board.nextDayDown,
    boardWatchAvgNextDayReturn: board.avgNextDayReturn,
    valid: items.filter((item) => item.status === 'VALID').length,
    weak: items.filter((item) => item.status === 'WEAK').length,
    invalid: items.filter((item) => item.status === 'INVALID').length,
    pending: items.filter((item) => item.status === 'PENDING').length,
    dataMissing: items.filter((item) => item.status === 'DATA_MISSING').length,
  };
}

function renderYesterdayValidationPanel(groups) {
  const list = groups ?? [];
  if (!list.length) {
    return `<section class="panel panel-pad">
      <div class="panel-head"><h3>${icon('target')}昨日推荐验证</h3><span class="hint">下一交易日自动分析前一天最终推荐</span></div>
      <div class="empty-state"><div class="empty-icon">${icon('calendar')}</div><h4>昨日没有已保存的最终推荐</h4><p>主线动量需要在当天至少成功运行一次；v1 每周精选如果周一未运行，周二运行会按交易日历补出周一确认推荐并立即验证。</p><button class="btn sm primary" data-action="navigate" data-route="signals">${icon('radar')}去运行策略</button></div>
    </section>`;
  }
  return list.map((group) => {
    const stats = group.stats ?? {};
    return `<section class="panel panel-pad">
      <div class="panel-head"><h3>${icon('target')}昨日推荐验证 <span class="hint">${esc(group.recommendationDate)} 最终名单 → ${esc(group.nextDayDate ?? '下一交易日')} 验证</span></h3>${strategyTag(group.strategyKey)}</div>
      <div class="rule-strip">
        <span>正式推荐 <b>${esc(stats.actionable ?? stats.buyable ?? 0)}</b></span><i class="sep"></i>
        <span>打板观察 <b>${esc(stats.boardWatch ?? 0)}</b></span><i class="sep"></i>
        <span>正式次日上涨 <b class="up">${esc(stats.actionableNextDayUp ?? stats.nextDayUp ?? 0)}</b></span><i class="sep"></i>
        <span>正式次日下跌 <b class="down">${esc(stats.actionableNextDayDown ?? stats.nextDayDown ?? 0)}</b></span><i class="sep"></i>
        <span>正式平均次日收益 <b class="${fxClass(validationMetric(stats, 'actionableAvgNextDayReturn', 'avgNextDayReturn'))}">${validationMetric(stats, 'actionableAvgNextDayReturn', 'avgNextDayReturn') == null ? '—' : esc(pct(validationMetric(stats, 'actionableAvgNextDayReturn', 'avgNextDayReturn')))}</b></span><i class="sep"></i>
        <span>走弱 <b>${esc(stats.weak ?? 0)}</b> · 已失效 <b class="red">${esc(stats.invalid ?? 0)}</b></span>
      </div>
      <div class="validation-meta-line"><span>${group.backfilled ? '该推荐是补扫确认' : `确认运行 ${esc(dateTimeShort(group.confirmedRunAt))}`}</span><span>${group.lastCheckedAt ? `最近检查 ${esc(dateTimeShort(group.lastCheckedAt))}` : ''}</span></div>
      ${renderValidationItemRows(group.items)}
    </section>`;
  }).join('');
}

function renderOverviewValidation(validation) {
  if (!validation) return '';
  const yesterdayGroups = validation.yesterdayGroups ?? (validation.yesterday ? [validation.yesterday] : []);
  const todayGroups = validation.todayGroups ?? (validation.todayGroup ? [validation.todayGroup] : []);
  const invalidCount = validation.summary?.invalidCount ?? 0;
  if (!yesterdayGroups.length && !todayGroups.length && !invalidCount) {
    return `<section class="panel panel-pad" style="margin-bottom:15px">
      <div class="panel-head"><h3>${icon('target')}推荐验证</h3><a class="panel-link" href="#/validation">进入推荐验证 ${icon('arrow')}</a></div>
      <p class="subtle-note">还没有按天保存的最终推荐。每天最后一次成功运行会作为当天最终名单，下一个交易日自动验证前一天推荐。</p>
    </section>`;
  }
  const activeGroups = yesterdayGroups.length ? yesterdayGroups : todayGroups;
  const items = activeGroups.flatMap((group) => group.items ?? []);
  const stats = aggregateValidationGroups(activeGroups);
  const showDate = activeGroups[0]?.recommendationDate;
  const isYesterday = Boolean(yesterdayGroups.length);
  return `<section class="panel panel-pad" style="margin-bottom:15px">
    <div class="panel-head"><h3>${icon('target')}推荐验证 <span class="hint">${isYesterday ? `昨日最终推荐 ${esc(showDate)} · 今日次日验证` : `今日最终推荐 ${esc(showDate)} · 待下一交易日验证`}</span></h3><a class="panel-link" href="#/validation">查看全部按天推荐 ${icon('arrow')}</a></div>
    <div class="rule-strip">
      <span>正式推荐 <b>${esc(stats.actionable ?? stats.buyable ?? 0)}</b></span><i class="sep"></i>
      <span>打板观察 <b>${esc(stats.boardWatch ?? 0)}</b></span><i class="sep"></i>
      <span>正式次日上涨 <b class="up">${esc(stats.actionableNextDayUp ?? stats.nextDayUp ?? 0)}</b> / 下跌 <b class="down">${esc(stats.actionableNextDayDown ?? stats.nextDayDown ?? 0)}</b></span><i class="sep"></i>
      <span>正式平均次日收益 <b class="${fxClass(validationMetric(stats, 'actionableAvgNextDayReturn', 'avgNextDayReturn'))}">${validationMetric(stats, 'actionableAvgNextDayReturn', 'avgNextDayReturn') == null ? '—' : esc(pct(validationMetric(stats, 'actionableAvgNextDayReturn', 'avgNextDayReturn')))}</b></span><i class="sep"></i>
      <span>走弱 <b>${esc(stats.weak ?? 0)}</b> · 已失效 <b class="red">${esc(stats.invalid ?? 0)}</b></span>
    </div>
    ${items.length ? `<div class="list-stack">${items.slice(0, 5).map((item) => `<div class="list-item">
      <div class="list-item-main"><div class="list-item-title"><strong>${esc(item.name)}</strong><span class="mono dim">${esc(item.code)}</span>${strategyTag(item.strategyKey)}${channelTag(item.channel)}${recStatusTag(item)}${item.nextDayReturnPct != null ? `<span class="${fxClass(item.nextDayReturnPct)}">${esc(pct(item.nextDayReturnPct))}</span>` : ''}</div><div class="list-item-sub">${esc((item.reasons ?? []).slice(0, 3).join(' · '))}</div></div>
      <span class="mono dim">推荐 ¥${esc(num(item.price, 2))}</span>
    </div>`).join('')}</div>` : '<p class="subtle-note">今日最终推荐为空，等待下一次运行。</p>'}
    ${invalidCount ? `<div class="check-item error" style="margin-top:10px">${icon('alert')}<span>有 ${esc(invalidCount)} 条历史推荐已触发失效条件，<a href="#/validation">查看推荐验证</a>。</span></div>` : ''}
  </section>`;
}

function renderValidationPage() {
  const data = state.validationData;
  const actions = `<button class="btn ghost" data-action="refresh-quotes">${icon('refresh')}刷新行情</button><button class="btn primary" data-action="navigate" data-route="signals">${icon('radar')}运行策略扫描</button>`;
  if (!data) {
    return `${renderPageHead('推荐验证', '每天最后一次成功运行作为当日最终推荐，下一交易日验证前一天最终推荐。', actions, 'DAILY VALIDATION · 推荐回访')}<div class="loading-screen"><div class="loading-mark"></div><div>正在读取按天推荐…</div></div>`;
  }
  const summary = data.summary ?? {};
  const yesterdayGroups = data.yesterdayGroups ?? (data.yesterday ? [data.yesterday] : []);
  const todayGroups = data.todayGroups ?? (data.todayGroup ? [data.todayGroup] : []);
  const yStats = aggregateValidationGroups(yesterdayGroups);
  const otherDays = (data.days ?? []).filter((group) => !group.isToday && !group.isYesterday);
  const invalidItems = data.invalidItems ?? [];
  const yesterdayDate = summary.yesterdayDate || data.previousTradingDate || '—';
  return `
    ${renderPageHead('推荐验证', '按天归档最终推荐：每天最后一次成功运行覆盖当天名单；下一个交易日分析前一天最终推荐出去的票。', actions, 'DAILY VALIDATION · 推荐回访')}
    <div class="rule-strip" style="margin-bottom:14px">
      <span><b>最终名单规则</b> 每个通道从非涨停候选中按优先级顺延补足正式推荐；涨停/一字票保留在“打板观察”，不占正式名额。</span><i class="sep"></i>
      <span><b>次日验证</b> 正式推荐与打板观察分开统计，分别对比推荐价、次日收益、当前收益和最大浮盈/回撤。</span>
    </div>
    <section class="kpi-grid">
      <div class="kpi"><div class="kpi-label">昨日正式推荐（${esc(yesterdayDate)}）</div><div class="kpi-value">${esc(yStats.actionable ?? 0)} <span style="font-size:12px;color:var(--muted)">只</span></div><div class="kpi-sub">打板观察 ${esc(yStats.boardWatch ?? 0)} · 普通候选 ${esc(yStats.otherCandidates ?? 0)}</div></div>
      <div class="kpi"><div class="kpi-label">正式推荐次日上涨</div><div class="kpi-value up">${esc(yStats.actionableNextDayUp ?? 0)}</div><div class="kpi-sub">下跌 ${esc(yStats.actionableNextDayDown ?? 0)} · 平盘 ${esc(yStats.actionableNextDayFlat ?? 0)}</div></div>
      <div class="kpi"><div class="kpi-label">次日下跌</div><div class="kpi-value down">${esc(yStats.actionableNextDayDown ?? 0)}</div><div class="kpi-sub">仅统计正式推荐；待验证 / 缺失 ${esc((yStats.pending ?? 0) + (yStats.dataMissing ?? 0))}</div></div>
      <div class="kpi"><div class="kpi-label">正式平均次日收益</div><div class="kpi-value ${fxClass(yStats.actionableAvgNextDayReturn)}">${yStats.actionableAvgNextDayReturn == null ? '—' : esc(pct(yStats.actionableAvgNextDayReturn))}</div><div class="kpi-sub">涨停打板观察不混入</div></div>
      <div class="kpi"><div class="kpi-label">打板观察</div><div class="kpi-value red">${esc(yStats.boardWatch ?? 0)}</div><div class="kpi-sub">板后上涨 ${esc(yStats.boardWatchNextDayUp ?? 0)} · 下跌 ${esc(yStats.boardWatchNextDayDown ?? 0)}</div></div>
      <div class="kpi"><div class="kpi-label">推荐失效 / 持续跟踪</div><div class="kpi-value red">${esc(summary.invalidCount ?? 0)} <span style="font-size:12px;color:var(--muted)">/ ${esc(summary.activeCount ?? 0)}</span></div><div class="kpi-sub">已触发纪律 / 仍在窗口内</div></div>
    </section>
    <div class="stack">
      ${invalidItems.length ? `<section class="panel panel-pad" style="border-color:rgba(241,100,111,.25)">
        <div class="panel-head"><h3>${icon('alert')}推荐失效提醒</h3><span class="hint">仅针对历史推荐，不是持仓卖出指令</span></div>
        <div class="list-stack">${invalidItems.map((item) => `<div class="list-item">
          <div class="list-item-main"><div class="list-item-title"><strong>${esc(item.name)}</strong><span class="mono dim">${esc(item.code)}</span>${strategyTag(item.strategyKey)}<span class="tag red">已失效</span></div><div class="list-item-sub">推荐日 ${esc(item.recommendationDate)} · ${esc((item.reasons ?? []).join(' · '))}</div></div>
          <span class="mono dim">${item.nextDayReturnPct == null ? '—' : esc(pct(item.nextDayReturnPct))}</span>
        </div>`).join('')}</div>
      </section>` : ''}
      ${renderYesterdayValidationPanel(yesterdayGroups)}
      ${todayGroups.length ? `<section class="panel panel-pad"><div class="panel-head"><h3>${icon('radar')}今日最终推荐</h3><span class="hint">最后成功运行会覆盖今日名单，下一交易日验证</span></div>${todayGroups.map((group) => renderValidationGroup(group, { open: true })).join('')}</section>` : ''}
      <section class="panel panel-pad">
        <div class="panel-head"><h3>${icon('calendar')}按天最终推荐</h3><span class="hint">每个日期每个策略保留最后一次运行名单</span></div>
        ${otherDays.length ? otherDays.map((group) => renderValidationGroup(group)).join('') : `<div class="empty-state"><div class="empty-icon">${icon('calendar')}</div><h4>还没有更早的按天推荐</h4><p>每天运行策略后，这里会按日期保留最终名单；第二个交易日自动出现在“昨日推荐验证”。</p></div>`}
      </section>
    </div>`;
}

/* --------------------------------------------------------------------------
   交易计划页
   -------------------------------------------------------------------------- */
function renderPlanCard(plan) {
  const editable = plan.status === 'PLANNED' || plan.status === 'PARTIAL';
  const progressClass = plan.status === 'FILLED' ? 'done' : '';
  const position = (state.overview?.positions ?? []).find((item) => item.code === plan.code) ?? null;
  const signalDate = plan.signal?.entryDate || plan.signal?.date || '';
  const validationFocus = signalDate ? `validation-${plan.strategyKey}-${signalDate}-${plan.code}` : '';
  return `<article class="plan-card" id="plan-${plan.id}">
    <div class="plan-top">
      <div>
        <div class="plan-title">
          <span class="tag ${sideClass(plan.side)}">${esc(sideLabel(plan.side))}</span>
          <strong>${esc(plan.name || plan.code)}</strong><span class="mono dim">${esc(plan.code)}</span>
          <span class="tag ${statusClass(plan.status)}">${esc(plan.statusLabel)}</span>
          ${strategyTag(plan.strategyKey)}
          ${plan.signal?.channel ? channelTag(plan.signal.channel) : ''}
        </div>
        <div class="plan-meta">计划价 ¥${esc(num(plan.plannedPrice, 2))} · 计划 ${esc(qty(plan.plannedQty))} 股 · 止损 ${plan.stopPrice ? `¥${esc(num(plan.stopPrice, 2))}` : '未设置'} · 回撤 ${plan.trailPct ?? '—'}% · 最长 ${plan.maxHoldDays ?? '—'} 日 · 创建 ${esc(dateTimeShort(plan.createdAt))}${signalDate ? ` · 来源推荐 ${esc(signalDate)}` : ''}</div>
      </div>
      <div class="plan-actions">${editable ? `<button class="btn sm primary" data-action="open-trade" data-plan-id="${plan.id}">${icon('plus')}记录成交</button><button class="btn sm subtle" data-action="cancel-plan" data-plan-id="${plan.id}">取消</button>` : ''}</div>
    </div>
    ${plan.thesis ? `<div class="plan-thesis">${esc(plan.thesis)}</div>` : ''}
    <div class="plan-bottom">
      <div class="plan-progress-wrap">
        <div class="plan-progress-label"><span>成交进度 ${esc(qty(plan.filledQty))} / ${esc(qty(plan.plannedQty))} 股</span><span>${esc(num(plan.progressPct, 0))}%</span></div>
        <div class="plan-progress ${progressClass}"><i style="width:${plan.progressPct}%"></i></div>
      </div>
      <div class="plan-bottom-side">
        <div class="muted mono">剩余 ${esc(qty(plan.remainingQty))} 股${plan.validUntil ? ` · 有效至 ${esc(plan.validUntil)}` : ''}</div>
        <div class="plan-links">
          ${validationFocus ? `<button class="btn xs subtle" data-action="navigate" data-route="validation" data-focus="${esc(validationFocus)}">${icon('target')}推荐记录</button>` : ''}
          ${position ? `<button class="btn xs subtle" data-action="navigate" data-route="positions" data-focus="position-${esc(plan.code)}">${icon('layers')}查看持仓</button>` : ''}
          <button class="btn xs subtle" data-action="navigate" data-route="trades" data-query="${esc(plan.code)}">${icon('list')}成交记录</button>
        </div>
      </div>
    </div>
  </article>`;
}

function renderPlansPage() {
  const data = state.plansData ?? { plans: state.overview.plans ?? [] };
  const plans = (data.plans ?? []).filter((plan) => {
    if (state.planFilter === 'ALL') return true;
    if (state.planFilter === 'OPEN') return plan.status === 'PLANNED' || plan.status === 'PARTIAL';
    if (state.planFilter === 'FILLED') return plan.status === 'FILLED';
    if (state.planFilter === 'CANCELLED') return plan.status === 'CANCELLED' || plan.status === 'EXPIRED';
    return true;
  });
  const filters = [['OPEN', '进行中'], ['ALL', '全部'], ['FILLED', '已完成'], ['CANCELLED', '已取消']];
  const actions = `<button class="btn ghost" data-action="open-trade">${icon('plus')}直接记录成交</button><button class="btn primary" data-action="open-plan">${icon('clipboard')}新建计划</button>`;
  return `
    ${renderPageHead('交易计划', '先写计划，再记录实际成交。部分成交可以分多次回填，计划价偏离会提示但不阻止记录。', actions, 'EXECUTION PLAN · 计划到成交')}
    <div class="filter-row"><div class="filter-group">${filters.map(([value, label]) => `<button class="chip ${state.planFilter === value ? 'active' : ''}" data-action="filter-plans" data-value="${value}">${esc(label)}</button>`).join('')}</div><span class="subtle-note" style="margin-left:auto">共 ${esc(plans.length)} 个计划</span></div>
    ${plans.length ? `<div class="plan-list">${plans.map(renderPlanCard).join('')}</div>` : `<div class="panel panel-pad"><div class="empty-state"><div class="empty-icon">${icon('clipboard')}</div><h4>当前筛选下没有计划</h4><p>从策略信号创建计划，或手动新建一笔计划。成交前可先查看仓位建议与风险提示。</p><button class="btn primary sm" data-action="open-plan">${icon('plus')}新建计划</button></div></div>`}`;
}

/* --------------------------------------------------------------------------
   持仓与风控页
   -------------------------------------------------------------------------- */
function renderPositionsPage() {
  const o = state.overview;
  const a = o.account;
  const risk = o.riskSettings;
  const maxPositions = risk.maxPositions || 6;
  const actions = `<button class="btn primary" data-action="refresh-positions" ${o.positions.length ? '' : 'disabled'}>${icon('refresh')}更新持仓行情</button><button class="btn ghost" data-action="open-trade">${icon('plus')}记录成交</button>`;
  const exposureWidth = Math.min(100, (a.exposurePct / (risk.maxTotalExposurePct || 80)) * 100);
  return `
    ${renderPageHead('持仓与风控', '每个仓位都带策略规则、回撤线与止损线；所有指标由成交流水和本机行情推导。', actions, 'POSITION CONTROL · 仓位纪律')}
    <div class="risk-strip">
      <div class="risk-cell"><div class="label">当前总仓位</div><div class="value">${esc(num(a.exposurePct, 1))}%</div><div class="sub">上限 ${esc(num(risk.maxTotalExposurePct, 0))}%</div><div class="mini-progress"><i style="width:${exposureWidth.toFixed(1)}%"></i></div></div>
      <div class="risk-cell"><div class="label">单票上限</div><div class="value">${esc(num(risk.maxSinglePositionPct, 0))}%</div><div class="sub">超过会提示，不静默忽略</div></div>
      <div class="risk-cell"><div class="label">持仓数量</div><div class="value">${esc(a.positionCount)} / ${esc(maxPositions)}</div><div class="sub">按买入后市值加权</div></div>
      <div class="risk-cell"><div class="label">总浮动盈亏</div><div class="value ${fxClass(a.unrealizedPnl)}">${esc(signedCny(a.unrealizedPnl, { compact: true }))}</div><div class="sub">今日 ${esc(signedCny(a.dayPnl, { compact: true }))}</div></div>
    </div>
    <div class="rule-strip">
      <span><b>持仓更新</b> ${o.priceSummary?.latestAsOf ? esc(dateTimeShort(o.priceSummary.latestAsOf)) : '尚未更新'}</span><i class="sep"></i>
      <span><b>默认止损</b> ${esc(num(risk.defaultStopPct, 0))}%</span><i class="sep"></i>
      <span><b>回撤卖出</b> ${esc(num(risk.defaultTrailPct, 0))}%</span><i class="sep"></i>
      <span><b>连跌卖出</b> ${esc(num(risk.defaultDownStopDays, 0))} 日</span><i class="sep"></i>
      <span><b>最长持有</b> ${esc(num(risk.defaultMaxHoldDays, 0))} 交易日</span><i class="sep"></i>
      <span><b>T+1</b> ${risk.tPlus1 ? '已开启' : '关闭'}</span><i class="sep"></i>
      <span>实际规则优先使用买入计划里的参数。</span>
    </div>
    ${o.positions.length ? `<section class="panel panel-pad">
      <div class="panel-head"><h3>${icon('layers')}当前持仓</h3><span class="hint">点击任意一行查看批次与规则详情</span></div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>股票</th><th>策略</th><th class="num">数量 / 成本</th><th class="num">现价 / 市值</th><th class="num">浮动盈亏</th><th class="num">仓位</th><th class="num">回撤线 / 止损</th><th>卖出纪律</th><th></th></tr></thead>
        <tbody>${o.positions.map((p) => `<tr class="clickable" id="position-${esc(p.code)}" data-action="open-position" data-code="${esc(p.code)}">
            <td>${stockCell(p.code, p.name, { spark: p.spark, positive: p.pnlPct >= 0 })}</td>
            <td>${strategyTag(p.strategyKey)}</td>
            <td class="num"><div class="cell-main">${esc(qty(p.qty))}</div><div class="cell-sub">均价 ¥${esc(num(p.avgCost, 2))}</div></td>
            <td class="num"><div class="cell-main">¥${esc(num(p.currentPrice, 2))}</div><div class="cell-sub">${esc(cny(p.marketValue, { compact: true }))} · ${esc(priceSourceLabel(p))} ${p.priceAsOf ? esc(dateTimeShort(p.priceAsOf)) : ''}</div></td>
            <td class="num"><div class="cell-main ${fxClass(p.unrealizedPnl)}">${esc(signedCny(p.unrealizedPnl))}</div><div class="cell-sub ${fxClass(p.pnlPct)}">${esc(pct(p.pnlPct))}</div></td>
            <td class="num">${esc(num(p.weightPct, 1))}%</td>
            <td class="num"><div class="cell-main">${p.trailingLine ? `¥${esc(num(p.trailingLine, 2))}` : '—'}</div><div class="cell-sub">止损 ${p.stopLine ? `¥${esc(num(p.stopLine, 2))}` : '—'}</div></td>
            <td><div class="sub-line">${positionStatusTag(p)}${p.holdDays != null ? `<span class="tag muted">${esc(p.holdDays)}日</span>` : ''}</div>${p.priceNotice ? `<div class="cell-sub">${esc(p.priceNotice)}</div>` : ''}</td>
            <td class="num"><button class="btn sm ${p.sellStatus === 'ALERT' ? 'danger' : 'ghost'}" data-action="open-sell" data-code="${esc(p.code)}" data-reason="策略纪律卖出">记录卖出</button></td>
          </tr>`).join('')}</tbody>
      </table></div>
    </section>` : `<div class="panel panel-pad"><div class="empty-state"><div class="empty-icon">${icon('layers')}</div><h4>当前没有持仓</h4><p>先记录一笔买入成交，控制中心会自动计算平均成本、回撤线、止损距离和仓位占比。</p><button class="btn primary sm" data-action="open-trade">${icon('plus')}记录买入</button></div></div>`}`;
}

/* --------------------------------------------------------------------------
   交易记录页
   -------------------------------------------------------------------------- */
function renderTradeRows() {
  const data = state.tradesData;
  if (!data) return '';
  const query = state.tradeQuery.trim().toLowerCase();
  const trades = (data.trades ?? []).filter((trade) => {
    if (state.tradeFilter !== 'ALL' && trade.side !== state.tradeFilter) return false;
    if (query && !`${trade.code} ${trade.name} ${trade.reason} ${trade.notes} ${trade.strategyName}`.toLowerCase().includes(query)) return false;
    return true;
  });
  if (!trades.length) {
    return `<div class="empty-state"><div class="empty-icon">${icon('list')}</div><h4>没有符合条件的成交</h4><p>记录买入或卖出后，这里会保留完整流水；错误记录可以冲正，不会物理删除。</p></div>`;
  }
  return `<div class="table-wrap"><table class="data-table">
    <thead><tr><th>成交时间</th><th>股票</th><th>方向</th><th class="num">价格 / 数量</th><th class="num">费用 / 成交额</th><th class="num">已实现盈亏</th><th>策略 / 计划</th><th>原因 / 备注</th><th></th></tr></thead>
    <tbody>${trades.map((trade) => `<tr class="${trade.voided ? 'voided' : ''}">
      <td><div class="cell-main mono">${esc(dateTimeShort(trade.executedAt))}</div><div class="cell-sub">${esc(String(trade.executedAt).slice(0, 4))} 本地记录</div></td>
      <td>${stockCell(trade.code, trade.name)}</td>
      <td><span class="tag ${sideClass(trade.side)}">${esc(sideLabel(trade.side))}</span></td>
      <td class="num"><div class="cell-main">¥${esc(num(trade.price, 2))} × ${esc(qty(trade.qty))}</div><div class="cell-sub">${esc(trade.strategyName)}</div></td>
      <td class="num"><div class="cell-main">${esc(cny(trade.fees))}</div><div class="cell-sub">${esc(cny(trade.notional, { compact: true }))}</div></td>
      <td class="num">${trade.realizedPnl != null ? `<span class="${fxClass(trade.realizedPnl)}">${esc(signedCny(trade.realizedPnl))}</span>` : '<span class="dim">—</span>'}</td>
      <td>${strategyTag(trade.strategyKey)}${trade.planId ? `<div class="cell-sub"><button class="inline-link" data-action="navigate" data-route="plans" data-focus="plan-${trade.planId}">计划 #${trade.planId}</button></div>` : ''}</td>
      <td><div class="cell-main">${esc(trade.reason || '—')}</div>${trade.notes ? `<div class="cell-sub">${esc(trade.notes)}</div>` : ''}</td>
      <td class="num">${trade.voided ? `<span class="tag muted">已冲正</span><div class="cell-sub">${esc(trade.voidReason || '')}</div>` : `<button class="btn xs subtle" data-action="void-trade" data-trade-id="${trade.id}">冲正</button>`}</td>
    </tr>`).join('')}</tbody>
  </table></div>`;
}

function renderTradesPage() {
  const data = state.tradesData ?? { trades: state.overview.trades ?? [], summary: state.overview.account };
  const trades = data.trades ?? [];
  const realized = trades.filter((t) => !t.voided && t.realizedPnl != null).reduce((sum, t) => sum + t.realizedPnl, 0);
  const fees = trades.filter((t) => !t.voided).reduce((sum, t) => sum + t.fees, 0);
  const buys = trades.filter((t) => !t.voided && t.side === 'BUY').length;
  const sells = trades.filter((t) => !t.voided && t.side === 'SELL').length;
  const actions = `<a class="btn ghost" href="/api/export/trades.csv" download>${icon('download')}导出 CSV</a><button class="btn primary" data-action="open-trade">${icon('plus')}记录成交</button>`;
  return `
    ${renderPageHead('交易记录', '每笔成交都是不可变账本事件。记录错误时用「冲正」保留审计痕迹，不直接删除。', actions, 'TRADE JOURNAL · 不可变流水')}
    <div class="risk-strip">
      <div class="risk-cell"><div class="label">买入笔数</div><div class="value">${esc(buys)}</div><div class="sub">含部分成交</div></div>
      <div class="risk-cell"><div class="label">卖出笔数</div><div class="value">${esc(sells)}</div><div class="sub">按 FIFO 计算成本</div></div>
      <div class="risk-cell"><div class="label">已实现盈亏</div><div class="value ${fxClass(realized)}">${esc(signedCny(realized, { compact: true }))}</div><div class="sub">未扣未来费用</div></div>
      <div class="risk-cell"><div class="label">累计费用</div><div class="value">${esc(cny(fees, { compact: true }))}</div><div class="sub">佣金 / 印花税 / 过户费</div></div>
    </div>
    <div class="filter-row">
      <div class="filter-group">
        ${[['ALL', '全部'], ['BUY', '买入'], ['SELL', '卖出']].map(([value, label]) => `<button class="chip ${state.tradeFilter === value ? 'active' : ''}" data-action="filter-trades" data-value="${value}">${label}</button>`).join('')}
      </div>
      <label class="search-input">${icon('search')}<input type="search" data-trade-search placeholder="搜索代码 / 名称 / 原因" aria-label="搜索交易"></label>
    </div>
    <section class="panel panel-pad"><div id="trades-results">${renderTradeRows()}</div></section>`;
}

/* --------------------------------------------------------------------------
   复盘分析页
   -------------------------------------------------------------------------- */
function renderAnalyticsPage() {
  const data = state.analytics;
  const actions = `<button class="btn ghost" data-action="navigate" data-route="trades">${icon('list')}查看全部成交</button>`;
  if (!data) return `${renderPageHead('复盘分析', '正在计算复盘指标…', actions, 'REVIEW & ATTRIBUTION')}<div class="loading-screen"><div class="loading-mark"></div></div>`;
  const s = data.summary;
  const strategyItems = (data.byStrategy ?? []).map((item) => ({ label: item.strategyName, sub: `${item.trades} 笔 · 胜率 ${num(item.winRate, 0)}%`, value: item.pnl }));
  const monthItems = (data.monthly ?? []).slice(-6).map((item) => ({ label: item.month, sub: '', value: item.pnl }));
  const kpi = `<section class="kpi-grid">
    <div class="kpi"><div class="kpi-label">已实现盈亏</div><div class="kpi-value ${fxClass(s.realizedPnl)}">${esc(signedCny(s.realizedPnl, { compact: true }))}</div><div class="kpi-sub">${esc(s.closedCount)} 笔已平仓</div></div>
    <div class="kpi"><div class="kpi-label">未实现盈亏</div><div class="kpi-value ${fxClass(s.unrealizedPnl)}">${esc(signedCny(s.unrealizedPnl, { compact: true }))}</div><div class="kpi-sub">按当前可用行情计价</div></div>
    <div class="kpi"><div class="kpi-label">胜率</div><div class="kpi-value">${esc(num(s.winRate, 1))}%</div><div class="kpi-sub">已平仓交易</div></div>
    <div class="kpi"><div class="kpi-label">盈利因子</div><div class="kpi-value">${s.profitFactor == null ? '∞' : esc(num(s.profitFactor, 2))}</div><div class="kpi-sub">总盈利 / 总亏损</div></div>
    <div class="kpi"><div class="kpi-label">最大回撤</div><div class="kpi-value red">${esc(num(s.maxDrawdownPct, 2))}%</div><div class="kpi-sub">${esc(cny(s.maxDrawdown, { compact: true }))}</div></div>
    <div class="kpi"><div class="kpi-label">最好 / 最差单笔</div><div class="kpi-value">${esc(signedCny(s.bestTradePnl, { compact: true }))}</div><div class="kpi-sub">最差 ${esc(signedCny(s.worstTradePnl, { compact: true }))}</div></div>
  </section>`;
  const closedRows = (data.closedTrades ?? []).map((trade) => `<tr>
    <td>${stockCell(trade.code, trade.name)}</td>
    <td>${strategyTag(trade.strategyKey)}</td>
    <td><div class="cell-main mono">${esc(trade.entryDate)} → ${esc(trade.exitDate)}</div><div class="cell-sub">${esc(qty(trade.qty))} 股 · 持有 ${esc(trade.holdDays)} 天</div></td>
    <td class="num"><div class="cell-main">¥${esc(num(trade.entryPrice, 2))} → ¥${esc(num(trade.exitPrice, 2))}</div><div class="cell-sub">${esc(trade.exitReason)}</div></td>
    <td class="num"><div class="cell-main ${fxClass(trade.pnl)}">${esc(signedCny(trade.pnl))}</div><div class="cell-sub ${fxClass(trade.pnlPct)}">${esc(pct(trade.pnlPct))}</div></td>
    <td class="num"><div class="cell-main">${esc(pct(trade.peakPct))}</div><div class="cell-sub">回吐 ${esc(num(trade.gaveBackPp, 1))}pp</div></td>
  </tr>`).join('');
  return `
    ${renderPageHead('复盘分析', '从已记录成交与本机历史行情重建净值曲线，诚实看到策略收益、回吐与回撤。', actions, 'REVIEW & ATTRIBUTION · 交易复盘')}
    ${kpi}
    <section class="panel panel-pad" style="margin-bottom:15px">
      <div class="panel-head"><h3>${icon('trend')}账户净值曲线</h3><span class="hint">只基于已记录流水，不含预测</span></div>
      ${lineChart((data.equityCurve ?? []).slice(-240), { yKey: 'equity', label: '净值', height: 260 })}
    </section>
    <div class="two-col" style="margin-bottom:15px">
      <section class="panel panel-pad"><div class="panel-head"><h3>${icon('target')}策略收益归因</h3><span class="hint">已实现盈亏</span></div>${horizontalBars(strategyItems, { tone: 'gold' })}</section>
      <section class="panel panel-pad"><div class="panel-head"><h3>${icon('chart')}月度已实现盈亏</h3><span class="hint">最近 6 个月</span></div>${horizontalBars(monthItems, { tone: 'gold' })}</section>
    </div>
    <section class="panel panel-pad">
      <div class="panel-head"><h3>${icon('book')}已平仓交易</h3><span class="hint">按平仓时间倒序</span></div>
      ${closedRows ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>股票</th><th>策略</th><th>持有区间</th><th class="num">入场 → 出场</th><th class="num">盈亏</th><th class="num">最高浮盈 / 回吐</th></tr></thead><tbody>${closedRows}</tbody></table></div>` : `<div class="empty-state"><div class="empty-icon">${icon('book')}</div><h4>还没有已平仓交易</h4><p>记录买入和卖出后，这里会按 FIFO 批次生成平仓盈亏、持有天数、最高浮盈和回吐统计。</p></div>`}
    </section>`;
}

/* --------------------------------------------------------------------------
   账户设置页
   -------------------------------------------------------------------------- */
function renderCashEvents(events) {
  if (!events?.length) return `<div class="empty-state"><p>还没有资金流水。先记录初始资金，才会生成仓位建议和净值曲线。</p></div>`;
  const typeLabels = { DEPOSIT: '入金', WITHDRAW: '出金', DIVIDEND: '分红', ADJUSTMENT: '调整' };
  return `<div class="list-stack">${events.map((event) => {
    const positive = Number(event.amount) >= 0;
    return `<div class="list-item">
      <div class="list-item-main"><div class="list-item-title"><span class="tag ${event.type === 'WITHDRAW' ? 'amber' : event.type === 'ADJUSTMENT' ? 'muted' : 'green'}">${esc(typeLabels[event.type] ?? event.type)}</span><span class="mono dim">${esc(dateTimeShort(event.happened_at))}</span></div><div class="list-item-sub">${esc(event.note || '无备注')}</div></div>
      <div class="mono ${positive ? 'up' : 'down'}">${esc(signedCny(event.amount))}</div>
    </div>`;
  }).join('')}</div>`;
}

function renderBackupList(backups) {
  if (!backups?.length) return `<div class="subtle-note">尚无备份。点击「立即备份」会在 data/control-center/backups 生成一致性快照。</div>`;
  return backups.slice(0, 8).map((item) => `<div class="backup-row"><span>${esc(item.fileName)}</span><span>${esc((item.size / 1024).toFixed(1))} KB</span></div>`).join('');
}

function renderBlacklistRows(items) {
  const list = items ?? [];
  if (!list.length) return '<p class="subtle-note" style="margin:10px 0 0">当前没有黑名单股票。</p>';
  return `<div class="list-stack" style="margin-top:10px">${list.map((item) => `<div class="list-item">
    <div class="list-item-main">
      <div class="list-item-title"><strong>${esc(item.name || item.code)}</strong><span class="mono dim">${esc(item.code)}</span><span class="tag red">永久拉黑</span></div>
      <div class="list-item-sub">${item.reason ? esc(item.reason) : '未填写原因'} · ${item.updatedAt ? esc(dateTimeShort(item.updatedAt)) : ''}</div>
    </div>
    <button class="btn xs ghost" data-action="remove-blacklist" data-code="${esc(item.code)}" data-name="${esc(item.name || item.code)}">${icon('x')}移除</button>
  </div>`).join('')}</div>`;
}

function renderSettingsPage() {
  const data = state.settingsData;
  if (!data) return `${renderPageHead('账户设置', '正在读取账户与风控参数…', '', 'ACCOUNT & RISK')}<div class="loading-screen"><div class="loading-mark"></div></div>`;
  const risk = data.riskSettings;
  const account = data.account;
  const value = (v) => esc(Number(v ?? 0));
  return `
    ${renderPageHead('账户设置', '本机单账户模式。资金流水、风控阈值、备份都只写入本机 data/control-center。', `<button class="btn ghost" data-action="open-cash" data-cash-type="DEPOSIT">${icon('wallet')}入金</button><button class="btn ghost" data-action="open-cash" data-cash-type="WITHDRAW">${icon('downRight')}出金</button>`, 'ACCOUNT & RISK · 本机单账户')}
    <div class="settings-grid">
      <section class="panel settings-block">
        <form id="risk-form" data-form="risk-settings" novalidate>
          <div class="form-section-title">仓位与组合约束</div>
          <div class="form-grid four">
            <div class="field"><label>单票仓位上限 <small>%</small></label><input name="maxSinglePositionPct" type="number" min="1" max="100" step="1" value="${value(risk.maxSinglePositionPct)}"></div>
            <div class="field"><label>总仓位上限 <small>%</small></label><input name="maxTotalExposurePct" type="number" min="1" max="100" step="1" value="${value(risk.maxTotalExposurePct)}"></div>
            <div class="field"><label>最大持仓数 <small>只</small></label><input name="maxPositions" type="number" min="1" max="50" step="1" value="${value(risk.maxPositions)}"></div>
            <div class="field"><label>单笔风险预算 <small>% 净值</small></label><input name="riskPerTradePct" type="number" min="0.1" max="20" step="0.1" value="${value(risk.riskPerTradePct)}"></div>
          </div>
          <div class="form-section-title" style="margin-top:18px">默认卖出纪律</div>
          <div class="form-grid four">
            <div class="field"><label>默认止损距离 <small>%</small></label><input name="defaultStopPct" type="number" min="0.1" max="60" step="0.5" value="${value(risk.defaultStopPct)}"></div>
            <div class="field"><label>回撤卖出线 <small>%</small></label><input name="defaultTrailPct" type="number" min="0.1" max="60" step="0.5" value="${value(risk.defaultTrailPct)}"></div>
            <div class="field"><label>最长持有 <small>交易日</small></label><input name="defaultMaxHoldDays" type="number" min="1" max="500" step="1" value="${value(risk.defaultMaxHoldDays)}"></div>
            <div class="field"><label>连续收跌卖出 <small>日</small></label><input name="defaultDownStopDays" type="number" min="1" max="20" step="1" value="${value(risk.defaultDownStopDays)}"></div>
          </div>
          <div class="form-section-title" style="margin-top:18px">交易费用估算</div>
          <div class="form-grid four">
            <div class="field"><label>佣金率 <small>%</small></label><input name="commissionPct" type="number" min="0" max="1" step="0.001" value="${value(risk.commissionRate * 100)}"></div>
            <div class="field"><label>最低佣金 <small>元</small></label><input name="minCommission" type="number" min="0" max="100" step="1" value="${value(risk.minCommission)}"></div>
            <div class="field"><label>印花税率 <small>% 卖出</small></label><input name="stampDutyPct" type="number" min="0" max="1" step="0.001" value="${value(risk.stampDutyRate * 100)}"></div>
            <div class="field"><label>过户费率 <small>%</small></label><input name="transferFeePct" type="number" min="0" max="1" step="0.001" value="${value(risk.transferFeeRate * 100)}"></div>
          </div>
          <div class="form-section-title" style="margin-top:18px">执行约束</div>
          <div class="form-grid">
            <label class="checkbox-row"><input type="checkbox" name="enforceLotSize" ${risk.enforceLotSize ? 'checked' : ''}><span>买入数量强制 100 股整数倍（A 股主板）</span></label>
            <label class="checkbox-row"><input type="checkbox" name="tPlus1" ${risk.tPlus1 ? 'checked' : ''}><span>开启 T+1 卖出校验（当日买入股份不可当日卖出）</span></label>
          </div>
          <div style="display:flex;justify-content:flex-end;margin-top:18px"><button class="btn primary" type="submit">${icon('check')}保存风控参数</button></div>
        </form>
      </section>
      <div class="stack">
        <section class="panel panel-pad">
          <div class="panel-head"><h3>${icon('wallet')}账户资金</h3><span class="hint">${esc(data.today)}</span></div>
          <div class="risk-strip" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-bottom:13px">
            <div class="risk-cell"><div class="label">可用现金</div><div class="value">${esc(cny(account.cash, { compact: true }))}</div></div>
            <div class="risk-cell"><div class="label">账户净值</div><div class="value">${esc(cny(account.equity, { compact: true }))}</div></div>
          </div>
          <div class="section-title">${icon('clock')}最近资金流水</div>
          ${renderCashEvents(data.cashEvents?.slice(0, 8) ?? [])}
          <div style="display:flex;gap:8px;margin-top:13px"><button class="btn sm primary" data-action="open-cash" data-cash-type="DEPOSIT">${icon('plus')}入金</button><button class="btn sm ghost" data-action="open-cash" data-cash-type="WITHDRAW">出金</button></div>
        </section>
        <section class="panel panel-pad">
          <div class="panel-head"><h3>${icon('shield')}永久黑名单</h3><span class="hint">策略信号与买入提示永久排除</span></div>
          <form data-form="blacklist" novalidate>
            <div class="form-grid">
              <div class="field"><label>股票代码 <small>6 位</small></label><input name="code" type="text" inputmode="numeric" maxlength="6" placeholder="603823" autocomplete="off" data-security-code></div>
              <div class="field"><label>股票名称</label><input name="name" type="text" placeholder="输入代码后自动带出" autocomplete="off" data-security-name></div>
            </div>
            <div class="field" style="margin-top:10px"><label>拉黑原因 <small>可选</small></label><input name="reason" type="text" placeholder="例如：连续骗线、公告风险、反复炸板"></div>
            <div style="display:flex;justify-content:flex-end;margin-top:12px"><button class="btn sm danger" type="submit">${icon('x')}永久拉黑</button></div>
          </form>
          ${renderBlacklistRows(data.blacklist)}
          <p class="subtle-note" style="margin-top:10px">黑名单永久生效，直到手动移除；已有持仓仍可正常卖出。</p>
        </section>
        <section class="panel panel-pad">
          <div class="panel-head"><h3>${icon('database')}数据与备份</h3><span class="hint">本机文件</span></div>
          <div class="path-card">${esc(data.paths.dbPath)}<br>${esc(data.paths.backupDir)}</div>
          <div style="display:flex;gap:8px;margin:12px 0"><button class="btn sm primary" data-action="backup-now">${icon('database')}立即备份</button><a class="btn sm ghost" href="/api/export/trades.csv" download>${icon('download')}交易 CSV</a><a class="btn sm ghost" href="/api/export/positions.csv" download>${icon('download')}持仓 CSV</a></div>
          <div class="section-title">${icon('clock')}备份快照</div>
          ${renderBackupList(data.backups)}
          <p class="subtle-note" style="margin-top:12px">服务只监听 127.0.0.1。若后续需要手机或局域网访问，应另加登录认证与 HTTPS，不要直接暴露端口。</p>
        </section>
      </div>
    </div>
    <section class="panel panel-pad" style="margin-top:15px">
      <div class="panel-head"><h3>${icon('radar')}策略注册表</h3><span class="hint">规则与现有 CLI 共用同一份配置</span></div>
      ${renderOverviewStrategies(data.strategies ?? [])}
    </section>`;
}

/* --------------------------------------------------------------------------
   弹窗：资金 / 计划 / 成交 / 冲正
   -------------------------------------------------------------------------- */
function formNumber(form, name) {
  const value = form.elements[name]?.value;
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function formText(form, name) {
  return String(form.elements[name]?.value ?? '').trim();
}

function markSecurityField(input, value) {
  if (!input) return;
  input.value = value ?? '';
  input.dataset.autofilled = value ? 'true' : 'false';
}

function invalidateSecurityLookup(form) {
  if (!form) return 0;
  form._securityLookupSeq = (form._securityLookupSeq || 0) + 1;
  return form._securityLookupSeq;
}

async function lookupSecurity(query) {
  if (!query?.code && !query?.name) return null;
  const params = new URLSearchParams();
  if (query.code) params.set('code', query.code);
  if (query.name) params.set('name', query.name);
  try {
    const result = await api(`/api/securities/lookup?${params.toString()}`);
    return result?.security ?? null;
  } catch {
    return null;
  }
}

async function fillSecurityNameFromCode(form) {
  const codeInput = form?.elements?.code;
  const nameInput = form?.elements?.name;
  if (!(codeInput instanceof HTMLInputElement) || !(nameInput instanceof HTMLInputElement)) return false;
  const code = codeInput.value.trim();
  if (!/^\d{6}$/.test(code)) return false;
  if (nameInput.value.trim() && nameInput.dataset.autofilled !== 'true') return false;
  const seq = invalidateSecurityLookup(form);
  const match = await lookupSecurity({ code });
  if (seq !== form._securityLookupSeq || !form.contains(codeInput) || codeInput.value.trim() !== code) return false;
  if (nameInput.value.trim() && nameInput.dataset.autofilled !== 'true') return false;
  if (!match?.name) {
    if (nameInput.dataset.autofilled === 'true') markSecurityField(nameInput, '');
    return false;
  }
  markSecurityField(nameInput, match.name);
  return true;
}

async function fillSecurityCodeFromName(form) {
  const codeInput = form?.elements?.code;
  const nameInput = form?.elements?.name;
  if (!(codeInput instanceof HTMLInputElement) || !(nameInput instanceof HTMLInputElement)) return false;
  const name = nameInput.value.trim();
  if (!name) return false;
  if (codeInput.value.trim() && codeInput.dataset.autofilled !== 'true') return false;
  const seq = invalidateSecurityLookup(form);
  const match = await lookupSecurity({ name });
  if (seq !== form._securityLookupSeq || !form.contains(nameInput) || nameInput.value.trim() !== name) return false;
  if (codeInput.value.trim() && codeInput.dataset.autofilled !== 'true') return false;
  if (!match?.code) {
    if (codeInput.dataset.autofilled === 'true') markSecurityField(codeInput, '');
    return false;
  }
  markSecurityField(codeInput, match.code);
  return true;
}

async function syncSecurityIdentity(form) {
  const codeInput = form?.elements?.code;
  const nameInput = form?.elements?.name;
  if (!(codeInput instanceof HTMLInputElement) || !(nameInput instanceof HTMLInputElement)) return;
  const code = codeInput.value.trim();
  const name = nameInput.value.trim();
  if (name && (!/^\d{6}$/.test(code) || codeInput.dataset.autofilled === 'true')) {
    await fillSecurityCodeFromName(form);
  }
  if (codeInput.value.trim() && (!nameInput.value.trim() || nameInput.dataset.autofilled === 'true')) {
    await fillSecurityNameFromCode(form);
  }
}

function findSignal(id) {
  const needle = Number(id);
  const pools = [state.signalsData?.signals ?? [], state.overview?.signals ?? []];
  for (const pool of pools) {
    const found = pool.find((signal) => Number(signal.id) === needle);
    if (found) return found;
  }
  return null;
}

function findPlan(id) {
  const needle = Number(id);
  const pools = [state.plansData?.plans ?? [], state.overview?.plans ?? []];
  for (const pool of pools) {
    const found = pool.find((plan) => Number(plan.id) === needle);
    if (found) return found;
  }
  return null;
}

function modalShell({ title, subtitle, body, footer, wide = false, eyebrow = 'CONTROL CENTER' }) {
  return `<div class="overlay" data-close-overlay>
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head">
        <div><div class="eyebrow">${esc(eyebrow)}</div><h3>${esc(title)}</h3>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>
        <button class="modal-close" data-action="close-modal" aria-label="关闭">${icon('x')}</button>
      </div>
      <div class="modal-body">${body}</div>
      <div class="modal-foot">${footer}</div>
    </div>
  </div>`;
}

function renderCashModal(modal) {
  const type = modal.cashType === 'WITHDRAW' ? 'WITHDRAW' : 'DEPOSIT';
  const body = `<form id="cash-form" data-form="cash" novalidate>
    <div class="form-grid">
      <div class="field"><label>流水类型</label><select name="type"><option value="DEPOSIT" ${type === 'DEPOSIT' ? 'selected' : ''}>入金 / 初始资金</option><option value="WITHDRAW" ${type === 'WITHDRAW' ? 'selected' : ''}>出金</option><option value="DIVIDEND">分红</option><option value="ADJUSTMENT">手动调整</option></select></div>
      <div class="field"><label>金额 <small>人民币元 · 调整可为负</small></label><input name="amount" type="number" step="0.01" placeholder="100000" required></div>
      <div class="field"><label>发生时间</label><input name="happenedAt" type="datetime-local" value="${esc(shanghaiNowInput())}"></div>
      <div class="field"><label>备注</label><input name="note" type="text" placeholder="如：初始资金 / 追加资金"></div>
    </div>
  </form>`;
  return modalShell({
    title: type === 'WITHDRAW' ? '记录出金' : '设置账户资金',
    subtitle: '资金流水只保存在本机；出金不能超过当前可用现金。',
    body,
    footer: `<button class="btn ghost" data-action="close-modal">取消</button><button class="btn primary" type="submit" form="cash-form">${icon('check')}确认记录</button>`,
    eyebrow: 'CASH LEDGER',
  });
}

function renderPlanModal(modal) {
  const signal = modal.signalId ? findSignal(modal.signalId) : null;
  const prefill = modal.prefill ?? {};
  const risk = state.overview.riskSettings;
  const strategyKey = signal?.strategyKey ?? prefill.strategyKey ?? '';
  const policy = state.overview.strategies.find((s) => s.key === strategyKey)?.exitPolicy ?? {};
  const side = signal?.side ?? prefill.side ?? 'BUY';
  const code = signal?.code ?? prefill.code ?? '';
  const name = signal?.name ?? prefill.name ?? '';
  const price = Number(signal?.price ?? prefill.price) || 0;
  const qtyValue = prefill.qty ?? '';
  const stop = price > 0 ? (price * (1 - (risk.defaultStopPct || 8) / 100)).toFixed(2) : '';
  const trail = signal?.metrics?.trailPct ?? policy.trailPct ?? risk.defaultTrailPct;
  const maxHold = signal?.metrics?.maxHoldDays ?? policy.maxHoldDays ?? risk.defaultMaxHoldDays;
  const downStop = signal?.metrics?.downStopDays ?? policy.downStopDays ?? risk.defaultDownStopDays;
  const fixedIdentity = Boolean(signal || prefill.code);
  const hidden = `
    <input type="hidden" name="signalId" value="${esc(signal?.id ?? '')}">
    <input type="hidden" name="strategyKey" value="${esc(strategyKey)}">
    <input type="hidden" name="side" value="${esc(side)}">
    ${fixedIdentity ? `<input type="hidden" name="code" value="${esc(code)}"><input type="hidden" name="name" value="${esc(name)}">` : ''}`;
  const identityFields = fixedIdentity
    ? `<div class="rule-strip" style="margin-bottom:12px">
        ${strategyTag(strategyKey)}
        <b>${esc(name || code)}</b><span class="mono dim">${esc(code)}</span>
        <span class="tag ${side === 'SELL' ? 'green' : 'red'}">${esc(sideLabel(side))}</span>
        ${signal?.summary ? `<span>${esc(signal.summary)}</span>` : ''}
      </div>`
    : `<div class="form-grid">
        <div class="field"><label>方向</label><select name="side" data-side-select><option value="BUY">买入</option><option value="SELL">卖出</option></select></div>
        <div class="field"><label>策略</label><select name="strategyKey"><option value="">手动计划</option>${state.overview.strategies.map((s) => `<option value="${esc(s.key)}">${esc(s.name)}</option>`).join('')}</select></div>
        <div class="field"><label>股票代码</label><input name="code" type="text" inputmode="numeric" maxlength="6" placeholder="000001" autocomplete="off" data-security-code></div>
        <div class="field"><label>股票名称</label><input name="name" type="text" placeholder="平安银行" autocomplete="off" data-security-name></div>
      </div>`;
  const body = `<form id="plan-form" data-form="plan" data-preview="plan" novalidate>
    ${hidden}
    ${identityFields}
    <div class="form-grid" style="margin-top:12px">
      <div class="field"><label>计划价格 <small>元</small></label><input name="plannedPrice" type="number" min="0.01" step="0.01" value="${price ? esc(price.toFixed(2)) : ''}" placeholder="0.00"></div>
      <div class="field"><label>计划数量 <small>股 · 留空自动建议</small></label><input name="plannedQty" type="number" min="0" step="100" value="${esc(qtyValue)}" placeholder="自动计算"></div>
      <div class="field"><label>止损价 <small>元 · 可留空</small></label><input name="stopPrice" type="number" min="0" step="0.01" value="${esc(stop)}" placeholder="低于买入价"></div>
      <div class="field"><label>回撤卖出线 <small>%</small></label><input name="trailPct" type="number" min="0.1" step="0.5" value="${esc(trail)}"></div>
      <div class="field"><label>最长持有 <small>交易日</small></label><input name="maxHoldDays" type="number" min="1" step="1" value="${esc(maxHold)}"></div>
      <div class="field"><label>连续收跌卖出 <small>日</small></label><input name="downStopDays" type="number" min="1" step="1" value="${esc(downStop)}"></div>
      <div class="field span-2"><label>计划依据 / 备注</label><textarea name="thesis" placeholder="写下为什么买、什么情况下不买或卖出">${esc(signal?.summary ?? prefill.thesis ?? '')}</textarea></div>
      <div class="field"><label>计划有效期 <small>可选</small></label><input name="validUntil" type="date"></div>
    </div>
    <div id="plan-preview-box" class="preview-box"><div class="preview-box-title"><span>仓位与风险预览</span><span class="spinner"></span></div></div>
  </form>`;
  return modalShell({
    title: signal ? `为「${signal.name}」创建计划` : '新建交易计划',
    subtitle: '计划是意图记录，不会自动下单。实际成交后请回到这里记录成交价、数量与费用。',
    body,
    footer: `<button class="btn ghost" data-action="close-modal">取消</button><button class="btn primary" type="submit" form="plan-form">${icon('clipboard')}生成计划</button>`,
    wide: true,
    eyebrow: 'PLAN BUILDER',
  });
}

function renderTradeModal(modal) {
  const plan = modal.planId ? findPlan(modal.planId) : null;
  const prefill = modal.prefill ?? {};
  const risk = state.overview.riskSettings;
  const position = prefill.code ? state.overview.positions.find((p) => p.code === prefill.code) : null;
  const side = plan?.side ?? prefill.side ?? 'BUY';
  const code = plan?.code ?? prefill.code ?? '';
  const name = plan?.name ?? prefill.name ?? position?.name ?? '';
  const fixed = Boolean(plan || prefill.code);
  const strategyKey = plan?.strategyKey ?? prefill.strategyKey ?? position?.strategyKey ?? '';
  const price = plan ? plan.plannedPrice : (prefill.price ?? position?.currentPrice ?? '');
  const qtyValue = plan ? plan.remainingQty : (prefill.qty ?? '');
  const reason = prefill.reason ?? (plan ? plan.thesis : '');
  const planBlock = plan ? `<div class="rule-strip" style="margin-bottom:12px">
      ${strategyTag(plan.strategyKey)}<b>${esc(plan.name || plan.code)}</b><span class="mono dim">${esc(plan.code)}</span>
      <span class="tag ${sideClass(plan.side)}">${esc(sideLabel(plan.side))}</span>
      <span>计划 ¥${esc(num(plan.plannedPrice, 2))} × ${esc(qty(plan.plannedQty))} 股 · 剩余 ${esc(qty(plan.remainingQty))} 股</span>
    </div>` : '';
  const identity = fixed
    ? `<input type="hidden" name="side" value="${esc(side)}"><input type="hidden" name="strategyKey" value="${esc(strategyKey)}"><input type="hidden" name="code" value="${esc(code)}"><input type="hidden" name="name" value="${esc(name)}">`
    : `<div class="form-grid">
        <div class="field"><label>成交方向</label><select name="side" data-side-select><option value="BUY" ${side === 'BUY' ? 'selected' : ''}>买入</option><option value="SELL" ${side === 'SELL' ? 'selected' : ''}>卖出</option></select></div>
        <div class="field"><label>策略归属</label><select name="strategyKey"><option value="">手动计划</option>${state.overview.strategies.map((s) => `<option value="${esc(s.key)}" ${s.key === strategyKey ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
        <div class="field"><label>股票代码</label><input name="code" type="text" inputmode="numeric" maxlength="6" value="${esc(code)}" placeholder="000001" autocomplete="off" data-security-code></div>
        <div class="field"><label>股票名称</label><input name="name" type="text" value="${esc(name)}" placeholder="平安银行" autocomplete="off" data-security-name></div>
      </div>`;
  const riskFields = !plan && !fixed
    ? `<div id="trade-risk-fields">
        <div class="form-section-title" style="margin-top:16px">买入后纪律（仅买入生效）</div>
        <div class="form-grid four">
          <div class="field"><label>止损价 <small>元</small></label><input name="stopPrice" type="number" min="0" step="0.01" placeholder="可选"></div>
          <div class="field"><label>回撤卖出 <small>%</small></label><input name="trailPct" type="number" min="0.1" step="0.5" value="${esc(risk.defaultTrailPct)}"></div>
          <div class="field"><label>最长持有 <small>交易日</small></label><input name="maxHoldDays" type="number" min="1" step="1" value="${esc(risk.defaultMaxHoldDays)}"></div>
          <div class="field"><label>连续收跌 <small>日</small></label><input name="downStopDays" type="number" min="1" step="1" value="${esc(risk.defaultDownStopDays)}"></div>
        </div>
      </div>` : '';
  const body = `<form id="trade-form" data-form="trade" data-preview="trade" novalidate>
    ${plan ? `<input type="hidden" name="planId" value="${plan.id}">` : ''}
    ${planBlock}
    ${identity}
    <div class="form-grid" style="margin-top:12px">
      <div class="field"><label>成交价格 <small>元</small></label><input name="price" type="number" min="0.01" step="0.01" value="${price ? esc(Number(price).toFixed(2)) : ''}" placeholder="0.00"></div>
      <div class="field"><label>成交数量 <small>股</small></label><input name="qty" type="number" min="1" step="100" value="${esc(qtyValue)}" placeholder="100"></div>
      <div class="field"><label>费用 <small>元 · 留空自动估算</small></label><input name="fees" type="number" min="0" step="0.01" placeholder="按费率估算"></div>
      <div class="field"><label>成交时间 <small>上海时间</small></label><input name="executedAt" type="datetime-local" value="${esc(shanghaiNowInput())}"></div>
      <div class="field"><label>${side === 'SELL' ? '卖出原因' : '买入依据'}</label><input name="reason" type="text" value="${esc(reason)}" placeholder="如：收盘确认 / 回撤触发 / 止损"></div>
      <div class="field"><label>备注 <small>可选</small></label><input name="notes" type="text" placeholder="实际滑点、盘口情况等"></div>
    </div>
    ${riskFields}
    <div id="trade-preview-box" class="preview-box"><div class="preview-box-title"><span>成交与风控预览</span><span class="spinner"></span></div></div>
  </form>`;
  return modalShell({
    title: plan ? `记录计划成交 · ${plan.name || plan.code}` : (side === 'SELL' ? `记录卖出 · ${name || code}` : '记录成交'),
    subtitle: '这里只是记录已发生的成交，不会向券商发送订单；支持分多次记录部分成交。',
    body,
    footer: `<button class="btn ghost" data-action="close-modal">取消</button><button class="btn ${side === 'SELL' ? 'danger' : 'primary'}" type="submit" form="trade-form">${icon('check')}确认记录</button>`,
    wide: true,
    eyebrow: 'TRADE RECORD',
  });
}

function renderVoidModal(modal) {
  const trade = modal.trade;
  const body = `<form id="void-form" data-form="void">
    <div class="rule-strip" style="margin-bottom:12px"><span class="tag ${sideClass(trade.side)}">${esc(sideLabel(trade.side))}</span><b>${esc(trade.name)}</b><span class="mono dim">${esc(trade.code)}</span><span>${esc(qty(trade.qty))} 股 @ ¥${esc(num(trade.price, 2))} · ${esc(dateTimeShort(trade.executedAt))}</span></div>
    <div class="field"><label>冲正原因 <small>必填</small></label><textarea name="reason" required placeholder="如：录错价格 / 重复记录 / 实际未成交"></textarea></div>
    <p class="subtle-note" style="margin-top:10px">冲正后会重新计算现金、持仓和已实现盈亏；原始记录仍保留在账本中，状态标记为已冲正。</p>
  </form>`;
  return modalShell({
    title: '冲正成交记录',
    subtitle: '不会物理删除这条记录，确保账本可审计。',
    body,
    footer: `<button class="btn ghost" data-action="close-modal">取消</button><button class="btn danger" type="submit" form="void-form">${icon('trash')}确认冲正</button>`,
    eyebrow: 'VOID TRADE',
  });
}

function renderModal() {
  const root = document.getElementById('modal-root');
  if (!state.modal) { root.innerHTML = ''; return; }
  const { type } = state.modal;
  if (type === 'cash') root.innerHTML = renderCashModal(state.modal);
  else if (type === 'plan') root.innerHTML = renderPlanModal(state.modal);
  else if (type === 'trade') root.innerHTML = renderTradeModal(state.modal);
  else if (type === 'void') root.innerHTML = renderVoidModal(state.modal);
  else root.innerHTML = '';
  const form = root.querySelector('form');
  if (form) {
    const first = form.querySelector('input:not([type=hidden]), select, textarea');
    if (first) setTimeout(() => first.focus(), 30);
    if (type === 'plan') updatePlanPreview();
    if (type === 'trade') { updateTradeRiskVisibility(); updateTradePreview(); }
  }
}

function closeModal() {
  state.modal = null;
  renderModal();
}

/* --------------------------------------------------------------------------
   抽屉：持仓 / 信号详情
   -------------------------------------------------------------------------- */
function largePriceChart(values, positive = true) {
  const points = (values ?? []).map(Number).filter((v) => Number.isFinite(v));
  if (points.length < 2) return '<div class="chart-empty" style="min-height:110px">暂无足够历史价格</div>';
  const w = 380;
  const h = 110;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const coords = points.map((v, i) => [i / (points.length - 1) * w, h - 10 - (v - min) / span * (h - 20)]);
  const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${w},${h} L0,${h} Z`;
  const color = positive ? '#f25d65' : '#39b887';
  return `<div class="chart-frame"><svg class="chart-svg" style="height:110px" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="drawerGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity=".18"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><path d="${area}" fill="url(#drawerGrad)"/><path d="${line}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/></svg><div class="chart-x-labels"><span>近 ${points.length} 个交易日</span><span>高 ¥${num(max, 2)}</span><span>低 ¥${num(min, 2)}</span></div></div>`;
}

function renderPositionDrawer() {
  const position = state.overview.positions.find((p) => p.code === state.drawer?.code);
  if (!position) return '';
  const rules = position;
  const reasons = position.reasons ?? [];
  return `<div class="drawer-overlay" data-close-drawer-overlay>
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="持仓详情">
      <div class="drawer-head">
        <div>${stockCell(position.code, position.name)}<div class="sub-line" style="margin-top:8px">${strategyTag(position.strategyKey)}${positionStatusTag(position)}<span class="tag muted">持有 ${esc(position.holdDays ?? 0)} 交易日</span></div></div>
        <button class="modal-close" data-action="close-drawer">${icon('x')}</button>
      </div>
      <div class="drawer-body">
        ${largePriceChart(position.spark, position.pnlPct >= 0)}
        <div class="preview-stats" style="margin-top:12px">
          <div class="preview-stat"><span>现价 / 均价</span><b>¥${num(position.currentPrice, 2)} / ¥${num(position.avgCost, 2)}</b></div>
          <div class="preview-stat"><span>浮动盈亏</span><b class="${fxClass(position.unrealizedPnl)}">${signedCny(position.unrealizedPnl)}</b></div>
          <div class="preview-stat"><span>仓位占比</span><b>${num(position.weightPct, 1)}%</b></div>
          <div class="preview-stat"><span>持仓市值</span><b>${cny(position.marketValue, { compact: true })}</b></div>
          <div class="preview-stat"><span>回撤线</span><b>${position.trailingLine ? `¥${num(position.trailingLine, 2)}` : '—'}</b></div>
          <div class="preview-stat"><span>止损线</span><b>${position.stopLine ? `¥${num(position.stopLine, 2)}` : '未设置'}</b></div>
        </div>
        <div class="panel panel-pad" style="margin-top:14px">
          <div class="panel-head"><h3>${icon('shield')}卖出纪律</h3><span class="hint">${position.priceAsOf ? `行情 ${dateTimeShort(position.priceAsOf)}` : '待刷新行情'}</span></div>
          <div class="rule-strip" style="margin-bottom:0">
            <span>回撤 <b>${num(rules.trailPct, 1)}%</b></span><i class="sep"></i>
            <span>连跌 <b>${num(rules.downStopDays, 0)} 日</b></span><i class="sep"></i>
            <span>最长 <b>${num(rules.maxHoldDays, 0)} 日</b></span><i class="sep"></i>
            <span>当前连跌 <b>${num(rules.consecutiveDowns ?? 0, 0)}</b></span><i class="sep"></i>
            <span>距回撤线 <b>${rules.distanceToTrailPct == null ? '—' : `${num(rules.distanceToTrailPct, 2)}%`}</b></span>
          </div>
          ${position.sellStatus === 'NO_CURRENT_PRICE'
            ? `<div class="check-list"><div class="check-item warning">${icon('info')}<span>${esc(position.priceNoticeDetail || position.priceNotice || '当前行情尚未更新至买入后，卖出纪律暂不计算；请刷新实时行情。')}</span></div></div>`
            : reasons.length
              ? `<div class="check-list">${reasons.map((reason) => `<div class="check-item ${reason.confirmed ? 'error' : 'warning'}">${icon('alert')}<span>${esc(reason.label)}${reason.confirmed ? '' : '（盘中预警，等待收盘确认）'}</span></div>`).join('')}</div>`
              : '<p class="subtle-note" style="margin-top:10px">当前未触发卖出纪律。盘中实时价只做预警，收盘确认后才按策略执行。</p>'}
        </div>
        <div class="panel panel-pad" style="margin-top:14px">
          <div class="panel-head"><h3>${icon('layers')}持仓批次</h3><span class="hint">FIFO 成本</span></div>
          <div class="table-wrap"><table class="data-table" style="min-width:0"><thead><tr><th>买入日</th><th class="num">数量</th><th class="num">成本</th></tr></thead><tbody>${(position.lots ?? []).map((lot) => `<tr><td class="mono">${esc(lot.entryDate)}</td><td class="num">${esc(qty(lot.qty))}</td><td class="num">¥${esc(num(lot.unitCost, 2))}</td></tr>`).join('')}</tbody></table></div>
        </div>
      </div>
      <div class="drawer-foot">
        <button class="btn ghost" data-action="close-drawer">关闭</button>
        <button class="btn ghost" data-action="navigate" data-route="trades" data-query="${esc(position.code)}">${icon('list')}成交记录</button>
        <button class="btn ${position.sellStatus === 'ALERT' ? 'danger' : 'primary'}" data-action="open-sell" data-code="${esc(position.code)}" data-reason="策略纪律卖出">${icon('downRight')}记录卖出</button>
      </div>
    </aside>
  </div>`;
}

function renderDrawer() {
  const root = document.getElementById('drawer-root');
  if (!state.drawer) { root.innerHTML = ''; return; }
  if (state.drawer.type === 'position') root.innerHTML = renderPositionDrawer();
  else root.innerHTML = '';
}

function openModal(modal) {
  state.modal = modal;
  renderModal();
}

function openDrawer(drawer) {
  state.drawer = drawer;
  renderDrawer();
}

function closeDrawer() {
  state.drawer = null;
  renderDrawer();
}

/* --------------------------------------------------------------------------
   预览：仓位计算 / 成交风控
   -------------------------------------------------------------------------- */
function checksHtml(checks) {
  if (!checks?.length) return '';
  return `<div class="check-list">${checks.map((check) => `<div class="check-item ${check.level}">${icon(check.level === 'error' ? 'alert' : 'info')}<span>${esc(check.message)}</span></div>`).join('')}</div>`;
}

function renderPlanPreviewHtml(preview) {
  const checks = [...(preview.errors ?? []), ...(preview.warnings ?? [])];
  const riskBudget = preview.sizing?.riskBudget ?? 0;
  const potentialRisk = preview.sizing?.potentialRisk ?? 0;
  return `<div class="preview-box-title"><span>仓位与风险预览</span><span class="tag ${preview.blocking ? 'red' : 'gold'}">${preview.blocking ? '需先修正' : '可生成计划'}</span></div>
    <div class="preview-stats">
      <div class="preview-stat"><span>建议数量</span><b>${esc(qty(preview.suggestedQty ?? 0))} 股</b></div>
      <div class="preview-stat"><span>预计占用</span><b>${esc(cny(preview.estimatedCost ?? 0, { compact: true }))}</b></div>
      <div class="preview-stat"><span>潜在风险</span><b class="red">${esc(cny(potentialRisk, { compact: true }))}</b></div>
      <div class="preview-stat"><span>风险预算</span><b>${esc(cny(riskBudget, { compact: true }))}</b></div>
      <div class="preview-stat"><span>计划数量</span><b>${esc(qty(preview.qty ?? 0))} 股</b></div>
      <div class="preview-stat"><span>成交后现金</span><b>${esc(cny(preview.cashAfter ?? 0, { compact: true }))}</b></div>
    </div>
    ${(preview.suggestedQty ?? 0) > 0 ? `<div style="margin-top:10px"><button class="btn xs ghost" type="button" data-action="use-suggested-qty" data-qty="${esc(preview.suggestedQty)}">使用建议数量 ${esc(qty(preview.suggestedQty))} 股</button></div>` : ''}
    ${checksHtml(checks)}`;
}

async function updatePlanPreview() {
  const form = document.getElementById('plan-form');
  const box = document.getElementById('plan-preview-box');
  if (!form || !box) return;
  const body = buildPlanBody(form);
  box.innerHTML = `<div class="preview-box-title"><span>仓位与风险预览</span><span class="spinner"></span></div>`;
  try {
    const { preview } = await api('/api/risk/plan-preview', { method: 'POST', body });
    if (state.modal?.type !== 'plan' || !document.body.contains(box)) return;
    box.innerHTML = renderPlanPreviewHtml(preview);
    const submit = document.querySelector('.modal button[type="submit"][form="plan-form"]');
    if (submit) submit.disabled = Boolean(preview.blocking) || !(Number(preview.suggestedQty) > 0 || Number(preview.qty) > 0);
  } catch (error) {
    if (state.modal?.type !== 'plan') return;
    box.innerHTML = `<div class="preview-box-title"><span>仓位与风险预览</span></div><div class="check-item error">${icon('alert')}<span>${esc(error.message)}</span></div>`;
  }
}

function renderTradePreviewHtml(preview, feesEstimated = false) {
  const checks = [...(preview.errors ?? []), ...(preview.warnings ?? [])];
  const hasWarnings = (preview.warnings?.length ?? 0) > 0 && !(preview.errors?.length);
  return `<div class="preview-box-title"><span>成交与风控预览</span><span class="tag ${preview.blocking ? 'red' : hasWarnings ? 'amber' : 'green'}">${preview.blocking ? '不能记录' : hasWarnings ? '有风险提示' : '校验通过'}</span></div>
    <div class="preview-stats">
      <div class="preview-stat"><span>成交金额</span><b>${esc(cny(preview.notional ?? 0, { compact: true }))}</b></div>
      <div class="preview-stat"><span>费用${feesEstimated ? '（估算）' : ''}</span><b>${esc(cny(preview.fees ?? 0))}</b></div>
      <div class="preview-stat"><span>成交后现金</span><b>${esc(cny(preview.cashAfter ?? 0, { compact: true }))}</b></div>
      <div class="preview-stat"><span>成交后持仓</span><b>${esc(qty(preview.positionAfterQty ?? 0))} 股</b></div>
      <div class="preview-stat"><span>持仓均价</span><b>¥${esc(num(preview.positionAfterAvgCost ?? 0, 2))}</b></div>
      <div class="preview-stat"><span>成交后仓位</span><b>${esc(num(preview.positionWeightAfter ?? 0, 1))}%</b></div>
    </div>
    ${checksHtml(checks)}
    ${hasWarnings ? `<label class="checkbox-row" style="margin-top:10px"><input type="checkbox" name="confirmWarnings"><span>我已核对以上风险提示，确认继续记录这笔成交</span></label>` : ''}`;
}

async function updateTradePreview() {
  const form = document.getElementById('trade-form');
  const box = document.getElementById('trade-preview-box');
  if (!form || !box) return;
  const body = buildTradeBody(form, { preview: true });
  box.innerHTML = `<div class="preview-box-title"><span>成交与风控预览</span><span class="spinner"></span></div>`;
  try {
    const result = await api('/api/risk/trade-preview', { method: 'POST', body });
    if (state.modal?.type !== 'trade' || !document.body.contains(box)) return;
    box.innerHTML = renderTradePreviewHtml(result.preview, result.feesEstimated);
    const submit = document.querySelector('.modal button[type="submit"][form="trade-form"]');
    if (submit) submit.disabled = Boolean(result.preview.blocking);
  } catch (error) {
    if (state.modal?.type !== 'trade') return;
    box.innerHTML = `<div class="preview-box-title"><span>成交与风控预览</span></div><div class="check-item error">${icon('alert')}<span>${esc(error.message)}</span></div>`;
  }
}

function updateTradeRiskVisibility() {
  const form = document.getElementById('trade-form');
  if (!form) return;
  const side = form.elements.side?.value;
  const wrap = document.getElementById('trade-risk-fields');
  if (wrap) wrap.style.display = side === 'BUY' ? '' : 'none';
}

/* --------------------------------------------------------------------------
   表单提交
   -------------------------------------------------------------------------- */
function buildPlanBody(form) {
  const signalId = formNumber(form, 'signalId');
  return {
    signalId: signalId || undefined,
    strategyKey: formText(form, 'strategyKey') || undefined,
    side: formText(form, 'side') || 'BUY',
    code: formText(form, 'code') || undefined,
    name: formText(form, 'name') || undefined,
    plannedPrice: formNumber(form, 'plannedPrice'),
    plannedQty: formNumber(form, 'plannedQty'),
    stopPrice: formNumber(form, 'stopPrice'),
    trailPct: formNumber(form, 'trailPct'),
    maxHoldDays: formNumber(form, 'maxHoldDays'),
    downStopDays: formNumber(form, 'downStopDays'),
    thesis: formText(form, 'thesis'),
    validUntil: formText(form, 'validUntil') || null,
  };
}

function buildTradeBody(form, { preview = false } = {}) {
  const planId = formNumber(form, 'planId');
  const body = {
    planId: planId || undefined,
    side: formText(form, 'side') || 'BUY',
    code: formText(form, 'code') || undefined,
    name: formText(form, 'name') || undefined,
    strategyKey: formText(form, 'strategyKey') || undefined,
    price: formNumber(form, 'price'),
    qty: formNumber(form, 'qty'),
    fees: formNumber(form, 'fees'),
    executedAt: formText(form, 'executedAt') || undefined,
    reason: formText(form, 'reason'),
    notes: formText(form, 'notes'),
  };
  if (!planId) {
    body.stopPrice = formNumber(form, 'stopPrice');
    body.trailPct = formNumber(form, 'trailPct');
    body.maxHoldDays = formNumber(form, 'maxHoldDays');
    body.downStopDays = formNumber(form, 'downStopDays');
  }
  if (!preview) {
    const checkbox = form.querySelector('[name="confirmWarnings"]');
    body.confirmWarnings = Boolean(checkbox?.checked);
  }
  return body;
}

async function submitPlanForm(form) {
  const submit = form.closest('.modal')?.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    await syncSecurityIdentity(form);
    const body = buildPlanBody(form);
    const result = await api('/api/plans', { method: 'POST', body });
    const planId = result?.plan?.id;
    closeModal();
    toast('交易计划已生成', 'success');
    if (state.route !== 'plans') {
      navigate('plans', planId ? { focus: `plan-${planId}` } : {});
    } else {
      state.routeParams = planId ? { focus: `plan-${planId}` } : {};
      await refreshCurrent();
    }
  } catch (error) {
    const box = document.getElementById('plan-preview-box');
    if (box && error.details) {
      const checks = [...(error.details.errors ?? []), ...(error.details.warnings ?? [])];
      box.innerHTML = `<div class="preview-box-title"><span>计划未通过</span><span class="tag red">需要调整</span></div>${checksHtml(checks)}`;
    }
    if (error.status === 409 && error.details?.existingPlanId) {
      closeModal();
      toast(error.message, 'warning');
      if (state.route !== 'plans') navigate('plans');
      else await refreshCurrent();
    } else {
      toast(error.message, 'error');
    }
  } finally {
    if (submit && document.body.contains(submit)) submit.disabled = false;
  }
}

async function submitTradeForm(form) {
  const submit = form.closest('.modal')?.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    await syncSecurityIdentity(form);
    const body = buildTradeBody(form);
    await api('/api/trades', { method: 'POST', body });
    closeModal();
    toast('成交记录已写入账本', 'success');
    await refreshCurrent();
  } catch (error) {
    const box = document.getElementById('trade-preview-box');
    if (error.details?.preview) {
      if (box) box.innerHTML = renderTradePreviewHtml(error.details.preview, false);
      toast(error.message, error.status === 409 ? 'warning' : 'error');
    } else {
      toast(error.message, 'error');
    }
  } finally {
    if (submit && document.body.contains(submit)) submit.disabled = false;
  }
}

async function submitCashForm(form) {
  const submit = form.closest('.modal')?.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    const body = {
      type: formText(form, 'type'),
      amount: formNumber(form, 'amount'),
      happenedAt: formText(form, 'happenedAt') || undefined,
      note: formText(form, 'note'),
    };
    await api('/api/account/cash', { method: 'POST', body });
    closeModal();
    toast('资金流水已记录', 'success');
    await refreshCurrent();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    if (submit && document.body.contains(submit)) submit.disabled = false;
  }
}

async function submitVoidForm(form) {
  const submit = form.closest('.modal')?.querySelector('button[type="submit"]');
  const tradeId = state.modal?.trade?.id;
  if (!tradeId) return;
  if (submit) submit.disabled = true;
  try {
    await api(`/api/trades/${tradeId}/void`, { method: 'POST', body: { reason: formText(form, 'reason') } });
    closeModal();
    toast('成交已冲正，账本已重新计算', 'success');
    await refreshCurrent();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    if (submit && document.body.contains(submit)) submit.disabled = false;
  }
}

async function submitBlacklistForm(form) {
  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    const code = formText(form, 'code');
    const name = formText(form, 'name');
    const reason = formText(form, 'reason');
    await api('/api/blacklist', { method: 'POST', body: { code, name, reason } });
    toast('已永久加入黑名单', 'success');
    form.reset();
    await refreshCurrent();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    if (submit) submit.disabled = false;
  }
}

async function submitRiskForm(form) {
  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    const body = {
      risk: {
        maxSinglePositionPct: formNumber(form, 'maxSinglePositionPct'),
        maxTotalExposurePct: formNumber(form, 'maxTotalExposurePct'),
        maxPositions: formNumber(form, 'maxPositions'),
        riskPerTradePct: formNumber(form, 'riskPerTradePct'),
        defaultStopPct: formNumber(form, 'defaultStopPct'),
        defaultTrailPct: formNumber(form, 'defaultTrailPct'),
        defaultMaxHoldDays: formNumber(form, 'defaultMaxHoldDays'),
        defaultDownStopDays: formNumber(form, 'defaultDownStopDays'),
        commissionRate: (formNumber(form, 'commissionPct') ?? 0) / 100,
        minCommission: formNumber(form, 'minCommission'),
        stampDutyRate: (formNumber(form, 'stampDutyPct') ?? 0) / 100,
        transferFeeRate: (formNumber(form, 'transferFeePct') ?? 0) / 100,
        enforceLotSize: Boolean(form.elements.enforceLotSize?.checked),
        tPlus1: Boolean(form.elements.tPlus1?.checked),
      },
    };
    await api('/api/settings', { method: 'PUT', body });
    toast('风控参数已保存', 'success');
    await refreshCurrent();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    if (submit) submit.disabled = false;
  }
}

/* --------------------------------------------------------------------------
   扫描任务
   -------------------------------------------------------------------------- */
async function runStrategy(strategyKey, button) {
  if (button) { button.disabled = true; button.innerHTML = `<span class="spinner"></span>启动中`; }
  try {
    const { run } = await api(`/api/strategies/${strategyKey}/run`, { method: 'POST', body: {} });
    state.runningStrategy = strategyKey;
    if (run.status === 'RUNNING') {
      state.pollingRunId = run.id;
      toast(run.message || '策略扫描已开始，完成后会自动刷新', 'info', 2600);
      startPolling(run.id, strategyKey);
    } else {
      state.runningStrategy = null;
      toast(run.message || '策略扫描完成', run.status === 'SUCCESS' ? 'success' : 'error');
    }
    await refreshCurrent();
  } catch (error) {
    state.runningStrategy = null;
    toast(error.message, 'error');
    if (button && document.body.contains(button)) { button.disabled = false; button.innerHTML = `${icon('play')}运行扫描`; }
  }
}

function startPolling(runId, strategyKey) {
  clearTimeout(state.pollTimer);
  const tick = async () => {
    try {
      const { runs } = await api('/api/strategy-runs');
      const run = runs.find((item) => item.id === runId);
      if (run?.status === 'RUNNING') {
        state.pollTimer = setTimeout(tick, 1300);
        return;
      }
      state.runningStrategy = null;
      state.pollingRunId = null;
      if (run) toast(run.message || (run.status === 'SUCCESS' ? '策略扫描完成' : '策略扫描失败'), run.status === 'SUCCESS' ? 'success' : 'error', 4600);
      await refreshCurrent();
    } catch (error) {
      state.pollTimer = setTimeout(tick, 2200);
    }
  };
  state.pollTimer = setTimeout(tick, 700);
}

/* --------------------------------------------------------------------------
   交互事件
   -------------------------------------------------------------------------- */
const schedulePreview = debounce(() => {
  if (state.modal?.type === 'plan') updatePlanPreview();
  if (state.modal?.type === 'trade') { updateTradeRiskVisibility(); updateTradePreview(); }
}, 220);

async function openPlanModal(signalId = null) {
  if (signalId) {
    let signal = findSignal(signalId);
    if (!signal) {
      const data = await api('/api/signals');
      state.signalsData = data;
      signal = findSignal(signalId);
    }
    if (!signal) { toast('找不到该信号', 'error'); return; }
    openModal({ type: 'plan', signalId: signal.id });
  } else {
    openModal({ type: 'plan' });
  }
}

async function openTradeModal({ planId = null, prefill = null } = {}) {
  if (planId) {
    let plan = findPlan(planId);
    if (!plan) {
      const data = await api('/api/plans');
      state.plansData = data;
      plan = findPlan(planId);
    }
    if (!plan) { toast('找不到交易计划', 'error'); return; }
    openModal({ type: 'trade', planId: plan.id });
  } else {
    openModal({ type: 'trade', prefill });
  }
}

document.addEventListener('click', async (event) => {
  if (event.target.matches?.('[data-close-overlay]')) { closeModal(); return; }
  if (event.target.matches?.('[data-close-drawer-overlay]')) { closeDrawer(); return; }
  const target = event.target.closest?.('[data-action]');
  if (!target) return;
  const action = target.dataset.action;

  try {
    if (action === 'navigate') {
      closeModal(); closeDrawer();
      const params = {};
      if (target.dataset.focus) params.focus = target.dataset.focus;
      if (target.dataset.query) params.q = target.dataset.query;
      navigate(target.dataset.route, params);
    } else if (action === 'retry-load') {
      await loadDataForRoute(state.route);
    } else if (action === 'close-modal') {
      closeModal();
    } else if (action === 'close-drawer') {
      closeDrawer();
    } else if (action === 'refresh-quotes') {
      await refreshQuotes(target);
    } else if (action === 'refresh-positions') {
      await refreshPositions(target);
    } else if (action === 'open-cash') {
      openModal({ type: 'cash', cashType: target.dataset.cashType || 'DEPOSIT' });
    } else if (action === 'open-plan') {
      await openPlanModal(target.dataset.signalId || null);
    } else if (action === 'open-trade') {
      await openTradeModal({ planId: target.dataset.planId || null });
    } else if (action === 'open-sell') {
      const position = state.overview.positions.find((item) => item.code === target.dataset.code);
      if (!position) { toast('找不到该持仓', 'error'); return; }
      closeDrawer();
      await openTradeModal({ prefill: {
        side: 'SELL', code: position.code, name: position.name, price: position.currentPrice,
        qty: position.qty, strategyKey: position.strategyKey, reason: target.dataset.reason || '策略纪律卖出',
      } });
    } else if (action === 'open-position') {
      openDrawer({ type: 'position', code: target.dataset.code });
    } else if (action === 'use-suggested-qty') {
      const input = document.querySelector('#plan-form [name="plannedQty"]');
      if (input) { input.value = target.dataset.qty || ''; await updatePlanPreview(); }
    } else if (action === 'run-strategy') {
      await runStrategy(target.dataset.strategy, target);
    } else if (action === 'filter-signal-strategy') {
      const next = target.dataset.value || 'ALL';
      const activeCard = target.closest('.strategy-run-card')?.classList.contains('active');
      state.signalFilter.strategy = activeCard && state.signalFilter.strategy === next ? 'ALL' : next;
      state.signalFilter.channel = 'ALL';
      renderPage();
    } else if (action === 'filter-signal-tab') {
      state.signalTab = target.dataset.value || 'TODAY';
      renderPage();
    } else if (action === 'filter-signal-channel') {
      state.signalFilter.channel = target.dataset.value || 'ALL';
      renderPage();
    } else if (action === 'toggle-signal-invalid') {
      state.signalFilter.includeInvalid = !state.signalFilter.includeInvalid;
      renderPage();
    } else if (action === 'signal-decision') {
      const id = target.dataset.signalId;
      const status = target.dataset.status;
      await api(`/api/signals/${id}/decision`, { method: 'POST', body: { status } });
      await refreshCurrent();
      toast(status === 'IGNORED' ? '已忽略该信号' : status === 'WATCHING' ? '已加入观察' : '已恢复待处理', 'success');
    } else if (action === 'filter-plans') {
      state.planFilter = target.dataset.value || 'OPEN';
      renderPage();
    } else if (action === 'cancel-plan') {
      if (!confirm('确认取消这个交易计划？')) return;
      await api(`/api/plans/${target.dataset.planId}/cancel`, { method: 'POST', body: {} });
      toast('计划已取消', 'success');
      await refreshCurrent();
    } else if (action === 'filter-trades') {
      state.tradeFilter = target.dataset.value || 'ALL';
      renderPage();
    } else if (action === 'void-trade') {
      const trade = (state.tradesData?.trades ?? state.overview.trades ?? []).find((item) => Number(item.id) === Number(target.dataset.tradeId));
      if (!trade) { toast('找不到该成交记录', 'error'); return; }
      openModal({ type: 'void', trade });
    } else if (action === 'remove-blacklist') {
      const code = target.dataset.code || '';
      const name = target.dataset.name || code;
      if (!confirm(`确认将 ${name}（${code}）移出永久黑名单？`)) return;
      await api(`/api/blacklist/${encodeURIComponent(code)}`, { method: 'DELETE', body: {} });
      toast('已移出黑名单', 'success');
      await refreshCurrent();
    } else if (action === 'blacklist-signal') {
      const code = target.dataset.code || '';
      const name = target.dataset.name || code;
      if (!confirm(`确认将 ${name}（${code}）永久拉黑？后续策略不再推荐。`)) return;
      await api('/api/blacklist', { method: 'POST', body: { code, name, reason: '从策略信号快捷拉黑' } });
      toast('已永久加入黑名单', 'success');
      await refreshCurrent();
    } else if (action === 'backup-now') {
      if (target.disabled) return;
      target.disabled = true;
      target.innerHTML = `<span class="spinner"></span>备份中`;
      try {
        const result = await api('/api/backup', { method: 'POST', body: {} });
        if (state.settingsData) state.settingsData.backups = result.backups;
        renderPage();
        toast(`备份已生成：${result.backup.fileName}`, 'success');
      } finally {
        if (document.body.contains(target)) { target.disabled = false; target.innerHTML = `${icon('database')}立即备份`; }
      }
    } else if (action === 'navigate-signals') {
      navigate('signals');
    }
  } catch (error) {
    toast(error.message, 'error');
  }
});

document.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const kind = form.dataset.form;
  if (kind === 'plan') { event.preventDefault(); await submitPlanForm(form); }
  else if (kind === 'trade') { event.preventDefault(); await submitTradeForm(form); }
  else if (kind === 'cash') { event.preventDefault(); await submitCashForm(form); }
  else if (kind === 'void') { event.preventDefault(); await submitVoidForm(form); }
  else if (kind === 'risk-settings') { event.preventDefault(); await submitRiskForm(form); }
  else if (kind === 'blacklist') { event.preventDefault(); await submitBlacklistForm(form); }
});

document.addEventListener('input', (event) => {
  const el = event.target;
  if (el.matches?.('[data-signal-search]')) {
    state.signalFilter.query = el.value;
    const results = document.getElementById('signals-results');
    if (results) results.innerHTML = renderSignalsResults();
    return;
  }
  if (el.matches?.('[data-trade-search]')) {
    state.tradeQuery = el.value;
    const results = document.getElementById('trades-results');
    if (results) results.innerHTML = renderTradeRows();
    return;
  }
  if (el.matches?.('[data-security-code]')) {
    el.dataset.autofilled = 'false';
    const form = el.closest('form');
    if (/^\d{6}$/.test(el.value.trim())) {
      void fillSecurityNameFromCode(form);
    } else {
      invalidateSecurityLookup(form);
      const nameInput = form?.elements?.name;
      if (nameInput?.dataset.autofilled === 'true') markSecurityField(nameInput, '');
    }
  }
  if (el.matches?.('[data-security-name]')) {
    el.dataset.autofilled = 'false';
  }
  if (el.closest?.('[data-preview]')) schedulePreview();
});

document.addEventListener('change', async (event) => {
  const el = event.target;
  if (el.matches?.('[data-security-code]')) {
    el.dataset.autofilled = 'false';
    const form = el.closest('form');
    if (/^\d{6}$/.test(el.value.trim())) {
      await fillSecurityNameFromCode(form);
    } else {
      invalidateSecurityLookup(form);
      const nameInput = form?.elements?.name;
      if (nameInput?.dataset.autofilled === 'true') markSecurityField(nameInput, '');
    }
  }
  if (el.matches?.('[data-security-name]')) {
    el.dataset.autofilled = 'false';
    await fillSecurityCodeFromName(el.closest('form'));
  }
  if (el.closest?.('[data-preview]')) schedulePreview();
});

document.addEventListener('keydown', (event) => {
  if ((event.key === 'Enter' || event.key === ' ') && event.target.closest?.('[role="button"][data-action]')) {
    event.preventDefault();
    event.target.closest('[role="button"][data-action]').click();
    return;
  }
  if (event.key !== 'Escape') return;
  if (state.modal) { closeModal(); return; }
  if (state.drawer) closeDrawer();
});

window.addEventListener('hashchange', async () => {
  state.route = getRoute();
  state.routeParams = getRouteParams();
  closeModal();
  closeDrawer();
  renderShell();
  await loadDataForRoute(state.route);
});

/* --------------------------------------------------------------------------
   启动
   -------------------------------------------------------------------------- */
async function boot() {
  await loadDataForRoute(state.route);
}
boot();
